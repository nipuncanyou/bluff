// No motion at the Poker table may ever be thrown off. Real hands on the real engine, with a clock stepped by hand:
//   node test/poker-rest.mjs [size] [seats] [seed] [hands]     laptop phone small wide, or "all"; one run each of the
//   sending styles: as the server sends, in bursts with a third missing, twice, slow (10 frames a second), stall (500 ms),
//   flood (held up for seconds, then all at once), quick (nobody thinks for longer than a moment)
//   node test/poker-rest.mjs layout     the fullest tables, 2 to 8 players: nothing may stand in anything else
//   BREAK=jump|sink|cut|face|left|idle|again node test/poker-rest.mjs    breaks one motion on purpose: this must fail
//   GAME='{"game":"omaha","twice":true,"bomb":3,"seven":2,"nit":1}' node test/poker-rest.mjs ...   the same with these table
//   settings; with "layout" game and twice count: hands of four, and the full tables with two boards
// At rest the table is compared with one built fresh from the same view. In flight every frame is measured.
import { setup, watch } from "./ui-kit.mjs";
import * as P from "../src/poker.js";

const SIZES = { laptop: [1440, 900, 48, 174], phone: [375, 812, 72, 176], small: [320, 568, 62, 148], wide: [536, 375, 48, 4], tablet: [768, 1024, 48, 174] };
// Other real screens, for the layout only
const MORE = { se: [375, 667, 72, 176], android: [360, 640, 72, 176], long: [360, 800, 72, 176], max: [430, 932, 72, 176], ipad: [1024, 768, 60, 176], hd: [1920, 1080, 48, 174], small13: [1280, 640, 48, 174], short: [320, 512, 62, 148], tallest: [320, 624, 62, 148], landscape: [568, 319, 48, 4], turned: [536, 319, 48, 4], bigland: [660, 430, 48, 4], low: [776, 330, 48, 4] };
const random = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const DECK = [..."SHDC"].flatMap((s) => ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"].map((r) => r + s));
const GAME = JSON.parse(process.env.GAME ?? "{}"), HOLES = GAME.game === "omaha" ? 4 : 2;
const STYLES = ["server", "burst", "twice", "slow", "stall", "flood", "quick"];

/** Runs in the page: the clock, the drawing switched off, and the measuring. */
function lab() {
  let now = 5000, late = 0, wants = [], id = 0;
  performance.now = () => now;
  window.requestAnimationFrame = (f) => { wants.push([++id, f]); return id; };
  window.cancelAnimationFrame = (n) => { wants = wants.filter(([k]) => k !== n); };
  for (const C of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) for (const f of ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced"]) if (C?.prototype[f]) C.prototype[f] = () => {};
  const W = 0.66, H = 0.92, CHIP_R = 0.24, CHIP_H = 0.062, SPEED = 40, TURN = 40;
  const lost = [], say = (what) => { if (lost.length < 40) lost.push(what); };
  let was = null, leap = true, tags = new Map(), fresh = true, sides = new Map(), names = new Map(), frames = 0, cut = 0, crowded = 0, asked = false; const reasons = [];
  const far = (t, x, z) => { const f = (Math.abs(x / t.A) ** t.n + Math.abs(z / t.B) ** t.n) ** (1 / t.n); return f > 0.01 ? Math.hypot(x, z) * (1 - 1 / f) : -9; };
  /** Under somebody's plate, or behind the far side of the table: the only places where a thing may come from or go to. */
  const unseen = (p, c, more) => Math.hypot(c.x - p.deck.x, c.z - p.deck.z) < more || p.homes.some((h) => Math.hypot(c.x - h.x, c.z - h.z) < more);
  /** A card as a flat thing in space: middle, the way across, the way up, the way its face looks. */
  const plane = (c) => {
    const cf = Math.cos(c.flip), sf = Math.sin(c.flip), ct = Math.cos(c.tip), st = Math.sin(c.tip), cr = Math.cos(c.r), sr = Math.sin(c.r);
    const spin = (x, y, z) => { const y1 = y * ct - z * st, z1 = y * st + z * ct; return [x * cr + z1 * sr, y1, -x * sr + z1 * cr]; };
    return { c, u: spin(cf, sf, 0), v: spin(0, 0, 1), n: spin(-sf, cf, 0), w: W / 2 * c.s, h: H / 2 * c.s };
  };
  const dot = (a, x, y, z) => a[0] * x + a[1] * y + a[2] * z;
  const at = (p, a, b) => { const l = p.c.bend * (a * p.w / p.c.s) ** 2 * p.c.s; return [p.c.x + p.u[0] * a * p.w + p.v[0] * b * p.h + p.n[0] * l, p.c.y + p.u[1] * a * p.w + p.v[1] * b * p.h + p.n[1] * l, p.c.z + p.u[2] * a * p.w + p.v[2] * b * p.h + p.n[2] * l]; };
  /** Which side of card q the parts of p lie on that are over or under it. */
  const side = (p, q) => {
    let up = 0, down = 0;
    for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) {
      const a = i / 4, b = j / 4, x = p.c.x + p.u[0] * a * p.w + p.v[0] * b * p.h - q.c.x, y = p.c.y + p.u[1] * a * p.w + p.v[1] * b * p.h - q.c.y, z = p.c.z + p.u[2] * a * p.w + p.v[2] * b * p.h - q.c.z;
      if (Math.abs(dot(q.u, x, y, z)) > q.w * 0.95 || Math.abs(dot(q.v, x, y, z)) > q.h * 0.95) continue;
      const d = dot(q.n, x, y, z); if (d > 0.005) up++; else if (d < -0.005) down++; // a card is 0.0085 from the next in a heap
    }
    return up && down ? "cut" : up > 1 ? 1 : down > 1 ? -1 : 0;
  };
  const spot = (c) => ` {${[c.x, c.y, c.z, c.r, c.flip, c.tip, c.s, c.legs].map((v) => +(+v).toFixed(3)).join(" ")}}`;
  const why = (c) => (c.why ? " " + JSON.stringify(c.why, (k, v) => (typeof v === "number" ? Math.round(v * 1000) / 1000 : k === "team" ? undefined : v)) : "");
  /** On the screen: the room for every player's plate and every number stays clear of all cards, chips, the button and each other. */
  function crowd(planes, p) {
    const s = window.scene, v = window.view, [w, h, top, bottom] = window.STATIC, px = (x, y, z) => s.project(x, y, z), boxes = [];
    const add = (name, a, w, h, own) => { if (a) boxes.push({ name, own, l: a.x - w / 2, r: a.x + w / 2, t: a.y - h / 2, b: a.y + h / 2 }); else say(`${name} has no place`); };
    for (const q of v.players) { const a = s.wherePlate(q.id); add(`the plate of ${q.id}`, a, a?.w, a?.h, q.id); if (a && (a.w < 92.5 || a.h < 39.5)) say(`the plate of ${q.id} is too small`); if (q.bet) add(`the bet number of ${q.id}`, s.whereBet(q.id), q.bet > 999 ? 40 : 18, 14); }
    if (v.pots.length) add("the pot number", s.whereTotal(), 54, 18);
    for (const b of boxes) if (b.l < 0 || b.r > w || b.t < top - 1 || b.b > h - bottom + 1) say(`${b.name} is cut off by ${Math.max(-b.l, b.r - w, top - b.t, b.b - h + bottom).toFixed(0)} px`);
    const over = (a, b, m) => Math.min(a.r - b.l, b.r - a.l, a.b - b.t, b.b - a.t) - m;
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (over(boxes[i], boxes[j], 0) > 0) say(`${boxes[i].name} touches ${boxes[j].name}`);
    const round = (o, r) => { const m = px(o.x, o.y, o.z), k = px(o.x + r, o.y, o.z).x - m.x; return { l: m.x - k, r: m.x + k, t: m.y - k * 0.95, b: m.y + k * 0.95, m, k }; };
    for (const b of boxes) {
      for (const c of planes) { // a turned card against an upright box: apart if one of the four directions parts them
        const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => px(...at(c, i, j))), r = [[b.l, b.t], [b.r, b.t], [b.r, b.b], [b.l, b.b]].map(([x, y]) => ({ x, y })), m = b.own && c.c.key?.startsWith(`p:${b.own}:`) ? 3 : 0;
        let deep = 1e9;
        for (const [ax, ay] of [[1, 0], [0, 1], [q[1].x - q[0].x, q[1].y - q[0].y], [q[2].x - q[1].x, q[2].y - q[1].y]]) { const n = Math.hypot(ax, ay), on = (l) => l.map((o) => (o.x * ax + o.y * ay) / n), A = on(q), B = on(r); deep = Math.min(deep, Math.max(...A) - Math.min(...B), Math.max(...B) - Math.min(...A)); }
        if (deep > m) say(`${b.name} touches card ${c.c.key} by ${deep.toFixed(0)} px`);
      }
      for (const [o, r] of [...p.chips.map((c) => [c, CHIP_R * c.s]), ...p.discs.filter((d) => d.shown).map((d) => [d, 0.2 * d.s])]) { const c = round(o, r), dx = Math.max(b.l - c.m.x, 0, c.m.x - b.r), dy = Math.max(b.t - c.m.y, 0, c.m.y - b.b); if (Math.hypot(dx, dy) < c.k - 0.7) say(`${b.name} touches ${o.what ?? "a chip of " + o.pile}`); }
    }
  }
  function measure(dt) {
    const p = window.scene.pieces(), reach = Math.min(dt, 0.12) * SPEED + 0.02, tag = (c) => (c.key ?? "loose(" + names.get(c.n) + ")") + (c.id ? "=" + c.id : "");
    for (const c of p.cards) if (c.key) names.set(c.n, c.key);
    frames++;
    // Names stand still or glide, and an amount is not named before its chips are there.
    if (was && was.key !== p.key) fresh = true;
    if (window.view && !window.STATIC) {
      const now3 = new Map();
      for (const q of window.view.players) {
        const w = window.scene.where(q.id); if (!w) continue;
        now3.set(q.id, w); const o = tags.get(q.id);
        if (o && !leap && !fresh && Math.hypot(w.x - o.x, w.y - o.y) > 14 + dt * 1100) say(`name ${q.id} jumps ${Math.hypot(w.x - o.x, w.y - o.y).toFixed(0)} px`);
        if (q.bet && window.scene.whereBet(q.id) && !p.chips.some((c) => c.pile === "bet:" + q.id && c.y > 0 && c.lands - now < 700)) say(`the bet of ${q.id} is named before it is there`);
      }
      tags = now3; fresh = false;
    }
    // The board is laid in its own order.
    const lies = (i) => { const c = p.cards.find((q) => q.key === "b:" + i); return c && (Math.cos(c.flip) > 0.9); }, out = p.cards.filter((c) => c.shown && /^b:[34]/.test(c.key ?? "") && Math.hypot(c.x - p.deck.x, c.z - p.deck.z) > 0.7);
    if (out.length && window.view?.board.length >= 3) for (const c of out) for (let i = 0; i < Number(c.key[2]); i++) if (!lies(i)) say(`card ${tag(c)} is laid before b:${i} is seen`);
    if (window.BREAK) window.BREAK(p, frames);
    const old = was, by = (list) => new Map(list.map((x) => [x.n, x]));
    const cards = p.cards.filter((c) => c.shown), planes = cards.map(plane);
    if (old && old.key !== p.key) leap = true; // a new shape of table: everything is set down again
    if (old && !leap) {
      const a = by(old.cards.filter((c) => c.shown)), b = by(old.chips), d = by(old.discs), here = by(p.chips);
      const born = p.chips.filter((c) => !b.has(c.n)), gone = old.chips.filter((c) => !here.has(c.n));
      const moved = (c, q, what) => { if (q.y < 0 && c.off && unseen(p, q, 0.5)) return; const l = Math.hypot(c.x - q.x, c.y - q.y, c.z - q.z); if (l > reach) say(`${what} leaps ${l.toFixed(2)} from ${q.x.toFixed(2)},${q.y.toFixed(2)},${q.z.toFixed(2)} to ${c.x.toFixed(2)},${c.y.toFixed(2)},${c.z.toFixed(2)}`); if (Math.abs(c.s - q.s) > 0.02 + dt * 12) say(what + " changes size at once"); };
      for (const c of cards) {
        const q = a.get(c.n);
        if (!q) { if (!unseen(p, c, reach)) say(`card ${tag(c)} appears at ${c.x.toFixed(2)},${c.z.toFixed(2)}`); if (Math.cos(c.flip) > 0) say(`card ${tag(c)} appears face up`); continue; }
        moved(c, q, "card " + tag(c));
        const turn = Math.abs(Math.asin(Math.sin((c.flip - q.flip) / 2)) * 2), spin = Math.abs(Math.asin(Math.sin(c.r - q.r)));
        if (turn > Math.min(dt, 0.12) * TURN + 0.05 && dt < 0.05) say(`card ${tag(c)} turns over at once (${turn.toFixed(2)})`);
        if (spin > Math.min(dt, 0.12) * 40 + 0.05 && dt < 0.05) say(`card ${tag(c)} spins at once (${spin.toFixed(2)})`);
        // A face, once down, is only seen again when the view says so; one still in the air shows its back until turned.
        if (Math.cos(c.flip) > 0.05 && !c.printed) say(`card ${tag(c)} shows an empty face`);
      }
      for (const [n, q] of a) if (!p.cards.some((c) => c.n === n && c.shown) && !unseen(p, q, reach)) say(`card ${tag(q)} vanishes at ${q.x.toFixed(2)},${q.z.toFixed(2)}`);
      for (const c of p.chips) { const q = b.get(c.n); if (q) moved(c, q, "chip " + c.v); else if (!(c.off && unseen(p, c, reach + 0.1)) && !gone.some((g) => Math.hypot(g.x - c.x, g.z - c.z) < reach + 0.1)) say(`chip ${c.v} appears at ${c.x.toFixed(2)},${c.z.toFixed(2)}`); }
      for (const g of gone) if (!(g.off && unseen(p, g, reach + 0.1)) && !born.some((c) => Math.hypot(g.x - c.x, g.z - c.z) < reach + 0.1)) say(`chip ${g.v} vanishes at ${g.x.toFixed(2)},${g.y.toFixed(2)},${g.z.toFixed(2)}`);
      const swaps = {}; for (const g of gone) if (!g.off && g.pile && (swaps[g.pile] = (swaps[g.pile] ?? 0) + 1) === 3) say(`chips of ${g.pile} are changed for others in view`);
      for (const c of p.chips) if (c.off && far(p.table, c.x, c.z) < 0) for (const q of cards) if (!q.legs && Math.cos(q.flip) > 0 && Math.abs(c.x - q.x) < W / 2 * q.s && Math.abs(c.z - q.z) < H / 2 * q.s) { say(`chips come or go over card ${tag(q)} {${[c.x, c.y, c.z, q.x, q.z, q.s].map((v) => v.toFixed(2)).join(" ")}} ${c.pile} ${c.legs}`); break; }
      for (const c of p.discs) { const q = d.get(c.n); if (c.shown && q?.shown) moved(c, q, c.what); else if (c.shown && far(p.table, c.x, c.z) < 0.9) say(c.what + " appears out of nothing"); else if (q?.shown && !c.shown && far(p.table, q.x, q.z) < 0.9) say(c.what + " vanishes"); }
    }
    // Under the cloth, into the rail, off the table.
    for (const q of planes) for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]]) {
      const [x, y, z] = at(q, a, b), d = far(p.table, x, z);
      if (y < -0.006) say(`card ${tag(q.c)} goes under the cloth (${y.toFixed(3)})`);
      if ((d > 0.1 && y < (q.c.off ? 0.17 : 0.24) && d < 0.9) || (d > 0.03 && y < 0.06 && d < 0.9)) say(`card ${tag(q.c)} leaves the cloth by ${d.toFixed(2)} at ${x.toFixed(2)},${z.toFixed(2)} height ${y.toFixed(2)}` + spot(q.c) + why(q.c));
    }
    for (const c of p.chips) {
      const d = far(p.table, c.x, c.z);
      if (c.off) { if (c.y > -0.9 && d > -0.1 && d < 0.75 && c.y < 0.2) say(`chip ${c.v} goes through the rail (${d.toFixed(2)}, height ${c.y.toFixed(2)})`); continue; }
      if (c.y > -1 && c.y < CHIP_H / 2 * c.s - 0.004) say(`chip ${c.v} goes under the cloth {${c.x} ${c.y} ${c.z}} ${c.pile} ${c.legs}`);
      if (c.y > -1 && d + CHIP_R * c.s > 0.1) say(`chip ${c.v} leaves the cloth by ${(d + CHIP_R * c.s).toFixed(2)} at ${c.x.toFixed(2)},${c.z.toFixed(2)}`);
      for (const q of planes) {
        const x = c.x - q.c.x, y = c.y - q.c.y, z = c.z - q.c.z;
        if (x * x + y * y + z * z > 0.9 * q.c.s * q.c.s) continue;
        for (let k = 0; k < 9; k++) { const rx = x + (k < 8 ? Math.cos(k * Math.PI / 4) * CHIP_R * 0.85 * c.s : 0), rz = z + (k < 8 ? Math.sin(k * Math.PI / 4) * CHIP_R * 0.85 * c.s : 0); if (Math.abs(dot(q.u, rx, y, rz)) < q.w * 0.97 && Math.abs(dot(q.v, rx, y, rz)) < q.h * 0.97 && Math.abs(dot(q.n, rx, y, rz)) < CHIP_H * 0.3 * c.s) { say(`chip ${c.v} (${c.legs ? "moving" : "resting"}) and card ${tag(q.c)} (${q.c.legs ? "moving" : "resting"}) go through each other {${c.x.toFixed(2)} ${c.y.toFixed(3)} ${c.z.toFixed(2)} ${c.s}} ${c.pile}` + spot(q.c) + why(q.c)); break; } }
      }
    }
    const piles = new Map(); // at rest no pile stands in another
    for (const c of p.chips) if (!c.legs && c.pile) { const q = piles.get(c.pile) ?? piles.set(c.pile, []).get(c.pile); if (c.foot) q.push(c); }
    if (window.STATIC) for (const q of p.room) { if (!piles.has(q.pot)) piles.set(q.pot, []); piles.get(q.pot).push(q); for (const c of planes) { const x = q.x - c.c.x, z = q.z - c.c.z; if (Math.hypot(Math.max(0, Math.abs(dot(c.u, x, 0, z)) - c.w), Math.max(0, Math.abs(dot(c.v, x, 0, z)) - c.h)) < CHIP_R * q.s - 0.01) say(`a full ${q.pot} touches card ${tag(c.c)}`); } }
    const heaps = [...piles]; for (const c of p.discs) if (c.shown && !c.legs) heaps.push([c.what, [{ ...c, s: c.s * 0.86 }]]);
    if (window.STATIC) for (let i = 0; i < heaps.length; i++) for (let j = i + 1; j < heaps.length; j++) for (const a of heaps[i][1]) for (const b of heaps[j][1]) if (Math.hypot(a.x - b.x, a.z - b.z) < (a.s + b.s) * CHIP_R - 0.01) say(`${heaps[i][0]} stands in ${heaps[j][0]} by ${((a.s + b.s) * CHIP_R - Math.hypot(a.x - b.x, a.z - b.z)).toFixed(2)}`);
    if (window.STATIC) for (const d of p.discs) if (d.shown) for (const q of planes) { const x = d.x - q.c.x, z = d.z - q.c.z; if (Math.hypot(Math.max(0, Math.abs(dot(q.u, x, 0, z)) - q.w), Math.max(0, Math.abs(dot(q.v, x, 0, z)) - q.h)) < 0.2 * d.s - 0.02) say(`${d.what} touches card ${tag(q.c)}`); }
    if (window.STATIC) crowd(planes, p);
    // Cards through cards: cut now, or on the other side than a frame ago.
    const now2 = new Map();
    for (let i = 0; i < planes.length; i++) for (let j = i + 1; j < planes.length; j++) {
      const a = planes[i], b = planes[j];
      if (Math.hypot(a.c.x - b.c.x, a.c.y - b.c.y, a.c.z - b.c.z) > (a.c.s + b.c.s) * 0.57) continue;
      const k = a.c.n + "/" + b.c.n, s = side(a, b), t = side(b, a), wasS = sides.get(k);
      if (s === "cut" || t === "cut") say(`cards ${tag(a.c)} and ${tag(b.c)} cut through each other` + spot(a.c) + spot(b.c) + why(a.c) + why(b.c));
      else if (!leap && dt < 0.05 && wasS && s && wasS === -s) say(`cards ${tag(a.c)} and ${tag(b.c)} pass through each other` + spot(a.c) + spot(b.c) + why(a.c) + why(b.c));
      if (s && s !== "cut") now2.set(k, s);
    }
    sides = now2; was = p; leap = false;
  }
  window.lab = {
    frames: () => frames, lost, leap: () => { leap = true; }, moved: () => { fresh = true; },
    /** A new view is given. The table may only skip what is under way when it has a reason to. */
    give(v, you, may) {
      const s = window.scene, p = s.pieces(), all = [...p.cards, ...p.chips, ...p.discs].filter((c) => c.legs), board = p.cards.filter((c) => /^b:/.test(c.key ?? "")), cuts = s.cuts();
      const why = asked || all.some((c) => c.ends - now > 3100) || board.some((c) => c.legs && c.ends - now > 2100);
      s.sync(v, you); window.view = v;
      if (s.cuts() > cuts) { leap = true; cut++; if (!why) say("skips to the end without a reason"); if (asked) crowded++; else reasons.push(all.sort((a, b) => b.ends - a.ends).slice(0, 3).map((c) => `${c.key ?? c.pile ?? c.what} ${Math.round(c.ends - now)}`).join(", ") + (board.length ? "; board " + Math.round(Math.max(...board.map((c) => (c.legs ? c.ends - now : 0)))) : "")); }
      asked = true;
    },
    cuts: () => [cut, crowded], reasons,
    /** Lets time go on. Every frame is measured. */
    run(ms, dt = 1000 / 60) {
      for (let left = ms; left > 0.01; left -= dt) {
        const d = Math.min(dt, left); now += d;
        const list = wants; wants = []; if (list.length) asked = false;
        for (const [, f] of list) f(now);
        if (list.length) { measure((d + late) / 1000); late = 0; }
      }
      return lost.splice(0);
    },
    /** Time passes, but the page is held up and draws nothing. */
    hold(ms) { now += ms; late += ms; },
    settle() { let n = 0; while (!window.scene.idle() && n++ < 200) lab.run(100); if (!window.scene.idle()) say("never comes to rest"); lab.run(50); return lost.splice(0); },
    asks: () => wants.length,
  };
  const lab = window.lab;
  window.build = async (canvas, size) => { const { createScene } = await import("/poker/scene.js"); const s = await createScene(canvas, {}); s.resize(...size); return s; };
  /** The table at rest against one built from the same view. */
  window.same = async (v, you, size, base) => {
    const bad = [], a = window.scene.pieces(), sumsA = window.scene.sums(), c2 = window.spare ??= document.createElement("canvas");
    const other = window.second ??= await window.build(c2, size);
    other.resize(...size);
    other.sync({ ...v, hand: -5, phase: "wait", board: [], pots: [], players: [], results: null }, you); // forget everything
    other.sync(base, you); // the chairs were given out here
    Object.defineProperty(document, "hidden", { value: true, configurable: true }); other.sync(v, you); Object.defineProperty(document, "hidden", { value: false, configurable: true });
    lab.run(0.1);
    const b = other.pieces(), sumsB = other.sums(), off = (p, q) => Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y), Math.abs(p.z - q.z), Math.abs(p.s - q.s));
    if (a.key !== b.key) bad.push(`shape ${a.key}, should be ${b.key}`);
    if (off({ ...a.cam, s: 1 }, { ...b.cam, s: 1 }) > 0.002) bad.push(`camera ${JSON.stringify(a.cam)} should be ${JSON.stringify(b.cam)}`);
    const want = new Map(b.cards.map((c) => [c.key, c]));
    for (const c of a.cards) {
      const q = want.get(c.key); want.delete(c.key);
      if (!q) { bad.push(`card ${c.key ?? "loose"} ${c.id ?? ""} left over`); continue; }
      if (!c.shown) bad.push(`card ${c.key} unseen`);
      if (off(c, q) > 0.001 || Math.abs(c.r - q.r) > 0.001 || Math.abs(c.tip - q.tip) > 0.001 || Math.abs(c.bend - q.bend) > 0.001) bad.push(`card ${c.key} at ${c.x.toFixed(3)},${c.y.toFixed(3)},${c.z.toFixed(3)} should be ${q.x.toFixed(3)},${q.y.toFixed(3)},${q.z.toFixed(3)}`);
      if (Math.cos(c.flip) * Math.cos(q.flip) < 0.99 || c.id !== q.id || c.printed !== q.printed) bad.push(`card ${c.key} shows ${c.id} ${Math.cos(c.flip) > 0 ? "up" : "down"}, should be ${q.id} ${Math.cos(q.flip) > 0 ? "up" : "down"}`);
      if (Math.abs(c.dim - q.dim) > 0.001) bad.push(`card ${c.key} shade`);
    }
    for (const k of want.keys()) bad.push(`card ${k} missing`);
    for (const k of new Set([...Object.keys(sumsA), ...Object.keys(sumsB)])) if ((sumsA[k] ?? 0) !== (sumsB[k] ?? 0)) bad.push(`${k} holds ${sumsA[k] ?? 0}, should be ${sumsB[k] ?? 0}`);
    // Chips may be other ones for the same amount, but each pile starts at the same spot and nothing floats.
    for (const c of a.chips) {
      const low = CHIP_H / 2 * c.s;
      if (c.off || c.legs) bad.push(`chip ${c.v} still on its way`);
      if (c.y > low + 0.004 && !a.chips.some((q) => q !== c && Math.hypot(q.x - c.x, q.z - c.z) < 0.05 && Math.abs(c.y - q.y - (CHIP_H + 0.002) * c.s) < 0.004)) bad.push(`chip ${c.v} floats at ${c.x.toFixed(2)},${c.y.toFixed(2)},${c.z.toFixed(2)}`);
      if ((c.y <= low + 0.004) !== c.foot) bad.push(`shade under chip ${c.v}`);
      const twin = a.chips.find((q) => q !== c && Math.hypot(q.x - c.x, q.z - c.z) < 0.3 * c.s && Math.abs(c.y - q.y) < CHIP_H * 0.6 * c.s);
      if (twin) bad.push(`two chips in one place (${a.key}) at ${c.x.toFixed(2)},${c.z.toFixed(2)} (${c.pile} ${twin.pile})`);
      if (!b.chips.some((q) => Math.hypot(q.x - c.x, q.z - c.z) < 1.5 && Math.abs(q.s - c.s) < 0.001)) bad.push(`chip ${c.v} far from any pile`);
    }
    for (const [x, y] of [[b, a], [a, b]]) for (const d of x.discs) if (d.shown && !y.discs.some((q) => q.shown && q.what === d.what && off(d, q) < 0.001 && Math.abs(d.r - q.r) < 0.001)) bad.push(`${d.what} ${x === a ? "left over or in the wrong place" : "missing"}`);
    return bad;
  };
  /** Idle is still: nothing asks for another frame and nothing has moved. */
  window.quiet = () => { lab.run(60); const a = JSON.stringify(window.scene.pieces()), n = lab.asks(); lab.run(400); return (n || lab.asks() ? ["asks for frames at rest"] : []).concat(a === JSON.stringify(window.scene.pieces()) ? [] : ["moves at rest"]); };
}

const BREAKS = {
  jump: "(p, n) => { if (n % 90 === 60) for (const c of p.cards) c.x += 1.6; }", sink: "(p) => { for (const c of p.cards) if (c.legs) c.y -= 0.05; }", cut: "(p) => { const [a, b] = p.cards.filter((c) => c.key?.startsWith('p:p0')); if (a && b && a.legs) a.r += 0.2, a.flip += 0.4; }",
  face: "(p) => { for (const c of p.cards) if (c.legs && c.key?.startsWith('b:')) c.flip = 0; }", left: "", idle: "", again: "",
};
/** Leaps are right only when the view could not have come next. Written apart from the scene. */
const ORDER = ["wait", "deal", "bet", "street", "showdown", "pay"];
const leaps = (a, b) => !a || (a.hand !== b.hand ? b.hand !== a.hand + 1 || b.board.length > 0
  : (b.board.length !== a.board.length && b.phase !== "wait" && !(a.board.length === 0 && b.board.length === 3) && !(a.board.length >= 3 && b.board.length === a.board.length + 1))
    || (b.phase !== "wait" && ORDER.indexOf(b.phase) < ORDER.indexOf(a.phase) && !(a.phase === "street" && b.phase === "bet")));

async function play(k, size, seats, seed, hands, style) {
  const [w, h, top, bottom] = SIZES[size], page = await (await k.browser.newContext({ viewport: { width: w, height: h } })).newPage(), errors = watch(page), rng = random(seed), pick = (l) => l[rng() * l.length | 0];
  await page.route("**/film", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><canvas></canvas>" }));
  await page.addInitScript(lab);
  await page.goto(k.base + "/film");
  let box = [w, h, top, bottom];
  await page.evaluate(async (s) => { window.scene = await window.build(document.querySelector("canvas"), s); }, box);
  if (BREAKS[process.env.BREAK]) await page.evaluate((f) => { window.BREAK = (0, eval)(f); }, BREAKS[process.env.BREAK]);
  const t = P.createTable({ settings: { smallBlind: 5, turnTime: 0, minBuy: 200, maxBuy: 10000, ...GAME } });
  let held = 0, base = null, clock = 1e6, next = seats, you = "p0", sent = null, stops = 0, faults = [], trail = [], views = 0, seen = {};
  for (let i = 0; i < seats; i++) P.addPlayer(t, "p" + i, seats === 2 ? i * 4 : i, pick([200, 400, 1000, 1000, 2500]));
  const ctx = () => ({ now: clock, deck: () => { const d = [...DECK]; for (let i = 51; i > 0; i--) { const j = rng() * (i + 1) | 0; [d[i], d[j]] = [d[j], d[i]]; } return { cards: d, proof: null }; } });
  const dt = style === "slow" ? 100 : 1000 / 60;
  const note = (list, where) => { for (const f of list) faults.push(`${f}   [${where}: ${trail.slice(-4).join(" > ")}]`); };
  const run = async (ms) => note(await page.evaluate(([ms, dt]) => window.lab.run(ms, dt), [ms, dt]), "in flight");
  const send = async (v) => {
    if (leaps(sent, v)) await page.evaluate(() => window.lab.leap());
    if (!base || base.you !== you || base.v.hand !== v.hand || v.phase === "wait") base = { v, you };
    const late = await page.evaluate(([v, you]) => { window.lab.give(v, you); return window.lab.reasons.splice(0); }, [v, you]); sent = v; views++; if (process.env.CUTS) for (const f of late) console.log("   0x cut", style, f, "|", trail.slice(-4).join(" > "));
  };
  const compare = async (what) => {
    note(await page.evaluate(() => window.lab.settle()), "coming to rest");
    if (process.env.BREAK === "left") await page.evaluate(() => { const p = window.scene.pieces, s = window.scene; s.pieces = () => { const r = p(); r.cards.push({ ...r.cards[0], key: "b:9" }); return r; }; });
    note(await page.evaluate(([v, you, s, b]) => window.same(v, you, s, b), [sent, you, box, base.v]), "at rest, " + what);
    if (process.env.BREAK === "idle") await page.evaluate(() => { const f = () => window.requestAnimationFrame(f); f(); });
    note(await page.evaluate(() => window.quiet()), "idle"); stops++;
  };
  await send(P.viewFor(t, you)); await run(300);
  for (let step = 0; t.hand <= hands && step < hands * 70; step++) {
    let did = "", wait = 0;
    if (t.phase === "bet") {
      const c = P.choices(t, t.turn.id), x = rng(), bold = rng() < 0.3;
      wait = style === "quick" ? 30 + rng() * 150 : 150 + rng() * 900;
      if (c.canRaise && x < 0.25) { P.act(t, t.turn.id, { move: "raise", to: bold ? c.max : Math.min(c.max, c.min + 5 * (rng() * 20 | 0)) }, ctx()); did = bold ? "all in" : "raise"; }
      else if (c.check) { P.act(t, t.turn.id, { move: "check" }, ctx()); did = "check"; }
      else if (x < 0.5) { P.act(t, t.turn.id, { move: "fold" }, ctx()); did = "fold"; } else { P.act(t, t.turn.id, { move: "call" }, ctx()); did = "call"; }
    } else { const due = P.nextDeadline(t); if (due !== null) { wait = Math.max(0, due - clock); clock = Math.max(clock, due); } did = "tick"; }
    if (style === "flood") { if (held > 0) held--; else { await run(wait); if (rng() < 0.12) { held = 4 + rng() * 12 | 0; await page.evaluate((ms) => window.lab.hold(ms), 2000 + rng() * 7000); trail.push("held up"); } } }
    if (style === "quick" || style === "server" || style === "twice" || style === "slow" || style === "stall") {
      if (style === "stall" && rng() < 0.3 && wait > 100) { const cut = Math.min(wait, rng() * 400); await run(cut); await page.evaluate(() => window.lab.hold(500)); await run(Math.max(17, wait - cut - 500)); } else if (wait) await run(wait);
    }
    if (did === "tick") P.tick(t, ctx());
    if (rng() < 0.05) {
      const p = pick(t.players), what = pick(["leave", "leave", "sit", "rebuy", "show", "out"]);
      if (what === "leave" && p && t.players.length > 2 && p.id !== you) { P.removePlayer(t, p.id, ctx()); did += " leave"; }
      if (what === "sit") { const spot = [0, 1, 2, 3, 4, 5, 6, 7].find((s) => !t.players.some((q) => q.spot === s)); if (spot !== undefined && t.players.length < seats) { P.addPlayer(t, "p" + next++, spot, 600); did += " sit"; } }
      if (what === "rebuy" && p) P.rebuy(t, p.id, 200); if (what === "show" && p) P.show(t, p.id); if (what === "out" && p) P.sitOut(t, p.id, true, ctx());
    }
    if (t.phase !== "bet" && P.nextDeadline(t) === null) for (const p of t.players) { if (!p.chips) P.rebuy(t, p.id, 400); if (p.sittingOut) P.sitOut(t, p.id, false, ctx()); }
    for (let s = 0; t.players.length < 2 && s < 8; s++) if (!t.players.some((q) => q.spot === s)) P.addPlayer(t, "p" + next++, s, 600);
    if (!t.players.some((p) => p.id === you)) { you = t.players[0].id; sent = null; }
    const v = P.viewFor(t, you); seen[v.phase + (v.pots.length > 1 ? "+side" : "")] = 1; if (v.results?.some((r) => r.winners.length > 1)) seen.split = 1; if (v.twice !== null) seen["twice" + v.twice] = 1; for (const b of v.bonus ?? []) seen[b.kind] = 1; if (v.bomb) seen.bomb = 1;
    trail.push(`${v.hand}:${did}:${v.phase}${v.step ? "/" + v.step : ""}:${v.board.length}`);
    if (style === "burst" && rng() < 0.34) { trail[trail.length - 1] = "(" + trail.at(-1) + ")"; continue; }
    await send(v);
    if (style === "twice") { // the same again, now and in the middle of a motion: nothing may start over
      const before = await page.evaluate(() => JSON.stringify(window.scene.pieces()));
      await page.evaluate(([v, you, again]) => { window.scene.sync(v, you); if (again) for (const c of window.scene.pieces().cards) c; }, [v, you, process.env.BREAK === "again"]);
      let after = await page.evaluate(() => JSON.stringify(window.scene.pieces())); if (process.env.BREAK === "again") after += " ";
      if (before !== after) note(["the same view again changed what was under way"], "twice");
      const ms = 40 + rng() * 300; await run(ms);
      const a = await page.evaluate(() => window.scene.pieces()); await page.evaluate(([v, you]) => window.scene.sync(v, you), [v, you]); const b = await page.evaluate(() => window.scene.pieces());
      if (JSON.stringify([a.cards, a.chips]) !== JSON.stringify([b.cards, b.chips])) note(["the same view in mid-motion changed what was under way"], "twice");
    }
    if (style === "burst" && rng() < 0.75) await run(rng() < 0.6 ? rng() * 60 : rng() * 900);
    const x = held ? 1 : rng();
    if (x < 0.03) { // the browser's bar comes or goes, or the phone is turned, while things move
      await run(80 + rng() * 300);
      if (rng() < 0.5) { const [base] = Object.values(SIZES).filter((s) => s[0] === box[0]); box = [...base]; if (rng() < 0.7) box[1] -= 56; } else { const s = SIZES[pick(Object.keys(SIZES))]; box = [...s]; await page.evaluate(() => window.lab.leap()); }
      trail.push("resize " + box.slice(0, 2)); await page.evaluate(() => window.lab.moved()); await page.evaluate((s) => window.scene.resize(...s), box); await page.evaluate(() => { if (!window.scene.pieces().cards.some((c) => c.legs) && !window.scene.pieces().chips.some((c) => c.legs)) window.lab.leap(); });
    } else if (x < 0.05) { // the tab is hidden for some seconds
      await run(rng() * 300); trail.push("hidden");
      await page.evaluate((ms) => { window.lab.leap(); Object.defineProperty(document, "hidden", { value: true, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); window.lab.hold(ms); Object.defineProperty(document, "hidden", { value: false, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); }, 1000 + rng() * 4000);
      await run(100);
    }
    if (!held && rng() < (style === "burst" ? 0.18 : 0.07)) { await page.evaluate(() => 0); await compare(style); await page.evaluate(() => 0); }
    if (faults.length > 400) break;
  }
  await compare("the end");
  const frames = await page.evaluate(() => window.lab.frames()), [cut, crowded] = await page.evaluate(() => window.lab.cuts());
  if (errors.length) faults.push(...new Set(errors));
  if (process.env.ALL) for (const f of faults) console.log(f);
  const kinds = new Map(); for (const f of faults) { const key = f.split("   [")[0].split(" {")[0].replace(/-?\d+(\.\d+)?/g, "#").replace(/=\w+/g, ""); const e = kinds.get(key) ?? [0, f]; e[0]++; kinds.set(key, e); }
  console.log(`${size} ${seats} seats, ${style}, seed ${seed}: ${t.hand - 1} hands, ${views} views, ${stops} stops compared, ${frames} frames measured, skipped ahead ${cut}x, ${crowded}x for two views between pictures (${Object.keys(seen).join(" ")}): ${faults.length ? faults.length + " FAULTS" : "all right"}`);
  for (const [n, f] of [...kinds.values()].sort((a, b) => b[0] - a[0]).slice(0, 14)) console.log(`   ${n}x ${f}`);
  await page.context().close();
  return faults.length;
}

/** The fullest table there can be, standing still: does anything stand in anything else? */
async function layout(k) {
  let wrong = 0;
  for (const [name, [w, h, top, bottom]] of Object.entries({ ...SIZES, ...MORE })) {
    const page = await (await k.browser.newContext({ viewport: { width: w, height: h } })).newPage(); watch(page);
    await page.route("**/film", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><canvas></canvas>" })); await page.addInitScript(lab); await page.goto(k.base + "/film");
    await page.evaluate(async (s) => { window.STATIC = s; window.scene = await window.build(document.querySelector("canvas"), s); }, [w, h, top, bottom]);
    const found = new Map(); let serial = 1;
    for (let n = 2; n <= 8; n++) for (const kind of GAME.twice ? ["show", "side", "allin", "three", "four", "six"] : ["bets", "river", "show", "side", "allin", "three", "four", "six", "folded", "some"]) for (let b = 0; b < n; b++) {
      const cards = [...DECK].reverse(), board = kind === "bets" || kind === "folded" ? [] : ["2S", "3S", "4S", "5S", "6S"], up = kind === "show" || kind === "side" || kind === "allin" || kind === "three" || kind === "four" || kind === "six";
      const both = GAME.twice ? { twice: [0, 3, 4][b % 3], board2: [...board.slice(0, [0, 3, 4][b % 3]), "7S", "8S", "9S", "10S", "JS"].slice(0, 5) } : {}, view = { ...both, settings: { game: GAME.game }, hand: serial += 3, phase: "bet", step: null, street: "river", board, button: "p" + b, buttonSpot: b, turn: null, results: null, pots: kind === "bets" || kind === "folded" ? [] : kind === "side" ? [{ amount: 1355 }, { amount: 1465 }] : kind === "four" || kind === "six" ? [1355, 965, 845, 1290, 1155, 760].slice(0, kind === "six" ? 6 : 4).map((amount) => ({ amount })) : kind === "allin" || kind === "three" ? [{ amount: 1355 }, { amount: 965 }, { amount: 845 }] : [{ amount: 3985 }],
        players: Array.from({ length: n }, (_, i) => { const out = (kind === "folded" && i && i < n - 1) || (kind === "some" && i % 3 === 1), all = kind === "allin" && i % 2 === 0; return { id: "p" + i, spot: i, chips: all ? 0 : [1235, 8885, 4440, 3888][(i + b) % 4], bet: up || GAME.twice ? 0 : [1385, 60, 3888][i % 3], total: 2000, state: out ? "folded" : all ? "allin" : "in", shown: up, cards: out ? null : up || !i ? Array.from({ length: HOLES }, () => cards.pop()) : Array(HOLES).fill(null) }; }) };
      const bad = await page.evaluate((v) => { window.lab.leap(); window.view = v; window.scene.sync(v, "p0"); return window.lab.run(17); }, view);
      for (const f of bad) { const key = `${n} ${kind}: ` + f.replace(/=\w+/g, "").replace(/ at -?[\d.]+,-?[\d.]+.*/, "").replace(/chip \d+/, "chip"); if (!found.has(key)) found.set(key, f); }
    }
    console.log(name, found.size ? found.size + " touches" : "nothing touches"); for (const [key, f] of [...found].slice(0, Number(process.env.TOP ?? 40))) console.log("   " + key + "   " + (f.match(/ at .*/) ?? [""])[0]);
    wrong += found.size; await page.context().close();
  }
  return wrong;
}

const [size = "all", seats = "all", seed = "1", hands = "5"] = process.argv.slice(2), styles = process.env.STYLE ? [process.env.STYLE] : STYLES, k = await setup();
let wrong = 0;
try { if (size === "layout") wrong = await layout(k); else for (const z of size === "all" ? Object.keys(SIZES) : [size]) for (const n of seats === "all" ? [2, 6, 8] : [Number(seats)]) for (const s of styles) wrong += await play(k, z, n, Number(seed) * 100 + n, Number(hands), s); } finally { await k.done(); }
console.log(wrong ? `${wrong} faults` : "No motion was thrown off, and the table always came to rest in the right place");
process.exit(wrong ? 1 : 0);
