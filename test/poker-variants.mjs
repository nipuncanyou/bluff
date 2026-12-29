// The Poker variations at the table: Omaha, two boards, bomb pots and side payments, played by the real engine.
//   node test/poker-variants.mjs still [size] [seats]        a sheet for every size: bets, everybody all in, two boards, paid
//   node test/poker-variants.mjs film [size] [part,part]     film strips. Parts: deal fold open twice pay seven seven8 seven5 nit bomb
//   SEATS=8 for another number of players, GAME=holdem for two cards each, FLAT=1 for the plain view
// Pictures: test/shots/poker-variants/
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setup, watch, SHOTS } from "./ui-kit.mjs";
import * as P from "../src/poker.js";

const SIZES = { laptop: [1440, 900, 1, 48, 174], phone: [375, 812, 2, 72, 176], small: [320, 568, 2, 62, 148], wide: [812, 375, 2, 48, 4, 536], tablet: [768, 1024, 1, 48, 174] };
const OUT = path.join(SHOTS, "poker-variants"), RAW = path.join(OUT, "raw");
mkdirSync(RAW, { recursive: true });
const NAMES = ["Nia", "Riya", "Dev", "Ananya", "Kabir", "Maximilian O", "Zoya", "Tara"], GAME = process.env.GAME ?? "omaha", FLAT = !!process.env.FLAT;
const DECK = [..."SHDC"].flatMap((s) => ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"].map((r) => r + s));
const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/poker/style.css"><style>
body{margin:0;background:#0a0807;overflow:hidden;font:600 12px "Archivo Variable"}canvas{display:block;position:fixed;left:0;top:0}
b.l{position:fixed;left:0;top:0;color:#f4f1e8;font-weight:600;white-space:nowrap;text-align:center;line-height:1.2;z-index:3}
b.tag2{background:#0a0807;box-sizing:border-box;padding:6px 4px;overflow:hidden}b.out{background:#0a080788;color:#f4f1e888}b.sum{font-size:16px}b.l i{font-style:normal;opacity:.75;display:block}#dock{position:fixed;left:0;right:0;bottom:0;background:#14110f}</style><canvas></canvas><div id="flat"></div><div id="dock"></div><div id="l"></div>`;

async function table(k, name) {
  const [w, h, dpr, top, bottom, cw] = SIZES[name];
  const page = await (await k.browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: w < 1000, hasTouch: w < 1000 })).newPage(), bad = watch(page);
  await page.route("**/film", (r) => r.fulfill({ contentType: "text/html", body: PAGE }));
  await page.clock.install();
  await page.goto(k.base + "/film");
  await page.evaluate(async ([w, h, top, bottom, names, flat]) => {
    const root = document.querySelector("#l"), S = window.S = {}, hooks = { sound: () => {}, onFrame: () => window.place?.(), onChange: () => {} };
    document.querySelector("#dock").style.height = bottom + "px";
    if (!flat) document.querySelector("#flat").remove();
    const scene = window.scene = flat ? (await import("/poker/flat.js")).createFlat(document.querySelector("#flat"), hooks) : await (await import("/poker/scene.js")).createScene(document.querySelector("canvas"), hooks);
    if (flat) { const { h, patch } = await import("/vdom.js"), pips = (await (await fetch("/poker")).text()).match(/<svg[\s\S]*?<\/svg>/)?.[0]; if (pips) document.body.insertAdjacentHTML("beforeend", pips); void h; void patch; }
    scene.resize(w, h, top, bottom);
    window.place = () => {
      const v = S.view; if (!v) return;
      const rows = [], say = (n) => n.toLocaleString("en-IN");
      for (const p of v.players) { const at = scene.where(p.id); if (at) rows.push(["l tag2" + (p.state === "folded" ? " out" : ""), at, `${names[+p.id.slice(1)]}<i>${p.state === "allin" ? "All in" : p.state === "folded" ? "Fold" : say(p.chips)}</i>`, at.w ?? 110, at.h ?? 38]); if (p.bet) rows.push(["l", scene.whereBet(p.id), say(p.bet)]); }
      if (v.pots.length) rows.push(["l sum", scene.whereTotal?.() ?? (scene.flat ? scene.wherePot(0) : null), say(v.pots.reduce((n, p) => n + p.amount, 0))]);
      while (root.children.length < rows.length) root.append(document.createElement("b"));
      [...root.children].forEach((el, i) => { const r = rows[i]; el.hidden = !r?.[1]; if (el.hidden) return; el.className = r[0]; el.style.width = r[3] ? r[3] + "px" : ""; el.style.height = r[4] ? r[4] + "px" : ""; if (el.innerHTML !== r[2]) el.innerHTML = r[2]; const a = el.offsetWidth, x = Math.max(a / 2 + 2, Math.min(w - a / 2 - 2, r[1].x)); el.style.transform = `translate(${x - a / 2}px,${r[1].y - el.offsetHeight / 2}px)`; });
    };
    window.show = (v, you) => { S.view = v; scene.sync(v, you); window.place(); };
  }, [cw ?? w, h, top, bottom, NAMES, FLAT]);
  await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 6000);
  return { page, bad, w, h, name, run: (ms) => page.clock.runFor(Math.round(ms)), show: (v, you = "p0") => page.evaluate(([v, you]) => window.show(v, you), [v, you]), close: () => page.context().close() };
}
/** hands: {seat: cards}; the button starts at 0. `from` is the number of the hand, so that a bomb pot can be asked for. */
function game(n, { settings = {}, chips = [], hands = {}, board = [], board2 = [] } = {}) {
  const t = P.createTable({ settings: { smallBlind: 5, turnTime: 0, minBuy: 100, maxBuy: 10000, game: GAME, ...settings } }), H = t.settings.game === "omaha" ? 4 : 2;
  for (let i = 0; i < n; i++) P.addPlayer(t, "p" + i, i, chips[i] ?? 1000);
  let now = 1e6;
  const deck = () => {
    const b0 = t.button ? (t.button.spot + 1) % n : 0, order = Array.from({ length: n }, (_, i) => (b0 + 1 + i) % n), used = new Set([...board, ...board2].filter(Boolean)), free = DECK.filter((c) => !used.has(c) && !Object.entries(hands).some(([i, h]) => i < n && h.includes(c))).map((c, i) => [i * 37 % 53, c]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    const cards = Array.from({ length: H }, (_, k) => order.map((i) => hands[i]?.[k] ?? free.pop())).flat(), at = [1, 2, 3, 5, 7];
    const rest = Array(52 - cards.length).fill(null); at.forEach((p, i) => { rest[p] = board[i] ?? null; if (board2[i]) rest[p + 8] = board2[i]; });
    return { cards: [...cards, ...rest.map((c) => c ?? free.pop())], proof: null };
  };
  const ctx = () => ({ now, deck });
  return {
    t, view: () => P.viewFor(t, "p0"), due: () => Math.max(0, (P.nextDeadline(t) ?? now) - now),
    tick() { now = Math.max(now, P.nextDeadline(t)); P.tick(t, ctx()); },
    act(move, to) { const r = P.act(t, t.turn.id, { move, to }, ctx()); if (!r.ok) throw new Error(`${t.turn?.id} ${move} ${to}: ${r.error}`); },
  };
}
const OMAHA = { 0: ["AS", "KS", "QH", "JH"], 1: ["AH", "AD", "7C", "6C"], 2: ["KD", "KC", "9H", "8H"], 3: ["10S", "9S", "5D", "4D"], 4: ["QD", "QC", "3H", "3C"], 5: ["JD", "JC", "6D", "6H"], 6: ["AC", "2C", "4C", "5C"], 7: ["10D", "10C", "7S", "7H"] };
const TWO = Object.fromEntries(Object.entries(OMAHA).map(([i, c]) => [i, c.slice(0, 2)])), handsOf = () => (GAME === "omaha" ? OMAHA : TWO);

async function contact(k, file, shots, cols, w) {
  const sheet = await (await k.browser.newContext({ viewport: { width: cols * w, height: 300 } })).newPage(), html = path.join(OUT, `x-${file}.html`);
  writeFileSync(html, `<body style="margin:0;background:#222;font:13px sans-serif;color:#fff"><div style="display:grid;grid-template-columns:repeat(${cols},${w}px)">${shots.map(([f, t]) => `<div style="position:relative;padding:1px"><img src="raw/${f}" style="width:${w - 2}px;display:block"><b style="position:absolute;left:3px;bottom:3px;background:#000;padding:1px 4px">${t}</b></div>`).join("")}</div>`);
  await sheet.goto("file://" + html); await sheet.waitForTimeout(150);
  await sheet.screenshot({ path: path.join(OUT, `${file}.png`), fullPage: true });
  rmSync(html); await sheet.context().close();
}
const tag = (FLAT ? "flat-" : "") + (GAME === "omaha" ? "" : "holdem-");
async function snap(T, shots, file, label) { const f = `${tag}${T.name}-${file}.jpg`; await T.page.screenshot({ path: path.join(RAW, f), type: "jpeg", quality: 88 }); shots.push([f, label]); }

/** Every size and number of players, at rest. */
async function still(k, only, seats) {
  for (const name of Object.keys(SIZES)) {
    if (only && only !== "all" && name !== only) continue;
    const T = await table(k, name), shots = [];
    for (const n of seats ? [Number(seats)] : [2, 3, 6, 8]) {
      const G = game(n, { settings: { twice: true }, hands: handsOf(), chips: Array(n).fill(1000), board: ["KH", "8S", "2D", "QS", "3S"], board2: [null, null, null, "9D", "2H"] }), look = async (what) => { await T.show(G.view()); await T.run(16000); await snap(T, shots, `${n}-${what}`, `${n} ${what}`); };
      while (G.t.phase !== "bet") { await T.show(G.view()); G.tick(); }
      G.act("raise", 80); while (G.t.phase === "bet" && G.t.turn.id !== "p0") G.act("call");
      await look("bets");
      while (G.t.phase === "bet") G.act("call");
      while (G.t.phase !== "bet") { await T.show(G.view()); await T.run(5000); G.tick(); }
      G.act("raise", 920); while (G.t.phase === "bet") G.act("call");
      while (G.t.phase === "street" && !(G.t.board === 4 && G.t.step === "gather")) { await T.show(G.view()); await T.run(5000); G.tick(); }
      await look("turn");
      while (G.t.phase !== "pay") { G.tick(); await T.show(G.view()); await T.run(5000); }
      await look("paid");
    }
    await contact(k, `${tag}still-${name}${seats ? "-" + seats : ""}`, shots, T.w > 1000 ? 3 : T.w > 800 ? 3 : 6, T.w > 1000 ? 620 : T.w > 800 ? 560 : 300);
    console.log("still", tag, name, [...new Set(T.bad)].join(" | ") || "clean"); await T.close();
  }
}

const F = ["fold"], C = ["call"], X = ["check"], N = Number(process.env.SEATS ?? 6), folds = (n) => Array(n).fill(F);
/** name: what is played, and when the strip begins: at a phase, the n-th time it comes. */
const STORIES = {
  deal: { n: N, shoot: [["deal", 24, 330]], moves: [] },
  fold: { n: N, moves: [["raise", 60], F, F], shoot: [["fold", 8, 160]] },
  open: { n: 4, settings: { twice: true }, moves: [F, ["raise", 1000], C, F], shoot: [["open", 12, 280]] },
  twice0: { n: 3, settings: { twice: true }, moves: [["raise", 1000], C, F], shoot: [["cards3", 18, 270], ["cards4", 12, 290], ["cards5", 18, 240]] },
  twice: { n: 4, settings: { twice: true }, moves: [F, ["raise", 60], C, F, ["raise", 940], C], shoot: [["open", 12, 280], ["cards4", 12, 290], ["cards5", 18, 240]] },
  pay: { n: 4, settings: { twice: true }, moves: [F, ["raise", 60], C, F, ["raise", 940], C], shoot: [["pay", 36, 290]] },
  side: { n: 4, chips: [1000, 300, 640, 1000], settings: { twice: true }, moves: [F, ["raise", 1000], C, C], shoot: [["pay", 48, 310]] },
  // six seats, four hands up, two pots: whoever sits low on the right is paid
  low: { n: 6, chips: [1000, 300, 640, 1000, 640, 1000], settings: { twice: true }, hands: { ...OMAHA, 5: ["8H", "8D", "2H", "2C"], 2: ["KD", "KC", "9H", "10H"] }, moves: [F, F, ["raise", 1000], C, F, C], shoot: [["pay", 48, 300]] },
  seven: { n: N, game: "holdem", settings: { seven: 5 }, hands: { 0: ["7S", "2H"] }, moves: [...folds(Math.max(0, N - 3)), ["raise", 60], ...folds(2)], shoot: [["pay", 48, 190]] },
  seven5: { n: N, game: "holdem", settings: { seven: 5 }, hands: { 0: ["7S", "2H"], 2: ["KD", "QC"] }, board: ["7H", "2D", "9S", "4C", "JH"], moves: [...folds(Math.max(0, N - 3)), ["raise", 60], F, C, X, X, X, X, X, X], shoot: [["pay", 48, 240]] },
  nit: { n: N, game: "holdem", settings: { nit: 1 }, nit: true, moves: [...folds(Math.max(0, N - 3)), ["raise", 60], ...folds(2)], shoot: [["pay", 48, 190]] },
  bomb: { n: N, settings: { bomb: 3 }, bomb: true, moves: [], shoot: [["deal", 24, 330], ["open", 12, 160], ["cards3", 18, 190]] },
};
async function film(k, name, only) {
  const T = await table(k, name);
  for (const [part, s] of Object.entries(STORIES)) {
    if (only && !only.split(",").includes(part)) continue;
    const G = game(s.n, { settings: { ...(s.game && { game: s.game }), ...s.settings }, chips: s.chips, hands: s.hands ?? handsOf(), board: s.board ?? ["KH", "8S", "2D", "QS", "3S"], board2: s.hands ? [] : [null, null, null, "9D", "2H"] }), moves = [...s.moves], left = [...s.shoot];
    await T.show(G.view()); await T.run(100); // the empty table first: the first view of all is only put down
    G.tick();
    if (s.bomb) while (G.t.hand < 3) { if (G.t.phase === "bet") G.act("fold"); else G.tick(); if (G.t.hand === 2 && G.t.phase === "pay") await T.show(G.view()); }
    else G.tick();
    if (s.nit) Object.assign(G.t.nit.wins, Object.fromEntries(G.t.players.map((p) => [p.id, +(p.id !== "p0" && p.id !== "p3")]))); // one pot won decides it: p3 is the nit
    let done = 0;
    const shoot = async (what, frames, step) => { const shots = []; for (let i = 0; i < frames; i++) { await T.run(step); await snap(T, shots, `${part}-${what}-${i}`, (i + 1) * step + " ms"); } done = frames * step; const wide = T.w > 700, per = wide ? 12 : 12; for (let i = 0; i < shots.length; i += per) await contact(k, `${tag}${name}-${part}${s.n === N && process.env.SEATS ? N : ""}-${what}${shots.length > per ? "-" + (i / per + 1) : ""}`, shots.slice(i, i + per), wide ? 3 : 6, wide ? 560 : 280); };
    for (let i = 0; i < 90 && left.length; i++) {
      const v = G.view(); await T.show(v); done = 0;
      const now = [v.phase, v.phase === "street" && G.t.step === "cards" ? "cards" + v.board.length : "", v.phase === "street" && G.t.step === "gather" && (G.t.faceUp || v.bomb) && (!v.board.length || G.t.lastAct) && v.players.length && !G.opened ? "open" : "", v.players.some((p) => p.state === "folded") && v.phase === "bet" ? "fold" : ""];
      if (left[0] && now.includes(left[0][0])) { if (left[0][0] === "open") G.opened = true; await shoot(...left.shift()); }
      if (v.phase === "pay") break;
      if (v.phase === "bet") { if (done < 1900) await T.run(1900 - done); G.act(...(moves.shift() ?? X)); } else { const ms = G.due(); if (done < ms) await T.run(ms - done); G.tick(); }
    }
    await T.run(9000);
    if (!(await T.page.evaluate(() => window.scene.idle()))) console.log("STILL MOVING after", part);
  }
  console.log("film", tag, name, [...new Set(T.bad)].join(" | ") || "clean"); await T.close();
}

const [mode = "still", a, b] = process.argv.slice(2), k = await setup();
try { await (mode === "film" ? film(k, a ?? "phone", b) : still(k, a, b)); } finally { await k.done(); }
