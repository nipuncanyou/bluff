// A line that stalls and then delivers a whole hand at once: the table must show the end of it, not a pile-up.
// Also a dealer who draws while the hole card is still being turned.   node test/bj-stall.mjs
import path from "node:path";
import { SHOTS, setup, watch } from "./ui-kit.mjs";
const k = await setup(), no = { hit: false, stand: false, double: false, split: false, deal: null, dealer: false, rebuy: false };
const NAMES = ["Nia", "Riya", "Dev"], CARDS = [["10S0", "9H0"], ["6C0", "5D0"], ["KD0", "7S0"]];
const table = (phase, dealer, cards = CARDS, paid = null) => ({ id: "fixture1", hostId: "p0", youId: "p0", chat: [], log: [], seats: NAMES.map((name, i) => ({ id: "p" + i, name, bot: false, online: true, photo: null })),
  game: { phase, round: 2, turn: null, deadline: null, dealer, can: no, shuffled: false, voided: false, dealerId: null, coverLeft: null, decks: 4, shoe: { left: 200 - dealer.length, total: 208 }, fair: { seal: "a".repeat(64), shoeNo: 1, last: null },
    settings: { decks: 4, minBuy: 500, maxBuy: 5000, minBet: 10, maxBet: 1000, rebuy: true, turnTime: 25, playerDealer: true },
    players: NAMES.map((_, i) => ({ id: "p" + i, spot: i, chips: 1000, refills: 0, bought: 1000, out: 0, gone: false, bet: 100, last: 100, hands: cards ? [{ cards: cards[i], bet: 100, over: true, result: paid?.[i] ? "win" : paid ? "lose" : null, paid: paid?.[i] ?? 0 }] : [] })) } });
const HAND = (d) => [table("deal", [d[0], null]), table("wait", [d[0], null]), table("dealer", d.slice(0, 2)), ...d.slice(2).map((_, i) => table("dealer", d.slice(0, i + 3))), table("pay", d, CARDS, [200, 0, 0])];
let bad = 0;
const fault = (...a) => { bad++; console.log("  FAULT", ...a); };
async function run(name, [width, height], play, total) {
  const page = await (await k.browser.newContext({ viewport: { width, height }, isMobile: width < 1000, hasTouch: width < 1000 })).newPage(), errs = watch(page);
  let sock; const send = (r) => sock.send(JSON.stringify({ t: "state", now: Date.now(), room: r }));
  await page.routeWebSocket(/\/ws/, (ws) => { sock = ws; ws.onMessage((m) => { if (JSON.parse(m).t !== "hello") return; ws.send(JSON.stringify({ t: "welcome", id: "p0", token: "tok", now: Date.now() })); send(table("bet", [], null)); }); });
  await page.goto(k.base + "/b/fixture1");
  await page.waitForFunction(() => window.__scene?.idle(), null, { timeout: 30000 });
  // From the first word of a result on, every card it is about lies open, at its place, and is counted.
  await page.evaluate(() => { window.__early = []; const look = () => { if (document.querySelector(".r-win")) window.__label = document.querySelector(".pill.dealer")?.textContent ?? window.__label; if (document.querySelector(".r-win, .r-lose")) for (const c of window.__scene.state().cards) if (Math.hypot(c.x - c.to.x, c.z - c.to.z) > 0.05 || !window.__scene.landed(c.k)) window.__early.push(c.k); if (!window.__off) requestAnimationFrame(look); }; look(); });
  await play(send, page);
  await page.waitForFunction(() => document.querySelector(".r-win"), null, { timeout: 15000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(SHOTS, `bj-stall-${name}-${width}.png`) });
  const { early, label } = await page.evaluate(() => { window.__off = true; return { early: [...new Set(window.__early)], label: window.__label ?? "none" }; });
  if (!label.endsWith(String(total))) fault(name, width, `dealer reads "${label}", not ${total}`);
  if (early.length) fault(name, width, "results before these cards lay down:", early.join(" "));
  if (errs.length) fault(name, width, [...new Set(errs)].join(" | "));
  console.log("done", name, width, label);
  await page.context().close();
}
const wait = (page, ms) => page.waitForTimeout(ms), all = [];
for (const size of [[1280, 800], [375, 812]]) for (const [name, d, total] of [["three", ["8H1", "7C1", "4D1"], 19], ["ace", ["7H1", "9C1", "AD1"], 17], ["five", ["2H1", "3C1", "4D1", "5S1", "6S1"], 20]]) {
  all.push(() => run(name, size, async (send) => { for (const r of HAND(d)) send(r); }, total));
}
// The same, dripping in: every gap is a little longer than what counts as "at once".
for (const gap of [40, 120, 240]) all.push(() => run("drip" + gap, [1280, 800], async (send, page) => { for (const r of HAND(["8H1", "7C1", "4D1"])) { send(r); await wait(page, gap); } }, 19));
all.push(() => run("hasty", [1280, 800], async (send, page) => { const [a, , c, d, e] = HAND(["KH1", "4C1", "JD1"]); send(a); await wait(page, 3500); send(c); await wait(page, 500); send(d); await wait(page, 2500); send(e); }, "24"));
await Promise.all([0, 1].map(async () => { while (all.length) await all.shift()().catch((e) => fault(e.message.split("\n")[0])); }));
await k.done();
console.log(bad ? `${bad} FAULTS` : "Everything works.");
process.exit(bad ? 1 : 0);
