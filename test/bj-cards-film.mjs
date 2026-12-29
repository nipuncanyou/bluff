// Frame by frame: the deal, a hit, a split, a hand going over, the hole card, the sweep and a new shoe.
// The page's clock is stepped by hand, so every frame is exactly where the motion is at that moment.
// node test/bj-cards-film.mjs [laptop|phone|wide|small] [part,part]   ->  test/shots/cards/<size>-<part>.png (contact sheets)
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { setup, watch, SHOTS } from "./ui-kit.mjs";

const SIZES = { laptop: [1440, 900, 1], phone: [375, 812, 2], wide: [812, 375, 2], small: [320, 568, 2] };
const which = process.argv[2] ?? "laptop", only = process.argv[3] ?? "", [width, height, dpr] = SIZES[which];
const OUT = path.join(SHOTS, "cards"), RAW = path.join(OUT, "raw");
mkdirSync(RAW, { recursive: true });

const NAMES = ["Nia", "Riya", "Dev", "Ananya", "Kabir", "Tara"], N = Number(process.env.SEATS ?? 4);
const no = { hit: false, stand: false, double: false, split: false };
const hand = (cards, bet = 100, o = {}) => ({ cards, bet, over: false, result: null, paid: 0, ...o });
const room = (g) => ({ id: "fixture1", hostId: "p0", youId: "p0", seats: NAMES.slice(0, N).map((name, i) => ({ id: "p" + i, name, bot: false, online: true, photo: null })), chat: [], log: [],
  game: { phase: "bet", round: 1, turn: null, deadline: null, dealer: [], can: no, decks: 4, shuffled: false, shoe: { left: 150, total: 208 }, ...g } });
const players = (hands, bets) => NAMES.slice(0, N).map((_, i) => ({ id: "p" + i, spot: i, chips: 1200, refills: 0, bet: bets?.[i] ?? 0, last: 50, hands: hands?.[i] ?? [] }));

const BETS = [260, 50, 100, 300, 100, 20];
const first = [["KS0", "6H0"], ["8C1", "8D1"], ["9S2", "7H2"], ["QD3", "JC3"], ["5H0", "6C1"], ["2S2", "9D3"]];
const deal = () => players(first.map((c, i) => [hand(c, BETS[i])]), BETS);
const hit = () => { const p = deal(); p[0].hands[0].cards = ["KS0", "6H0", "4D1"]; return p; };
const split = () => { const p = hit(); if (p[1]) p[1].hands = [hand(["8C1", "3H2", "9D0"], 50, { over: true }), hand(["8D1", "KC0"], 50)]; return p; };
const bust = () => { const p = split(); if (p[2]) p[2].hands = [hand(["9S2", "7H2", "KD2"], 100, { over: true })]; return p; };
const paid = () => { const p = bust(); const r = ["win", "win", "bust", "lose", "win", "lose"]; p.forEach((x, i) => { x.hands = x.hands.map((h) => ({ ...h, over: true, result: r[i], paid: r[i] === "win" ? h.bet * 2 : 0 })); }); return p; };

// [part, state, frames, ms between frames, ms to let pass before the first frame]
const PARTS = [
  ["bet", room({ players: players(null, BETS) }), 1, 100, 900],
  ["deal", room({ phase: "deal", players: deal(), dealer: ["9H3", null], shoe: { left: 140, total: 208 } }), 24, 200, 0],
  ["deal-end", null, 6, 220, 0],
  ["hit", room({ phase: "play", turn: { id: "p0", h: 0 }, players: hit(), dealer: ["9H3", null], shoe: { left: 139, total: 208 } }), 12, 80, 0],
  ["split", room({ phase: "play", turn: { id: "p1", h: 1 }, players: split(), dealer: ["9H3", null], shoe: { left: 136, total: 208 } }), 12, 130, 0],
  ["bust", room({ phase: "play", turn: { id: "p3", h: 0 }, players: bust(), dealer: ["9H3", null], shoe: { left: 135, total: 208 } }), 24, 130, 0],
  ["hole", room({ phase: "dealer", players: bust(), dealer: ["9H3", "8S1"], shoe: { left: 135, total: 208 } }), 16, 165, 0],
  ["draw", room({ phase: "dealer", players: bust(), dealer: ["9H3", "8S1", "3C3"], shoe: { left: 134, total: 208 } }), 12, 140, 0],
  ["sweep", room({ phase: "pay", players: paid(), dealer: ["9H3", "8S1", "3C3"], shoe: { left: 134, total: 208 } }), 30, 105, 4900],
  ["shoe", room({ phase: "bet", round: 2, players: players(null, []), shuffled: true, shoe: { left: 208, total: 208 } }), 12, 100, 0],
  ["rest", null, 1, 100, 1500],
];
const picked = (name) => !only || only.split(",").some((x) => name === x || name.startsWith(x + "-"));

const k = await setup();
const ctx = await k.browser.newContext({ viewport: { width, height }, isMobile: width < 1000, hasTouch: width < 1000, deviceScaleFactor: dpr });
const page = await ctx.newPage(), bad = watch(page);
let sock;
await page.clock.install();
await page.routeWebSocket(/\/ws/, (ws) => { sock = ws; ws.onMessage((m) => { if (JSON.parse(m).t !== "hello") return; ws.send(JSON.stringify({ t: "welcome", id: "p0", token: "tok", now: Date.now() })); ws.send(JSON.stringify({ t: "state", now: Date.now(), room: PARTS[0][1] })); }); });
await page.goto(k.base + "/b/fixture1");
await page.waitForFunction(() => window.__scene, null, { timeout: 20000 });
await page.clock.pauseAt(new Date(Date.now() + 400));
const sheets = [];
for (const [name, state, frames, step, skip] of PARTS) {
  if (state && name !== "bet") { sock.send(JSON.stringify({ t: "state", now: Date.now(), room: state })); await page.waitForTimeout(60); }
  if (!picked(name)) { await page.clock.runFor(skip + frames * step); continue; }
  if (skip) await page.clock.runFor(skip);
  const shots = [];
  let at = skip;
  for (let i = 0; i < frames; i++) {
    await page.clock.runFor(step); at += step;
    const file = path.join(RAW, `${which}-${name}-${String(i).padStart(2, "0")}.png`);
    await page.screenshot({ path: file });
    shots.push([path.basename(file), at]);
  }
  if (picked(name)) for (let i = 0; i < shots.length; i += 12) sheets.push([name + (shots.length > 12 ? "-" + (i / 12 + 1) : ""), shots.slice(i, i + 12)]);
}
const idle = await page.evaluate(() => window.__scene.idle());
// Contact sheets: one picture per part, frames left to right, top to bottom.
const sheet = await (await k.browser.newContext({ viewport: { width: 1600, height: 900 } })).newPage();
for (const [name, shots] of sheets) {
  const cols = width > height ? 3 : 6, w = Math.floor(1600 / cols);
  const html = `<body style="margin:0;background:#111;font:14px sans-serif;color:#fff"><div style="display:grid;grid-template-columns:repeat(${cols},${w}px)">${shots.map(([f, t]) => `<div style="position:relative"><img src="raw/${f}" style="width:${w}px;display:block"><b style="position:absolute;left:4px;bottom:4px;background:#000;padding:1px 4px">${t} ms</b></div>`).join("")}</div></body>`;
  const file = path.join(OUT, `sheet-${which}-${name}.html`);
  writeFileSync(file, html);
  await sheet.goto("file://" + file);
  await sheet.waitForTimeout(200);
  await sheet.screenshot({ path: path.join(OUT, `${which}-${name}.png`), fullPage: true });
  rmSync(file);
}
console.log(which, sheets.map(([n, s]) => `${n}:${s.length}`).join(" "), idle ? "idle at the end" : "STILL MOVING", [...new Set(bad)].join(" | ") || "clean");
await k.done();
