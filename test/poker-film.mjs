// The 3D Poker table, filmed and checked. It plays real hands with the real engine and hands the views to the scene.
//   node test/poker-film.mjs film [size] [part,part]    contact sheets, the clock stepped by hand
//   node test/poker-film.mjs still                      every size with 2, 6 and 8 players, before and at the showdown, with labels
//   node test/poker-film.mjs check [hands] [seed]       long random games, views skipped and doubled; at rest the table must equal the view
//   node test/poker-film.mjs perf                       frame times and what a frame makes
// Sizes: laptop phone small wide. Pictures: test/shots/poker/
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setup, watch, SHOTS } from "./ui-kit.mjs";
import * as P from "../src/poker.js";
import { rank } from "../src/poker-hands.js";

const SIZES = { laptop: [1440, 900, 1, 48, 174], desk: [1280, 800, 1, 48, 174], phone: [375, 812, 2, 72, 176], small: [320, 568, 2, 62, 148], wide: [812, 375, 2, 48, 4, 536] };
const OUT = path.join(SHOTS, "poker"), RAW = path.join(OUT, "raw");
mkdirSync(RAW, { recursive: true });
const NAMES = ["Nia", "Riya", "Dev", "Ananya", "Kabir", "Maximilian O", "Zoya", "Tara"];
const DECK = [..."SHDC"].flatMap((s) => ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"].map((r) => r + s));
const random = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const shuffled = (rng) => { const d = [...DECK]; for (let i = 51; i > 0; i--) { const j = rng() * (i + 1) | 0; [d[i], d[j]] = [d[j], d[i]]; } return d; };
/** A deck that starts with these cards; the rest follow in any order. */
const stacked = (first) => [...first, ...DECK.filter((c) => !first.includes(c))];

const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
@font-face{font-family:"Archivo Variable";src:url(/fonts/archivo-latin-standard-normal.woff2);font-weight:100 900;font-stretch:62% 125%}
body{margin:0;background:#0a0807;overflow:hidden;font:600 12px "Archivo Variable"}canvas{display:block;position:fixed;left:0;top:0}
b{position:fixed;left:0;top:0;color:#f4f1e8;font-weight:600;white-space:nowrap;text-align:center;line-height:1.2;text-shadow:none}
b.tag{background:#0a0807;padding:2px 6px}i{font-style:normal;opacity:.75;display:block}#dock{position:fixed;left:0;right:0;bottom:0;background:#14110f}</style><canvas></canvas><div id="dock"></div><div id="l"></div>`;

async function table(k, name, { labels = true, clock = true } = {}) {
  const [w, h, dpr, top, bottom, cw] = SIZES[name];
  const ctx = await k.browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: w < 1000, hasTouch: w < 1000 });
  const page = await ctx.newPage(), bad = watch(page);
  await page.route("**/film", (r) => r.fulfill({ contentType: "text/html", body: PAGE }));
  if (clock) await page.clock.install();
  await page.goto(k.base + "/film");
  await page.evaluate(async ([w, h, top, bottom, labels, names]) => {
    const { createScene } = await import("/poker/scene.js");
    const root = document.querySelector("#l"), S = window.S = { sounds: [] };
    document.querySelector("#dock").style.height = bottom + "px";
    const scene = window.scene = await createScene(document.querySelector("canvas"), { sound: (n) => S.sounds.push(n), onFrame: () => window.place?.(), onChange: () => {} });
    scene.resize(w, h, top, bottom);
    window.place = () => {
      const v = S.view; if (!v || !labels) return;
      const rows = [];
      const say = (n) => n.toLocaleString("en-IN");
      for (const p of v.players) { const at = scene.where(p.id); if (at) rows.push(["tag", at, `${names[+p.id.slice(1)]}<i>${p.state === "allin" ? "All in" : say(p.chips)}</i>`]); if (p.bet) rows.push(["", scene.whereBet(p.id), say(p.bet)]); }
      v.pots.forEach((p, i) => rows.push(["", scene.wherePot(i), say(p.amount)]));
      for (let i = rows.length; i--;) if (!rows[i][1]) rows.splice(i, 1); // not to be named yet
      while (root.children.length < rows.length) root.append(document.createElement("b"));
      [...root.children].forEach((el, i) => { const r = rows[i]; el.hidden = !r; if (!r) return; el.className = r[0]; if (el.innerHTML !== r[2]) el.innerHTML = r[2]; const a = el.offsetWidth, x = Math.max(a / 2 + 2, Math.min(w - a / 2 - 2, r[1].x)); el.style.transform = `translate(${x - a / 2}px,${r[1].y - el.offsetHeight / 2}px)`; });
    };
    window.show = (v, you) => { S.view = v; scene.sync(v, you); window.place(); };
  }, [cw ?? w, h, top, bottom, labels, NAMES]);
  const run = async (ms) => (clock ? page.clock.runFor(ms) : page.waitForTimeout(ms));
  if (clock) await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 1500);
  return { page, bad, run, w, h, dpr, show: (v, you = "p0") => page.evaluate(([v, you]) => window.show(v, you), [v, you]), close: () => ctx.close() };
}

/** A game played by the real engine. go() gives the view after every change; moves come from a list. */
function game(n, { chips = [], deck = null, blind = 5, rng = random(5), start = 1000 } = {}) {
  const t = P.createTable({ settings: { smallBlind: blind, turnTime: 0, minBuy: blind * 20, maxBuy: blind * 2000 } });
  let now = 1e6;
  for (let i = 0; i < n; i++) P.addPlayer(t, "p" + i, i, chips[i] ?? start);
  const ctx = () => ({ now, deck: () => ({ cards: deck ? stacked(deck) : shuffled(rng), proof: null }) });
  return {
    t, ctx, view: (id = "p0") => P.viewFor(t, id),
    /** Lets time run to the next thing that is due. Returns how long that took. */
    tick() { const due = P.nextDeadline(t); if (due === null) return null; const wait = Math.max(0, due - now); now = Math.max(now, due); P.tick(t, ctx()); return wait; },
    act(move, to) { const r = P.act(t, t.turn.id, { move, to }, ctx()); if (!r.ok) throw new Error(`${t.turn?.id} ${move} ${to}: ${r.error}`); },
  };
}

/** Finds the cards that give everyone the hands we want: cards go round one at a time from the left of the button. */
function dealt(n, button, hands, board) {
  const order = Array.from({ length: n }, (_, i) => (button + 1 + i) % n), used = new Set([...Object.values(hands).flat(), ...board]), free = DECK.filter((c) => !used.has(c)).reverse();
  const cards = [0, 1].flatMap((k) => order.map((i) => hands[i]?.[k] ?? free.pop()));
  const b = () => free.pop();
  return [...cards, b(), board[0], board[1], board[2], b(), board[3], b(), board[4]];
}

// ---- the film: one hand after another, cut into parts ----
async function film(k, name, only) {
  const T = await table(k, name), sheets = [];
  const want = (part) => !only || only.split(",").some((x) => part.startsWith(x));
  async function shoot(part, frames, step, skip = 0) {
    if (skip) await T.run(skip);
    if (!want(part)) return T.run(frames * step);
    const shots = [];
    for (let i = 0; i < frames; i++) { await T.run(step); const f = `${name}-${part}-${i}.jpg`; await T.page.screenshot({ path: path.join(RAW, f), type: "jpeg", quality: 86 }); shots.push([f, skip + (i + 1) * step]); }
    sheets.push([part, shots]);
  }
  const N = Number(process.env.SEATS ?? 6);
  { // A hand with a raise, a fold, three streets and a showdown.
    const G = game(N, { deck: dealt(N, 0, { 0: ["AS", "KH"], 3: ["QD", "QC"] }, ["KS", "7H", "2D", "QS", "KD"]) });
    await T.show(G.view()); await T.run(1200);
    G.tick(); G.tick(); await T.show(G.view());
    await shoot("deal", 24, 130);
    G.tick(); await T.show(G.view());
    while (G.t.turn.id !== "p3") { G.act("fold"); await T.show(G.view()); await T.run(300); }
    G.act("raise", 60); await T.show(G.view()); await shoot("raise", 8, 90);
    while (G.t.turn.id !== "p0") { G.act("fold"); await T.show(G.view()); if (G.t.turn.id === "p5" || N < 6) await shoot("fold", 8, 90); else await T.run(300); }
    G.act("call"); await T.show(G.view()); await T.run(350);
    while (G.t.phase === "bet") { G.act("fold"); await T.show(G.view()); await T.run(100); }
    await shoot("gather", 6, 90); // the last call and the sweep into the pot
    G.tick(); await T.show(G.view()); await shoot("flop", 16, 90); G.tick(); await T.show(G.view());
    G.act("raise", 120); await T.show(G.view()); await T.run(700); G.act("call"); await T.show(G.view()); await T.run(550);
    G.tick(); await T.show(G.view()); await shoot("turn", 12, 95); G.tick(); await T.show(G.view());
    G.act("check"); await T.show(G.view()); await T.run(300); G.act("check"); await T.show(G.view());
    await shoot("river", 12, 100); G.tick(); await T.show(G.view());
    G.act("raise", 300); await T.show(G.view()); await T.run(700); G.act("call"); await T.show(G.view()); await T.run(700);
    while (G.t.phase === "showdown") { G.tick(); await T.show(G.view()); if (G.t.phase === "showdown") await shoot("show" + G.view().players.filter((p) => p.shown).length, 8, 100); }
    await shoot("pay", 18, 160);
    G.tick(); await T.show(G.view()); await shoot("next", 12, 120); // cards gathered in, the button moves, the next deal
  }
  { // Three all in, side pots, the board runs out.
    const G = game(4, { chips: [1000, 300, 640, 1000], deck: dealt(4, 0, { 0: ["AS", "AH"], 1: ["KD", "KC"], 2: ["10H", "9H"], 3: ["2C", "7D"] }, ["KS", "8H", "2D", "AD", "3H"]) });
    G.tick(); G.tick(); await T.show(G.view(), "p0"); await T.run(3000); G.tick(); await T.show(G.view());
    G.act("fold"); await T.show(G.view()); await T.run(500);
    G.act("raise", 1000); await T.show(G.view()); await shoot("allin", 12, 100);
    G.act("call"); await T.show(G.view()); await T.run(1200);
    G.act("call"); await T.show(G.view()); await shoot("allin-up", 12, 130);
    let i = 0;
    while (G.t.phase === "street") { const ms = G.tick(); await T.show(G.view()); if (G.t.phase !== "street") break; if (G.t.step === "cards") await shoot("run" + ++i, 12, 160); else await T.run(500); void ms; }
    while (G.t.phase === "showdown") { await T.run(700); G.tick(); await T.show(G.view()); }
    await shoot("side", 24, 260);
  }
  { // Everyone folds to a bet; and a split pot.
    const G = game(3, { deck: dealt(3, 0, { 0: ["AS", "KH"], 1: ["AD", "KC"], 2: ["2C", "7D"] }, ["QS", "JH", "10D", "3S", "4D"]) });
    G.tick(); G.tick(); await T.show(G.view(), "p0"); await T.run(3000); G.tick();
    G.act("raise", 200); await T.show(G.view()); await T.run(600); G.act("call"); await T.show(G.view()); await T.run(600); G.act("fold"); await T.show(G.view());
    while (G.t.phase !== "pay") { if (G.t.phase === "bet") G.act("check"); else G.tick(); await T.show(G.view()); await T.run(1500); if (G.t.phase === "pay") break; }
    await T.show(G.view());
    await shoot("split", 12, 200);
  }
  await T.run(9000);
  const idle = await T.page.evaluate(() => window.scene.idle());
  await contact(k, name, sheets, T.w > T.h);
  console.log("film", name, sheets.map(([p, s]) => p + ":" + s.length).join(" "), idle ? "still at the end" : "STILL MOVING", [...new Set(T.bad)].join(" | ") || "clean");
  await T.close();
}
async function contact(k, name, sheets, wide) {
  const sheet = await (await k.browser.newContext({ viewport: { width: 1680, height: 900 } })).newPage(), cols = wide ? 3 : 6, w = 1680 / cols | 0;
  for (const [part, all] of sheets) for (let i = 0; i < all.length; i += 12) {
    const file = path.join(OUT, `x-${name}.html`), shots = all.slice(i, i + 12);
    writeFileSync(file, `<body style="margin:0;background:#222;font:13px sans-serif;color:#fff"><div style="display:grid;grid-template-columns:repeat(${cols},${w}px)">${shots.map(([f, t]) => `<div style="position:relative;padding:1px"><img src="raw/${f}" style="width:${w - 2}px;display:block"><b style="position:absolute;left:3px;bottom:3px;background:#000;padding:1px 4px">${t} ms</b></div>`).join("")}</div>`);
    await sheet.goto("file://" + file); await sheet.waitForTimeout(150);
    await sheet.screenshot({ path: path.join(OUT, `${name}-${part}${all.length > 12 ? "-" + (i / 12 + 1) : ""}.png`), fullPage: true });
    rmSync(file);
  }
  await sheet.context().close();
}

/** What went wrong once: someone leaves in the middle of a hand, messages are held up and come all at once, chips are bought while the pot is paid. */
async function faults(k, name) {
  const T = await table(k, name), sheets = [];
  const shoot = async (part, frames, step) => { const shots = []; for (let i = 0; i < frames; i++) { await T.run(step); const f = `${name}-${part}-${i}.jpg`; await T.page.screenshot({ path: path.join(RAW, f), type: "jpeg", quality: 86 }); shots.push([f, (i + 1) * step]); } sheets.push([part, shots]); };
  const G = game(6, { deck: dealt(6, 0, { 0: ["AS", "AH"], 3: ["QD", "QC"] }, ["KS", "7H", "2D", "9S", "3D"]) }), see = () => T.show(G.view());
  G.tick(); G.tick(); await see(); await T.run(4000); G.tick(); await see();
  G.act("raise", 60); await see(); await T.run(900); G.act("call"); await see(); await T.run(200);
  P.removePlayer(G.t, "p5", G.ctx()); await see(); await shoot("leave", 12, 100);
  while (G.t.phase === "bet") { G.act("call"); await see(); await T.run(120); }
  await shoot("leave-street", 12, 130);
  // Everything from the flop to the end of the hand in one breath.
  const held = []; while (G.t.phase !== "pay") { if (G.t.phase === "bet") G.act(P.choices(G.t, G.t.turn.id).check ? "check" : "call"); else G.tick(); held.push(G.view()); }
  for (const v of held) await T.show(v);
  await shoot("flood", 12, 200);
  P.rebuy(G.t, "p0", 500); await see(); await shoot("rebuy", 12, 130);
  G.tick(); await see(); await shoot("after-leave", 24, 130);
  await contact(k, name, sheets, T.w > T.h);
  console.log("faults", name, held.length, "held up,", [...new Set(T.bad)].join(" | ") || "clean");
  await T.close();
}

// ---- stills: does everything have room? ----
async function still(k, onlySize) {
  for (const name of Object.keys(SIZES)) {
    if (onlySize && name !== onlySize) continue;
    const T = await table(k, name);
    for (const n of [2, 6, 8]) {
      const G = game(n, { rng: random(n * 7 + 1), start: 1000 }), clash = [];
      const look = async (tag) => { await T.show(G.view(), "p0"); await T.run(9000); const c = await T.page.evaluate(overlaps); if (c.length) clash.push(tag + ": " + c.join(", ")); await T.page.screenshot({ path: path.join(OUT, `still-${name}-${n}-${tag}.png`) }); };
      G.tick(); G.tick(); G.tick(); // everyone bets
      G.act("raise", 80); while (G.t.phase === "bet" && G.t.turn.id !== "p0") G.act("call");
      await look("bets");
      while (G.t.phase === "bet") G.act("call");
      while (G.t.phase === "street") G.tick();
      G.act("raise", 160); while (G.t.phase === "bet") G.act("call");
      while (G.t.phase === "street") G.tick();
      while (G.t.phase === "bet") G.act("check"); while (G.t.phase === "street") G.tick();
      G.act("raise", 100); while (G.t.phase === "bet" && G.t.players.some((p) => !p.bet)) G.act("call");
      await look("river");
      for (const p of G.t.players) p.shown = true; // the fullest the table can get
      while (G.t.phase === "bet") G.act("call");
      await look("show");
      while (G.t.phase === "showdown") G.tick();
      await look("won");
      console.log(name, n, clash.join(" / ") || "nothing touches");
    }
    console.log(name, [...new Set(T.bad)].join(" | ") || "clean");
    await T.close();
  }
}
/** In the page: do any cards of different hands, name labels, bets, stacks or the board lie over each other? */
function overlaps() {
  const a = window.scene.audit(), P = window.scene.project, boxes = [], v = window.S.view, W = innerWidth, wide = document.querySelector("canvas").clientWidth;
  const rect = (name, group, x, z, w, h, y = 0) => { const p = [[-1, -1], [1, 1], [-1, 1], [1, -1]].map(([i, j]) => P(x + i * w / 2, y, z + j * h / 2)); boxes.push({ name, group, l: Math.min(...p.map((q) => q.x)), r: Math.max(...p.map((q) => q.x)), t: Math.min(...p.map((q) => q.y)), b: Math.max(...p.map((q) => q.y)) }); };
  const homes = Object.entries(a.seats);
  for (const c of a.cards) {
    if (!c.shown) continue;
    let g = "board";
    if (Math.abs(c.z - a.plan.board.z) > 0.3) { const h = homes.map(([id, s]) => [Math.min(Math.hypot(c.x - s.cards.x, c.z - s.cards.z), Math.hypot(c.x - s.shown.x, c.z - s.shown.z)), id]).sort((p, q) => p[0] - q[0])[0]; g = h[0] < 0.75 ? h[1] : "muck"; }
    if (Math.hypot(c.x - a.plan.muck.x, c.z - a.plan.muck.z) < 0.2 && !c.up) g = "muck";
    rect("card " + (c.id ?? "?") + " " + g, "c" + g, c.x, c.z, 0.62 * c.s, 0.88 * c.s, c.y);
  }
  for (const c of a.chips) rect("chip" + c.v + " " + c.x.toFixed(1) + "," + c.z.toFixed(1), "chips", c.x, c.z, 0.44 * c.s, 0.44 * c.s, c.y);
  rect("deck", "deck", a.plan.deck.x, a.plan.deck.z, 0.62 * a.plan.deck.s, 0.88 * a.plan.deck.s);
  if (a.button) rect("button", "button", a.button.x, a.button.z, 0.24, 0.24);
  for (const el of document.querySelectorAll("b.tag:not([hidden])")) { const r = el.getBoundingClientRect(); boxes.push({ name: "name " + el.innerText.split("\n")[0], group: "n" + el.innerText, l: r.left + 1, r: r.right - 1, t: r.top + 1, b: r.bottom - 1 }); }
  const out = new Set();
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const p = boxes[i], q = boxes[j];
    if (p.group === q.group) continue;
    if (p.group.startsWith("n") && q.group.startsWith("n") ? p.l < q.r && q.l < p.r && p.t < q.b && q.t < p.b : p.l + 1.5 < q.r && q.l + 1.5 < p.r && p.t + 1.5 < q.b && q.t + 1.5 < p.b) out.add(p.name.replace(/chip.* /, "chip ") + " x " + q.name.replace(/chip.* /, "chip "));
  }
  void v; void W; void wide;
  return [...out].slice(0, 14);
}

// ---- the check: at rest, what lies on the table must be what the view says ----
/** Reads the table from the things themselves and compares with the view. Written apart from the scene on purpose. */
function compare([v, you]) {
  const a = window.scene.audit(), bad = [], near = (p, q, r) => Math.hypot(p.x - q.x, p.z - q.z) < r;
  if (a.moving) bad.push(`${a.moving} still moving`);
  // Chips: every chip belongs to the nearest pile place, and every pile adds up.
  const piles = [];
  for (const p of v.players) { const s = a.seats[p.id]; if (!s) { if (p.cards || p.bet) bad.push("no seat for " + p.id); continue; } // whoever sits down during a hand gets a chair at the next deal
    const k = s === a.plan.me || (s.cards.x === a.plan.me.cards.x && s.cards.z === a.plan.me.cards.z) ? a.plan.mine : a.plan.other; piles.push({ n: "stack " + p.id, at: s.stack, want: p.chips, got: 0, s: k }, { n: "bet " + p.id, at: s.bet, want: p.bet, got: 0, s: k }); }
  v.pots.forEach((p, i) => piles.push({ n: "pot " + i, at: a.pots[i], want: p.amount, got: 0, s: a.pots[i].s }));
  for (const c of a.chips) { const fits = piles.filter((q) => Math.abs(q.s - c.s) < 0.001); const q = fits.sort((x, y) => Math.hypot(c.x - x.at.x, c.z - x.at.z) - Math.hypot(c.x - y.at.x, c.z - y.at.z))[0]; if (!q || !near(c, q.at, 1.6)) bad.push(`stray chip ${c.v} at ${c.x.toFixed(2)},${c.z.toFixed(2)}`); else q.got += c.v; }
  // Piles that stand close together are counted together: only the sum is certain from the outside.
  const total = (l, f) => l.reduce((n, x) => n + f(x), 0);
  if (total(piles, (q) => q.want) !== total(piles, (q) => q.got)) bad.push(`chips ${total(piles, (q) => q.got)} on the table, ${total(piles, (q) => q.want)} in the view`);
  const inside = window.scene.sums();
  for (const q of piles) { const got = inside[q.n.replace(" ", ":")] ?? 0; if (got !== q.want) bad.push(`${q.n} holds ${got}, should be ${q.want}`); }
  for (const key of Object.keys(inside)) if (!piles.some((q) => q.n.replace(" ", ":") === key) && inside[key]) bad.push("left over " + key);
  // Cards.
  const cards = a.cards.filter((c) => { if (c.stray) bad.push("stray card"); if (!c.shown) bad.push("invisible card"); return true; }), take = (test) => { const i = cards.findIndex(test); return i < 0 ? null : cards.splice(i, 1)[0]; };
  v.board.forEach((id, i) => { const c = take((c) => c.id === id && c.up && c.printed && near(c, { x: a.plan.board.x + (i - 2) * a.plan.board.gap, z: a.plan.board.z }, 0.2)); if (!c) bad.push("board " + id + " missing"); });
  let muck = v.board.length ? v.board.length - 2 : 0;
  for (const p of v.players) {
    const s = a.seats[p.id]; if (!s) continue; const known = !!p.cards?.[0], here = p.cards && (p.state !== "folded" || (p.shown && known));
    if (!here) { if (p.state === "folded" || p.state === "in" || p.state === "allin") muck += 2; continue; }
    for (const id of p.cards) if (!take((c) => (known ? c.id === id && c.up && c.printed : !c.up && !c.printed) && near(c, known ? s.shown : s.cards, 0.75))) bad.push(`${p.id} ${id} missing`);
  }
  for (let i = 0; i < muck; i++) if (!take((c) => !c.up && !c.printed && near(c, a.plan.muck, 0.25))) bad.push("muck card missing");
  if (cards.length) bad.push(`${cards.length} cards too many: ${cards.map((c) => (c.id ?? "back") + (c.up ? " up" : " down") + " " + c.x.toFixed(1) + "," + c.z.toFixed(1)).join("; ")}`);
  if (new Set(a.cards.map((c) => c.id).filter(Boolean)).size !== a.cards.filter((c) => c.id).length) bad.push("the same card twice");
  // Nobody may read a card the view does not show.
  const may = new Set([...v.board, ...v.players.flatMap((p) => p.cards ?? [])]);
  for (const c of a.cards) if (c.id && !may.has(c.id)) bad.push("card " + c.id + " should not be known");
  // The winning five stand out, the others are set back.
  const r = v.results?.at(-1), best = new Set(r?.winners.flatMap((w) => w.best) ?? []);
  for (const c of a.cards) if (c.id && best.size && (c.dim > 0) === best.has(c.id)) bad.push("wrong card set back: " + c.id);
  if (!best.size && a.cards.some((c) => c.dim)) bad.push("a card is set back for no reason");
  const b = v.players.find((p) => p.id === v.button); if (v.hand && b && (!a.button || !near(a.button, a.seats[b.id].button, 0.01))) bad.push("button");
  const plates = v.players.filter((p) => p.state === "allin" && !p.chips); if (plates.length !== a.plates.length || plates.some((p) => !a.plates.some((q) => near(q, a.seats[p.id].stack, 0.13)))) bad.push(`all-in plates ${a.plates.length}, should be ${plates.length}`);
  void you;
  return { bad, counts: a.counts };
}
async function check(k, hands, seed) {
  const T = await table(k, process.env.SIZE ?? "laptop", { labels: false }), rng = random(seed), pick = (l) => l[rng() * l.length | 0];
  let checks = 0, views = 0, skipped = 0, jumps = 0, n = 2 + (rng() * 7 | 0), you = "p0", most = {}, trail = [], wrong = 0, next = 8;
  const G = game(n, { rng, blind: pick([5, 25, 100]), start: 100 * pick([4, 10, 20]) * 1 || 1000, chips: [] });
  const { t, ctx } = G;
  const verify = async (v, what) => {
    checks++;
    const r = await T.page.evaluate(compare, [v, you]);
    for (const [key, x] of Object.entries(r.counts)) most[key] = Math.max(most[key] ?? 0, x);
    if (r.bad.length && wrong++ < 6) { console.log(`WRONG after ${what}, hand ${v.hand} ${v.phase} ${v.street}, you ${you}:`, r.bad.slice(0, 6).join(" | "), "\n   before:", trail.slice(-6).join(" > ")); await T.page.screenshot({ path: path.join(OUT, `wrong-${wrong}.png`) }); }
  };
  for (let step = 0; t.hand <= hands && step < hands * 80; step++) {
    // One change at the table.
    let did = "";
    if (t.phase === "bet") {
      const c = P.choices(t, t.turn.id), x = rng();
      if (c.canRaise && x < 0.22) { const to = rng() < 0.35 ? c.max : Math.min(c.max, c.min + P.UNIT * (rng() * 30 | 0)); G.act("raise", to); did = "raise"; }
      else if (c.check) { G.act("check"); did = "check"; }
      else if (x < 0.45) { G.act("fold"); did = "fold"; } else { G.act("call"); did = "call"; }
    } else if (P.nextDeadline(t) !== null) { G.tick(); did = "tick"; }
    if (rng() < 0.05) { // people come, go, buy and show
      const p = pick(t.players), what = pick(["leave", "sit", "rebuy", "show", "out", "in"]);
      if (what === "leave" && p && t.players.length > 2 && p.id !== you) { P.removePlayer(t, p.id, ctx()); did += " leave"; }
      if (what === "sit") { const spot = [0, 1, 2, 3, 4, 5, 6, 7].find((s) => !t.players.some((q) => q.spot === s)); if (spot !== undefined) { P.addPlayer(t, "p" + (next++), spot, t.settings.minBuy * 3); did += " sit"; } }
      if (what === "rebuy" && p) P.rebuy(t, p.id, t.settings.minBuy); if (what === "show" && p) P.show(t, p.id);
      if ((what === "out" || what === "in") && p) P.sitOut(t, p.id, what === "out", ctx());
    }
    if (t.phase === "pay") for (const p of t.players) if (rng() < 0.1) P.show(t, p.id);
    if (t.phase !== "bet" && P.nextDeadline(t) === null) for (const p of t.players) { if (!p.chips) P.rebuy(t, p.id, t.settings.minBuy * 2); if (p.sittingOut) P.sitOut(t, p.id, false, ctx()); }
    if (!t.players.some((p) => p.id === you)) you = t.players[0]?.id ?? "watcher";
    if (rng() < 0.004) you = rng() < 0.3 ? "watcher" : pick(t.players)?.id ?? "watcher";
    for (let s = 0; t.players.length < 2 && s < 8; s++) if (!t.players.some((q) => q.spot === s)) P.addPlayer(t, "p" + (next++), s, t.settings.minBuy * 3);
    const v = P.viewFor(t, you), x = rng();
    if (x < 0.12) { skipped++; trail.push("(" + did + ")"); continue; } // this one never arrives
    trail.push(did + ":" + t.phase); views++;
    if (x < 0.16) { await T.page.evaluate(([v, you]) => { Object.defineProperty(document, "hidden", { value: true, configurable: true }); window.show(v, you); Object.defineProperty(document, "hidden", { value: false, configurable: true }); }, [v, you]); jumps++; await T.run(20); await verify(v, "a hidden tab"); continue; }
    if (x < 0.18) { await T.page.evaluate(([w, h]) => window.scene.resize(w, h, 40, 160), pick([[1440, 900], [375, 812], [812, 375], [320, 568], [700, 700]])); trail.push("resize"); }
    await T.show(v, you);
    if (x < 0.22) await T.show(v, you); // sent twice
    const wait = rng();
    if (wait < 0.45) await T.run(rng() * 500 | 0); // the next one comes while things are moving
    else if (wait < 0.55) { await T.page.evaluate(() => window.scene.finish()); await T.run(20); await verify(v, "finish()"); }
    else { await T.run(10000); await verify(v, "coming to rest"); }
  }
  console.log(`check seed ${seed}: ${t.hand} hands, ${views} views sent, ${skipped} skipped, ${jumps} while hidden, ${checks} pictures compared, ${wrong} wrong. Most at once: ${JSON.stringify(most)}.`, [...new Set(T.bad)].join(" | ") || "clean");
  await T.close();
  return wrong;
}

async function perf(k) {
  for (const name of ["laptop", "phone"]) {
    const T = await table(k, name, { clock: false, labels: false }), G = game(8, { start: 2000 });
    G.tick(); G.tick();
    const r = await T.page.evaluate(async ([a, b]) => {
      const cdp = []; let on = true, lastT = 0;
      window.show(a, "p0");
      await new Promise((ok) => { const f = (t) => { if (lastT) cdp.push(t - lastT); lastT = t; if (on) requestAnimationFrame(f); else ok(); }; requestAnimationFrame(f); setTimeout(() => { window.show(b, "p0"); }, 3600); setTimeout(() => { on = false; }, 5200); });
      cdp.sort((x, y) => x - y);
      return { frames: cdp.length, middle: cdp[cdp.length >> 1].toFixed(1), slow: cdp[cdp.length * 0.98 | 0].toFixed(1), draws: window.scene.stats().calls, triangles: window.scene.stats().triangles, idle: window.scene.idle() };
    }, [G.view(), (() => { G.tick(); G.act("raise", 400); return G.view(); })()]);
    console.log("perf", name, JSON.stringify(r), T.bad.join("|") || "clean");
    await T.close();
  }
}

const [mode = "film", a, b] = process.argv.slice(2), k = await setup();
let wrong = 0;
try {
  if (mode === "film") await film(k, a ?? "laptop", b);
  if (mode === "faults") await faults(k, a ?? "desk");
  if (mode === "still") await still(k, a);
  if (mode === "check") wrong = await check(k, Number(a ?? 40), Number(b ?? 1));
  if (mode === "perf") await perf(k);
} finally { await k.done(); }
void rank;
process.exit(wrong ? 1 : 0);
