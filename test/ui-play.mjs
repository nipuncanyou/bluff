// node test/ui-play.mjs   Real server, real clicks: two people and bots play whole games.
import path from "node:path";
import { setup, watch, audit, SHOTS } from "./ui-kit.mjs";

const { browser, base, done } = await setup();
const faults = [];
const check = (ok, text) => { console.log(ok ? "ok  " : "FAIL", text); if (!ok) faults.push(text); };
const shot = (p, n) => p.screenshot({ path: path.join(SHOTS, `real-${n}.png`) });

async function person(size, phone) {
  const ctx = await browser.newContext({ viewport: size, isMobile: phone, hasTouch: phone, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage();
  page.problems = watch(page);
  return page;
}
const sit = async (p, name) => { await p.locator("#name").fill(name); await p.getByRole("button", { name: "Sit down" }).click(); };

/** Plays by clicking until the game is over. */
async function drive(p, name, tally, until) {
  while (!until.over) {
    if (await p.locator(".lobby.over").count()) { until.over = true; break; }
    try {
      if (await p.locator(".reveal").count()) tally.reveal++;
      const call = p.locator(".call");
      if (await call.count() && Math.random() < 0.008) { await call.click({ timeout: 700 }); tally.call++; }
      else if (await p.locator(".status.mine").count()) {
        if (await p.locator(".ranks").count()) {
          await p.locator(".hand .card").first().click({ position: { x: 9, y: 15 }, timeout: 700 });
          await p.locator(".ranks button").nth(Math.floor(Math.random() * 13)).click({ timeout: 700 });
          tally.lead++;
        } else if (Math.random() < 0.35 && await p.locator(".pair .btn.line:enabled").count()) {
          await p.locator(".pair .btn.line").click({ timeout: 700 }); tally.pass++;
          await p.waitForTimeout(100); continue;
        } else {
          for (let i = Math.min(4, await p.locator(".hand .card").count()); i > 0; i--) {
            if (await p.locator(".hand .card.on").count() < 3) await p.locator(".hand .card:not(.on)").last().click({ position: { x: 9, y: 15 }, timeout: 700 });
          }
        }
        const play = p.locator(".pair .solid:enabled");
        if (await play.count()) { await play.click({ timeout: 700 }); tally.play++; }
      }
      // Cards in flight and a shaking table are allowed off their marks: measure at rest.
      const rest = () => p.evaluate(() => !document.querySelector(".moment, [data-fly]") && !document.getAnimations().some((a) => a.playState === "running" && Number.isFinite(a.effect.getComputedTiming().endTime)));
      if (!await rest()) { await p.waitForTimeout(80); continue; }
      tally.measured = (tally.measured || 0) + 1;
      const bad = await audit(p, await p.locator(".play").count() > 0);
      if (!await rest()) continue;
      const real = await p.locator(".play").count() ? bad : [];
      for (const b of real) if (!tally.bad.includes(b)) { tally.bad.push(b); await shot(p, `fault-${name}-${tally.bad.length}`); }
    } catch (e) { if (!/Timeout|detached|not attached/.test(e.message)) throw e; tally.missed++; }
    await p.waitForTimeout(80);
  }
}

try {
  const a = await person({ width: 1440, height: 900 }, false);
  const b = await person({ width: 375, height: 812 }, true);
  await a.goto(base + "/bluff");
  await a.getByRole("button", { name: "Create a table" }).click();
  await a.waitForURL(/\/r\//);
  await sit(a, "Aarav");
  await a.getByRole("button", { name: "Copy link" }).first().click();
  check(await a.evaluate(() => navigator.clipboard.readText()) === a.url(), "full link is on the clipboard");
  check(await a.getByRole("button", { name: "Link copied" }).count() > 0, "copy is confirmed on the button");
  await a.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(); document.execCommand = () => false; });
  await a.waitForTimeout(2100);
  await a.getByRole("button", { name: "Copy link" }).first().click();
  check(await a.locator(".linkbox input").inputValue() === a.url(), "blocked clipboard shows the link to copy by hand");
  await a.waitForTimeout(100); await shot(a, "link-box");
  await a.keyboard.press("Escape");

  await b.goto(a.url());
  await sit(b, "<b>Riya</b>");
  await b.waitForTimeout(200);
  check((await a.locator(".players li b").allInnerTexts()).includes("<b>Riya</b>"), "names are shown as plain text");
  for (let i = 0; i < 2; i++) await a.getByRole("button", { name: "Add a bot" }).click();
  await a.locator("input[name=timer][value='15']").click();
  await a.locator("input[name=window][value='2']").click();
  await a.locator("input[name=end][value=first]").click();
  await b.waitForTimeout(300);
  check(/Seconds to call\s*2/.test(await b.locator(".settings").innerText()), "settings reach the other player");
  await shot(b, "guest"); await shot(a, "host");
  await a.getByRole("button", { name: "Start game" }).click();
  await b.locator(".play").waitFor();

  // Chat and unread count
  await a.locator(".talk input").fill("good luck");
  await a.keyboard.press("Enter");
  await b.locator(".tools .num").waitFor({ timeout: 3000 });
  check(await b.locator(".tools .num").innerText() === "1", "unread count on the phone");
  check(await a.locator(".talk input").inputValue() === "", "chat box clears after sending");
  await a.locator(".talk input").fill("pb"); // typing must not pass or call
  await b.getByRole("button", { name: "Chat, 1 unread" }).click();
  await shot(b, "chat");
  await b.getByRole("button", { name: "Close" }).click();
  check(await b.locator(".tools .num").count() === 0, "unread count clears");

  // Pause, resume, reconnect
  await a.getByRole("button", { name: "Game", exact: true }).click();
  await a.getByRole("button", { name: "Pause game" }).click();
  await b.getByText("Game paused").waitFor();
  await shot(a, "paused");
  await b.locator(".hand .card").nth(2).click({ position: { x: 9, y: 15 } });
  await a.locator(".dock").getByRole("button", { name: "Resume" }).click();
  await b.getByText("Game paused").waitFor({ state: "detached" });
  check(await b.locator(".hand .card.on").count() === 1, "selected cards survive updates");
  await b.context().setOffline(true);
  await b.reload().catch(() => {});
  await b.context().setOffline(false);
  await b.goto(a.url());
  await b.locator(".hand .card").first().waitFor();
  check(await b.locator(".sit").count() === 0, "reload restores the seat and hand");
  await shot(b, "play-phone"); await shot(a, "play-desktop");

  const ta = { play: 0, lead: 0, pass: 0, call: 0, reveal: 0, missed: 0, bad: [] }, tb = structuredClone(ta);
  const until = { over: false };
  const stop = setTimeout(() => { until.over = true; until.late = true; }, 240000);
  await Promise.all([drive(a, "desk", ta, until), drive(b, "phone", tb, until)]);
  clearTimeout(stop);
  console.log("desktop", ta, "phone", tb);
  check(ta.play + ta.pass + tb.play + tb.pass > 6, "both players moved by clicking");
  check(!ta.bad.length && !tb.bad.length, "no layout faults while playing");
  if (until.late) {
    await a.getByRole("button", { name: "End game" }).click();
    await a.getByRole("button", { name: "Tap again" }).click();
    await a.locator(".lobby").waitFor();
    console.log("game ended by the host after 4 minutes");
  } else check(true, "the game reached its end");
  await a.waitForTimeout(400);
  await shot(a, "after-desktop"); await shot(b, "after-phone");
  await a.getByRole("button", { name: /Play again|Start game/ }).click();
  await b.locator(".play").waitFor();
  check(true, "a second game starts");

  // Keyboard
  await a.locator(".status.mine").waitFor({ timeout: 90000 });
  await a.locator(".pair .solid", { hasText: /Pick/ }).waitFor({ timeout: 15000 });
  const n = await a.locator(".hand .card").count();
  await a.locator(".hand .card").first().focus();
  await a.keyboard.press("Space");
  if (await a.locator(".ranks").count()) await a.locator(".ranks button").first().click();
  await a.keyboard.press("Enter");
  await a.waitForFunction((n) => document.querySelectorAll(".hand .card").length < n, n, { timeout: 4000 });
  check(true, "Space selects and Enter plays");

  // Removed by the host
  await a.getByRole("button", { name: "Game", exact: true }).click();
  const row = a.locator(".people li", { hasText: "Riya" });
  await row.getByRole("button", { name: "Remove" }).click();
  await row.getByRole("button", { name: "Sure?" }).click();
  await b.getByText("You were removed").waitFor({ timeout: 4000 });
  await shot(b, "removed");
  await b.goto(base + "/r/zzzzzzzz");
  await b.getByText("This table is gone").waitFor({ timeout: 4000 });
  check(true, "removed and missing tables are explained");
  const noise = [...a.problems, ...b.problems].filter((t) => !/ERR_INTERNET|WebSocket/.test(t));
  check(!noise.length, "console is clean " + noise.join(" | "));
} catch (e) {
  faults.push(e.message); console.log("FAIL", e.message);
} finally { await done(); }
console.log(faults.length ? "FAULTS: " + faults.join("; ") : "Everything passed");
