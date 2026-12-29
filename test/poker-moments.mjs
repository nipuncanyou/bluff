// The big moments at the Poker table, filmed frame by frame: all in, the last card, the pot going to its winner.
//   node test/poker-moments.mjs film [laptop|phone] [part,part]    contact sheets in test/shots/poker-moments/
// Parts: flop allin-them allin-me call river quiet win win-top split side unseen
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setup, watch, SHOTS } from "./ui-kit.mjs";
import * as P from "../src/poker.js";

const SIZES = { laptop: [1280, 800, 1, 48, 174], phone: [375, 812, 2, 72, 176] };
const TAGNAME = process.env.TAG ? process.env.TAG + "-" : "", OUT = path.join(SHOTS, "poker-moments"), RAW = path.join(OUT, "raw");
mkdirSync(RAW, { recursive: true });
const CLIP = process.env.CLIP?.split(",").map(Number); // a part of the picture to look at closely: left, top, width, height, each 0 to 1
const NAMES = ["Nia", "Riya", "Dev", "Ananya", "Kabir", "Maximilian O", "Zoya", "Tara"];
const DECK = [..."SHDC"].flatMap((s) => ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"].map((r) => r + s));
const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
@font-face{font-family:"Archivo Variable";src:url(/fonts/archivo-latin-standard-normal.woff2);font-weight:100 900;font-stretch:62% 125%}
body{margin:0;background:#0a0807;overflow:hidden;font:600 12px "Archivo Variable"}canvas{display:block;position:fixed;left:0;top:0}
b{position:fixed;left:0;top:0;color:#f4f1e8;font-weight:600;white-space:nowrap;text-align:center;line-height:1.2}
b.tag{background:#0a0807;box-sizing:border-box;padding:6px 4px;overflow:hidden}b.out{background:#0a080788;color:#f4f1e888}b.sum{font-size:16px}i{font-style:normal;opacity:.75;display:block}#dock{position:fixed;left:0;right:0;bottom:0;background:#14110f}</style><canvas></canvas><div id="dock"></div><div id="l"></div>`;

async function table(k, name) {
  const [w, h, dpr, top, bottom] = SIZES[name];
  const ctx = await k.browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: w < 1000, hasTouch: w < 1000 });
  const page = await ctx.newPage(), bad = watch(page);
  await page.route("**/film", (r) => r.fulfill({ contentType: "text/html", body: PAGE }));
  await page.clock.install();
  await page.goto(k.base + "/film");
  await page.evaluate(async ([w, h, top, bottom, names]) => {
    const { createScene } = await import("/poker/scene.js");
    const root = document.querySelector("#l"), S = window.S = {};
    document.querySelector("#dock").style.height = bottom + "px";
    const scene = window.scene = await createScene(document.querySelector("canvas"), { onFrame: () => window.place?.() });
    scene.resize(w, h, top, bottom);
    window.place = () => {
      const v = S.view; if (!v) return;
      const rows = [], say = (n) => n.toLocaleString("en-IN");
      for (const p of v.players) { const at = scene.where(p.id); if (at) rows.push(["tag" + (p.state === "folded" ? " out" : ""), at, `${names[+p.id.slice(1)]}<i>${p.state === "allin" ? "All in" : p.state === "folded" ? "Fold" : say(p.chips)}</i>`, at.w, at.h]); if (p.bet) rows.push(["", scene.whereBet(p.id), say(p.bet)]); }
      if (v.pots.length) rows.push(["sum", scene.whereTotal(), say(v.pots.reduce((n, p) => n + p.amount, 0))]);
      while (root.children.length < rows.length) root.append(document.createElement("b"));
      [...root.children].forEach((el, i) => { const r = rows[i]; el.hidden = !r?.[1]; if (el.hidden) return; el.className = r[0]; el.style.width = r[3] ? r[3] + "px" : ""; el.style.height = r[4] ? r[4] + "px" : ""; if (el.innerHTML !== r[2]) el.innerHTML = r[2]; const a = el.offsetWidth, x = Math.max(a / 2 + 2, Math.min(w - a / 2 - 2, r[1].x)); el.style.transform = `translate(${x - a / 2}px,${r[1].y - el.offsetHeight / 2}px)`; });
    };
    window.show = (v, you) => { S.view = v; scene.sync(v, you); window.place(); };
  }, [w, h, top, bottom, NAMES]);
  await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 6000);
  return { page, bad, w, h, run: (ms) => page.clock.runFor(ms), show: (v, you = "p0") => page.evaluate(([v, you]) => window.show(v, you), [v, you]), close: () => ctx.close() };
}
function game(n, chips, hands, board) {
  const t = P.createTable({ settings: { smallBlind: 5, turnTime: 0, minBuy: 100, maxBuy: 10000 } });
  for (let i = 0; i < n; i++) P.addPlayer(t, "p" + i, i, chips[i] ?? 1000);
  const order = Array.from({ length: n }, (_, i) => (1 + i) % n), used = new Set([...Object.values(hands).flat(), ...board]), free = DECK.filter((c) => !used.has(c)).reverse();
  const first = [0, 1].flatMap((k) => order.map((i) => hands[i]?.[k] ?? free.pop())), b = () => free.pop();
  const cards = [...first, b(), board[0], board[1], board[2], b(), board[3], b(), board[4]], all = [...cards, ...DECK.filter((c) => !cards.includes(c))];
  let now = 1e6;
  const ctx = () => ({ now, deck: () => ({ cards: all, proof: null }) });
  return {
    t, view: () => P.viewFor(t, "p0"), due: () => Math.max(0, (P.nextDeadline(t) ?? now) - now),
    tick() { now = Math.max(now, P.nextDeadline(t)); P.tick(t, ctx()); },
    act(move, to) { const r = P.act(t, t.turn.id, { move, to }, ctx()); if (!r.ok) throw new Error(`${t.turn?.id} ${move} ${to}: ${r.error}`); },
  };
}
/** The hands that are filmed. `moves` are played in order; a third word names the part that is filmed as the move is made. */
const F = ["fold"], X = ["check"], C = ["call"];
const STORIES = [
  { chips: [1500, 1000, 990, 1500, 800, 1000], hands: { 0: ["AS", "AH"], 2: ["KD", "KC"] }, board: ["KS", "8H", "2D", "5D", "3H"], moves: [F, F, F, F, ["raise", 40], ["raise", 990, "allin-them"], ["call", 0, "call"]], river: "river", pay: "win-top" },
  { chips: [1500, 990, 990], hands: { 0: ["AS", "KH"], 2: ["QD", "QC"] }, board: ["KS", "7H", "2D", "QH", "KD"], moves: [["raise", 60], F, C, X, X, X, X, X, ["raise", 1440, "allin-me"], C], pay: "win" },
  { chips: [1000, 1000, 1000, 1000], hands: { 0: ["AS", "KH"], 2: ["QD", "JC"] }, board: ["KS", "7H", "2D", "4H", "9D"], moves: [F, C, C, X, X, X, X, X, X], quiet: "quiet", flop: "flop" },
  { chips: [1000, 1000, 1000], hands: { 0: ["AS", "KH"], 1: ["AD", "KC"], 2: ["2C", "7D"] }, board: ["QS", "JH", "10D", "3S", "4D"], moves: [["raise", 200], C, F, X, X, X, X, X, X], pay: "split" },
  { chips: [1000, 300, 640, 1000], hands: { 0: ["AS", "AH"], 1: ["KD", "KC"], 2: ["10H", "9H"] }, board: ["KS", "8H", "2D", "AD", "3H"], moves: [F, ["raise", 1000], C, C], pay: "side" },
  { chips: [1000, 1000, 1000, 1000], hands: {}, board: ["KS", "8H", "2D", "AD", "3H"], moves: [F, C, C, X, ["raise", 200], F, F], pay: "unseen" },
];
async function film(k, name, only) {
  const T = await table(k, name), sheets = [], want = (part) => part && (!only || only.split(",").includes(part));
  let done = 0; // of the time until the next view
  async function shoot(part, frames, step) {
    const shots = [];
    for (let i = 0; i < frames; i++) { await T.run(step); const f = `${TAGNAME}${name}-${part}-${i}.jpg`; await T.page.screenshot({ path: path.join(RAW, f), type: "jpeg", quality: 88, ...(CLIP && { clip: { x: CLIP[0] * T.w, y: CLIP[1] * T.h, width: CLIP[2] * T.w, height: CLIP[3] * T.h } }) }); shots.push([f, (i + 1) * step]); }
    sheets.push([part, shots]); done = frames * step;
  }
  let hand = 0;
  for (const s of STORIES) {
    const parts = [...s.moves.map((m) => m[2]), s.river, s.quiet, s.flop, s.pay].filter(want);
    if (!parts.length) continue;
    const G = game(s.chips.length, s.chips, s.hands, s.board), moves = [...s.moves];
    hand += 5; G.tick(); G.tick(); G.tick();
    let next = null, paid = false;
    for (let i = 0; i < 80 && !paid; i++) {
      await T.show({ ...G.view(), hand });
      done = 0;
      const { phase, step, street } = G.t;
      if (want(next)) await shoot(next, 12, 150);
      else if (phase === "street" && step === "cards" && street === "river" && want(s.river ?? s.quiet)) await shoot(s.river ?? s.quiet, 18, 150);
      else if (phase === "street" && step === "cards" && street === "flop" && want(s.flop)) await shoot(s.flop, 24, 130);
      if (phase === "pay") { paid = true; if (want(s.pay)) await shoot(s.pay, G.t.results.length > 1 ? 48 : 24, G.t.results.length > 1 ? 290 : 190); }
      next = null;
      if (phase === "bet") { if (done < 1900) await T.run(1900 - done); const [move, to, tag] = moves.shift() ?? X; G.act(move, to); next = tag; } else if (!paid) { const ms = G.due(); if (done < ms) await T.run(ms - done); G.tick(); }
    }
    await T.run(4000);
  }
  await contact(k, name, sheets, T.w > T.h);
  console.log("film", TAGNAME, name, sheets.map(([p, s]) => p + ":" + s.length).join(" "), await T.page.evaluate(() => window.scene.idle()) ? "still at the end" : "STILL MOVING", [...new Set(T.bad)].join(" | ") || "clean");
  await T.close();
}
async function contact(k, name, sheets, wide) {
  const sheet = await (await k.browser.newContext({ viewport: { width: 1680, height: 900 } })).newPage(), cols = wide ? 3 : 6, w = 1680 / cols | 0;
  for (const [part, all] of sheets) for (let i = 0; i < all.length; i += 12) {
    const file = path.join(OUT, `x-${name}.html`), shots = all.slice(i, i + 12);
    writeFileSync(file, `<body style="margin:0;background:#222;font:13px sans-serif;color:#fff"><div style="display:grid;grid-template-columns:repeat(${cols},${w}px)">${shots.map(([f, t]) => `<div style="position:relative;padding:1px"><img src="raw/${f}" style="width:${w - 2}px;display:block"><b style="position:absolute;left:3px;bottom:3px;background:#000;padding:1px 4px">${t} ms</b></div>`).join("")}</div>`);
    await sheet.goto("file://" + file); await sheet.waitForTimeout(150);
    await sheet.screenshot({ path: path.join(OUT, `${TAGNAME}${name}-${part}${all.length > 12 ? "-" + (i / 12 + 1) : ""}.png`), fullPage: true });
    rmSync(file);
  }
  await sheet.context().close();
}

const [mode = "film", a, b] = process.argv.slice(2), k = await setup();
try { if (mode === "film") await film(k, a ?? "laptop", b); } finally { await k.done(); }
