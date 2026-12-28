// Chips in motion, frame by frame, on fixed scenes: node test/bj-chips-film.mjs [scene] [width]
// A fourth word zooms in on part of the screen, as fractions: left,top,width,height (0.3,0.3,0.4,0.5).
// Every scene becomes one contact sheet in test/shots/bj-chips-<scene>-<width>.png, each frame stamped with its time.
import { setup, watch } from "./ui-kit.mjs";
const k = await setup(), only = process.argv[2] ?? "", wide = process.argv[3] ?? "", zoom = process.argv[4]?.split(",").map(Number);
const NAMES = ["Nia", "Riya", "Dev", "Ananya", "Kabir", "Tara"];
const H = (cards, bet = 100, o = {}) => ({ cards: cards.split(" ").map((c, i) => c + (o.d ?? i % 6)), bet, over: false, result: null, paid: 0, ...o });
const HANDS = [H("KS 6H", 260), H("9C 8D", 50, { over: true, d: 1 }), H("AS 5H", 200, { d: 2 }), H("7C 4D 9H", 100, { over: true, d: 3 }), H("QD QC", 300, { d: 4 }), H("2S 8S", 20, { d: 5 })];
const no = { hit: false, stand: false, double: false, split: false };
const room = (n, g) => ({ id: "fixture1", hostId: "p0", youId: "p0", seats: NAMES.slice(0, n).map((name, i) => ({ id: "p" + i, name, bot: false, online: true, photo: null })), chat: [], log: [],
  game: { phase: "play", round: 3, turn: null, deadline: null, dealer: ["9H5", null], can: no, players: NAMES.slice(0, n).map((_, i) => ({ id: "p" + i, spot: i, chips: 1200 + i * 135, refills: 0, bet: HANDS[i].bet, last: 50, hands: [structuredClone(HANDS[i])] })), ...g } });
const RES = ["win", "push", "lose", "win", "win", "lose"], PAID = [2, 1, 0, 2, 2, 0];
const pay = (r, mine) => { const o = structuredClone(r); Object.assign(o.game, { phase: "pay", dealer: ["9H5", "8H5"] }); o.game.players.forEach((p, i) => { p.hands = p.hands.map((h) => ({ ...h, result: RES[i], paid: h.bet * PAID[i] })); }); if (mine) o.game.players[0].hands = mine; return o; };
const bets = (n, list) => { const r = room(n, { phase: "bet", dealer: [], round: 4 }); r.game.players.forEach((p, i) => { p.hands = []; p.bet = list[i] ?? 0; }); return r; };
const withDealer = (r, chips) => { const o = structuredClone(r); o.seats.push({ id: "pd", name: "Zoya", bot: false, online: true, photo: null }); o.game.players.push({ id: "pd", spot: 5, chips, refills: 0, bet: 0, last: 0, hands: [] }); o.game.dealerId = "pd"; return o; };
const mineOnly = (h) => { const r = room(2); r.game.players[0].hands = [h]; return r; };
// A scene: states sent one after another, each with the times (ms after it) at which to take a frame. tap = chip buttons to press first.
const every = (from, to, step) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);
const SCENES = {
  bet: [{ room: bets(4, []), at: [] }, { tap: [2, 2, 1, 0, 0, 3], at: [120, 300, 900, 1500] }, { room: bets(4, [0, 150, 0, 620]), at: [150, 350, 600, 1100] }, { room: bets(4, [0, 150, 30, 0]), at: [200, 500, 900, 1300] }],
  pay: [{ room: room(6), at: [] }, { room: pay(room(6)), at: [...every(400, 2000, 200), 2600, ...every(4150, 5050, 150)] }],
  win: [{ room: room(1), at: [] }, { room: pay(room(1)), at: [...every(500, 1900, 140), 2400, ...every(4150, 5050, 180)] }],
  lose: [{ room: room(1), at: [] }, { room: pay(room(1), [H("KS 6H", 260, { result: "lose", paid: 0 })]), at: every(600, 2000, 140) }],
  bj: [{ room: mineOnly(H("AS KH", 260, { d: 2 })), at: [] }, { room: pay(mineOnly(H("AS KH", 260, { d: 2 })), [H("AS KH", 260, { result: "blackjack", paid: 650, d: 2 })]), win: "blackjack", at: [...every(500, 3000, 180), 3600, ...every(4150, 5050, 180)] }],
  bjsmall: [{ room: mineOnly(H("AS KH", 10, { d: 2 })), at: [] }, { room: pay(mineOnly(H("AS KH", 10, { d: 2 })), [H("AS KH", 10, { result: "blackjack", paid: 25, d: 2 })]), at: every(700, 3000, 330) }],
  big: [{ room: mineOnly(H("KS 9H", 99990)), at: [200] }, { room: pay(mineOnly(H("KS 9H", 99990)), [H("KS 9H", 99990, { result: "win", paid: 199980 })]), at: [...every(600, 2000, 280), 4300, 4600, 4900] }],
  split: [{ room: (() => { const r = room(3); r.game.players[0].hands = [H("8S 3H 9D", 100, { over: true }), H("8D KC", 100, { d: 4 })]; return r; })(), at: [300] }, { room: (() => { const r = pay(room(3)); r.game.players[0].hands = [H("8S 3H 9D", 100, { over: true, result: "win", paid: 200 }), H("8D KC", 100, { d: 4, result: "lose", paid: 0 })]; return r; })(), at: [...every(600, 2100, 300), 4400, 4800] }],
  dealer: [{ room: withDealer(room(4), 3260), at: [300] }, { room: withDealer(pay(room(4)), 3260 - 260 + 200 - 100), at: [...every(400, 2600, 220), 4400, 4900] }, { room: withDealer(bets(4, []), 3100), at: [600] }, { room: withDealer(bets(4, []), 84115), at: [700] }, { room: bets(4, []), at: [500] }],
};
const allWin = (r, dealer) => { const o = structuredClone(r); Object.assign(o.game, { phase: "pay", dealer }); o.game.players.forEach((p) => { p.hands = p.hands.map((h) => ({ ...h, result: "win", paid: h.bet * 2 })); }); return o; };
Object.assign(SCENES, {
  // The big moments: a blackjack dealt to you, the hole card, the dealer going over.
  deal: [{ room: bets(2, [260, 50]), at: [] }, { room: (() => { const r = room(2, { phase: "deal", dealer: ["9H5", null], round: 4 }); r.game.players[0].hands = [H("AS KH", 260, { d: 2 })]; return r; })(), at: every(700, 3300, 200) }],
  hole: [{ room: room(2), at: [] }, { room: room(2, { phase: "dealer", dealer: ["9H5", "7D5"] }), at: every(150, 1750, 200) }, { room: room(2, { phase: "dealer", dealer: ["9H5", "7D5", "3C5"] }), at: every(150, 1050, 150) }],
  bust: [{ room: room(4, { phase: "dealer", dealer: ["9H5", "7D5"] }), at: [] }, { room: room(4, { phase: "dealer", dealer: ["9H5", "7D5", "KC5"] }), at: every(300, 1050, 125) }, { room: allWin(room(4), ["9H5", "7D5", "KC5"]), at: every(300, 3000, 300) }],
});
const SIZES = [[1440, 900], [375, 812]];
const jobs = Object.entries(SCENES).filter(([n]) => n.startsWith(only)).flatMap(([name, steps]) => SIZES.filter(([w]) => String(w).includes(wide)).map((s) => [name, steps, s]));
for (const [name, steps, [width, height]] of jobs) {
  const phone = width < 1000, ctx = await k.browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, deviceScaleFactor: phone || zoom ? 2 : 1 });
  const clip = zoom && { x: zoom[0] * width, y: zoom[1] * height, width: zoom[2] * width, height: zoom[3] * height };
  const page = await ctx.newPage(), bad = watch(page), frames = []; let sock;
  await page.routeWebSocket(/\/ws/, (ws) => { sock = ws; ws.onMessage((m) => { if (JSON.parse(m).t !== "hello") return; ws.send(JSON.stringify({ t: "welcome", id: "p0", token: "tok", now: Date.now() })); ws.send(JSON.stringify({ t: "state", now: Date.now(), room: steps[0].room })); }); });
  await page.goto(k.base + "/b/fixture1");
  await page.waitForFunction(() => window.__scene, null, { timeout: 20000 });
  await page.waitForTimeout(1500);
  let n = 0;
  for (const step of steps) {
    const t0 = Date.now();
    if (step.room && n) sock.send(JSON.stringify({ t: "state", now: Date.now(), room: step.room }));
    if (step.win) setTimeout(() => page.evaluate((kind) => window.__scene.win?.(kind), step.win).catch(() => {}), 280);
    for (const i of step.tap ?? []) { await page.locator(".chipbtn").nth(i).click(); await page.waitForTimeout(140); }
    for (const at of step.at) {
      await page.waitForTimeout(Math.max(0, at - (Date.now() - t0)));
      const ms = Date.now() - t0;
      frames.push({ label: `${n}: ${ms} ms`, data: (await page.screenshot({ type: "jpeg", quality: 88, ...(clip && { clip }) })).toString("base64") });
    }
    n++;
  }
  const still = await page.evaluate(async () => { await new Promise((r) => setTimeout(r, 6000)); return window.__scene.idle(); });
  // The sheet: every frame side by side.
  const cols = phone ? Math.min(frames.length, 8) : Math.min(frames.length, 4), fw = phone ? 300 : 620;
  const sheet = await (await k.browser.newContext({ viewport: { width: cols * (fw + 8) + 8, height: 600 } })).newPage();
  await sheet.setContent(`<body style="margin:8px;background:#111;font:14px sans-serif;color:#fff;display:grid;grid-template-columns:repeat(${cols},${fw}px);gap:8px">${frames.map((f) => `<figure style="margin:0"><img width="${fw}" src="data:image/jpeg;base64,${f.data}"><figcaption>${f.label}</figcaption></figure>`).join("")}</body>`);
  await sheet.screenshot({ path: `test/shots/bj-chips-${name}-${width}${zoom ? "-zoom" : ""}.png`, fullPage: true });
  console.log(name, width, frames.length, "frames", still ? "at rest afterwards" : "STILL MOVING", [...new Set(bad)].join(" | ") || "clean");
  await sheet.context().close(); await ctx.close();
}
await k.done();
