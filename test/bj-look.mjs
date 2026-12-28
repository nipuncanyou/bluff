// Fixed scenes of the 3D table, seen on real screen sizes: node test/bj-look.mjs [filter]
import { setup, watch } from "./ui-kit.mjs";
const k = await setup(), only = process.argv[2] ?? "";
const NAMES = ["Nia", "Riya", "Dev", "Ananya", "Kabir", "Tara"];
const H = (cards, bet = 100, o = {}) => ({ cards: cards.split(" ").map((c, i) => c + (o.d ?? i % 6)), bet, over: false, result: null, paid: 0, ...o });
const HANDS = [H("KS 6H", 260), H("9C 8D", 50, { over: true, d: 1 }), H("AS 5H", 200, { d: 2 }), H("7C 4D 9H", 100, { over: true, d: 3 }), H("QD QC", 300, { d: 4 }), H("2S 8S", 20, { d: 5 })];
const room = (n, g) => ({ id: "fixture1", hostId: "p0", youId: "p0", seats: NAMES.slice(0, n).map((name, i) => ({ id: "p" + i, name, bot: false, online: true, photo: null })), chat: [], log: [],
  game: { phase: "play", round: 3, turn: { id: "p0", h: 0 }, deadline: Date.now() + 20000, dealer: ["9H5", null], can: { hit: true, stand: true, double: true, split: false }, players: NAMES.slice(0, n).map((_, i) => ({ id: "p" + i, spot: i, chips: 1200 + i * 135, refills: 0, bet: HANDS[i].bet, last: 50, hands: [HANDS[i]] })), ...g } });
const no = { hit: false, stand: false, double: false, split: false };
const bet = (n) => { const r = room(n, { phase: "bet", dealer: [], turn: null, can: no, deadline: null }); r.game.players.forEach((p, i) => { p.hands = []; p.bet = i % 2 ? 50 * i : 0; }); return r; };
const pay = (n, mine) => { const r = room(n, { phase: "pay", turn: null, can: no, deadline: null, dealer: ["9H5", "8S5"] }); r.game.players.forEach((p, i) => { p.hands = p.hands.map((h) => ({ ...h, result: ["win", "push", "lose", "win", "win", "lose"][i], paid: [h.bet * 2, h.bet, 0, h.bet * 2, h.bet * 2, 0][i] })); }); if (mine) r.game.players[0].hands = [mine]; return r; };
const split = (n) => { const r = room(n); r.game.players[0].hands = [H("8S 3H 9D", 100, { over: true }), H("8D KC", 100, { d: 4 })]; r.game.turn.h = 1; return r; };
const SCENES = {
  play6: [room(6)], play1: [room(1)], split3: [split(3)], bet4: [bet(4)],
  win6: [room(6), pay(6)], bj2: [room(2, { dealer: ["9H5", null] }), pay(2, H("AS KH", 260, { result: "blackjack", paid: 650, d: 2 }))],
};
const SIZES = [[375, 812], [1440, 900], [812, 375], [320, 568]];
const jobs = Object.entries(SCENES).flatMap(([name, steps]) => SIZES.map((s) => [name, steps, s])).filter(([n, , s]) => `${n}-${s[0]}`.includes(only));
async function one([name, steps, [width, height]]) {
  const page = await (await k.browser.newContext({ viewport: { width, height }, isMobile: width < 1000, hasTouch: width < 1000, deviceScaleFactor: width < 1000 ? 2 : 1 })).newPage();
  const bad = watch(page); let sock;
  await page.routeWebSocket(/\/ws/, (ws) => { sock = ws; ws.onMessage((m) => { if (JSON.parse(m).t !== "hello") return; ws.send(JSON.stringify({ t: "welcome", id: "p0", token: "tok", now: Date.now() })); ws.send(JSON.stringify({ t: "state", now: Date.now(), room: steps[0] })); }); });
  await page.goto(k.base + "/b/fixture1");
  await page.waitForFunction(() => window.__scene, null, { timeout: 20000 });
  await page.waitForTimeout(900);
  for (const r of steps.slice(1)) { sock.send(JSON.stringify({ t: "state", now: Date.now(), room: r })); await page.waitForTimeout(1900); }
  await page.screenshot({ path: `test/shots/bj-${name}-${width}.png` });
  const faults = await page.evaluate(() => {
    const out = [], boxes = [...document.querySelectorAll(".pill,.tag")].map((e) => [e.textContent, e.getBoundingClientRect()]), dock = document.querySelector(".dock").getBoundingClientRect();
    const hit = (a, b) => a.left < b.right - 2 && b.left < a.right - 2 && a.top < b.bottom - 2 && b.top < a.bottom - 2;
    boxes.forEach(([n, a], i) => { boxes.slice(i + 1).forEach(([m, b]) => { if (hit(a, b)) out.push(`${n} x ${m}`); }); if (hit(a, dock)) out.push(n + " x dock"); if (a.left < 0 || a.right > innerWidth) out.push(n + " off"); });
    for (const e of document.querySelectorAll(".btn,.head strong,.shout")) if (e.scrollWidth > e.clientWidth + 1) out.push("cut " + e.textContent);
    return out;
  });
  console.log(name, width, [...faults, ...new Set(bad)].join(" | ") || "clean");
  await page.context().close();
}
const lanes = Array.from({ length: 3 }, async () => { while (jobs.length) await one(jobs.shift()).catch((e) => console.log("FAILED", e.message.split("\n")[0])); });
await Promise.all(lanes); await k.done();
