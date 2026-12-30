// A real game in a real browser: a laptop, a phone and two bots on one table, by tapping only.
//   node test/dice-play.mjs [rounds]    PLAIN=1 for the simple table
import assert from "node:assert/strict";
import path from "node:path";
import { SHOTS, setup, watch } from "./ui-kit.mjs";
import { legal } from "../public/dice/rules.js";

const rounds = Number(process.argv[2] ?? 4), kit = await setup(), base = process.argv.find((x) => x.startsWith("http")) ?? kit.base, plain = !!process.env.PLAIN, tag = plain ? "flat-" : "";
const shot = (p, name) => p.screenshot({ path: path.join(SHOTS, `dice-play-${tag}${name}.png`) });
async function open(url, opts, name) {
  const ctx = await kit.browser.newContext(opts), page = await ctx.newPage();
  page.problems = watch(page); page.name = name; page.told = null; page.sent = [];
  if (plain) await page.addInitScript(() => localStorage.setItem("bluff.dice.flat", "1"));
  page.on("websocket", (ws) => { ws.on("framereceived", ({ payload }) => { const m = JSON.parse(payload); if (m.t === "state") page.told = m.room; }); ws.on("framesent", ({ payload }) => page.sent.push(JSON.parse(payload))); });
  await page.goto(url);
  return page;
}
const sit = async (p) => { await p.fill("#name", p.name); await p.click("text=Sit down"); await p.waitForFunction(() => !document.querySelector("#name")); };
const look = (p) => p.evaluate(() => window.__scene.look());
const mine = (p) => p.told.game.players.find((x) => x.id === p.told.youId);
const sorted = (l) => [...l].sort().join("");
let failed = null;
try {
  const big = await open(base + "/dice", { viewport: { width: 1280, height: 800 } }, "Laptop");
  await big.waitForTimeout(3800); await shot(big, "home");
  await big.click("text=Create a table"); await big.waitForURL(/\/d\//);
  await sit(big);
  const phone = await open(big.url(), { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }, "Phone");
  await sit(phone);
  for (let i = 0; i < 2; i++) { await big.click("#do-bot"); await big.waitForTimeout(500); }
  // The host's options, and every page of the menu.
  await phone.click("#menu"); await phone.waitForTimeout(150); await shot(phone, "menu");
  for (const [b, n] of [["Table rules", "rules"], ["How to play", "howto"], ["Check the dice", "fair0"]]) { await phone.click(`.menu >> text=${b}`); await phone.waitForTimeout(150); await shot(phone, n); await phone.click("text=Back"); }
  await phone.click("text=Close");
  await big.click("#menu"); await big.click("text=Table settings"); await big.click(".picks[aria-label='Dice each'] >> text=3"); await big.click(".picks[aria-label='Exact'] >> text=On"); await big.click(".picks[aria-label='Turn time'] >> text=None");
  await big.waitForFunction(() => document.querySelector("[aria-label='Dice each'] .on").textContent === "3"); await shot(big, "settings"); await big.keyboard.press("Escape");
  await big.waitForTimeout(400);
  await big.click("#do-start");

  let done = 0, reloaded = false, turns = 0, lastRound = 0, checkedReveal = 0;
  const until = Date.now() + 100_000;
  while (Date.now() < until && done < rounds) {
    await phone.waitForTimeout(120);
    const g = big.told.game;
    if (g.phase === "over") { done = rounds; break; }
    if (g.round !== lastRound) { lastRound = g.round; if (g.round > 1) done++; }
    if (g.phase === "reveal" && checkedReveal !== g.round && Date.now() > g.reveal.verdictAt + 300) {
      checkedReveal = g.round;
      if (!plain) for (const p of [big, phone]) {
        const s = await look(p);
        for (const x of p.told.game.players) if (x.hand) assert.equal(sorted(s.dice.filter((d) => d.id === x.id).map((d) => d.v)), sorted(x.hand), `${p.name} round ${g.round}: the dice on the table are not the ones the server rolled`);
        assert.ok(s.dice.every((d) => d.flat), "a die stands on an edge");
      }
      assert.equal(await phone.textContent(".mid .count"), String(g.reveal.count));
      await shot(phone, `told${g.round}`); if (g.round === 1) await shot(big, "told");
    }
    for (const p of [big, phone]) {
      const v = p.told.game;
      if (v.phase !== "bid" || !v.can || !(await p.$(".dock.now"))) continue;
      await p.waitForTimeout(350);
      if (!plain) {
        const s = await look(p); // your own dice, turned as rolled, and nobody else's
        assert.equal(sorted(s.dice.map((d) => d.v)), sorted(mine(p).hand)); assert.ok(s.dice.every((d) => d.id === p.told.youId && d.flat));
      }
      const prev = v.bids.at(-1) ?? null;
      if (p === phone && !reloaded && prev) {
        const hand = sorted(mine(p).hand); reloaded = true;
        await p.reload(); await p.waitForSelector(".dock.now");
        assert.equal(sorted(mine(p).hand), hand); await p.waitForTimeout(600); await shot(p, "reloaded");
      }
      // Lean on every control: what the button offers is always allowed.
      for (const id of ["less", "less", "more", "more", "less"]) { const b = await p.$(`#${id}:not(:disabled)`); if (b) await b.click(); }
      for (const f of await p.$$(".face:not(:disabled)")) await f.click();
      const label = await p.getAttribute("#do-bid", "aria-label").catch(() => null);
      turns++;
      const n = p.sent.length;
      if (prev && (turns % 3 === 0 || !label)) await p.click("#do-liar"); else await p.click("#do-bid");
      await p.waitForFunction(() => !document.querySelector(".dock.now"));
      const m = p.sent.slice(n).filter((x) => x.t === "act");
      assert.equal(m.length, 1); if (m[0].move === "bid") assert.ok(legal(m[0], prev, v.total), "an illegal bid was sent");
      await p.waitForTimeout(100);
    }
  }
  assert.ok(done >= rounds, `only ${done} rounds`);
  assert.ok(reloaded, "never reloaded");
  await phone.click("#menu"); await phone.click("text=/^(Check the dice|Dice check: round \\d+ passed)$/"); await phone.waitForTimeout(200); await shot(phone, "fair");
  const verdict = await phone.textContent(".menu .verdict"); assert.match(verdict, /match the seal/); console.log(verdict);
  // Nothing moves by itself while the table waits.
  for (const p of [big, phone]) assert.deepEqual(p.problems, [], p.name);
  console.log(`played ${done} rounds, ${turns} own turns, no console errors`);
} catch (e) { failed = e; } finally { await kit.done(); }
if (failed) { console.error(failed); process.exit(1); }
