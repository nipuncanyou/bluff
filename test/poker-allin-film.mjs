// The all-in moments as a strip of pictures: node test/poker-allin-film.mjs [toss|run|bust|raise|call|great|three] [width] [height]
import { readFileSync, writeFileSync } from "node:fs";
import { setup, watch } from "./ui-kit.mjs";
import { SCENES } from "./poker-look.mjs";
const [part = "toss", W = "1280", H = "800"] = process.argv.slice(2), k = await setup(), file = readFileSync("public/poker/index.html"), csp = (await fetch(k.base + "/blackjack")).headers.get("content-security-policy");
const room = (name, i = 0) => structuredClone(SCENES[name][0][i]), before = room("moved6"), push = room("moved6"), g = push.game, p = g.players[2];
g.actionSeq++; g.lastAct = { id: p.id, move: "raise", amount: p.chips, allIn: true }; Object.assign(p, { bet: p.chips, total: p.total + p.chips, chips: 0, state: "allin", last: "raise" }); g.toCall = p.bet;
const run0 = room("chance3"), run1 = structuredClone(run0); run0.game.board = run0.game.board.slice(0, 3); run0.game.street = "flop";
const river = structuredClone(run1); river.game.board = ["KD", "8C", "3S", "QH", "2D"]; river.game.street = "river";
const end = room("xbeat3", 1); Object.assign(end.game.players[0], { chips: 0, state: "allin" }); run1.game.players[1].chips = 0;
const bigger = (from, id, move, to) => { const r = structuredClone(from), q = r.game.players.find((x) => x.id === id), put = to - q.bet; r.game.actionSeq++; r.game.lastAct = { id, move, amount: put, allIn: false }; Object.assign(q, { bet: to, total: q.total + put, chips: q.chips - put, last: move }); r.game.toCall = Math.max(to, r.game.toCall); return r; };
const big1 = bigger(before, "p2", "raise", 600), big2 = bigger(big1, "p3", "call", 600);
const g0 = room("xbeatwin"), g1 = structuredClone(g0); g1.game.board.push("7D"); g1.game.street = "river"; const g2 = structuredClone(g1); Object.assign(g2.game, { phase: "pay", pots: [], results: [{ pot: 0, run: null, half: null, step: null, takes: false, amount: 1840, winners: [{ id: "p1", amount: 1840, name: "Flush, Ace high", best: ["AH", "QH", "10H", "8H", "3H"] }] }] }); g2.game.players[1].chips = 1840;
const w1 = room("bwon3"), w0 = structuredClone(w1); Object.assign(w0.game, { phase: "showdown", results: [], pots: [{ amount: 100, ids: ["p0", "p1", "p2"] }] });
w1.game.results = ((x) => [...x.map((r) => ({ ...r, amount: 0, takes: true, winners: r.winners.map((w) => ({ ...w, amount: 0 })) })), ...x.map((r) => ({ ...r, step: 2 }))])([["p0", 35, "Flush, Ace high"], ["p1", 35, "Straight, Queen high"], ["p2", 30, "Two pair, 9s and 8s"]].map(([id, amount, name], i) => ({ pot: 0, run: i, half: null, step: i, takes: false, amount, winners: [{ id, amount, name, best: [] }] })));
const m1 = structuredClone(g1), m2 = structuredClone(g2); m1.game.players[0].cards = m2.game.players[0].cards = ["9S", "9C"]; m1.game.board = m2.game.board = ["9H", "8H", "3H", "QH", "9D"]; m2.game.results[0].winners[0] = { id: "p0", amount: m2.game.results[0].amount, name: "Four of a kind, 9s", best: ["9S", "9C", "9H", "9D", "QH"] }; m1.game.players[1].cards = m2.game.players[1].cards = ["KS", "KD"]; m2.game.players[0].handName = "Four of a kind, 9s"; m2.game.players[1].handName = "Pair of Kings";
const b0 = room("mans3"), b1 = structuredClone(b0); Object.assign(b1.game, { phase: "showdown", turn: null, can: null }); for (const [i, q] of b1.game.players.entries()) Object.assign(q, { shown: true, cards: i ? q.cards : ["KS", "KH"], handName: i ? "Pair of 9s" : "Three of a kind, Kings" });
const open1 = structuredClone(run0), open0 = structuredClone(run0); Object.assign(open0.game, { faceUp: false }); for (const [i, q] of open0.game.players.entries()) { q.shown = false; if (i && q.cards) q.cards = q.cards.map(() => null); }
const tap = structuredClone(before); tap.game.actionSeq++; tap.game.lastAct = { id: "p3", move: "check", amount: 0, allIn: false }; tap.game.players[3].last = "check";
const champ1 = room("tourover"), champ0 = structuredClone(champ1); Object.assign(champ0.game, { phase: "pay" }); champ0.game.tour = { ...champ0.game.tour, on: true, over: null };
const states = { open: [open0, open1], tap: [before, tap], champ: [champ0, champ1], monster: [m1, m2], blind: [b0, b1], three: [w0, w1], raise: [before, big1], call: [big1, big2], great: [g1, g2], toss: [before, push], run: [run0, run1, river], bust: [run1, river, end] }[part], at = { open: [100, 400, 700, 1000, 1300, 1600, 1900, 2300], tap: [60, 160, 260, 360, 460, 560, 660, 900], champ: [400, 1000, 1500, 1900, 2300, 2800, 3300, 4200], monster: [900, 1900, 2500, 3000, 3600, 4300, 4900, 5600, 6400, 7400], blind: [200, 700, 1200, 1700, 2400, 3000], three: [600, 2000, 3500, 5500, 7000, 9000, 11500, 14000], raise: [300, 700, 1000, 1300, 1600, 2000, 2600, 3600], call: [300, 700, 1000, 1300, 1600, 2000, 2600, 3600], great: [300, 600, 900, 1200, 1500, 2000, 2600, 3600], toss: [900, 1500, 1900, 2300, 2700, 3000, 3300, 3900], run: [900, 2500, 3600, 4200, 5400, 6400, 7000, 8200], bust: [600, 2600, 3800, 4600, 5000, 5300, 5700, 6600] }[part];
const ctx = await k.browser.newContext({ viewport: { width: +W, height: +H } }), page = await ctx.newPage(), bad = watch(page);
await page.addInitScript(() => localStorage.setItem("bluff.poker.learned", "check,call"));
await page.route(/\/p\/fixture1$/, (r) => r.fulfill({ body: file, contentType: "text/html; charset=utf-8", headers: { "content-security-policy": csp } }));
let sock; const say = (r) => sock.send(JSON.stringify({ t: "state", now: Date.now(), room: r }));
await page.routeWebSocket(/\/ws/, (ws) => { sock = ws; ws.onMessage((m) => { if (JSON.parse(m).t !== "hello") return; ws.send(JSON.stringify({ t: "welcome", id: "p0", token: "tok", now: Date.now() })); say(states[0]); }); });
await page.goto(k.base + "/p/fixture1"); await page.waitForFunction(() => window.__scene?.idle?.(), null, { timeout: 60000 }); await page.waitForTimeout(600);
if (part === "bust") { say(states[1]); await page.waitForTimeout(400); await page.waitForFunction(() => window.__scene.idle(), null, { timeout: 30000 }); }
const t0 = Date.now(), shots = []; say(states[part === "bust" ? 2 : 1]);
let next = part === "run";
for (const [i, ms] of at.entries()) {
  if (next && ms > 3000) { next = false; say(states[2]); }
  await page.waitForTimeout(Math.max(0, ms - (Date.now() - t0)));
  const path = `test/shots/film-${part}-${W}-${i}.jpg`; await page.screenshot({ path, type: "jpeg", quality: 70 }); shots.push([path, Date.now() - t0]);
}
const sheet = await k.browser.newPage({ viewport: { width: 1600, height: 100 } });
await sheet.setContent(`<body style="margin:0;display:grid;grid-template-columns:repeat(4,1fr);gap:4px;font:14px sans-serif">${shots.map(([f, ms]) => `<div>${ms}<br><img style="width:100%" src="data:image/jpeg;base64,${readFileSync(f).toString("base64")}"></div>`).join("")}`);
await sheet.screenshot({ path: `test/shots/film-${part}-${W}.png`, fullPage: true });
console.log(part, W, bad.length ? "FAULTS " + [...new Set(bad)].join(" | ") : "clean"); process.exit(0);
