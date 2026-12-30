// Real rounds on the real server: a laptop, a phone and bots. node test/bj-play.mjs [url] [seconds]
import { setup, watch } from "./ui-kit.mjs";
const k = await setup(), base = process.argv[2]?.startsWith("http") ? process.argv[2] : k.base, secs = Number(process.argv[3] ?? 60);
const bad = [], t0 = Date.now();
const { id } = await (await fetch(base + "/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"game":"blackjack"}' })).json();
const open = async (name, width, height) => {
  const ctx = await k.browser.newContext({ viewport: { width, height }, isMobile: width < 1000, hasTouch: width < 1000, deviceScaleFactor: 1 });
  const p = await ctx.newPage(); p.n = name; p.logs = watch(p); p.rounds = new Set(); p.moves = {};
  await p.goto(`${base}/b/${id}`); await p.waitForFunction(() => window.__scene, null, { timeout: 60000 });
  await p.fill("#name", name); await p.click(".sit .solid"); await p.waitForSelector(".chips");
  return p;
};
const a = await open("Nia", 1280, 800), b = await open("Dev", 390, 844);
await a.click("text=Menu"); await a.click("text=Add a bot"); await a.click("text=Add a bot"); await a.waitForTimeout(400);
await a.screenshot({ path: "test/shots/bj-live-menu.png" }); await a.click("text=Close");
const total = (s) => parseInt(s.match(/(\d+)( or (\d+))?$/)?.[3] ?? s.match(/\d+/)?.[0] ?? "0");
async function act(p) {
  const s = await p.evaluate(() => ({ head: document.querySelector(".head strong")?.textContent, btns: [...document.querySelectorAll(".moves .btn:not(:disabled)")].map((e) => e.firstChild.textContent), now: document.querySelector(".pill.now")?.textContent ?? "", shout: document.querySelector(".shout")?.textContent, bank: document.querySelector(".bank")?.textContent }));
  if (process.env.TRACE && p.seen !== s.head + s.btns) { p.seen = s.head + s.btns; console.log(((Date.now() - t0) / 1000).toFixed(1), p.n, s.head, "|", s.btns.join(",")); }
  const click = (t) => p.locator(".moves .btn", { hasText: t }).first().click({ timeout: 1500 }).then(() => { p.moves[t] = (p.moves[t] ?? 0) + 1; }, () => {});
  if (s.shout) p.rounds.add(s.shout + s.bank);
  // One player takes the dealer's place for a while: they only ever get the one button.
  if (s.head === "You are the dealer") {
    if (p.moves.Deal >= 4 && s.btns.includes("Stop dealing")) { await click("Stop dealing"); await click("Sure?"); p.stopped = true; }
    else if (s.btns.some((x) => /^(Deal the cards|Turn the card|Draw a card)$/.test(x))) {
      if (s.btns.includes("Deal the cards")) await p.waitForTimeout(4000); // time for the others to bet
      await p.locator(".moves .solid").click({ timeout: 1500 }).then(() => { p.moves.Deal = (p.moves.Deal ?? 0) + 1; }, () => {});
    }
    return;
  }
  if (p.wantsDeal && !p.moves.Deal && /^(Place your bet|Bet up to)/.test(s.head) && await p.locator(".take").isVisible()) { await p.locator(".take").click(); await p.locator(".menu .solid").click(); return; }
  if (/^(Place your bet|Bet up to)/.test(s.head)) { if (s.btns.some((x) => x.startsWith("Bet "))) await click("Bet "); else if (s.btns.some((x) => x.startsWith("Same")) && Math.random() < 0.6) await click("Same"); else for (const n of [1, 0]) await p.locator(".chipbtn").nth(n).click({ timeout: 1000 }).catch(() => {}); }
  else if (s.btns.includes("Get 1,000 more")) await click("Get");
  else if (s.btns.includes("Hit")) { const n = total(s.now); if (s.btns.includes("Split")) await click("Split"); else if (s.btns.includes("Double") && n >= 9 && n <= 11) await click("Double"); else await click(n < 16 ? "Hit" : "Stand"); }
}
a.wantsDeal = true;
let refreshed = false;
while (Date.now() - t0 < secs * 1000) {
  await Promise.all([act(a), act(b)]); await a.waitForTimeout(220);
  if (!refreshed && Date.now() - t0 > secs * 450 && await b.locator(".bank").isVisible()) { refreshed = true; const bank = await b.textContent(".bank"); await b.reload(); await b.waitForSelector(".bank", { timeout: 20000 }); if (!/chips/.test(await b.textContent(".bank"))) bad.push("lost seat after refresh, had " + bank); }
}
if (!a.moves.Deal) bad.push("Nia never dealt"); else if (!a.stopped) bad.push("Nia never stopped dealing");
for (const p of [a, b]) { console.log(p.n, p.rounds.size, "rounds", JSON.stringify(p.moves)); if (p.rounds.size < 3) bad.push(p.n + " too few rounds"); bad.push(...new Set(p.logs)); }
await a.screenshot({ path: "test/shots/bj-live-end.png" });
console.log(bad.length ? "FAULTS " + bad.join(" | ") : "Everything works"); await k.done(); process.exit(bad.length ? 1 : 0);
