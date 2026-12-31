// The Poker table in 3D. sync(view, you) is given what the server says; every motion is worked out from
// what is lying on the table now and what the view says should be there. Nothing here decides the game.
//
// How it stays right: a card or chip always belongs to one named place, and the last leg of its path is
// always that place. So whatever is interrupted, skipped or doubled, everything ends where the view says.
//
// For the page:
//   resize(w, h, top, bottom)  all optional; top and bottom are the pixels the bars take
//   where(id)      -> {x, y, w, h, edge, cards}  middle and size of the place kept free for a player's plate, which
//                     covers no card, chip or neighbour; edge is "left", "right", "top" or "bottom", the side of the
//                     screen it sits by; cards is the box {x, y, w, h} (left, top) of that player's cards, against the plate
//   wherePlate(id) -> the same without the cards. Chips and folded cards go under the plate: it must be drawn over the table
//   whereBet(id)   -> {x, y}  middle of the number beside or under a bet
//   whereTotal()   -> {x, y}  middle of the one number for everything in the middle; wherePot(i) for a single pot
//                     null while no chips lie there yet, so that no amount is named before it is there
//   whereBoard(), whereCards(id) -> {x, y, w, h}   middle and size of the board, or of one hand. Run twice, whereBoard() is
//                     the box round both rows; whereBoard(0) is the upper row alone, whereBoard2() the lower one or null.
//                     Cards both boards share lie once, halfway between the rows, and are part of both boxes
//   stage()        -> what is being paid right now: {pots: [i, ...]} rows of view.results, {bonus: i} one of view.bonus, or null
//   landed(card)   -> that card is lying face up, or all is at rest. landed() with nothing: every card has come to rest
//   finish()       puts everything where it belongs at once      dispose()  takes the table down
import * as T from "../blackjack/three.js";
import { KINDS, cardsIn } from "./games.js";
import { bigBet, isGreat, isMonster } from "./great.js";
import { createAllIn } from "./allin.js";
import { createKit, W, H, THIN, CHIP_R, CHIP_H, FELT, PRINT, VALUES } from "./kit.js";

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const mix = (a, b, t) => a + (b - a) * t;
const clamp = (t) => Math.min(1, Math.max(0, t));
// How things move: pitched and slowed by the cloth, set down by a hand, pushed by a hand.
const pitch = (t) => 1 - (1 - t) ** 2.3;
const LAYER = 0.014; // between the cards of a packet
const both = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const soft = (t) => t * t * (3 - 2 * t);
const shove = (t) => (t < 0.3 ? t * t / 0.3 : 1 - (1 - t) ** 2 / 0.7);
/**
 * How long everything takes, in milliseconds. Each big moment has its own line, so one can be changed without the others.
 * The waits fit the server's clock: one thing at a time, each slow enough to follow, and a short rest before the next.
 */
export const TIMES = {
  deal: { gap: 260, pitch: 640, look: 240, turn: 820, lift: 0.36 },
  bet: { push: 860, raked: 820, returned: 860 },
  allIn: { push: 1150 },
  fold: { turn: 420, slide: 900 },
  flop: { after: 180, slide: 600, gap: 170, beat: 260, turn: 720, each: 480, tense: 500 },
  turn: { slide: 600, beat: 280, turn: 760, tense: 700, tenseTurn: 1000 },
  river: { slide: 600, beat: 420, turn: 800, peel: 2000 },
  show: { turn: 900, next: 420, most: 1260 }, // everybody all in: one hand after another, however many there are
  check: { up: 210, down: 170, lift: 0.5 }, // two taps with the cards
  champion: { wait: 300 },
  win: { pot: 4800, read: 1500, unseen: 800, swept: 250, cut: 520, push: 1300, round: 1750, stop: 140, draw: 700, share: 220, rise: 200, lift: 760, one: 210 },
  monster: { out: 760, each: 90, hold: 1150, back: 640, all: 3200 }, // four of a kind or better: its five cards hang in the air
  twice: { part: 720, gap: 110, each: 300, beat: 380, look: 1300, peel: 1700, cut: 560 },
  bomb: { push: 1000, posted: 900, raked: 1320 },
  side: { all: 4200, wait: 260, out: 860, beat: 90, along: [1350, 1700], apart: 90, rest: 180, home: 700, room: 480 },
  next: { flip: 420, away: 600, gather: 680, far: 75, posted: 400, deal: 420, button: 1100, along: 760 },
};
const late = (t) => both(clamp((t - 0.6) / 0.4));
/** A pile pushed with both hands: the higher a chip, the later it follows, and the further it slips on when the pile stops. `high` is 0 to 1, `far` the way it goes. */
const SLIP = 0.06, STOP = 0.72;
const shoved = (high, far) => (t) => {
  const a = clamp((t - 0.05 * high) / STOP), b = clamp((t - STOP) / (1 - STOP));
  return shove(a) + Math.sin(Math.PI * b) * (1 - b) * high * SLIP / Math.max(0.5, far);
};
/** The slow turn of a last card: one long side is peeled up, held for a beat, then the card goes over. Gives [how far over, 0 to 1, and how bent]. */
const peeled = (t) => { const up = t < 0.46 ? both(t / 0.46) : 1, on = both(clamp((t - 0.62) / 0.38)); return [mix(0.135 * up, 1, on), up * 0.5 * (1 - on) + Math.sin(Math.PI * on) * 0.3]; };
const glide = (t) => 1 - (1 - t) ** 2;
const jitter = (i, k) => Math.sin(i * 12.9 + k * 7.3);
const DIA = CHIP_R * 2.07, FACE_DOWN = Math.PI;

/** Chips for an amount, biggest first. */
function chipsFor(n) {
  const list = [];
  for (const v of VALUES) while (n >= v) { list.push(v); n -= v; }
  return list;
}
const SMALLER = { 100000: [25000, 4], 25000: [5000, 5], 5000: [1000, 5], 1000: [500, 2], 500: [100, 5], 100: [50, 2], 50: [10, 5], 10: [5, 2] };
/** The same amount in enough chips to look like something. */
function rich(n, least = 13, low = 10) {
  const list = chipsFor(n);
  while (list.length < least) {
    const i = list.findIndex((v) => SMALLER[v] && v > low);
    if (i < 0) break;
    const [v, k] = SMALLER[list[i]];
    list.splice(i, 1, ...Array(k).fill(v));
    list.sort((a, b) => b - a);
  }
  return list;
}
const sum = (list) => { let n = 0; for (const c of list) n += c.v; return n; };

// ---- where everything goes ----
// Seats go round clockwise from your left: 0 low left, 1 left, 2 high left, 3 top, 4 high right, 5 right, 6 low right.
const SLOTS = [[], [3], [2, 4], [1, 3, 5], [1, 2, 4, 5], [1, 2, 3, 4, 5], [0, 1, 2, 4, 5, 6], [0, 1, 2, 3, 4, 5, 6]];
// How far apart the cards of a hand lie, by how many there are: unseen ones, the others' shown ones, which hardly cover
// each other, and your own. `turn` is how far each is turned against the next, `tuck` how far apart they go under a plate.
const HANDS = {
  2: { fan: 0.3, open: 0.64, mine: 0.68, turn: [0.16, 0.03, 0.03], tuck: 0.3, land: 0.36, twist: 0.2, back: 0.03, bow: 0, air: [1.1, 1.02] },
  3: { fan: 0.25, open: 0.54, mine: 0.65, turn: [0.12, 0.025, 0.04], tuck: 0.25, land: 0.31, twist: 0.15, back: 0.02, bow: 0, air: [1.18, 1.04] },
  4: { fan: 0.2, open: 0.46, mine: 0.62, turn: [0.09, 0.02, 0.05], tuck: 0.2, land: 0.26, twist: 0.11, back: 0.015, bow: 0.015, air: [1.24, 1.05] },
  5: { fan: 0.165, open: 0.42, mine: 0.58, turn: [0.07, 0.018, 0.045], tuck: 0.165, land: 0.22, twist: 0.09, back: 0.012, bow: 0.015, air: [1.28, 1.05] },
  6: { fan: 0.14, open: 0.38, mine: 0.54, turn: [0.058, 0.016, 0.04], tuck: 0.14, land: 0.19, twist: 0.075, back: 0.01, bow: 0.015, air: [1.32, 1.06] },
};
/** The plate kept free for every player, in pixels: the same for all of them. */
const plateSize = (w, room) => (w >= 700 && room >= 420 ? { w: 150, h: 52 } : { w: Math.min(120, Math.floor((w - 16) / 3)), h: room < 400 && w < 360 ? 40 : 44 });
// Where room is short the shared cards give way last, then your own; the others' hands first.
const GIVE = { board: 0.55, mine: 0.75 };
/** The shape of the table for a screen: upright, or wide. A and B are half its width and depth. */
function shape(w, room) {
  const plate = plateSize(w, room), tall = w / room < 1.25, under = room >= (tall ? 420 : 400); // on a low screen your own plate stands beside your cards
  return tall
    ? { kind: "tall", plate, under, tilt: 0.28, lean: 0.1, n: 4.8, A: 2.45, B: 3, unit: w / 5.07, size: { hidden: 0.098 * w, shown: 0.128 * w, board: 0.236 * w, mine: 0.29 * w, bet: 0.056 * w, pot: 0.056 * w } }
    : { kind: "wide", plate, under, tilt: 0.5, lean: 0.16, n: under ? 2.9 : 4, A: 5, B: 2.74, unit: 0, size: { hidden: 0.118 * room, shown: 0.15 * room, board: 0.235 * room, mine: 0.262 * room, bet: under ? 0.052 * room : 0.058 * room, pot: under ? 0.056 * room : 0.058 * room } };
}

export async function createScene(canvas, { onFrame = () => {}, onChange = () => {}, sound = () => {} } = {}) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.toneMapping = T.NeutralToneMapping;
  const scene = new T.Scene();
  scene.background = new T.Color("#0A0807");
  const camera = new T.PerspectiveCamera(32, 1, 1, 90);

  const ambient = new T.AmbientLight("#F2EFE8", 0.5);
  scene.add(ambient);
  const lamp = new T.SpotLight("#FFF4E2", 260, 0, 0.62, 0.75, 1.7);
  lamp.castShadow = true;
  const shadowSize = Math.min(innerWidth, innerHeight) < 600 ? 1024 : 2048;
  lamp.shadow.mapSize.set(shadowSize, shadowSize);
  lamp.shadow.camera.near = 3; lamp.shadow.camera.far = 20;
  lamp.shadow.bias = -0.0006; lamp.shadow.normalBias = 0.01; lamp.shadow.radius = 4;
  scene.add(lamp, lamp.target);
  let glow = null;
  { // A dark card room with lamps over the table: only seen as reflections and soft fill.
    const room = new T.Scene(), box = new T.BoxGeometry(1, 0.1, 1);
    const lampBox = (w, d, x, y, z, power, tint = "#FFF1DC") => { const m = new T.Mesh(box, new T.MeshBasicMaterial({ color: new T.Color(tint).multiplyScalar(power) })); m.scale.set(w, 1, d); m.position.set(x, y, z); room.add(m); };
    room.background = new T.Color("#0B0D0C");
    lampBox(6, 1.4, 0, 6, 4.5, 15); lampBox(1.2, 5, -7, 5, 3, 7); lampBox(1.2, 5, 7, 5, 3, 7); lampBox(9, 0.4, 0, 1.6, -10, 5, "#FFE2BD");
    const maker = new T.PMREMGenerator(renderer);
    glow = maker.fromScene(room, 0.03);
    scene.environment = glow.texture;
    scene.environmentIntensity = 0.55;
    maker.dispose(); box.dispose();
    for (const m of room.children) m.material.dispose();
  }

  // ---- time: things with a path, a camera, and nothing else ----
  let raf = 0, dead = false, still = false; // still: no sounds and no motion, everything goes straight to its place
  const moving = [];
  const poke = () => { if (!dead) raf ||= requestAnimationFrame(frame); };
  const kit = await createKit(renderer, scene, poke);
  const { Geometry, sheet, setCard, setChip } = kit;
  const show = createAllIn(T, { scene, kit, sheet, lamp, ambient, canvas, sound: (name) => { if (!still) sound(name); }, onAir: () => onChange() }), shoved4 = new Map(); // when each all-in pile has stopped
  let holes = 2, fans = HANDS[2]; // two cards each, or four in Omaha
  /** Half the width of a whole hand of size s. */
  const halfWide = (s, fan = fans.fan) => (fan * (holes - 1) + W) / 2 * s;
  const mid = (k) => k - (holes - 1) / 2;
  /** Laid out in pairs, one for each board: the same width in all, the two of a pair closer together and the pairs apart. */
  const CLOSE = 0.7, inPairs = (k) => { const n = holes / 2; return k * CLOSE + Math.floor(k / 2) * (holes - 1) * (1 - CLOSE) / (n - 1) - (holes - 1) / 2; };
  let openUp = false; // a card of every hand lies face up, so all hands lie open from the start

  // The table's own clock. If a frame comes very late the clock waits, so things arrive late instead of leaping; it then
  // runs a little fast until it is level again.
  const LATE = 120;
  let seen = performance.now(), behind = 0;
  function time() {
    const real = performance.now(), gap = real - seen;
    seen = real;
    if (!moving.length && !glideEnd) behind = 0;
    else if (gap > LATE) behind += gap - LATE;
    else behind = Math.max(0, behind - gap * 0.12);
    return real - behind;
  }

  // How far the table may run behind the server. Later than that, or when several things came between two pictures, all
  // that is under way is put down at once and only the newest thing is shown (see `sync`).
  const CATCH = 6500, LAG = 7000;
  const endOf = (o) => (o.legs.length ? o.legs[o.legs.length - 1].at + o.legs[o.legs.length - 1].ms : 0);
  /** Adds a leg to a thing's path. It starts after `wait`, and never before the legs already there are done. */
  function go(o, to, { at = 0, ms = 500, ease = soft, lift = 0, curl = 0, spin = 0, via = null, rail = 0, pack = 0, team = null, flock = team, turn = null, path = null, block = null, rise = 0, big = 0, snd = null, how, end = null, endHow, done = null } = {}) {
    const now = time();
    let begin = Math.max(at, now);
    const busy = endOf(o);
    if (busy > begin) begin = busy; // what is in the air lands first
    o.rest = to;
    o.legs.push({ o, to, at: begin, ms, ease, lift, curl, spin, via, rail, pack, team, flock, turn, path, block, rise, big, snd, how, end, endHow, done, on: false, bumps: null, lvl: 0, seen: 0, turnTo: 0, x: 0, y: 0, z: 0, r: 0, flip: 0, tip: 0, s: 1, dim: 0 });
    if (!o.on) { o.on = true; moving.push(o); }
    poke();
    team?.push(o.legs[o.legs.length - 1]);
    block?.legs.push(o.legs[o.legs.length - 1]);
    return begin + ms;
  }
  /** The last place on a thing's path has moved. Under way it bends towards the new one from where it is. */
  function retarget(o, to) {
    const end = o.legs[o.legs.length - 1], was = end.to;
    o.rest = to;
    if (!end.on) { end.to = to; return; }
    if (Math.abs(was.x - to.x) + Math.abs(was.y - to.y) + Math.abs(was.z - to.z) + Math.abs(was.s - to.s) < 0.0005) return;
    const now = time(), u = end.ease(clamp((now - end.at) / end.ms)), via = end.via && { x: mix(end.via.x, was.x, u), z: mix(end.via.z, was.z, u) }; // what is left of the same curve
    o.legs[o.legs.length - 1] = { ...end, to, at: now, ms: Math.max(260, end.at + end.ms - now), ease: glide, lift: 0, curl: 0, spin: 0, via, path: null, block: null, snd: null, on: false, bumps: null };
  }
  function put(o, to) { o.legs.length = 0; o.rest = to; place(o, to); }
  function place(o, p) {
    if (o.g) { o.g.visible = true; setCard(o, p.x, p.y, p.z, p.r, p.flip, p.tip, p.s, p.dim, 0); }
    else if (o.v) setChip(o, p.x, p.y, p.z, p.r, p.s);
    else { o.x = p.x; o.z = p.z; o.r = p.r; o.m.position.set(p.x, p.y, p.z); o.m.rotation.y = p.r; o.m.scale.setScalar(p.s); o.m.visible = true; }
  }
  /** A leg starts: from where the thing is now, knowing what lies in its way. */
  function begin(o, g) {
    const to = g.to;
    g.on = true; g.seen = Infinity;
    g.x = o.x; g.y = o.g ? o.y - clear(o.flip, o.s) * (o.lean ? 0 : 1) : o.v ? o.y : o.m.position.y; g.z = o.z; g.r = o.g ? o.turn : o.r; g.flip = o.flip; g.tip = o.tip; g.s = o.g || o.v ? o.s : o.m.scale.x; g.dim = o.dim;
    if (o.g) {
      o.g.visible = true;
      // Cards always turn over the same way round, so that the two of a hand never cut through each other.
      g.turnTo = to.flip;
      if (!to.flip && g.flip >= FACE_DOWN) g.turnTo = FACE_DOWN * 2; else if (to.flip && !g.flip) g.flip = FACE_DOWN * 2;
    } else if (o.m) o.m.visible = true;
    g.lvl = g.rail > 0 ? g.y : to.y;
    if (!still) { g.bumps = bumpsFor(o, g); if (!g.via && !g.path && !g.pack && !g.rail && round(g)) g.bumps = bumpsFor(o, g); }
  }
  /** Legs that are done by now are put down and the next one starts. Everything does this before anything is drawn. */
  function ready(o, now) {
    while (o.legs.length) {
      const g = o.legs[0];
      if (now < g.at) return;
      if (!g.on) {
        begin(o, g);
        if (g.snd && !still && now - g.at < 250) sound(g.snd, g.how);
      }
      if (now - g.at < g.ms) return;
      o.legs.shift();
      place(o, g.to);
      if (g.end && !still && now - g.at - g.ms < 250) sound(g.end, g.endHow);
      g.done?.(o);
    }
  }
  /** Nothing drops faster than a hand sets it down, or is snatched up. */
  /** A heap goes over what is in its way as one: every chip is lifted by what the one that needs it most needs. */
  function block(g, now, t) {
    const b = g.block;
    if (b.now !== now) { b.now = now; b.lift = 0; for (const q of b.legs) if (q.on && q.bumps && q.o.legs[0] === q) { along(q, q.ease(t)); b.lift = Math.max(b.lift, over(q, px, pz)); } }
    return b.lift;
  }
  function fall(g, now, was, y) { const ms = now > g.seen ? now - g.seen : 999; g.seen = now; return Math.max(was - ms * 0.013, Math.min(was + ms * 0.014, y)); }
  /** Where it is on its path now. Returns false once there is no path left. Makes nothing. */
  function step(o, now) {
    if (o.legs.length) {
      const g = o.legs[0], to = g.to;
      if (now < g.at || !g.on) return true;
      const t = g.ms ? Math.min(1, (now - g.at) / g.ms) : 1;
      const u = g.ease(t), w = 1 - u, arc = Math.sin(Math.PI * t);
      along(g, u);
      const x = px, z = pz;
      const r = mix(g.r - g.spin, to.r, u), s = mix(g.s, to.s, u);
      if (o.g) {
        const [turned, bend] = g.turn ? g.turn(t) : [both(clamp((t - 0.1) / 0.8)), arc * g.curl], flip = mix(g.flip, g.turnTo, turned), low = mix(g.y, to.y - clear(to.flip, to.s), !g.rise ? u : to.y > g.y ? 1 - w ** 3 : u ** 3);
        const y = fall(g, now, o.y, Math.max(low + Math.max(g.team ? together(g.team, u) - (g.rise ? low - g.rise : 0) : over(g, x, z, g.spin ? 0.24 * s * w : 0), arc * g.lift) + clear(flip, Math.max(s, g.big)) + (g.turn ? Math.max(0, -Math.cos(flip) * bend) * W * W / 4 * s : 0), g.rail && !g.team ? edge(g, x, z, s) : 0)); // bent, its edge hangs lower
        // Cards turned together as one packet: each keeps its distance from the middle one.
        if (g.pack) setCard(o, x - Math.sin(flip) * g.pack * LAYER, y + (Math.cos(flip) - mix(-1, 1, u)) * g.pack * LAYER, z, r, flip, mix(g.tip, to.tip, u), s, 0, arc * g.curl);
        else setCard(o, x, y, z, r, flip, mix(g.tip, to.tip, u), s, mix(g.dim, to.dim, u), bend);
      } else {
        const y = g.rail ? g.lvl + overRail(x, z, over(g, x, z), clamp((g.rail > 0 ? Math.hypot(x - g.x, z - g.z) : Math.hypot(x - g.to.x, z - g.to.z)) / 0.35)) : fall(g, now, o.v ? o.y : o.m.position.y, mix(g.y, to.y, u) + Math.max(g.block ? block(g, now, t) : over(g, x, z), arc * g.lift));
        if (o.v) setChip(o, x, y, z, r, s);
        else { o.x = x; o.z = z; o.r = r; o.m.position.set(x, y, z); o.m.rotation.y = r; o.m.scale.setScalar(s); }
      }
      return true;
    }
    o.on = false;
    return false;
  }
  let px = 0, pz = 0;
  /** Where a path is on the cloth, u of the way: straight, or in a curve by way of `via`. */
  function along(g, u) {
    const w = 1 - u, to = g.to;
    if (g.path) { const p = g.path, k = u * (p.length / 2 - 1), n = Math.min(p.length / 2 - 2, k | 0) * 2, f = k - n / 2; px = mix(p[n], p[n + 2], f) + mix(g.x - p[0], to.x - p[p.length - 2], u); pz = mix(p[n + 1], p[n + 3], f) + mix(g.z - p[1], to.z - p[p.length - 1], u); return; }
    if (g.via) { px = w * w * g.x + 2 * w * u * g.via.x + u * u * to.x; pz = w * w * g.z + 2 * w * u * g.via.z + u * u * to.z; } else { px = mix(g.x, to.x, u); pz = mix(g.z, to.z, u); }
  }
  /** Low things are slid over, a tall pile is slid round. What travels together takes the same way round. */
  function round(g) {
    const dx = g.to.x - g.x, dz = g.to.z - g.z, long = Math.hypot(dx, dz), b = g.bumps, mx = (g.x + g.to.x) / 2, mz = (g.z + g.to.z) / 2;
    if (long < 0.6 || g.path) return false;
    if (g.flock && g.flock.off !== undefined) { if (g.flock.off) g.via = { x: mx - dz / long * g.flock.off, z: mz + dx / long * g.flock.off }; return !!g.flock.off; }
    const highest = () => { let top = 0; for (let i = 1; i < 20; i++) { along(g, i / 20); for (let k = 0; b && k < b.length; k += 6) if (apart(px - b[k], pz - b[k + 1], b[k + 2], b[k + 3]) < 0.02) top = Math.max(top, b[k + 4]); } return top; };
    let least = highest(), best = 0;
    if (least > 0.36) for (const off of [0.6, -0.6, 1.1, -1.1, 1.7, -1.7, 2.4, -2.4]) {
      g.via = { x: mx - dz / long * off, z: mz + dx / long * off };
      const cost = highest() + Math.abs(off) * 0.08;
      let inside = true;
      for (let i = 1; i < 10; i++) { along(g, i / 10); if (Math.abs(px / (L.A - 0.45)) ** L.n + Math.abs(pz / (L.B - 0.45)) ** L.n > 1) inside = false; }
      if (inside && cost < least) { least = cost; best = off; }
    }
    g.via = best ? { x: mx - dz / long * best, z: mz + dx / long * best } : null;
    if (g.flock) g.flock.off = best;
    return !!best;
  }
  /** The height a card needs so its edge clears the cloth while it is turned over. */
  const clear = (flip, s) => Math.abs(Math.sin(flip)) * W / 2 * s;
  /**
   * What lies in the way of a path: the pack, cards, other piles and the button, as boxes with a height and a slope. The
   * slope is never longer than the room there is at both ends, so a path begins and ends exactly on the cloth.
   */
  function bumpsFor(o, g) {
    const to = g.to, s = Math.max(g.s, to.s), hx = o.g ? W / 2 * s : o.v ? CHIP_R * s : 0.2 * s, hz = o.g ? H / 2 * s : hx, list = [];
    const add = (x, z, w, h, top, m = 0) => {
      const a = apart(g.x - x, g.z - z, w + hx, h + hz), b = apart(to.x - x, to.z - z, w + hx, h + hz), near = Math.min(a, b), room = near < 0.06 ? 0.12 : Math.min(0.6, near);
      // Right beside its start or its end: then it goes up or down steeply. Under or on it: nothing to pass.
      if (near < 0.06 && (Math.hypot(to.x - g.x, to.z - g.z) < 0.5 || Math.min(apart(g.x - x, g.z - z, w + hx * g.s / s - 0.05 - m, h + hz * g.s / s - 0.05 - m), apart(to.x - x, to.z - z, w + hx * to.s / s - 0.05 - m, h + hz * to.s / s - 0.05 - m)) < 0.004)) return;
      let close = 9;
      for (let i = 1; i < 16; i++) { along(g, i / 16); close = Math.min(close, apart(px - x, pz - z, w + hx, h + hz)); }
      if (close < (near < 0.06 ? 0.004 : room + 0.2)) list.push(x, z, w + hx, h + hz, top + 0.03, near < 0.06 ? -room : room);
    };
    // What is on its way takes up all the cloth between where it is and where it will lie.
    for (const c of cards.values()) if (c !== o && c.g.visible && !(o.g && c.mate === o.mate && o.mate)) {
      const q = c.rest, m = c.mate === "b" ? 0.05 : 0, lift = c.mate === "b" ? 0.14 : 0.01; // the board may be about to lift
      if (waits(c)) { add(c.x, c.z, box2(c.turn, c.s, W, H) + m, box2(c.turn, c.s, H, W) + m, c.y + H / 2 * c.s * Math.sin(c.tip) + lift, m + 0.02); if (Math.abs(q.x - c.x) + Math.abs(q.z - c.z) < 0.05) continue; }
      else if (c.y > 0.3 || Math.hypot(q.x - c.x, q.z - c.z) > 1.2) { /* high up or far off: only its place counts */ }
      else { add((q.x + c.x) / 2, (q.z + c.z) / 2, Math.abs(q.x - c.x) / 2 + W / 2 * q.s + 0.05, Math.abs(q.z - c.z) / 2 + H / 2 * q.s + 0.05, Math.max(q.y, c.y) + lift, 0.05); continue; }
      add(q.x, q.z, box2(q.r, q.s, W, H) + m, box2(q.r, q.s, H, W) + m, q.y + H / 2 * q.s * Math.sin(q.tip) + lift, m + 0.02);
    }
    if (!o.out) for (const c of moving) if (c.g && c.out && c.g.visible && c.legs.length && waits(c)) add(c.x, c.z, box2(c.turn, c.s, W, H), box2(c.turn, c.s, H, W), c.y + 0.01, 0.02);
    for (const st of paid.length ? [...stacks.values(), ...paid.map((p) => ({ s: p.s, list: p.list.filter((c) => c.slot >= 0) }))] : stacks.values()) {
      const piles = [], r = CHIP_R * st.s; // chips on their way to this pile still stand elsewhere: each heap of them for itself
      for (const c of st.list) for (const q of [c, c.rest]) if (q === c.rest ? !waits(c) : waits(c) || (o.g && c.y > -1 && !c.legs[0].rail)) {
        if (q.y < 0) continue;
        let k = 0;
        while (k < piles.length && apart(q.x - (piles[k] + piles[k + 1]) / 2, q.z - (piles[k + 2] + piles[k + 3]) / 2, (piles[k + 1] - piles[k]) / 2, (piles[k + 3] - piles[k + 2]) / 2) > 0.45) k += 5;
        if (k === piles.length) piles.push(q.x, q.x, q.z, q.z, q.y);
        else { piles[k] = Math.min(piles[k], q.x); piles[k + 1] = Math.max(piles[k + 1], q.x); piles[k + 2] = Math.min(piles[k + 2], q.z); piles[k + 3] = Math.max(piles[k + 3], q.z); piles[k + 4] = Math.max(piles[k + 4], q.y); }
      }
      for (let k = 0; k < piles.length; k += 5) add((piles[k] + piles[k + 1]) / 2, (piles[k + 2] + piles[k + 3]) / 2, (piles[k + 1] - piles[k]) / 2 + r, (piles[k + 3] - piles[k + 2]) / 2 + r, piles[k + 4] + CHIP_H / 2 * st.s);
    }
    for (const d of discs) if (d !== o && d.m.visible && !d.legs.length) add(d.x, d.z, 0.21 * d.m.scale.x, 0.21 * d.m.scale.x, 0.06);
    return list.length ? list : null;
  }
  const box2 = (turn, size, a, b) => (Math.abs(Math.cos(turn)) * a + Math.abs(Math.sin(turn)) * b) / 2 * size + 0.02;
  const waits = (o) => !o.legs.length || !o.legs[0].on;
  const apart = (dx, dz, w, h) => Math.hypot(Math.max(0, Math.abs(dx) - w), Math.max(0, Math.abs(dz) - h));
  /** How high a path runs here to pass over what lies below it. */
  function over(g, x, z, more = 0) {
    const b = g.bumps;
    let y = 0;
    if (b) for (let i = 0; i < b.length; i += 6) { const d = apart(x - b[i], z - b[i + 1], b[i + 2] + more, b[i + 3] + more) / Math.abs(b[i + 5]); if (d < 1) y = Math.max(y, b[i + 4] * soft(1 - d) * (b[i + 5] < 0 ? soft(clamp(Math.min(Math.hypot(x - g.x, z - g.z), Math.hypot(x - g.to.x, z - g.to.z)) / Math.max(0.14, b[i + 4] * 0.3))) : 1)); }
    return y;
  }
  /** Cards that travel together rise together, as high as any of them must. */
  function together(team, u) {
    let y = 0, up = 0, low = 9;
    for (const g of team) if (g.on) { along(g, u); y = Math.max(y, over(g, px, pz)); low = Math.min(low, g.rise ? 0 : mix(g.y, g.to.y, u)); if (g.rail) up = Math.max(up, edge(g, px, pz, mix(g.s, g.to.s, u))); }
    return Math.max(y, up - low);
  }
  /** How far outside the cloth a spot is; below nothing on it. */
  const beyond = (x, z) => { const f = (Math.abs(x / L.A) ** L.n + Math.abs(z / L.B) ** L.n) ** (1 / L.n); return f > 0.01 ? Math.hypot(x, z) * (1 - 1 / f) : -9; };
  /** Over the padded rail and down on the far side, for chips that come to the table or leave it. */
  function overRail(x, z, least, near) {
    const d = beyond(x, z);
    return Math.max(least, 0.38 * soft(clamp((d + 0.6) / 0.5)) * soft(near)) - 2.1 * soft(clamp((d - 0.95) / 0.65));
  }
  /** The same for a card, which is wide: up before its corner reaches the leather, down once all of it is past. */
  function edge(g, x, z, s) {
    const d = beyond(x, z) + 0.57 * s, near = g.rail > 0 ? Math.hypot(x - g.x, z - g.z) : Math.hypot(x - g.to.x, z - g.to.z);
    return 0.3 * soft(clamp((d + 0.25) / 0.3)) * soft(clamp(near / 0.2));
  }
  function frame() {
    raf = 0;
    if (dead) return;
    drawn = true;
    advance(time());
    renderer.render(scene, camera);
    onFrame();
    if (moving.length || clock < glideEnd || showing) poke();
  }
  let showing = false, drawn = true, cuts = 0, clock = 0; // whether the last news has been seen, how often it had to catch up, the time shown
  const gliding = new Map(); // names on their way to another chair: id -> {from, at, ms}
  let glideEnd = 0;
  function advance(now) {
    const before = moving.length;
    clock = now;
    showing = show.step(now);
    if (gliding.size && now >= glideEnd) { gliding.clear(); glideEnd = 0; }
    for (let i = 0; i < moving.length; i++) ready(moving[i], now);
    for (let i = 0; i < moving.length;) if (step(moving[i], now)) i++; else { moving[i] = moving[moving.length - 1]; moving.pop(); }
    if (before && !moving.length) {
      if (later) { later = false; if (size.w) relayout(); }
      onChange();
    }
  }
  /** Everything to its place, now. */
  function finish() {
    still = true;
    advance(Infinity);
    still = false;
    poke();
  }
  const onHide = () => { if (document.hidden) finish(); else poke(); };
  document.addEventListener("visibilitychange", onHide);

  // ---- the furniture ----
  const furniture = new T.Group();
  scene.add(furniture);
  const feltSkin = new T.MeshPhysicalMaterial({ roughness: 1, bumpMap: kit.weave, bumpScale: 1.6, sheen: 0.55, sheenRoughness: 0.6, sheenColor: new T.Color("#2E8A68") });
  // Leather: dyed dark, creased, and sewn along both edges.
  const hide = kit.keep(sheet(512, 256, (c, w, h) => {
    c.fillStyle = "#6B3E28"; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 1500; i++) { c.fillStyle = i % 2 ? "rgba(255,214,180,.025)" : "rgba(0,0,0,.06)"; c.beginPath(); c.arc(Math.random() * w, Math.random() * h, 2 + Math.random() * 9, 0, 7); c.fill(); }
    for (const y of [38, 190]) {
      c.strokeStyle = "rgba(0,0,0,.55)"; c.lineWidth = 3; c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke();
      c.strokeStyle = "#A07A55"; c.lineWidth = 3.4; c.lineCap = "round";
      for (let x = 8; x < w; x += 32) { c.beginPath(); c.moveTo(x, y + 8); c.lineTo(x + 18, y + 8); c.stroke(); }
    }
  }));
  const creases = kit.keep(sheet(512, 256, (c, w, h) => {
    c.fillStyle = "#909090"; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 5200; i++) { c.fillStyle = `rgba(0,0,0,${0.05 + Math.random() * 0.13})`; c.beginPath(); c.arc(Math.random() * w, Math.random() * h, 0.8 + Math.random() * 2.2, 0, 7); c.fill(); }
    for (const y of [38, 190]) { c.strokeStyle = "rgba(0,0,0,.8)"; c.lineWidth = 7; c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); }
  }));
  creases.colorSpace = "";
  const wood = kit.keep(sheet(512, 128, (c, w, h) => {
    c.fillStyle = "#6E3D20"; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) { const y = Math.random() * h; c.strokeStyle = i % 3 ? `rgba(20,8,2,${0.08 + Math.random() * 0.2})` : "rgba(196,128,72,.12)"; c.lineWidth = 0.6 + Math.random() * 2; c.beginPath(); c.moveTo(0, y); c.bezierCurveTo(w * 0.3, y + 6 * Math.random(), w * 0.7, y - 6 * Math.random(), w, y); c.stroke(); }
  }));
  for (const t of [hide, creases, wood]) t.wrapS = t.wrapT = T.RepeatWrapping;
  const leather = new T.MeshPhysicalMaterial({ map: hide, bumpMap: creases, bumpScale: 1.5, roughness: 0.52, clearcoat: 0.1, clearcoatRoughness: 0.5, envMapIntensity: 0.6 });
  const trim = new T.MeshPhysicalMaterial({ map: wood, roughness: 0.38, clearcoat: 0.6, clearcoatRoughness: 0.2, envMapIntensity: 0.9 });
  const floorSkin = new T.MeshStandardMaterial({ color: "#1B120E", roughness: 0.95 });
  const floor = new T.Mesh(kit.keep(new T.PlaneGeometry(70, 70).rotateX(-Math.PI / 2)), floorSkin);
  floor.position.y = -3.2; floor.receiveShadow = true;
  scene.add(floor);

  /** The edge of the cloth: a rounded oval, as points with the way out at each. */
  function outline(a, b, n, count = 192) {
    const ring = [];
    for (let i = 0; i <= count; i++) {
      const t = i / count * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
      const x = Math.sign(c) * a * Math.abs(c) ** (2 / n), z = Math.sign(s) * b * Math.abs(s) ** (2 / n);
      const nx = Math.sign(x) * (Math.abs(x) / a) ** (n - 1) / a, nz = Math.sign(z) * (Math.abs(z) / b) ** (n - 1) / b, l = Math.hypot(nx, nz) || 1;
      ring.push([x, z, nx / l, nz / l]);
    }
    return ring;
  }
  /** A shape drawn round the oval: `sides` is its cut, as [out, up]. */
  function sweep(ring, sides, skin, rep) {
    const pos = [], nor = [], uv = [], idx = [], m = sides.length;
    let run = 0, wide = 0;
    const across = sides.map((p, k) => (wide += k ? Math.hypot(p[0] - sides[k - 1][0], p[1] - sides[k - 1][1]) : 0));
    ring.forEach(([x, z, nx, nz], i) => {
      if (i) run += Math.hypot(x - ring[i - 1][0], z - ring[i - 1][1]);
      sides.forEach(([o, y], k) => {
        const a = sides[Math.max(0, k - 1)], b = sides[Math.min(m - 1, k + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]), up = (b[0] - a[0]) / l, outw = -(b[1] - a[1]) / l;
        pos.push(x + nx * o, y, z + nz * o); nor.push(nx * outw, up, nz * outw); uv.push(run / rep, across[k] / wide);
        if (i && k) { const p = (i - 1) * m + k - 1; idx.push(p, p + 1, p + m, p + 1, p + m + 1, p + m); }
      });
    });
    const g = new Geometry();
    g.setAttribute("position", new T.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute("normal", new T.BufferAttribute(new Float32Array(nor), 3));
    g.setAttribute("uv", new T.BufferAttribute(new Float32Array(uv), 2));
    g.setIndex(idx);
    const mesh = new T.Mesh(g, skin);
    skin.side = 2;
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  }
  function build() {
    for (const m of [...furniture.children]) { furniture.remove(m); m.geometry.dispose(); }
    feltSkin.map?.dispose();
    const ring = outline(L.A, L.B, L.n), U = Math.max(L.A, L.B) * 2 + 0.2;
    // The cloth, with what is printed on it.
    const S = 2048, k = S / U, map = sheet(S, S, (c) => {
      c.fillStyle = FELT; c.fillRect(0, 0, S, S);
      c.translate(S / 2, S / 2); c.scale(k, k);
      c.fillStyle = PRINT; kit.pip(c, "S", 0, L.print.z, L.print.size);
      c.setTransform(1, 0, 0, 1, 0, 0);
      for (let i = 0; i < 42000; i++) { c.fillStyle = i % 2 ? "rgba(255,255,255,.035)" : "rgba(0,0,0,.07)"; c.fillRect(Math.random() * S, Math.random() * S, i % 3 ? 5 : 2, i % 3 ? 2 : 5); }
    });
    feltSkin.map = map; feltSkin.needsUpdate = true;
    const pos = [0, -0.006, 0], uv = [0.5, 0.5], nor = [0, 1, 0], idx = [];
    ring.forEach(([x, z], i) => { pos.push(x * 1.01, -0.006, z * 1.01); nor.push(0, 1, 0); uv.push(x * 1.01 / U + 0.5, 0.5 - z * 1.01 / U); if (i) idx.push(0, i + 1, i); });
    const g = new Geometry();
    g.setAttribute("position", new T.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute("normal", new T.BufferAttribute(new Float32Array(nor), 3));
    g.setAttribute("uv", new T.BufferAttribute(new Float32Array(uv), 2));
    g.setIndex(idx);
    const cloth = new T.Mesh(g, feltSkin);
    cloth.receiveShadow = true;
    // A narrow wooden lip, then the padded leather, then the table's wooden side.
    const pad = [], R = 0.36;
    for (let i = 0; i <= 14; i++) { const a = Math.PI - i / 14 * Math.PI * 1.12; pad.push([0.1 + R + Math.cos(a) * R + 0.02, 0.03 + Math.sin(a) * 0.2 * (Math.sin(a) < 0 ? 1.4 : 1)]); }
    furniture.add(cloth, sweep(ring, [[-0.03, -0.02], [-0.015, 0.03], [0.02, 0.055], [0.1, 0.055], [0.15, 0.03]], trim, 2.4), sweep(ring, pad, leather, 1.3), sweep(ring, [[0.76, -0.02], [0.78, -0.1], [0.72, -0.5], [0.4, -0.62]], trim, 2.4));
    const big = Math.max(L.A * 0.92, L.B);
    lamp.position.set(-L.A * 0.32, 11.4, 1.6);
    lamp.target.position.set(0, 0, 0.1);
    lamp.angle = Math.atan((big + 2) / 11.4) * 1.2;
    lamp.intensity = 300;
    show.lampAt(lamp.angle, 300);
    lamp.shadow.camera.updateProjectionMatrix();
  }

  let shift = 0;
  const moved = new Set();

  // The dealer's button: turned plastic, engraved.
  const discShape = kit.keep(new T.CylinderGeometry(0.2, 0.205, 0.055, 48)), discs = [];
  function disc(text, size, ground, ink) {
    const map = kit.keep(sheet(256, 256, (c) => {
      c.fillStyle = ground; c.fillRect(0, 0, 256, 256);
      c.strokeStyle = ink; c.lineWidth = 7; c.beginPath(); c.arc(128, 128, 106, 0, 7); c.stroke();
      c.fillStyle = ink; c.font = kit.font(size, 900, "condensed"); c.textAlign = "center"; c.textBaseline = "middle";
      text.forEach((t, i) => c.fillText(t, 128, 134 + (i - (text.length - 1) / 2) * size * 0.95));
    }));
    const side = new T.MeshStandardMaterial({ color: ground, roughness: 0.6 }), face = new T.MeshStandardMaterial({ map, roughness: 0.75, envMapIntensity: 0.4 });
    return () => { const m = new T.Mesh(discShape, [side, face, side]); m.castShadow = m.receiveShadow = true; m.visible = false; scene.add(m); const o = { m, legs: [], rest: null, on: false, x: 0, z: 0, r: 0 }; discs.push(o); return o; };
  }
  const button = disc(["D"], 150, "#F4F1E8", "#14110F")();

  // ---- the camera and the places ----
  let L = null, size = { w: 1, h: 1, top: 0, bottom: 0 };
  const v3 = new T.Vector3();
  let later = false, cloth = "", full = false, laying = false; // full: more than five others play, and an upright table needs all three rows
  function aim(far) { const n = Math.hypot(1, L.tilt); camera.position.set(0, far / n, far * L.tilt / n); camera.lookAt(0, 0, 0); camera.updateMatrixWorld(); }
  const project = (x, y, z) => { v3.set(x, y, z).project(camera); return { x: (v3.x + 1) / 2 * size.w, y: (1 - v3.y) / 2 * size.h }; };
  /** The spot at this height above the cloth that is seen at this pixel. */
  function ground(px, py, y = 0) { v3.set(px / size.w * 2 - 1, 1 - py / size.h * 2, 0.5).unproject(camera); const o = camera.position, k = (y - o.y) / (v3.y - o.y); return { x: o.x + (v3.x - o.x) * k, z: o.z + (v3.z - o.z) * k }; }
  const halve = (lo, hi, test) => { for (let i = 0; i < 26; i++) { const m = (lo + hi) / 2; if (test(m)) lo = m; else hi = m; } return lo; };
  /** Puts the camera where the edge of the cloth runs under the plates at the top and at the bottom. */
  function look() {
    const { w, h, top, bottom } = size, y0 = top + L.plate.h * 0.55, y1 = h - bottom - (L.under ? L.plate.h * 0.4 : -8), deep = (b) => project(0, 0, b).y - project(0, 0, -b).y;
    camera.aspect = w / h; camera.clearViewOffset(); camera.updateProjectionMatrix();
    if (L.unit) { aim(halve(3, 60, (far) => { aim(far); return project(0.5, 0, 0).x - project(-0.5, 0, 0).x > L.unit; })); L.B = halve(1, 9, (b) => deep(b) < y1 - y0); }
    else { aim(halve(3, 60, (far) => { aim(far); return deep(L.B) > y1 - y0; })); L.A = Math.min(8, Math.max(3.4, w / 2 / (project(1, 0, 0).x - project(0, 0, 0).x) - (L.under ? 0.85 : 0.3))); }
    camera.setViewOffset(w, h, 0, (project(0, 0, L.B).y + project(0, 0, -L.B).y) / 2 - (y0 + y1) / 2, w, h);
    camera.updateMatrixWorld();
  }
  /**
   * Works out every place in pixels and then looks up where that is on the cloth, so that plates of a fixed size always
   * have their room. A seat is one block: its plate at the edge of the table and its cards against it, towards the middle.
   */
  function lay() {
    const { w, h, top: t } = size, b = h - size.bottom, { plate, under, size: want } = L, P = plate, cx = w / 2, tall = L.kind === "tall", wide = !tall;
    const deep = project(0, 0, 0.5).y - project(0, 0, -0.5).y, units = (px) => px / H / deep, across = (z) => project(1, 0, z).x - project(0, 0, z).x;
    const row = (py, s, down) => ground(cx, py).z + (down ? 1 : -1) * H / 2 * s, y0 = (z, s) => project(0, 0, z - H / 2 * s).y, y1 = (z, s) => project(0, 0, z + H / 2 * s).y;
    const gap = tall ? Math.max(6, P.h * 0.2) : Math.max(6, P.h * 0.18), open = fans.open, [airH, airS] = fans.air; // four cards are turned further, and their corners reach lower
    const inside = (x, z, m) => (Math.abs(x) / (L.A - m)) ** L.n + (Math.abs(z) / (L.B - m)) ** L.n <= 1;
    /** All rows for cards this large; `spare` is what is left over between them. */
    function rows(k) {
      const s = Object.fromEntries(Object.entries(want).map(([n, px]) => [n, units(px * k ** (GIVE[n] ?? 1))])), r = { s };
      const rb = r.rb = want.bet * k / 2, rp = r.rp = want.pot * k / 2;
      const high = (py) => ({ plate: py, hidden: row(py + P.h + 1, s.hidden * airH, 1), shown: row(py + P.h + 1, s.shown * airS, 1) }), lowSeat = (py) => ({ plate: py - P.h, hidden: row(py - P.h - 1, s.hidden * airH), shown: row(py - P.h - 1, s.shown * airS) });
      const reach = halfWide(s.shown, open);
      r.top = high(t);
      const drop = tall ? P.h * 0.2 : 0;
      r.high = high(t + drop);
      if (tall) for (let d = drop; d < 60 && !inside((P.w + 3) / across(r.high.shown) + reach, r.high.shown - H / 2 * s.shown, 0.02); d += 2) r.high = high(t + d);
      r.x = wide ? L.A * 0.74 : 0;
      if (wide) { // the corners of the table are round: the seats there move in until their cards lie on it
        const far = across(r.high.hidden); r.x = Math.max(Math.min(r.x, (w / 2 - 4 - P.w / 2) / far), (P.w + gap) / far);
        for (let d = 0; d < 180 && !inside(r.x + reach, r.high.shown - H / 2 * s.shown, 0.02); d += 2) r.high = high(t + d);
      }
      r.mine = row(b - (under ? P.h + 1 : 4), s.mine);
      const lean = L.lean, mineTop = project(0, H * s.mine * Math.sin(lean), r.mine - H / 2 * s.mine * Math.cos(lean)).y;
      r.low = lowSeat(tall ? mineTop - gap : b);
      if (wide) for (let d = 0; d < 180 && !inside(r.x + reach, r.low.shown + H / 2 * s.shown, 0.02); d += 2) r.low = lowSeat(b - d);
      const highEnd = y1(r.high.shown, s.shown), lowTop = y0(r.low.shown, s.shown);
      if (tall) r.mid = L.full ? lowSeat(lowTop - gap) : r.low;
      else { const deepOne = y1(r.low.shown, s.shown) - lowTop + P.h + 1; r.mid = lowSeat((highEnd + lowTop + deepOne) / 2); }
      const midTop = y0(r.mid.shown, s.shown), topEnd = Math.max(y1(r.top.shown, s.shown), tall ? y1(r.top.hidden, s.hidden) + gap + rb * 2 + 5 : 0), highBet = tall ? y1(r.high.hidden, s.hidden) + gap + rb * 2 + 5 : 0;
      const heap = rp * 4.4;
      const boardTop = (tall ? Math.max(topEnd, highEnd, highBet) : topEnd + (h - size.top - size.bottom) * 0.016) + gap; // on a wide table winning cards need room to rise
      r.board = row(boardTop, s.board, 1);
      const boardEnd = y1(r.board, s.board);
      r.pot = boardEnd + gap + heap / 2;
      r.mineBet = mineTop - gap - rb;
      const wideBoard = across(r.board) * W * s.board * 5.44, middle = r.mineBet - rb - gap - r.pot - heap / 2;
      r.spare = tall ? Math.min(midTop - boardEnd - gap, middle - (L.full ? 18 : 24 + rb * 2)) : Math.min(middle, y0(r.mid.shown, s.shown) - highEnd - gap, lowTop - (r.mid.plate + P.h) - gap);
      if (wideBoard > w - 24 || (wide && wideBoard > w - (P.w + 14) * 2)) r.spare = Math.min(r.spare, -1);
      if (!inside(W * s.board * 2.72, Math.abs(r.board) + H / 2 * s.board, 0.03)) r.spare = Math.min(r.spare, -1);
      r.boardEnd = boardEnd; r.mineTop = mineTop; r.lowTop = lowTop; r.midTop = midTop;
      return r;
    }
    const k = halve(0.34, 1.15, (k) => rows(k).spare >= 0), r = rows(k), s = r.s;
    if (tall && r.spare > 0) { // room to spare is shared out between the rows
      const e = r.spare, down = (z, d) => ground(cx, project(0, 0, z).y + d).z;
      r.board = down(r.board, e * 0.4); r.pot += e * (L.full ? 0.5 : 0.42);
      r.mid = { plate: r.mid.plate - e * 0.3, hidden: down(r.mid.hidden, -e * 0.3), shown: down(r.mid.shown, -e * 0.3) };
    }
    // ---- the seats ----
    const taken = [], rect = (x, y, w, h) => ({ l: x - w / 2, r: x + w / 2, t: y - h / 2, b: y + h / 2 }), hit = (p, q, m = 3) => p.l < q.r + m && q.l < p.r + m && p.t < q.b + m && q.t < p.b + m;
    const cardBox = (x, z, size, fan) => { const c = across(z), a = project(x, 0, z); return { l: a.x - halfWide(size, fan) * c, r: a.x + halfWide(size, fan) * c, t: y0(z, size), b: y1(z, size) }; };
    const count = wide && under ? { w: 54, h: 20 } : { w: 40, h: 16 }, lift = (n, s) => project(0, 0, 0).y - project(0, n * CHIP_H * s, 0).y;
    const chip = { bet: r.rb * 2 / across(0) / (CHIP_R * 2), pot: r.rp * 2 / across(0) / (CHIP_R * 2) };
    const seat = (edge, px, at, tag, twice = false) => {
      const z = at.hidden, x = (px - cx) / across(z), dir = edge === "right" ? -1 : 1, in2 = holes > 2 && edge !== "top" ? halve(0, Math.abs(px - cx) / across(at.shown), (x) => inside(x + halfWide(s.shown, open), Math.abs(at.shown) + H / 2 * s.shown, 0.05)) : 0, open2 = in2 ? -dir * in2 : (px - cx) / across(at.shown); // a wide hand comes in a little from the rail
      const me = { edge, tag, dir, fan: open, cards: { x, z, s: s.hidden }, shown: { x: open2, z: at.shown, s: s.shown }, plate: { ...rect(px, at.plate + P.h / 2, P.w, P.h) }, px };
      if (!twice) taken.push(me.plate, cardBox(x, z, s.hidden, fans.fan));
      return me;
    };
    const edgeX = P.w / 2 + 4, xOf = (at) => {
      if (wide) return Math.max(edgeX, cx - r.x * across(at.hidden));
      for (let x = edgeX; x < cx - P.w - 3; x += 2) if (inside((cx - x) / across(at.shown) + halfWide(s.shown, open), Math.abs(at.shown) + H / 2 * s.shown, 0.04)) return x;
      return Math.max(edgeX, Math.min(cx - P.w - 3, w * 0.2));
    };
    const left = [seat("left", xOf(r.low), r.low, "under", tall && !L.full), seat("left", wide ? Math.max(edgeX, cx - (L.A - halfWide(s.shown, open) - 0.24) * across(r.mid.hidden)) : edgeX, r.mid, "under"), seat("left", xOf(r.high), r.high, "over")];
    const right = left.map((q, i) => seat("right", w - q.px, [r.low, r.mid, r.high][i], q.tag, tall && !L.full && !i)), topSeat = seat("top", cx, r.top, "over");
    // You: your cards large in the middle, your plate under them, or beside them where the screen is low.
    let fan = fans.mine;
    if (holes > 2) { // four cards close up, and then shrink, until they lie between the rail, your plate and whoever sits beside you
      const side = halve(0, L.A, (x) => inside(x, Math.abs(r.mine) + H / 2 * s.mine, 0.06)) * across(r.mine), beside = wide && !under && full ? 2 * (cx - left[0].plate.r - 5) - P.w - 8 : Infinity;
      const most = Math.min(beside, under ? 2 * Math.min(side, cx - P.h * 0.42 - 12) : cx + side - P.w - 13) / across(r.mine);
      fan = Math.min(fan, (most / s.mine - W) / (holes - 1));
      if (fan < 0.55) { fan = 0.55; s.mine = Math.min(s.mine, most / ((holes - 1) * fan + W)); }
    }
    const mineW = halfWide(s.mine, fan) * 2 * across(r.mine), mx = under ? cx : tall ? Math.max(cx, 4 + P.w + 8 + mineW / 2) : cx + P.w / 2 + 4, mine = { x: (mx - cx) / across(r.mine), z: r.mine, s: s.mine };
    const mineBox = { ...cardBox(mine.x, mine.z, s.mine, fan), t: r.mineTop };
    if (holes > 2) { const by = 0.045 * s.mine * across(r.mine); mineBox.l -= by; mineBox.r += by; } // the outer cards lean
    const mePlate = under ? rect(cx, b - P.h / 2, P.w, P.h) : rect(mineBox.l - 6 - P.w / 2, b - 2 - P.h / 2, P.w, P.h);
    const me = { edge: "bottom", tag: under ? "under" : "beside", dir: 1, tip: L.lean, fan, cards: mine, shown: mine, plate: mePlate, px: mx };
    const board = { x: 0, z: r.board, s: s.board, gap: W * s.board * 1.11 }, boardBox = rect(cx, 0, (board.gap * 4 + W * s.board) * across(r.board), 0);
    boardBox.t = y0(r.board, s.board); boardBox.b = y1(r.board, s.board);
    taken.push(boardBox, mineBox, mePlate);
    const potX = wide ? cx - 30 : cx, potBox = rect(potX, r.pot, r.rp * 5.6, r.rp * 4.4), total = wide ? { x: potBox.r + 8 + 32, y: r.pot } : { x: cx, y: potBox.b + 9 };
    const pot = { ...ground(potX, r.pot), s: chip.pot };
    taken.push(potBox, rect(total.x, total.y, 56, 20));
    // Bets lie past the inner end of the plate, all as far from it; one that has no room there takes the nearest place that has.
    const flip = (o) => ({ l: w - o.r, r: w - o.l, t: o.t, b: o.b });
    const tallest = lift(13, chip.bet), betAt = (q, x, y, dir, beside) => { const pile = { l: x - r.rb, r: x + r.rb, t: y - r.rb - tallest, b: y + r.rb }, n = beside ? { x: x + dir * (r.rb + 5 + count.w / 2), y } : { x: x + dir * (dir * (x - q.px) > P.w / 2 ? Math.max(1, Math.min(14, (P.w + count.w) / 2 + 3.5 - dir * (x - q.px))) : 1), y: y + r.rb + 2 + count.h / 2 }; return { pile, n, x, y }; };
    function place(q, x, y, beside, twin, most = 120) {
      let best = null;
      for (let dx = -most; dx <= most; dx += 2) for (let dy = -most; dy <= most; dy += 2) {
        const c = betAt(q, x + dx, y + dy, q.dir, beside), cost = Math.hypot(dx, dy * 1.2);
        if (best && cost >= best.cost) continue;
        const g = ground(c.x, c.y), all = [c.pile, rect(c.n.x, c.n.y, count.w, count.h)];
        if (!inside(g.x, g.z, CHIP_R * chip.bet + 0.03) || all.some((a) => taken.some((o) => hit(a, o)))) continue;
        if (twin && all.some((a) => a.r > cx - 2 || taken.some((o) => hit(flip(a), o)))) continue;
        best = { ...c, g, all, cost };
      }
      return best;
    }
    const set = (q, c, m = 1) => { q.lies = m > 0 ? c.all : c.all.map(flip); q.bet = { x: c.g.x * m, z: c.g.z, s: chip.bet, dx: (c.n.x - c.x) * m, dy: c.n.y - c.y }; taken.push(...(m > 0 ? c.all : c.all.map(flip))); };
    const middleOf = (q) => project(q.cards.x, 0, q.cards.z).y;
    // The dealer's button stands against the plate, beside the cards.
    const rd = Math.max(8.5, P.h * 0.21);
    if (tall && !L.full) { left.shift(); right.shift(); } // nobody sits there: the seats beside you are the next ones
    for (const [q, twin] of [[topSeat], ...left.map((q, i) => [q, right[i]]), [me]]) {
      const y = q.tag === "over" ? q.plate.b + rd + 3 : q.tag === "under" ? q.plate.t - rd - 3 : q.plate.t - rd - 4;
      const dir = q === topSeat && !under ? -1 : q.dir;
      let best = null, from = q === me ? mineBox.l - rd - 5 : q.px + dir * (P.w / 2 - rd - 1);
      const near = q === me ? [mineBox, mePlate] : [cardBox(q.shown.x, q.shown.z, s.shown, open), q.plate];
      if (holes > 2) for (const o of [topSeat, ...left, ...right]) near.push(cardBox(o.shown.x, o.shown.z, s.shown, open));
      for (const air of holes > 2 ? [4, 1.5] : [4]) if (!best) for (let dx = -40; dx <= 120; dx += 1) for (let far = air < 4 ? P.h * 2.2 : 30, dy = -far; dy <= far; dy += 2) {
        const x = from + dx * dir, a = rect(x, y + dy, rd * 2, rd * 2), g = ground(x, y + dy), cost = Math.abs(dx) + Math.abs(dy) * 1.5;
        if ((!best || cost < best.cost) && inside(g.x, g.z, 0.1) && ![...taken, ...near].some((o) => hit(a, o, air) || (holes > 2 && twin && hit(flip(a), o, air)))) best = { g, a, cost };
      }
      best ??= { g: ground(from, y), a: rect(from, y, rd * 2, rd * 2) };
      q.button = best.g; taken.push(best.a);
      if (twin) { twin.button = { x: -best.g.x, z: best.g.z }; taken.push(flip(best.a)); }
    }
    { const c = place(me, cx, r.mineBet, true) ?? place(me, cx, r.mineBet, false); set(me, c ?? { g: ground(cx, r.mineBet), n: { x: cx + 30, y: 0 }, x: cx, y: 0, all: [] }); }
    for (const [q, twin] of [[topSeat], ...left.map((q, i) => [q, right[i]]).reverse()]) {
      const below = tall && q.tag === "over", edge = q.px + q.dir * halfWide(s.hidden) * across(q.cards.z); // on an upright table the three at the top bet below their cards
      const x = below ? q.px : q === topSeat && !under ? edge + gap + r.rb : q.px + q.dir * (P.w / 2 + gap + r.rb + (wide && under ? rd * 2 : 0)), y = below ? y1(q.cards.z, s.hidden) + gap + r.rb + 3 : middleOf(q);
      const c = place(q, x, y, wide || below, !!twin) ?? place(q, x, y, !(wide || below), !!twin) ?? { g: ground(x, y), n: { x, y: y + 20 }, x, y, all: [], lost: true };
      if (c.lost) L.lost = (L.lost ?? 0) + 1;
      set(q, c); if (twin) set(twin, c, -1);
    }
    // Where a player's chips come from and go to: under the plate, at the end nearer to the bet. Folded cards go under it too.
    for (const q of [topSeat, ...left, ...right, me]) {
      const p = q.plate, y = (p.t + p.b) / 2, x = q.px + q.dir * (P.w / 2 - r.rb * 0.5 - 2);
      q.home = q !== me ? ground(x, y, 0.2) : under ? ground(mineBox.r + r.rb * 2 + 6, b + r.rb * 2 + 14, 0.3) : ground((p.l + p.r) / 2, y, 0.2);
      q.tuck = q === me ? { ...ground(mx, b + (mineBox.b - mineBox.t) * 0.62, 0.3), s: s.mine } : { ...ground(q.px, y, 0.3), s: Math.min(s.hidden, units((P.h - 8) / 1.06)) };
    }
    for (const q of [topSeat, ...left, ...right, me]) q.at = project(q.cards.x, 0, q.cards.z);
    Object.assign(L, { button: rd / across(0) / 0.2, side: [left[0], ...left.slice(-2), topSeat, ...right.slice(-2).reverse(), right[0]], me, board, pot, total: { x: total.x, y: total.y }, bet: chip.bet, k });
    /**
     * Several boards: n rows of five, one under the other, and the pot below or beside them. Run twice, no bets lie on the
     * table any more, so their room is used; with several boards from the start (`bets`) it is kept free. The largest
     * cards that leave every plate, hand and button of these seats alone.
     */
    L.double = (list, n = 2, bets = false) => {
      const lies = list.flatMap((q) => { const o = project(q.button.x, 0, q.button.z); return [...(bets ? q.lies : []), q.plate, q === me ? mineBox : cardBox(q.shown.x, q.shown.z, s.shown, open), rect(o.x, o.y, rd * 2, rd * 2)]; }), free = (a, m) => !lies.some((o) => hit(a, o, m));
      const pw = r.rp * 5.6, ph = r.rp * 4.4, tower = lift(11, chip.pot), heap = (x, y) => [{ ...rect(x, y - tower / 2, pw, ph + tower), l: x - r.rp * 4.8, r: x + r.rp * (wide ? 2.8 : 4.8) }, wide ? rect(x + pw / 2 + 40, y, 56, 20) : rect(x, y + ph / 2 + 9, 56, 20)], bottom = r.mineTop - gap;
      const plus = wide ? { x: 40 + pw / 2, y: 0 } : { x: 0, y: ph / 2 + 9 };
      let best = null;
      for (const beside of wide ? [false, true] : [false]) {
        let found = null;
        for (let k = board.s; !found && k > board.s * 0.3; k *= 0.975) {
          const fits = [];
          for (let top = t; top < bottom; top += 3) {
            const zs = [row(top, k, 1)]; while (zs.length < n) { const e = y1(zs.at(-1), k); zs.push(row(e + Math.max(n > 2 ? 4 : 6, (e - y0(zs.at(-1), k)) * (n > 2 ? 0.1 : 0.15)), k, 1)); }
            const b = zs.at(-1), end = y1(b, k), half = (4 * 1.11 + 1) * W * k / 2 * across(b); // below: the winning cards of the second row come towards the pot
            if (end + (beside ? 0.13 * k * across(b) + 0.14 * s.mine * across(r.mine) : 0) > bottom) break; // the winning cards of both come towards each other
            const block = { l: cx - half, r: cx + half, t: top, b: end };
            if (block.l < 4 || !free(block, gap * 0.7) || ![zs[0], b].every((z) => inside(W * k * 2.72, Math.abs(z) + H / 2 * k, 0.03))) continue;
            let spot = null;
            for (let y = beside ? top + ph / 2 + tower : end + gap + 0.13 * k * across(b) + ph / 2 + tower; y < bottom - (wide ? ph / 2 : ph / 2 + 18); y += 3) for (const x of beside ? [block.r + gap + r.rp * 4.8, block.l - gap - pw / 2 - 68] : [potX]) {
              const g = ground(x, y), far = Math.abs(y - (beside ? (top + end) / 2 : r.pot)) + (x < cx ? 0.5 : 0);
              if ((!spot || far < spot.far) && inside(g.x, g.z, pw / 2 / across(0)) && heap(x, y).every((o) => free(o, wide ? 9 : 3))) spot = { x, y, g, far };
            }
            if (spot) fits.push({ s: k, z: zs, spot, at: (top + end) / 2 });
          }
          if (fits.length) { const want = (y0(board.z, board.s) + y1(board.z, board.s)) / 2; found = fits.reduce((p, q) => (Math.abs(q.at - want) < Math.abs(p.at - want) ? q : p)); }
        }
        if (found && (!best || found.s > best.s * 1.12)) best = found;
      }
      if (!best) { L.lost = (L.lost ?? 0) + 1; const k = board.s * 0.4, over = Math.max(0, r.board + H * k * (0.55 * (n - 1) + 0.5) - ground(cx, r.pot - ph / 2 - tower - gap).z); /* the last row ends above the pot */ best = { s: k, z: Array.from({ length: n }, (_, i) => r.board - over + H * k * 1.1 * (i - (n - 1) / 2)), spot: { x: potX, y: r.pot, g: pot } }; }
      return { x: 0, s: best.s, gap: W * best.s * 1.11, z: best.z, bets, mid: (best.z[0] + best.z.at(-1)) / 2, pot: { x: best.spot.g.x, z: best.spot.g.z, s: chip.pot }, total: { x: best.spot.x + plus.x, y: best.spot.y + plus.y } };
    };
    const deck = ground(cx, -14, 0.5); // out of the picture, behind the far side of the table
    L.deck = { x: 0, z: deck.z - 0.3, s: 0.5, y: 0.5 };
    L.print = { z: tall ? 0.4 : 0.1, size: tall ? 2.5 : 3.6 };
  }
  function resize(w = innerWidth, h = innerHeight, top = 52, bottom = h < 480 ? 108 : h < 640 ? 164 : w < 700 ? 196 : 176) {
    if (L && size.w === w && size.h === h && size.top === top && size.bottom === bottom) return;
    // On a phone the browser's own bars come and go: while things are moving the table keeps its shape and only the camera
    // makes room. The new places come once all is still.
    const room = Math.max(120, h - top - bottom), keep = L && !still && moving.length > 0 && size.w === w && Math.abs(room - (size.h - size.top - size.bottom)) < 130;
    later = !!keep;
    size = { w, h, top, bottom };
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setSize(w, h); // also the size on the page: beside the buttons on a low, wide screen it is not the whole width
    if (keep) { const { A, B } = L; look(); L.A = A; L.B = B; return poke(); }
    two = null;
    L = shape(w, room);
    L.full = full;
    if (openUp) L.size.hidden = L.size.shown;
    look(); lay();
    L.key = [w, h, top, bottom, L.kind === "tall" && full ? "full" : "", ...(holes > 2 ? [holes, full] : openUp ? ["open"] : [])].join(" ");
    L.A = Math.round(L.A * 20) / 20; L.B = Math.round(L.B * 20) / 20;
    const next = [L.kind, L.under, L.A, L.B].join(" ");
    if (next !== cloth) { cloth = next; build(); } // the cloth is only made anew for another shape
    if (last) { const l = last; last = null; sync(l.view, l.you); }
    poke();
  }
  function relayout() { const { w, h, top, bottom } = size; size = { ...size, w: 0 }; resize(w, h, top, bottom); }

  // ---- what is lying where ----
  const cards = new Map(); // "p:id:0", "b:3", "m:5" -> card
  const stacks = new Map(); // "bet:id", "pot:0" -> {list, at, s, kind}
  // Run twice: where both rows and the pot lie, or null. Cards of the second board that are not on the first are "b:5" and up.
  let two = null, sliding = null, paid = []; // sliding: the pot makes room for a second board; paid: heaps going straight from one player to another
  const rows = () => two ?? L.board, potHome = () => (two ?? L).pot;
  let last = null, seats = new Map(), sat = seats; // sat: who sat where before the newest view

  // Chairs are given out between hands. Whoever leaves during one leaves an empty chair; whoever comes gets one at the next deal.
  // Somebody with cards but no chair means another game altogether.
  let chairs = { hand: null, you: null, list: [] };
  function seatsOf(view, you) {
    const here = (list) => list.some((p) => p.id === you);
    if (chairs.hand !== view.hand || chairs.you !== you || view.phase === "wait" || (here(view.players) && !here(chairs.list)) || view.players.some((p) => p.cards && !chairs.list.some((q) => q.id === p.id))) chairs = { hand: view.hand, you, list: view.players.map(({ id, spot }) => ({ id, spot })).sort((a, b) => a.spot - b.spot) };
    const all = chairs.list, i = all.findIndex((p) => p.id === you), map = new Map();
    if (i >= 0) map.set(you, L.me);
    const rest = i >= 0 ? [...all.slice(i + 1), ...all.slice(0, i)] : all;
    if (rest.length > 7) map.set(rest.shift().id, L.me); // eight players and a watcher
    const slots = SLOTS[Math.min(7, rest.length)];
    rest.forEach((p, k) => { if (slots[k] !== undefined) map.set(p.id, L.side[slots[k]]); });
    return map;
  }

  // A bet is one pile; a pot is a few short ones close together, and side pots stand in the same group.
  const POT = [[-0.75, -0.45], [0.25, -0.45], [-0.25, 0.45], [0.75, 0.45]], MAIN = [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]], SIDE = [[0, -0.5], [0, 0.5]], HIGH = [5, 4, 6, 4];
  const TOWER = 14; // no pile is higher
  const SET = 200; // chips set straight as others join them
  /** Puts every chip of a pile in its place: `rest` is where, and the last leg of its path is made to end there. With `when`, chips already lying there wait until then. */
  function arrange(st, coming = null, when = 0) {
    const { list, at, s, kind, dir } = st;
    if (kind !== "pot") list.sort((a, b) => b.v - a.v);
    const cells = at.cells, all = cells?.reduce((n, _, k) => n + HIGH[k], 0), cols = kind === "pot" ? 1 : Math.ceil(list.length / TOWER), each = Math.ceil(list.length / cols);
    list.forEach((c, i) => {
      let ox, oz, j;
      if (kind === "pot") {
        let k = 0, n = i % all;
        while (n >= HIGH[k]) n -= HIGH[k++];
        j = n + Math.floor(i / all) * HIGH[k];
        [ox, oz] = cells[k];
      } else { ox = (Math.floor(i / each) - (cols - 1) / 2) * dir; oz = 0; j = i % each; }
      const loose = kind === "pot" ? 0.022 : 0.009;
      const to = { x: at.x + (ox * DIA + jitter(i, 1) * loose) * s, y: (CHIP_H / 2 + j * (CHIP_H + 0.002)) * s, z: at.z + (oz * DIA + jitter(i, 2) * loose) * s, r: jitter(i * 7.1, 4) * 3, s };
      kit.setFoot(c, j === 0);
      if (coming?.has(c) && !still) { c.rest = to; return; } // its path is about to be made
      if (still || !c.rest) return put(c, to);
      if (when) { if (Math.abs(c.rest.x - to.x) + Math.abs(c.rest.y - to.y) + Math.abs(c.rest.z - to.z) > 0.0005) go(c, to, { at: when, ms: SET, ease: soft }); return; }
      const end = c.legs[c.legs.length - 1];
      if (end) retarget(c, to);
      else if (Math.abs(c.x - to.x) + Math.abs(c.y - to.y) + Math.abs(c.z - to.z) + Math.abs(c.s - to.s) > 0.0005) go(c, { ...to }, shift ? { at: shift + 160, ms: TIMES.next.along, ease: soft } : (kind === "pot" && sliding) || { ms: 260 });
    });
  }
  /** Chips between a player's plate and a spot on the cloth go round that player's cards, not over them. `wide` is how far the outer ones stand from the middle one. */
  function way(seat, { x, z }, wide = 0, deep = 0) {
    const h = seat.home, own = seat === L.me ? seat.cards : seat.shown, mx = (x + h.x) / 2, mz = (z + h.z) / 2, lying = [{ x: own.x, z: own.z, w: halfWide(own.s, seat.fan) + 0.02, h: H / 2 * own.s + 0.02 }];
    for (const c of cards.values()) if (c.g.visible) lying.push({ x: c.rest.x, z: c.rest.z, w: box2(c.rest.r, c.rest.s, W, H) + 0.03, h: box2(c.rest.r, c.rest.s, H, W) + 0.03 });
    let least = Infinity, via = null, hit = 0;
    for (let i = -9; i <= 9; i++) for (let j = -9; j <= 9; j++) {
      const vx = mx + i * 0.25, vz = mz + j * 0.25;
      const long = (Math.hypot(vx - x, vz - z) + Math.hypot(h.x - vx, h.z - vz)) * 0.2; // the shortest one that is clear
      let cost = long;
      for (let k = 1; k < 16 && cost < least; k++) {
        const u = k / 16, a = (1 - u) ** 2, b = 2 * u * (1 - u), px = a * x + b * vx + u * u * h.x, pz = a * z + b * vz + u * u * h.z, left = 1 - 0.6 * u, w = (wide + CHIP_R * L.bet) * left, d = (deep + CHIP_R * L.bet) * left;
        for (const c of lying) cost += Math.max(0, Math.min(c.w + w - Math.abs(px - c.x), c.h + d - Math.abs(pz - c.z))) * 4;
        if (k < 9 && (two || holes > 2) && !inside(px, pz, CHIP_R * L.bet)) cost += 0.3; // not along the rail
      }
      if (cost < least) { least = cost; hit = cost - long; via = i || j ? { x: vx, z: vz } : null; }
    }
    way.hit = hit; // how much of a card it still goes over
    return { via };
  }
  /** Bets from the far side go to the pot round the end of the board, not over it, wherever there is an end to go round. */
  function aside(at) {
    if (two?.bets) { // round everything that lies there, for there are cards nearly everywhere
      const lying = [...cards.values()].filter((c) => c.g.visible && !c.out).map((c) => ({ x: c.rest.x, z: c.rest.z, w: box2(c.rest.r, c.rest.s, W, H) + 0.03, h: box2(c.rest.r, c.rest.s, H, W) + 0.03 }));
      const [{ path, hit }] = ways(at, [two.pot], lying, CHIP_R * L.bet * 1.1);
      return hit > 1 ? null : { path, ms: Math.min(1500, Math.max(TIMES.bet.raked, 520 + length(path) * 130)) };
    }
    const n = cards.has("b:4") ? 5 : cards.has("b:3") ? 4 : cards.has("b:0") ? 3 : 0, pot = potHome();
    if (!n || L.kind !== "wide" || at.z > L.board.z) return null;
    if (Math.abs(at.x) > L.board.gap * 1.6) return { via: { x: at.x, z: pot.z - 0.1 } };
    const end = L.board.x + (n - 3) * L.board.gap + W / 2 * L.board.s + 0.36;
    return n < 5 ? { via: { x: end * 2.1 - (at.x + pot.x) / 2, z: L.board.z + 0.05 }, ms: TIMES.bet.raked + (n - 2) * 90 } : null;
  }
  /** Chips that come out from under a player's plate, where all they own is only a number. They are seen once they set off. */
  function minted(values, seat, s) { const list = []; mint(values, seat.home.x, -1.6, seat.home.z, s, list); return list; }
  /** The way from a spot on the cloth in under a plate: one bend, or with two boards or hands of four, wherever no simple bend is clear, winding round what lies there. */
  function under(seat, m, by, dy, size) {
    const bend = way(seat, m, by, dy);
    if (way.hit <= 0.01 || (!two && holes < 3)) return bend;
    let k = 1;
    while (k > 0.5 && !inside(seat.home.x * k, seat.home.z * k, CHIP_R * size * 0.4 + 0.05)) k -= 0.02;
    const lying = [...cards.values()].filter((c) => c.g.visible).map((c) => ({ x: c.rest.x, z: c.rest.z, w: box2(c.rest.r, c.rest.s, W, H) + 0.03, h: box2(c.rest.r, c.rest.s, H, W) + 0.03 }));
    for (const less of [1.1, 0.95, 0.8, 0.65, 0.5]) { const [{ path, hit }] = ways(m, [{ x: seat.home.x * k, z: seat.home.z * k }], lying, (Math.max(by, dy) + CHIP_R * size) * less); if (!hit) return { path: even([...path, seat.home.x, seat.home.z], 48) }; }
    return bend;
  }
  /** Chips pushed under a player's plate, in one piece. */
  function home(chips, seat, opts) {
    if (!chips.length) return 0;
    const m = middle(chips), s = chips[0].s * 0.4, by = Math.max(...chips.map((c) => Math.abs(c.rest.x - m.x))), dy = Math.max(...chips.map((c) => Math.abs(c.rest.z - m.z)));
    const about = under(seat, m, by, dy, chips[0].s);
    let end = 0;
    chips.forEach((c, i) => { end = Math.max(end, go(c, { x: seat.home.x + (c.rest.x - m.x) * 0.4, y: c.rest.y * 0.4, z: seat.home.z + (c.rest.z - m.z) * 0.4, r: c.r, s }, { ease: soft, rail: 1, ...about, snd: i ? null : "slide", how: opts.ms / 1000, ...opts, end: i ? null : "clay", done: kit.dropChip })); });
    return end;
  }
  function pile(key, kind, at, s, dir = 1) {
    let st = stacks.get(key);
    if (!st) stacks.set(key, st = { key, kind, list: [], at, s, dir });
    st.at = at; st.s = s; st.dir = dir;
    return st;
  }
  /** New chips, standing where they come from. */
  function mint(values, x, y, z, s, list) {
    values.forEach((v, i) => { const c = kit.makeChip(v); setChip(c, x, y + i * (CHIP_H + 0.002) * s, z, jitter(i, 6) * 3, s); c.rest = { x: c.x, y: c.y, z: c.z, r: c.r, s }; list.push(c); });
  }
  /** These chips for that one, on the spot. Each goes on along the same path. */
  function change(c, values) {
    const list = [];
    mint(values, c.x, c.y, c.z, c.s, list);
    list.forEach((n, i) => {
      const up = i * (CHIP_H + 0.002) * c.s;
      for (const g of c.legs) { n.legs.push({ ...g, o: n, to: { ...g.to, y: g.to.y + up }, y: g.y + up, end: null, done: null }); n.rest = n.legs.at(-1).to; }
      if (c.legs.length) { n.on = true; moving.push(n); }
    });
    return list;
  }
  /** Takes exactly this much out of a pile. If the chips do not make it, one is changed for smaller ones on the spot. */
  function take(st, amount) {
    const got = [];
    let left = amount;
    const order = [...st.list].sort((a, b) => b.v - a.v);
    for (const c of order) if (c.v <= left) { got.push(c); left -= c.v; }
    if (left) {
      const c = order.filter((x) => !got.includes(x)).at(-1);
      if (c) {
        const small = change(c, chipsFor(left)), back = change(c, chipsFor(c.v - left));
        kit.dropChip(c);
        st.list.splice(st.list.indexOf(c), 1, ...back);
        got.push(...small);
      }
    }
    st.list = st.list.filter((c) => !got.includes(c));
    return got;
  }
  /** Chips out of one pile and into another, all the way across the cloth. Returns when they arrive. */
  function carry(chips, st, opts) {
    opts.flock = {};
    st.list.push(...chips);
    arrange(st, new Set(chips));
    if (still) return 0;
    let end = 0;
    const loud = chips.length > 2, mute = opts.mute;
    // Each chip's place is known now; the higher ones drag a little behind.
    chips.forEach((c, i) => {
      const to = c.rest, lag = Math.min(9, Math.round(to.y / (CHIP_H * c.s))) * 11;
      end = Math.max(end, go(c, { ...to }, { ...opts, at: opts.at + lag, snd: i || mute ? null : loud ? "slide" : null, how: opts.ms / 1000, end: i === chips.length - 1 && !mute ? (loud ? "stack" : "clay") : null }));
    });
    return end;
  }
  /** When a player's cards have come to rest: chips wait for that before they are taken away. */
  function cleared(id) { let end = time(); for (let k = 0; k < holes; k++) { const c = cards.get(`p:${id}:${k}`); if (c) end = Math.max(end, endOf(c)); } return end; }
  const potSpots = (n) => { // the main pot, and side pots right beside it
    const { x, z, s } = potHome();
    if (n <= 1) return [{ x, z, s, cells: POT }];
    const k = s * Math.min(1, 3.4 / (n * 1.12 + 1)), wide = (n * 1.12 + 1) * DIA * k;
    return Array.from({ length: n }, (_, i) => ({ x: x - wide / 2 - (L.kind === "wide" ? Math.max(0, wide / 2 - 1.4 * DIA * s) : 0) + (i ? i * 1.12 + 1.5 : 1) * DIA * k, z, s: k, cells: i ? SIDE : MAIN }));
  };
  const buttonAt = (view) => view.players.find((p) => p.id === view.button)?.spot ?? view.buttonSpot ?? -1;
  const known = (p) => !!p.cards?.[0], anyUp = (p) => !!p.cards?.some(Boolean); // in Pirate one card of a hidden hand lies open
  /** Which cards lie at a player's seat. Folded hands are gone, unless their owner turned them up. */
  const holds = (p) => !!p.cards && (p.state !== "folded" || (p.shown && known(p)));

  /** What is paid at the same moment, as lists of rows of view.results: each alone, and run twice from the third on together. */
  const turnsOf = (view) => { const r = view.results ?? []; if (r.some((x) => x.step != null)) return [...new Set(r.map((x) => x.step))].sort().map((s) => r.filter((x) => x.step === s)); return view.twice == null || r.length < 4 ? r.map((x) => [x]) : [[r[0]], [r[1]], r.slice(2)]; };
  /** Every card the view puts on the table: name, face if it may be seen, and place. */
  function wanted(view, you, turn = turnsOf(view).length - 1) {
    const list = [], best = new Set(), of = [new Set(), new Set(), new Set()]; // the winning cards, and those of each board
    for (const r of turnsOf(view)[turn] ?? []) for (const w of r.winners) for (const id of w.best ?? []) { best.add(id); of[r.run ?? 0].add(id); }
    const mark = (to, id, own, away = -0.07, under = false, mine = best) => { // a card with another on top of it is drawn out, not lifted through it
      if (!best.size || !id) return to;
      if (mine.has(id)) { to.y += under ? 0 : 0.1 * to.s; to.z += away * (under ? 1.4 : 1) * to.s; to.s *= away ? 1.05 : 1; } else { to.dim = own ? 0.45 : 0.55; }
      return to;
    };
    const B = rows(), away = L.kind === "wide" ? -0.02 : -0.07;
    const lay = (id, i, run) => list.push({ key: "b:" + (i + run * 5), id, i, run, to: mark({ x: B.x + (i - 2) * B.gap, y: 0.004, z: !two ? B.z : i < view.twice ? two.mid : two.z[run], r: 0, flip: 0, tip: 0, s: B.s, dim: 0 }, id, false, two?.z.length > 2 ? (run - 1) * -0.02 || -0.001 : two && run ? -away : away, false, !two || i < view.twice ? best : of[run]) });
    view.board.forEach((id, i) => lay(id, i, 0));
    if (two) [view.board2, view.board3].forEach((b, r) => b?.forEach((id, i) => { if (i >= view.twice) lay(id, i, r + 1); }));
    for (const p of view.players) {
      const seat = seats.get(p.id);
      if (!seat || !holds(p)) continue; // folded, or beaten and thrown away unseen
      const up = anyUp(p), mine = seat === L.me, at = up ? seat.shown : seat.cards, tip = mine ? seat.tip : 0;
      const side = mine || up ? seat.fan : fans.fan, off = jitter(p.spot, 2), turned = fans.turn[mine ? 2 : up ? 1 : 0], end = p.cards.length - 1;
      const order = p.order ?? p.cards.map((_, k) => k), of4 = p.order && end > 1 ? inPairs : mid; // which card lies in which place
      const under = []; // from the top one down: does a card lie on this one that is not lifted out of its way?
      for (let k = end; k >= 0; k--) under[k] = up && k < end && (!best.has(p.cards[order[k + 1]]) || under[k + 1]);
      order.forEach((card, k) => {
        const id = p.cards[card];
        const base = H / 2 * at.s * Math.sin(tip), bow = mine && fans.bow ? (mid(k) ** 2 - 1.25) * fans.bow * at.s : 0;
        list.push({ key: `p:${p.id}:${card}`, id, k: card, p, mine, up: !!id, to: mark({ x: at.x + of4(k) * side * at.s, y: 0.005 + base + (mine || up ? k : end - k) * 0.016 * (at.s + tip), z: at.z + (mine || up ? bow : k * fans.back), r: mine || up ? -mid(k) * turned : off * 0.05 - mid(k) * turned, flip: id ? 0 : FACE_DOWN, tip, s: at.s, dim: 0 }, up ? id : null, mine, seat.tag === "over" ? (seat.home.z < -1 && Math.abs(seat.cards.x) < 2 * L.board.gap ? 0 : 0.07) : -0.07, // never towards the shared cards
          under[k]) });
      });
    }
    return list;
  }
  const near = (a, b) => a && Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z) + Math.abs(a.s - b.s) + Math.abs(a.flip - b.flip) + Math.abs(a.dim - b.dim) + Math.abs(a.tip - b.tip) + Math.abs(a.r - b.r) < 0.001;

  const ORDER = ["wait", "deal", "bet", "street", "set", "showdown", "pay"];
  /** Can the new view be reached from the old one by one thing happening? If not, there is nothing to show but the result. */
  function follows(a, b) {
    if (a.hand !== b.hand) return b.hand === a.hand + 1 && !b.board.length;
    if (b.phase !== "wait" && ORDER.indexOf(b.phase) < ORDER.indexOf(a.phase) && !(a.phase === "street" && b.phase === "bet")) return false;
    const n = b.board.length, m = a.board.length;
    if (n !== m && !(m === 0 && n === 3) && !(m >= 3 && n === m + 1) && b.phase !== "wait") return false;
    for (let i = 0; i < Math.min(n, m); i++) if (a.board[i] !== b.board[i]) return false;
    return true;
  }
  /** Everyone still in is all in, or all but one: the board runs out by itself. */
  const runOut = (view) => {
    let live = 0, free = 0, open = 0;
    for (const p of view.players) if (p.state === "in" || p.state === "allin") { live++; if (p.state === "in" && p.chips) free++; if (known(p) && p.shown) open++; }
    return live > 1 && free < 2 && open > 1 && view.phase !== "pay" && view.phase !== "deal";
  };

  const facts = (v) => JSON.stringify([v.hand, v.phase, v.board, v.board2, v.board3, v.bonus, v.pots.map((p) => p.amount), !!v.results, v.button, v.buttonSpot, v.players.map((p) => [p.id, p.spot, p.bet, p.total, p.chips, p.state, p.cards, p.shown, p.order])]);
  const moveOf = (v) => JSON.stringify([v.hand, v.phase, v.board.length, v.players.map((p) => p.total)]);
  /** The next street or a new hand is here while the board is still far from laid, or anything is far behind.
   * Less than that is caught up with: things wait for each other and come a little later, in the right order. */
  function tooLate(prev, view) {
    const now = time();
    let far = 0, board = 0;
    for (const o of moving) far = Math.max(far, endOf(o) - now);
    for (const [k, c] of cards) if (k[0] === "b") board = Math.max(board, endOf(c) - now);
    return (far > CATCH * (holes > 2 ? 1.7 : 1) && moveOf(prev) !== moveOf(view)) || (board > 4200 && (view.hand !== prev.hand || view.board.length > prev.board.length));
  }

  function sync(view, you) {
    if (!L) { last = { view, you }; return; }
    if (!laying) {
      seatsOf(view, you);
      const now = chairs.list.filter((p) => p.id !== you).length > 5;
      const has = view.players.find((p) => p.cards)?.cards.length ?? (view.phase !== "wait" && view.settings?.game ? cardsIn(view.settings.game) : holes), face = view.phase !== "wait" && view.settings?.game ? !!(KINDS[view.settings.game]?.up || KINDS[view.settings.game]?.blind) : openUp, other = has !== holes || face !== openUp; // another game from this hand on
      if (now !== full || other) {
        if (moving.length && !other && (L.kind === "tall" || holes > 2)) finish();
        full = now;
        if (other) { // new places; what still lies there from the last hand is cleared from where it is
          holes = has; openUp = face; fans = HANDS[has] ?? HANDS[4];
          if (face) fans = { ...fans, fan: fans.open, turn: [fans.turn[1], fans.turn[1], fans.turn[2]] };
          const l = last; last = null; relayout(); last = l;
          if (l) seats = seatsOf(l.view, l.you);
        } else if (L.kind === "tall" || holes > 2) { laying = true; relayout(); laying = false; }
      }
    }
    const prev = last?.view, jump = !prev || last.you !== you || document.hidden || calm.matches || !follows(prev, view);
    if (!jump && facts(prev) !== facts(view)) {
      if (!drawn || tooLate(prev, view)) { finish(); cuts++; }
      drawn = false;
    }
    last = { view, you };
    sat = seats;
    seats = seatsOf(view, you);
    const before = two;
    if (view.twice == null) two = null; else if (!two || two.hand !== view.hand) two = { ...L.double([...seats.values()], Math.max(2, view.boards ?? 1), view.boards > 1), hand: view.hand };
    if (!two || jump || (sliding && time() > sliding.at + sliding.ms)) sliding = null;
    const parts = !!two && !before && !jump && prev?.hand === view.hand;
    // A chair more or less since the last hand: the others move along, once that hand is gathered in.
    shift = 0;
    moved.clear();
    if (!jump) for (const [id, seat] of seats) if (sat.has(id) && sat.get(id) !== seat) moved.add(id);
    if (moved.size) {
      shift = time() + (cards.size ? TIMES.next.flip + TIMES.next.gather + TIMES.next.far * 5 : 0);
      // Chips still on their way come first, then the gathering, then the chairs. What waits to be paid is sent off now.
      for (const o of moving) { const g = o.legs[0]; if (g) shift = Math.max(shift, endOf(o) - (o.v && !g.on ? Math.max(0, g.at - time()) : 0) + (o.v && cards.size ? 900 : 0)); }
      glideEnd = shift + TIMES.next.along + 160;
      for (const id of moved) gliding.set(id, sat.get(id));
    }
    if (prev?.hand !== view.hand) told.clear();
    for (const p of view.players) if (!p.bet) told.delete(p.id);
    if (jump) { still = true; advance(Infinity); still = true; } // coming to rest may have laid the table out anew
    const now = time(), fresh = !prev || prev.hand !== view.hand;
    const paying = !!view.results && !prev?.results && !jump, settled = moveChips(view, prev, now, fresh, jump, paying, parts);
    moveCards(view, you, prev, now, settled, fresh, jump, paying, parts);
    if (!jump) taps(view, prev, you);
    if (!paying && !view.results) stages = [];
    if (paying && view.bonus) sidePays(view, you);
    moveDiscs(view, now, jump);
    allInShow(view, now, jump, fresh);
    if (jump) still = false;
    onChange();
    poke();
  }

  /** A check: whoever it is taps the table twice with their cards. */
  function taps(view, prev, you) {
    const a = view.lastAct, C = TIMES.check;
    if (a?.move !== "check" || prev.hand !== view.hand || prev.actionSeq === view.actionSeq) return;
    const mine = [...cards].filter(([k, c]) => k.startsWith(`p:${a.id}:`) && !c.legs.length).map(([, c]) => c);
    for (let n = 0; n < 2; n++) { const team = []; mine.forEach((c, i) => go(c, c.rest, { at: time(), ms: C.up + C.down, ease: soft, lift: C.lift * c.rest.s, team, end: i ? null : "tap" })); }
  }

  // ---- chips ----
  /** All in: a whole pile comes out in one hard shove. What already lay there is set on it as it stops. */
  function allIn(chips, st, opts) {
    const { at, ms } = opts, far = Math.hypot(st.at.x - chips[0].x, st.at.z - chips[0].z), flock = {};
    st.list.push(...chips);
    arrange(st, new Set(chips), at + ms * STOP - SET);
    const top = Math.max(...chips.map((c) => c.rest.y));
    let end = 0;
    chips.forEach((c, i) => { end = Math.max(end, go(c, c.rest, { ...opts, flock, ease: shoved(c.rest.y / top, far), snd: i ? null : "slide", how: ms / 1000, end: i === chips.length - 1 ? "stack" : null })); });
    return end;
  }
  function moveChips(view, prev, now, fresh, jump, payday, parts) {
    const want = new Map(), pots = view.pots.map((p) => p.amount), spots = potSpots(pots.length), before = new Map(prev?.players.map((p) => [p.id, p]));
    for (const p of view.players) {
      const seat = seats.get(p.id);
      if (!seat) continue;
      want.set(pile("bet:" + p.id, "bet", seat.bet, seat.bet.s, seat.dir), p.bet);
    }
    pots.forEach((n, i) => want.set(pile("pot:" + i, "pot", spots[i], spots[i].s), n));
    for (const st of stacks.values()) if (!want.has(st)) want.set(st, 0);

    // What was still waiting to be paid when the next hand began goes now.
    const cleaned = fresh || (prev && view.board.length < prev.board.length);
    if (cleaned) for (const o of moving) if (o.v && o.legs.length && !o.legs[0].on && o.legs[0].at > now) { const d = o.legs[0].at - now; for (const g of o.legs) g.at -= d; }
    if (jump) {
      for (const [st, n] of want) {
        for (const c of st.list) kit.dropChip(c);
        st.list = [];
        mint(rich(n, st.kind === "bet" ? 1 : 9), 0, 0, 0, st.s, st.list);
        arrange(st); if (!st.list.length) stacks.delete(st.key);
      }
      return now;
    }
    let pushed = now;
    chipsDown = now;
    if (cleaned) for (const st of stacks.values()) for (const c of st.list) chipsDown = Math.max(chipsDown, endOf(c) - 120);
    betBy = 0;
    let dealt = now, open = now; // when the board lies, and when every card lies
    for (const [k, c] of cards) { open = Math.max(open, endOf(c)); if (k[0] === "b") dealt = Math.max(dealt, endOf(c)); }
    // 1. What each player put in since the last view comes out from under their plate.
    if (!fresh || view.phase === "deal" || view.phase === "bet") for (const p of view.players) {
      const seat = seats.get(p.id), b = stacks.get("bet:" + p.id), put = p.total - (fresh ? 0 : before.get(p.id)?.total ?? 0);
      if (!b || put <= 0) continue;
      const all = p.state === "allin" && !p.chips, ante = !!view.bomb && view.phase === "deal", large = !all && !ante && !fresh && bigBet(prev, view, put), ms = ante ? TIMES.bomb.push : all || large ? TIMES.allIn.push : TIMES.bet.push, chips = minted(ante ? rich(put, 6, 5) : rich(put, all ? 13 : large ? 10 : 5), seat, b.s); // a bomb pot: everybody puts in the same at the same moment
      const stops = ((all || large) && !ante ? allIn : carry)(chips, b, { mute: ante && seat !== L.me, at: fresh ? now : Math.min(now + LAG, Math.max(cleared(p.id), dealt)), ms, ease: shove, rail: -1, ...way(seat, b.at) });
      if (all) shoved4.set(p.id, stops - 260); else if (large) show.blow(stops - 200);
      pushed = Math.max(pushed, stops);
      betBy = pushed;
    }
    for (const [st] of want) if (st.kind === "bet") for (const c of st.list) pushed = Math.max(pushed, betBy = Math.max(betBy, Math.min(now + LAG, endOf(c))));
    // 2. The part of a bet nobody matched comes back: whatever lies in front of a player beyond what they have in the pot.
    if (!fresh) for (const p of view.players) {
      const a = stacks.get("bet:" + p.id), seat = seats.get(p.id), old = before.get(p.id);
      const extra = a && old ? sum(a.list) - (p.total - (old.total - old.bet)) : 0, how = { at: pushed + 120, ms: TIMES.bet.returned, ease: soft };
      if (extra > 0 && p.total) home(take(a, extra), seat, how);
    }
    if (parts) { // the pot makes room for the second board while the last bets come to it
      sliding = { at: pushed + 60, ms: TIMES.bet.raked, ease: soft };
    }
    if (payday) payOut(view, pushed, Math.max(pushed, Math.min(open, now + LAG)));
    // 3. Whatever a pile has too much of goes to the piles that are short: bets into the pot, pots to the winners.
    let settled = now;
    const over = [], short = [];
    for (const [st, n] of want) { const d = sum(st.list) - n; if (d > 0) over.push([st, d]); else if (d < 0) short.push([st, -d]); }
    const rank = { pot: 0, bet: 1 }, asOne = !!view.bomb && prev?.phase === "deal" && !jump; // the antes of a bomb pot go in together, in one long push
    let loud = 0;
    short.sort((a, b) => rank[a[0].kind] - rank[b[0].kind]);
    for (const to of short) {
      const [st] = to, own = st.key.slice(st.key.indexOf(":"));
      for (const from of [...over].sort((a, b) => (b[0].key.endsWith(own) && b[0].kind !== "pot") - (a[0].key.endsWith(own) && a[0].kind !== "pot"))) {
        const n = Math.min(from[1], to[1]);
        if (n <= 0 || (from[0].kind === "bet" && st.kind === "bet")) continue; // nobody takes chips from another player
        from[1] -= n; to[1] -= n;
        const k = from[0].kind, chips = take(from[0], n);
        const how = st.kind === "pot" && asOne ? { at: pushed + 120, ms: TIMES.bomb.raked, ease: both, mute: loud++ > 0 } : st.kind === "pot" ? { at: pushed + 60, ms: TIMES.bet.raked, ease: soft } : k === "pot" ? { at: now + 700, ms: TIMES.win.push + TIMES.win.draw, ease: shove } : { at: k === "bet" ? pushed + 80 : now, ms: 600, ease: soft };
        const end = carry(chips, st, { ...how, ...(st.kind === "pot" && k === "bet" ? aside(from[0].at) : null) });
        if (st.kind === "pot") settled = Math.max(settled, end);
      }
      // Chips that were not on the table yet.
      if (to[1] > 0) {
        // Somebody bet and left in one breath: the chips still come from their chair.
        const left = prev?.players.find((p) => !view.players.some((q) => q.id === p.id) && sat.has(p.id)), seat = seats.get(st.key.slice(st.key.indexOf(":") + 1)) ?? sat.get(left?.id) ?? L.me, list = minted(chipsFor(to[1]), seat, st.s);
        carry(list, st, { at: now, ms: 760, ease: soft, rail: -1, ...way(seat, st.at) });
      }
    }
    // And what is over goes to whoever got richer, or back to whose bet it was.
    const gains = view.players.filter((p) => seats.get(p.id) && before.has(p.id)).map((p) => [p, p.chips + (fresh ? p.total : 0) - before.get(p.id).chips]).sort((a, b) => b[1] - a[1]);
    for (const [st, n] of over) {
      if (!n) continue;
      let left = n;
      const own = st.kind === "pot" ? null : seats.get(st.key.slice(st.key.indexOf(":") + 1));
      if (own) { home(take(st, n), own, { at: Math.max(now, pushed), ms: 600 }); continue; }
      for (const g of gains) if (left > 0 && g[1] > 0) { const m = Math.min(left, g[1]), to = seats.get(g[0].id); g[1] -= m; left -= m; home(take(st, m), to, { at: now + 300, ms: TIMES.win.push }); }
      if (left > 0) { const to = seats.get(gains[0]?.[0].id) ?? L.me; home(take(st, left), to, { at: now + 300, ms: TIMES.win.push }); }
    }
    for (const [st] of want) { arrange(st); if (!st.list.length) stacks.delete(st.key); }
    if (sliding) settled = Math.max(settled, sliding.at + sliding.ms);
    if (view.phase !== "pay" && !fresh) for (const o of moving) if (o.v) settled = Math.max(settled, Math.min(now + LAG, endOf(o)));
    return settled;
  }

  // The end of a hand: the last bets go in, the pots are left for all to see, and one after another they are pushed to
  // whoever won them. These are the server's own times: a pot every 4.8 seconds, from the fourth on all together.
  let paidAt = 0, betBy = 0, chipsDown = 0, stages = []; // stages: when each payment begins, for the page
  const potTime = (i) => paidAt + Math.min(i, 2) * TIMES.win.pot;
  function payOut(view, pushed, open) {
    const twin = (view.twice != null || view.results.some((r) => r.half)) && view.results.filter((r) => r.amount).length > 1, single = view.results.every((r) => r.pot === 0);
    const main = pile("pot:0", "pot", potSpots(1)[0], potSpots(1)[0].s), bets = [...stacks.values()].filter((st) => st.kind === "bet" && st.list.length);
    const pots = [...stacks.values()].filter((st) => st.kind === "pot" && st !== main), seen = view.results.some((r) => r.winners[0]?.best?.length);
    const turns = turnsOf(view), turnOf = (i) => Math.min(2, turns.findIndex((t) => t.includes(view.results[i]))); // when each row is paid
    paidAt = Math.max(time(), open);
    if (twin ? !single : new Set(view.results.map((r) => r.pot)).size > 1) spread(Math.max(...view.results.map((r) => r.pot ?? 0)) + 1); // pots stay where they were
    let end = 0;
    for (const st of bets) end = Math.max(end, carry(take(st, sum(st.list)), main, { at: pushed + 60, ms: TIMES.bet.raked, ease: soft, ...aside(st.at) }));
    if (single) for (const st of pots) if (st.list.length) carry(take(st, sum(st.list)), main, { at: pushed + 60, ms: 420, ease: soft });
    if (end) paidAt = Math.max(paidAt, end);
    const lying = [], round = (c, by) => ({ x: c.x, z: c.z, w: W / 2 * c.s + by, h: H / 2 * c.s + by });
    for (const x of wanted(view, last.you)) lying.push(round(x.to, 0.07));
    if (button.m.visible) lying.push({ x: button.rest.x, z: button.rest.z, w: 0.2, h: 0.2 });
    stages = turns.map((turn, i) => ({ at: potTime(i), show: { pots: turn.map((r) => view.results.indexOf(r)) } }));
    const more = isMonster(view.results) ? TIMES.monster.all : 0;
    const parts = twin ? partPots(view.results, paidAt + 120) : null;
    view.results.forEach((r, i) => {
      const from = parts?.[i] ?? stacks.get("pot:" + (r.pot ?? i));
      if (!from || !r.winners.length || !r.amount) return;
      // Won without a showdown, there is nothing to read: only the cards just thrown away have to be out of its path.
      const at = seen ? potTime(turnOf(i)) + TIMES.win.read + more : Math.max(potTime(turnOf(i)) + (end ? TIMES.win.swept : TIMES.win.unseen), pushed), many = r.winners.length, taken = [];
      const shares = many > 1 ? cut(from, r.winners.map((w) => w.amount)) : [take(from, Math.min(r.winners[0].amount, sum(from.list)))];
      r.winners.forEach((w, k) => {
        const seat = seats.get(w.id);
        if (!seat || !shares[k].length) return void from.list.push(...shares[k]);
        if (many > 1) heapUp(shares[k], from, k - (many - 1) / 2, many, at - TIMES.win.cut - 40);
        pushPot(shares[k], from, seat, at + k * Math.min(TIMES.win.share, 400 / many), time() + (turnOf(i) + 1) * TIMES.win.pot - 100 + more, lying, taken);
      });
    });
    if (parts) for (const st of parts) if (st && !st.list.length) stacks.delete(st.key);
  }
  /** Run twice: every pot is parted, one heap for each board, the first board's on the left. Gives the heap for each row of the results. */
  function partPots(all, at) {
    const results = all.filter((r) => r.amount);
    const n = results.length, { x, z, s } = potHome(), spots = n === 2 && results[0].pot === results[1].pot ? [-1, 1].map((d) => ({ x: x + d * 1.22 * DIA * s, z, s, cells: MAIN })) : potSpots(n);
    const list = results.map((r, i) => pile("half:" + i, "pot", spots[i], spots[i].s));
    for (const p of new Set(results.map((r) => r.pot))) {
      const st = stacks.get("pot:" + p), mine = results.flatMap((r, i) => (r.pot === p ? [i] : []));
      if (!st?.list.length) continue;
      const shares = mine.length > 1 ? cut(st, mine.map((i) => results[i].amount)) : [take(st, Math.min(results[mine[0]].amount, sum(st.list)))];
      mine.forEach((i, k) => { if (shares[k].length) carry(shares[k], list[i], { at, ms: TIMES.twice.cut, ease: soft, mute: i > 0 }); });
    }
    return all.map((r) => list[results.indexOf(r)]);
  }
  const inside = (x, z, m) => (Math.abs(x) / (L.A - m)) ** L.n + (Math.abs(z) / (L.B - m)) ** L.n <= 1;
  /**
   * Ways across the cloth from one place to several others, for a heap of radius r, round everything that lies there. Each
   * is {path, hit}: points at equal steps, and how much of the way still goes over something.
   */
  function ways(start, goals, lying, r) {
    const g = 0.13, nx = Math.ceil(L.A / g), nz = Math.ceil(L.B / g), wide = 2 * nx + 1, all = wide * (2 * nz + 1), cost = new Float32Array(all), far = new Float32Array(all).fill(Infinity), from = new Int32Array(all).fill(-1), done = new Uint8Array(all);
    const on = (x, z, by) => lying.some((b) => Math.abs(b.x - x) < b.w + r + by && Math.abs(b.z - z) < b.h + r + by), X = (i) => (i % wide - nx) * g, Z = (i) => (Math.floor(i / wide) - nz) * g;
    for (let i = 0; i < all; i++) cost[i] = !inside(X(i), Z(i), r + 0.02) ? Infinity : on(X(i), Z(i), 0) ? 40 : on(X(i), Z(i), 0.12) ? 1.8 : 1;
    const cell = (p) => { let best = -1, d = Infinity; for (let i = 0; i < all; i++) if (cost[i] < Infinity) { const e = Math.hypot(X(i) - p.x, Z(i) - p.z); if (e < d) { d = e; best = i; } } return best; };
    const heap = [], swap = (a, b) => { const t = heap[a]; heap[a] = heap[b]; heap[b] = t; };
    const push = (d, i) => { heap.push([d, i]); for (let k = heap.length - 1; k; ) { const p = k - 1 >> 1; if (heap[p][0] <= heap[k][0]) break; swap(p, k); k = p; } };
    const pop = () => { const top = heap[0], end = heap.pop(); if (heap.length) { heap[0] = end; for (let k = 0; ;) { let c = 2 * k + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[k][0] <= heap[c][0]) break; swap(k, c); k = c; } } return top; };
    const first = cell(start);
    far[first] = 0; push(0, first);
    while (heap.length) {
      const [d, i] = pop();
      if (done[i]) continue;
      done[i] = 1;
      for (let dz = -1; dz < 2; dz++) for (let dx = -1; dx < 2; dx++) {
        const cx = i % wide + dx, j = i + dz * wide + dx;
        if ((!dx && !dz) || cx < 0 || cx >= wide || j < 0 || j >= all || cost[j] === Infinity) continue;
        const e = d + (dx && dz ? 1.414 : 1) * (cost[i] + cost[j]) / 2;
        if (e < far[j]) { far[j] = e; from[j] = i; push(e, j); }
      }
    }
    const free = (a, b) => { const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.07); for (let i = 1; i < n; i++) { const x = mix(a[0], b[0], i / n), z = mix(a[1], b[1], i / n); if (!inside(x, z, r + 0.02) || on(x, z, 0)) return false; } return true; };
    return goals.map((goal) => {
      const line = [[goal.x, goal.z]];
      for (let i = from[cell(goal)]; i > 0 && i !== first; i = from[i]) line.push([X(i), Z(i)]);
      line.push([start.x, start.z]); line.reverse();
      const corners = [line[0]]; // pulled tight
      for (let i = 0; i < line.length - 1;) { let j = line.length - 1; while (j > i + 1 && !free(line[i], line[j])) j--; corners.push(line[j]); i = j; }
      let path = null, hit = 0;
      for (const cut of [0.5, 0.25, 0.1, 0.03]) {
        path = even(rounded(corners, cut), 48); hit = 0;
        for (let i = 4; i < path.length - 4; i += 2) if (lying.some((b) => Math.abs(b.x - path[i]) < b.w + r * 0.95 && Math.abs(b.z - path[i + 1]) < b.h + r * 0.95)) hit++;
        if (!hit) break;
      }
      return { path, hit };
    });
  }
  const backwards = (o) => { if (!o.path) return o; const path = []; for (let i = o.path.length - 2; i >= 0; i -= 2) path.push(o.path[i], o.path[i + 1]); return { path }; };
  /** The place of a bet, or the nearest one to it where the second board leaves room. */
  function clearOf(bet, lying, r) {
    const on = (x, z) => !inside(x, z, r + 0.03) || lying.some((b) => Math.abs(b.x - x) < b.w + r && Math.abs(b.z - z) < b.h + r);
    if (!two || !on(bet.x, bet.z)) return bet;
    for (let far = 0.1; far < 2.6; far += 0.1) for (let k = 0; k < 16; k++) { const x = bet.x + Math.cos(k * Math.PI / 8) * far, z = bet.z + Math.sin(k * Math.PI / 8) * far; if (!on(x, z)) return { ...bet, x, z }; }
    return bet;
  }
  /**
   * Side games: once the pots are away, chips go straight from one player to another. Whoever pays pushes them out in front,
   * they slide over the cloth round every card to whoever is paid, and in under that plate. One kind after the other. Where
   * the shared cards leave no way through, they close up to one side for as long as it takes.
   */
  function sidePays(view, you) {
    let at = time();
    for (const o of moving) at = Math.max(at, endOf(o));
    paid = [];
    const S = TIMES.side, r = CHIP_R * L.bet, lifted = wanted(view, you), box = (x, by = 0.05) => ({ x: x.x, z: x.z, w: box2(x.r, x.s, W, H) + by, h: box2(x.r, x.s, H, W) + by });
    const things = (closed) => { const list = lifted.map((x) => box(closed?.get(x.key) ?? x.to)); if (button.m.visible) list.push({ x: button.rest.x, z: button.rest.z, w: 0.2 * L.button, h: 0.2 * L.button }); return list; };
    /** The board with its cards closed up to one side. */
    const closed = (side) => new Map(lifted.filter((x) => x.key[0] === "b").map((x) => { const B = rows(); return [x.key, { ...x.to, x: side < 0 ? B.x + (x.i * 0.48 - 2) * B.gap : B.x + (2 - (4 - x.i) * 0.48) * B.gap, y: x.to.y + x.i * 0.012 }]; }));
    let shut = null, open = 0;
    view.bonus.forEach((b, j) => {
      const pays = b.pays.filter((p) => seats.has(p.from) && seats.has(p.to) && p.amount > 0);
      at += j ? 0 : S.wait;
      if (!pays.length) return;
      stages.push({ at, show: { bonus: j } });
      const toOne = pays.every((p) => p.to === pays[0].to), one = toOne ? pays[0].to : pays[0].from, others = pays.map((p) => (toOne ? p.from : p.to));
      const plan = (shape) => { const lying = things(shape), at = new Map([one, ...others].map((id) => [id, clearOf(seats.get(id).bet, lying, r)])), list = ways(at.get(one), others.map((id) => at.get(id)), lying, r); return { shape, list, at, hit: list.reduce((n, w) => n + w.hit, 0) }; };
      let best = plan(shut);
      if (best.hit && view.board.length) for (const side of [-1, 1]) { const p = plan(closed(side)); if (p.hit < best.hit) best = p; }
      if (best.shape && best.shape !== shut) {
        let i = 0;
        const team = [];
        for (const [key, to] of best.shape) { const c = cards.get(key); if (c) go(c, to, { at, ms: S.room, ease: soft, team, snd: i++ ? null : "swish" }); }
        shut = best.shape;
      }
      // 1. out from under the plates of whoever pays
      const outs = new Map(), ins = new Map(), heap = (map, id) => { const seat = seats.get(id); return map.get(id) ?? map.set(id, { key: "side", kind: "bet", list: [], at: best.at.get(id), s: seat.bet.s, dir: seat.dir, seat }).get(id); };
      const mine = pays.map((p) => { const st = heap(outs, p.from), list = minted(rich(p.amount, 3), st.seat, st.s); (st.new ??= []).push(...list); return list; });
      let i = 0;
      for (const st of outs.values()) carry(st.new, st, { at, ms: S.out, ease: shove, rail: -1, mute: i++ > 0, ...backwards(under(st.seat, st.at, 0, 0, st.s)) });
      // 2. across the cloth
      let there = 0;
      const set = at + S.out + S.beat;
      pays.forEach((p, k) => {
        const from = outs.get(p.from), st = heap(ins, p.to), { path } = best.list[k];
        const back = []; for (let n = 0; n < path.length; n += 2) back.push(...(toOne ? [path[path.length - 2 - n], path[path.length - 1 - n]] : [path[n], path[n + 1]]));
        from.list = from.list.filter((c) => !mine[k].includes(c));
        there = Math.max(there, carry(mine[k], st, { at: set + k * Math.min(S.apart, 420 / Math.max(1, pays.length - 1)), ms: Math.min(S.along[1], Math.max(S.along[0], 1000 + length(back) * 95)), ease: soft, path: back, mute: k > 0 }));
      });
      paid.push(...outs.values(), ...ins.values());
      // 3. under the plate of whoever is paid
      i = 0;
      let end = there;
      for (const st of ins.values()) end = Math.max(end, home([...st.list], st.seat, { at: there + S.rest, ms: S.home, ...(i++ ? { snd: null } : null) }));
      open = there + 60;
      at = Math.max(at + S.all, end + 200);
    });
    const apart = [];
    if (shut) for (const x of lifted) { const c = shut.has(x.key) && cards.get(x.key); if (c) go(c, x.to, { at: open, ms: S.room, ease: soft, team: apart }); }
    stages.push({ at, show: null });
  }
  /** Divides a pile so that the shares look alike: the biggest chip that would be left over is changed, then each goes to whoever is owed the most. */
  function cut(from, owed) {
    const shares = owed.map(() => []), left = owed.slice(), high = (c) => c.rest.y;
    const v = VALUES.find((v) => SMALLER[v] && from.list.filter((c) => c.v === v).length % owed.length);
    if (v) { const c = from.list.filter((q) => q.v === v).sort((a, b) => high(b) - high(a))[0], [small, n] = SMALLER[v]; from.list.splice(from.list.indexOf(c), 1, ...change(c, Array(n).fill(small))); kit.dropChip(c); }
    for (const c of [...from.list].sort((a, b) => b.v - a.v)) {
      const k = left.indexOf(Math.max(...left));
      if (left[k] >= c.v) { shares[k].push(c); left[k] -= c.v; from.list.splice(from.list.indexOf(c), 1); }
    }
    left.forEach((n, k) => { if (n > 0) shares[k].push(...take(from, Math.min(n, sum(from.list)))); });
    return shares;
  }
  /** The places of a small heap from its middle, one for each chip: columns stay as they are, and what stood elsewhere goes on top of them. */
  function narrow(chips, s, from) {
    const at = from.cells, cols = at.map(() => []), out = [], far = [], order = chips.map((_, i) => i).sort((a, b) => chips[a].rest.y - chips[b].rest.y);
    for (const i of order) {
      const c = chips[i].rest, x = (c.x - from.x) / DIA / c.s, z = (c.z - from.z) / DIA / c.s, k = at.findIndex(([a, b]) => Math.hypot(a - x, b - z) < 0.3);
      (k < 0 ? far : cols[k]).push(i);
    }
    for (const i of far) cols.reduce((a, b) => (b.length < a.length ? b : a)).push(i);
    cols.forEach((col, k) => col.forEach((i, j) => out[i] = { x: at[k][0] * DIA * s, y: (CHIP_H / 2 + j * (CHIP_H + 0.002)) * s, z: at[k][1] * DIA * s }));
    return out;
  }
  /** One share of a pot is set beside the others. */
  function heapUp(chips, { at, s }, side, many, when) {
    const x = at.x + side * Math.min(2.8 * DIA * s, 3.4 / many), to = narrow(chips, s, at);
    chips.forEach((c, i) => go(c, { x: x + to[i].x, y: to[i].y, z: at.z + to[i].z, r: c.r, s }, { at: when, ms: TIMES.win.cut, ease: soft, snd: i ? null : "slide", how: 0.3 }));
  }
  /** A pot, or one share of it, is pushed over in one piece, stops on free cloth in front of the winner, and goes under their plate. */
  function pushPot(chips, from, seat, at, end, lying, taken) {
    chips.sort((a, b) => a.rest.y - b.rest.y);
    const mid = middle(chips), s = from.s, heap = chips.map((c) => ({ x: c.rest.x - mid.x, y: c.rest.y, z: c.rest.z - mid.z }));
    const piles = [...stacks.values()].filter((st) => st !== from).flatMap((st) => st.list.map((c) => ({ x: c.rest.x, z: c.rest.z, w: CHIP_R * c.s, h: CHIP_R * c.s }))), all = [...lying, ...piles, ...taken];
    let spot = freeSpot(heap, seat, s, all, mid), k = 1;
    // Otherwise over what lies between (with two boards or hands of four: round it and straight under the plate), and smaller where there is little room. The way on from there has to be clear as well.
    if ((!spot || spot.hit > 0.01) && !(!spot && (two || holes > 2))) for (const less of [1, 0.85, 0.7, 0.55]) { const other = freeSpot(heap, seat, s, all, null, less); if (other && (!spot || other.hit < spot.hit - 0.01)) { spot = other; k = less; } if (spot?.hit <= 0.01) break; }
    way(seat, mid, Math.max(...heap.map((h) => h.x)), Math.max(...heap.map((h) => h.z)));
    if (spot && way.hit <= 0.01 && Math.hypot(spot.x - mid.x, spot.z - mid.z) < 0.7) spot = null; // it lies beside the winner already
    const push = spot?.path ? Math.max(TIMES.win.push, Math.min(TIMES.win.round, end - at - TIMES.win.draw - TIMES.win.stop)) : TIMES.win.push, draw = at + push + TIMES.win.stop, flock = {}, one = { legs: [] };
    if (spot) {
      const top = Math.max(...heap.map((h) => h.y)), far = Math.hypot(spot.x - mid.x, spot.z - mid.z);
      taken.push(spot.room);
      chips.forEach((c, i) => go(c, { x: spot.x + heap[i].x * k, y: heap[i].y * k, z: spot.z + heap[i].z * k, r: c.rest.r, s: s * k }, { at, ms: push, flock, block: one, path: spot.path, ease: shoved(heap[i].y / top, far), snd: i ? null : "slide", how: 0.9, end: i ? null : "stack" }));
    }
    const how = { at: spot ? draw : at, ms: spot ? TIMES.win.draw : TIMES.win.push + TIMES.win.draw, ease: spot ? soft : shove, flock: {} };
    home(chips, seat, how);
  }
  const middle = (chips) => { const xs = chips.map((c) => c.rest.x), zs = chips.map((c) => c.rest.z); return { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 }; };
  /** The way round an end of the board from one place to another, as points at equal steps, if a heap this wide passes everything there. */
  function roundBoard(a, b, w, h, dx, dz, lying) {
    const n = cards.has("b:4") ? 5 : cards.has("b:3") ? 4 : cards.has("b:0") ? 3 : 0, { x, gap, s } = rows();
    for (const side of b.x < a.x ? [-1, 1] : [1, -1]) {
      const turn = side < 0 ? x - 2 * gap - W / 2 * s - 0.1 - w - dx : x + (n - 3) * gap + W / 2 * s + 0.1 + w - dx;
      for (const more of [0, 0.15, 0.3, 0.5, 0.8]) {
        const e = turn + side * more, corners = [[a.x, a.z], [e, a.z], [e, b.z], [b.x, b.z]], line = rounded(corners);
        if (length(line) > 1.7 * Math.hypot(b.x - a.x, b.z - a.z)) continue; // nobody pushes a pot the long way round
        const path = even(line, 40);
        let free = true;
        for (let i = 0; free && i < path.length; i += 2) free = open(path[i] + dx, path[i + 1] + dz, w, h, lying, 0.02);
        if (free) return path;
      }
    }
    return null;
  }
  /** A line of points with each corner cut round. */
  function rounded(corners, cut = 0.5) {
    const line = [];
    corners.forEach(([x, z], i) => {
      const p = corners[i - 1], q = corners[i + 1];
      if (!p || !q) return void line.push(x, z);
      const l = Math.hypot(p[0] - x, p[1] - z) || 1, m = Math.hypot(q[0] - x, q[1] - z) || 1, u = Math.min(cut, l / 2) / l, v = Math.min(cut, m / 2) / m;
      for (let t = 0; t <= 1; t += 0.125) line.push((1 - t) ** 2 * mix(x, p[0], u) + 2 * t * (1 - t) * x + t * t * mix(x, q[0], v), (1 - t) ** 2 * mix(z, p[1], u) + 2 * t * (1 - t) * z + t * t * mix(z, q[1], v));
    });
    return line;
  }
  const length = (line) => { let sum = 0; for (let i = 2; i < line.length; i += 2) sum += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]); return sum; };
  function even(line, n) {
    const far = [0], out = [];
    for (let i = 2; i < line.length; i += 2) far.push(far[far.length - 1] + Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]));
    for (let k = 0, i = 0; k <= n; k++) { const d = far[far.length - 1] * k / n; while (i < far.length - 2 && far[i + 1] < d) i++; const f = clamp((d - far[i]) / (far[i + 1] - far[i] || 1)); out.push(mix(line[i * 2], line[i * 2 + 2], f), mix(line[i * 2 + 1], line[i * 2 + 3], f)); }
    return out;
  }
  /** A heap here is on the cloth and touches nothing. */
  const open = (x, z, w, h, lying, by = 0) => (Math.abs((Math.abs(x) + w) / L.A)) ** L.n + ((Math.abs(z) + h) / L.B) ** L.n < 1 && !lying.some((b) => Math.abs(b.x - x) < b.w + w + by && Math.abs(b.z - z) < b.h + h + by);
  /** The place nearest to a player's bet where a heap stands clear of every card and pile, or nothing. With `start`, only one it can be pushed to without crossing a thing. */
  function freeSpot(heap, seat, s, lying, start, k = 1) {
    const r = CHIP_R * s * k + 0.03, xs = heap.map((h) => h.x * k), zs = heap.map((h) => h.z * k), x0 = Math.min(...xs) - r, x1 = Math.max(...xs) + r, z0 = Math.min(...zs) - r, z1 = Math.max(...zs) + r, w = (x1 - x0) / 2, h = (z1 - z0) / 2, dx = (x0 + x1) / 2, dz = (z0 + z1) / 2;
    const places = [];
    for (let i = -10; i <= 10; i++) for (let j = -10; j <= 10; j++) {
      const x = seat.bet.x + i * 0.12, z = seat.bet.z + j * 0.12, far = Math.hypot(i, j) * 0.12 + Math.hypot(x - seat.home.x, z - seat.home.z) * 0.4;
      if (far < (start ? 2.1 : 1.6) && open(x + dx, z + dz, w, h, lying)) places.push({ x, z, far, path: null, room: { x: x + dx, z: z + dz, w, h } });
    }
    places.sort((a, b) => a.far - b.far);
    const clear = (p) => { way(seat, { x: p.x + dx, z: p.z + dz }, w - r, h - r); p.hit = way.hit; return p; };
    if (!start) { let best = null; for (let i = 0; i < places.length && i < 24; i += 3) { const p = clear(places[i]); if (!best || p.hit < best.hit - 0.01) best = p; if (best.hit <= 0.01) break; } return best; }
    // Two boards or hands of four leave less room: then every place is weighed by the way on under the plate as well, and the
    // way there may wind round whatever lies between.
    const crowded = two || holes > 2, tried = [];
    if (crowded) lying = lying.flatMap((b) => { // the pile right beside it is no obstacle, as long as the heap goes the other way
      const gx = Math.abs(b.x - start.x - dx) - w, gz = Math.abs(b.z - start.z - dz) - h;
      return gx >= b.w || gz >= b.h ? b : Math.max(gx, gz) < 0 ? [] : gx > gz ? { ...b, w: gx - 0.002 } : { ...b, h: gz - 0.002 };
    });
    let best = null;
    for (let i = 0; i < places.length && i < (crowded ? 90 : 40); i += i < 6 ? 1 : i < 40 ? 3 : 7) {
      const p = places[i];
      let straight = true;
      for (let k = 1; straight && k < 20; k++) straight = open(mix(start.x, p.x, k / 20) + dx, mix(start.z, p.z, k / 20) + dz, w, h, lying);
      if (straight || (p.path = roundBoard(start, p, w, h, dx, dz, lying))) { clear(p); if (!crowded || p.hit <= 0.01) return p; if (!best || p.hit < best.hit) best = p; } else tried.push(p);
    }
    if (!crowded) return null;
    const goals = tried.map(clear).filter((p) => p.hit < (best?.hit ?? Infinity) - 0.01).sort((a, b) => a.hit - b.hit).slice(0, 8);
    if (goals.length) for (const [i, { path, hit }] of ways({ x: start.x + dx, z: start.z + dz }, goals.map((p) => ({ x: p.x + dx, z: p.z + dz })), lying, Math.max(w, h)).entries()) if (!hit) { goals[i].path = path.map((v, k) => v - (k % 2 ? dz : dx)); return goals[i]; }
    return best;
  }
  const spread = (n) => { const at = potSpots(n); for (let i = 0; i < n; i++) { const st = stacks.get("pot:" + i); if (st) pile(st.key, "pot", at[i], at[i].s); } };
  // ---- cards ----
  const { pitch: PITCH, gap: GAP } = TIMES.deal;
  const fromDeck = (c, high = 0) => { setCard(c, L.deck.x, L.deck.y + high, L.deck.z, 0.06, FACE_DOWN, 0, L.deck.s, 0, 0); c.g.visible = false; };
  /** The cards of a hand leave the cloth together, face down, under their owner's plate. Gives the time they are gone. */
  function leave(gone, seat, at, slide = TIMES.fold.slide) {
    const up = gone.some((c) => Math.cos(c.flip) > -0.99), team = [], end = gone.length - 1;
    gone.forEach((c, i) => {
      c.out = true;
      if (up) go(c, { x: c.x, y: (seat === L.me ? 0.2 : 0.008) + (end - i) * 0.014, z: c.z - (seat === L.me ? 0.1 : 0), r: c.turn, flip: FACE_DOWN, tip: 0, s: c.s, dim: 0 }, { at, ms: TIMES.fold.turn, ease: both, lift: 0.05 });
      go(c, { x: seat.tuck.x + (i - end / 2) * fans.tuck * seat.tuck.s, y: 0.3 + (end - i) * 0.014, z: seat.tuck.z, r: c.turn, flip: FACE_DOWN, tip: 0, s: seat.tuck.s, dim: 0 }, { at: at + (up ? TIMES.fold.turn : 0), ms: slide, ease: soft, team, rail: 1, snd: i ? null : "swish", done: kit.dropCard });
    });
    return at + (up ? TIMES.fold.turn : 0) + slide;
  }
  function moveCards(view, you, prev, now, settled, fresh, jump, paying, parts) {
    const list = wanted(view, you), keys = new Map(list.map((x) => [x.key, x]));
    if (jump) {
      for (const [k, c] of [...cards]) if (!keys.has(k) || (c.id && c.id !== keys.get(k).id)) { cards.delete(k); kit.dropCard(c); }
      for (const x of list) { let c = cards.get(x.key); if (!c) cards.set(x.key, c = kit.makeCard()); kit.print(c, x.id); put(c, x.to); }
      return faces();
    }
    let t0 = now + (fresh ? TIMES.next.deal : 0);
    // The last hand is cleared away: every player's cards go under their plate, the board goes back over the far side.
    for (const [k, c] of [...cards]) if ((fresh || !keys.has(k)) && !c.g.visible) { cards.delete(k); kit.dropCard(c); } // never left the pack
    const old = fresh ? [...cards] : view.board.length < prev.board.length ? [...cards].filter(([k]) => !keys.has(k)) : [];
    if (old.length) {
      const first = Math.max(now, Math.min(now + 2000, chipsDown - 150)), hands = new Map(), board = [], team = [];
      for (const [k, c] of old) { cards.delete(k); c.legs.length = k[0] === "b" && c.legs[0]?.on && c.legs[0].rail ? 1 : 0; /* one just coming over the rail lands first */ if (k[0] === "b") board.push(c); else { const id = k.slice(2, k.lastIndexOf(":")); hands.get(id)?.push(c) ?? hands.set(id, [c]); } }
      let gone = first;
      for (const [id, hand] of hands) gone = Math.max(gone, leave(hand.sort((a, b) => a.x - b.x), sat.get(id) ?? L.me, first, TIMES.next.away)); // quicker than the board, which goes the same way behind them
      const { flip, gather } = TIMES.next, then = first + (hands.size ? TIMES.fold.turn + 180 : 0); // the hands first, then the board
      board.forEach((c, i) => {
        const on = c.legs[0]?.to ?? { x: c.x, z: c.z, r: c.turn, s: c.s };
        c.out = true;
        go(c, { x: on.x, y: 0.008 + i * 0.013, z: on.z, r: on.r, flip: FACE_DOWN, tip: 0, s: on.s, dim: 0 }, { at: then, ms: flip, ease: both, lift: 0.05 });
        go(c, { x: L.deck.x, y: L.deck.y + i * 0.013, z: L.deck.z, r: 0.06, flip: FACE_DOWN, tip: 0, s: L.deck.s, dim: 0 }, { at: then + flip, ms: gather, rise: 0.008 + i * 0.013, team, rail: 1, ease: soft, snd: i ? null : "swish", done: kit.dropCard });
        gone = Math.max(gone, then + flip + gather);
      });
      t0 = Math.max(t0, gone + 30);
      const late = shift ? gone - shift - 100 : 0; // the chairs move once the cards are away
      if (late > 0) { shift += late; glideEnd += late; }
    }
    if (fresh) for (const c of moving) if (c.g && c.out) t0 = Math.max(t0, endOf(c) - 60); // some may be on their way since the last hand
    if (shift) t0 = Math.max(t0, shift + 700);
    // The blinds are posted once the last hand is out of the way.
    if (fresh) for (const st of stacks.values()) if (st.kind === "bet") for (const c of st.list) if (c.legs.length && !c.legs[0].on) { const g = c.legs[c.legs.length - 1], d = t0 - (view.bomb ? TIMES.bomb.posted : TIMES.next.posted) - g.at; if (d > 0) g.at += d; else t0 -= d; }
    // A folded hand goes at once, as soon as both its cards have arrived.
    const loose = new Map();
    for (const [k, c] of [...cards]) if (k[0] === "p" && !keys.has(k)) { cards.delete(k); const id = k.slice(2, k.lastIndexOf(":")); loose.get(id)?.push(c) ?? loose.set(id, [c]); }
    let lastFold = 0;
    for (const [id, hand] of loose) {
      let begin = Math.max(now, ...hand.map(endOf));
      if (begin > now + LAG + 1) { begin = now; for (const c of hand) c.legs.length = 0; }
      lastFold = Math.max(lastFold, leave(hand.sort((a, b) => a.x - b.x), seats.get(id) ?? sat.get(id) ?? L.me, begin));
    }
    let street = Math.max(now, settled) + (settled > now ? 60 : 0);
    for (const [k, c] of cards) if (k[0] === "b") street = Math.max(street, Math.min(now + LAG, endOf(c)));
    for (const x of list) if (x.up && x.p && !x.mine && cards.has(x.key)) street = Math.max(street, Math.min(now + LAG, endOf(cards.get(x.key))));
    if (list.some((x) => x.up && x.p && cards.get(x.key)?.rest?.flip)) street = Math.max(street, Math.max(now, settled) + TIMES.show.turn + 40); // hands are turned up first
    if (loose.size && (view.bomb || two || holes > 2)) street = Math.max(street, lastFold - TIMES.flop.after); // whoever leaves as the board comes is out of its way
    const dealt = list.filter((x) => x.key[0] === "b" && !cards.has(x.key));
    // Two cards each, or four, one at a time, starting left of the button.
    const b0 = buttonAt(view), turnOf = (p) => (p.spot - b0 + 7) % 8, hole = list.filter((x) => x.key[0] === "p" && !cards.has(x.key)).sort((a, b) => b.k - a.k || turnOf(a.p) - turnOf(b.p));
    let mine = 0;
    const back = {};
    const gap = Math.max(210, GAP - (t0 - now) / Math.max(1, hole.length)); // time spent on gathering is made up for here
    hole.forEach((x, n) => {
      const c = kit.makeCard();
      cards.set(x.key, c);
      c.out = false;
      c.mate = x.p.id;
      kit.print(c, x.id);
      if (!fresh && view.phase !== "deal") { // a hand thrown away and shown after all: out from under the plate as it lay, then turned over like any other
        const q = seats.get(x.p.id), both2 = back[x.p.id] ??= [[], []], at = Math.max(now, lastFold), k = x.k;
        setCard(c, q.tuck.x + mid(k) * fans.tuck * q.tuck.s, 0.3 + k * 0.014, q.tuck.z, 0, FACE_DOWN, 0, q.tuck.s, 0, 0); c.g.visible = false;
        go(c, { x: q.cards.x + mid(k) * fans.fan * q.cards.s, y: 0.005 + (holes - 1 - k) * 0.016 * q.cards.s, z: q.cards.z + k * fans.back, r: -mid(k) * fans.turn[0], flip: FACE_DOWN, tip: 0, s: q.cards.s, dim: 0 }, { at, ms: TIMES.fold.slide, ease: soft, team: both2[0], rail: -1, snd: k ? null : "swish" });
        return void go(c, x.to, { at, ms: TIMES.show.turn, ease: both, team: both2[1], lift: 0.14, curl: 0.4, end: k ? null : "flip", done: onChange });
      }
      fromDeck(c);
      const at = t0 + n * gap;
      if (x.up) { // it lands face down in front of you, and waits for the others
        const seat = seats.get(x.p.id), s = seat.cards.s * (x.mine ? 0.86 : 1), landing = !x.mine ? { ...x.to, flip: FACE_DOWN } : { x: seat.cards.x + mid(x.k) * fans.land * s, y: 0.006 + (holes - 1 - x.k) * 0.014, z: seat.cards.z - (x.mine ? 0.12 : 0), r: -mid(x.k) * fans.twist, flip: FACE_DOWN, tip: 0, s, dim: 0 };
        go(c, landing, { at, ms: PITCH + 40, ease: pitch, lift: 0.13, spin: Math.PI, rail: -1, snd: "deal", end: "card" });
        mine = Math.max(mine, at + PITCH + 40);
      } else go(c, x.to, { at, ms: PITCH, ease: pitch, lift: 0.13, spin: Math.PI, rail: -1, snd: "deal", end: "card" });
    });
    for (const x of hole) if (x.up) { const c = cards.get(x.key); if (c.legs.length === 1 && c.rest !== x.to) go(c, x.to, { at: mine + TIMES.deal.look, ms: TIMES.deal.turn, ease: both, lift: TIMES.deal.lift * x.to.s, curl: 0.45, snd: x.k ? null : "swish", end: "flip", done: onChange }); }

    // The board. Every card is slid out face down, then they are turned up one after another.
    const tense = runOut(view);
    if (two) dealBoth(dealt, street, tense);
    else dealt.forEach((x, i) => {
      const c = kit.makeCard(), n = dealt.length, B = x.to;
      cards.set(x.key, c);
      c.mate = "b";
      kit.print(c, x.id);
      fromDeck(c);
      const F = TIMES.flop, R = x.i === 4 ? TIMES.river : TIMES.turn, down = (p, y) => ({ ...p, y, flip: FACE_DOWN, dim: 0 });
      if (n === 3) {
        const at = street + F.after + i * F.gap;
        go(c, down(B, 0.006), { at, ms: F.slide, ease: pitch, lift: 0.05, rail: -1, snd: "deal", end: "card" });
        go(c, B, { at: street + F.after + 2 * F.gap + F.slide + F.beat + (tense ? F.tense : 0) + i * F.each, ms: F.turn, ease: both, lift: 0.16, curl: 0.5, end: "flip", done: onChange });
      } else {
        go(c, down(B, 0.006), { at: street + F.after, ms: R.slide, ease: pitch, lift: 0.05, rail: -1, snd: "deal", end: "card" });
        if (tense && x.i === 4) go(c, B, { at: street + F.after + R.slide, ms: R.peel, ease: late, lift: 0.03, turn: peeled, end: "flip", done: onChange });
        else go(c, B, { at: street + F.after + R.slide + R.beat + (tense ? R.tense : 0), ms: tense ? R.tenseTurn : R.turn, ease: both, lift: 0.16, curl: 0.5, end: "flip", done: onChange });
      }
    });
    // Everything else: hands turned up at the showdown, seats that moved.
    const pots = paying ? turnsOf(view).length : 1, first = pots > 1 ? new Map(wanted(view, you, 0).map((x) => [x.key, x.to])) : null;
    const great = paying && view.results.length === 1 && isGreat(view.results[0].winners[0]?.name) ? view.results[0].winners[0].best : []; // a great hand comes up card by card
    const opens = [...new Set(list.filter((x) => x.p && cards.get(x.key).rest.flip !== x.to.flip).map((x) => x.p.id))], inTurn = (id) => opens.indexOf(id) * Math.min(TIMES.show.next, TIMES.show.most / Math.max(1, opens.length - 1));
    const pairs = {}, rowTeam = [], shows = parts && list.some((x) => x.p && cards.get(x.key).rest.flip !== x.to.flip);
    for (const x of list) {
      const c = cards.get(x.key), to = first?.get(x.key) ?? x.to;
      if (x.id) kit.print(c, x.id);
      c.mate = x.p ? x.p.id : x.key[0];
      const pair = x.p ? pairs[x.p.id] ??= [] : null, others = x.p && c.legs.length ? x.p.cards.flatMap((_, k) => (k !== x.k && cards.has(`p:${x.p.id}:${k}`) ? [`p:${x.p.id}:${k}`] : [])) : [];
      if (near(c.rest, to) && others.every((key) => { const o = (first ?? keys).get(key); return near(cards.get(key).rest, o.to ?? o); })) continue;
      if (shift && x.p && moved.has(x.p.id)) { // held up while the chips move along
        go(c, to, { at: shift, ms: 780, ease: soft, lift: 0.6, team: pair, done: onChange });
      } else if (c.rest.flip !== to.flip && x.mine && KINDS[view.settings.game]?.blind) go(c, to, { at: Math.max(now, settled) + x.k * 240, ms: 1700, ease: late, lift: 0.03, turn: peeled, end: "flip", done: onChange }); // the first time you see it yourself
      else if (c.rest.flip !== to.flip) go(c, to, { at: Math.max(now, settled) + inTurn(x.p?.id), ms: TIMES.show.turn, ease: both, team: pair, lift: 0.14, curl: 0.4, snd: x.k ? null : "swish", end: "flip", done: onChange });
      else if (parts && !x.p) go(c, to, { at: Math.max(now, settled) + (shows ? TIMES.show.turn - 200 + inTurn(opens.at(-1)) : 0), ms: TIMES.twice.part, ease: soft, team: rowTeam, snd: x.i ? null : "swish" }); // the board makes room for a second one
      else if (paying && great.includes(x.id)) { const k = great.indexOf(x.id); go(c, to, { at: paidAt + TIMES.win.rise + k * TIMES.win.one, ms: TIMES.win.lift, ease: both, snd: "card" }); const up = paidAt + TIMES.win.rise + (great.length - 1) * TIMES.win.one + TIMES.win.lift; if (k === great.length - 1) show.blow(up, 0.7, "slam");
        if (isMonster(view.results) && !still) { const M = TIMES.monster, a = aloft(k, great.length); go(c, a, { at: up + 160 + k * M.each, ms: M.out, ease: both, snd: "swish" }); go(c, to, { at: up + 160 + 4 * M.each + M.out + M.hold, ms: M.back, ease: shove }); if (!k) show.blow(up + 160 + 4 * M.each + M.out + M.hold + M.back, 1, "slam"); } }
      else go(c, to, { at: paying ? paidAt + TIMES.win.rise : now, ms: TIMES.win.lift, ease: both, team: pair });
    }
    // With side pots, the five that count change as each pot is pushed.
    for (let i = 1; i < pots; i++) for (const x of wanted(view, you, i)) { const c = cards.get(x.key); if (!near(c.rest, x.to)) go(c, x.to, { at: potTime(i) + 60, ms: 460, ease: both }); }
    if (fresh) faces();
  }
  /** Run twice: this street of both boards is laid out face down, and turned up: first the upper row, then the lower one. */
  /** A place in the air over your own cards, where nothing is ever written, for one of n cards in a row, turned to your eyes. */
  function aloft(k, n) {
    const y = camera.position.y * 0.24, q = L.me.cards, mid2 = project(q.x, 0, q.z), high = H * q.s * (project(q.x + 0.5, 0, q.z).x - project(q.x - 0.5, 0, q.z).x), at = ground(size.w / 2, mid2.y, y), px1 = project(at.x + 0.5, y, at.z).x - project(at.x - 0.5, y, at.z).x;
    const s = Math.min(size.w * 0.9 / (n * 1.08 * W * px1), high * 1.08 / (H * px1));
    return { x: at.x + (k - (n - 1) / 2) * 1.08 * W * s, y: y + k * 0.004, z: at.z, r: 0, flip: 0, tip: Math.atan(L.tilt), s, dim: 0 };
  }
  function dealBoth(dealt, street, tense) {
    const Z = TIMES.twice, F = TIMES.flop, list = dealt.sort((a, b) => a.run - b.run || a.i - b.i), n = list.length, slide = street + F.after;
    const thrown = [...list].sort((a, b) => b.run - a.run || a.i - b.i); // the lower row goes out first: no card has to overtake another
    let at = slide + (n - 1) * Z.gap + F.slide + F.beat + (tense ? F.tense / 2 : 0);
    list.forEach((x, k) => {
      const c = kit.makeCard();
      cards.set(x.key, c);
      c.mate = "b";
      kit.print(c, x.id);
      fromDeck(c);
      go(c, { ...x.to, y: 0.006, flip: FACE_DOWN, dim: 0 }, { at: slide + thrown.indexOf(x) * Z.gap, ms: F.slide, ease: pitch, lift: 0.05, rail: -1, snd: "deal", end: "card" });
      const next = list[k + 1], other = next && next.run !== x.run;
      if (x.i === 4 && tense) { go(c, x.to, { at: at - F.beat - F.tense / 2, ms: Z.peel, ease: late, lift: 0.03, turn: peeled, end: "flip", done: onChange }); at += Z.look; } // the last card of each is peeled up
      else { go(c, x.to, { at, ms: x.i < 3 ? F.turn : TIMES.turn.turn + 120, ease: both, lift: 0.16, curl: 0.5, end: "flip", done: onChange }); at += x.i < 3 ? Z.each + (other ? Z.beat : 0) : TIMES.turn.turn + 60; }
    });
  }
  function faces() { const held = new Set(); for (const c of cards.values()) if (c.id) held.add(c.id); for (const o of moving) if (o.g && o.id) held.add(o.id); kit.tidyFaces(held); }

  // ---- the dealer's button ----
  /** The plaque of everybody who is all in lies where the dealer's button would: that place is kept free for every seat. */
  function allInShow(view, now, jump, fresh) {
    if (fresh) for (const id of shoved4.keys()) if (!view.players.some((p) => p.id === id && p.state === "allin" && !p.chips)) shoved4.delete(id);
    const paid4 = view.phase === "pay", dealer = buttonAt(view), last4 = stages.filter((x) => x.show?.pots).at(-1)?.at ?? now, list = [];
    for (const p of view.players) {
      const seat = seats.get(p.id);
      if (!seat || p.state !== "allin" || view.phase === "wait" || (paid4 && p.chips)) continue;
      list.push({ id: p.id, spot: { x: seat.button.x, z: seat.button.z, s: L.button * 1.12, on: p.spot === dealer ? 0.055 * L.button : 0 }, from: seat.home, at: Math.max(now, shoved4.get(p.id) ?? now), bust: paid4 && !p.chips, flipAt: last4 + TIMES.win.push + 500 });
    }
    const first = view.phase === "wait" && view.tour?.over?.[0], seat1 = first && seats.get(first.id);
    if (seat1) list.push({ id: "champion", kind: "first", spot: { x: seat1.button.x, z: seat1.button.z, s: L.button * 2.3, on: 0 }, from: { x: 0, z: L.pot.z }, at: now + TIMES.champion.wait });
    // It hangs in front of the pot, as wide as a third of the table on the screen.
    const y = camera.position.y * 0.3, room = size.h - size.top - size.bottom, air = ground(size.w / 2, project(0, 0, L.pot.z).y + room * 0.04, y), wide = project(air.x + 0.5, y, air.z).x - project(air.x - 0.5, y, air.z).x;
    show.sync(list, now, jump, Math.atan(L.tilt), { ...air, y, s: Math.min(size.w * 0.52, room * 0.46) / wide / 0.4 });
    show.light(runOut(view) ? (view.board.length < 4 ? 0.7 : 1) : 0, now, jump);
  }
  function moveDiscs(view, now, jump) {
    const spot = buttonAt(view), seat = seats.get(chairs.list.find((p) => p.spot === spot)?.id);
    if (!seat || !view.hand) { // whoever had it has left: it goes back to the house
      if (jump || !button.m.visible) { button.legs.length = 0; button.m.visible = false; } else if (button.rest.y > 0) go(button, { x: 0, y: -1.6, z: -L.B - 1.6, r: 1.45, s: button.rest.s }, { at: now, ms: 900, ease: soft, rail: 1, done: () => { button.m.visible = false; } });
    }
    else {
      const to = { x: seat.button.x, y: 0.028, z: seat.button.z, r: 1.45, s: L.button };
      if (jump) put(button, to);
      else if (!button.m.visible) { put(button, { ...to, x: 0, y: -1.6, z: -L.B - 1.6 }); button.m.visible = false; go(button, to, { at: now, ms: 900, ease: soft, rail: -1, end: "clay" }); }
      else if (Math.abs(button.rest.x - to.x) + Math.abs(button.rest.z - to.z) > 0.001) go(button, to, { at: now, ms: TIMES.next.button, rail: button.rest.y < 0 ? -1 : 0, ease: soft, snd: "slide", how: 0.5, end: "clay" });
    }
  }

  // ---- for the page ----
  function box(x, z, w, h) { const a = project(x - w / 2, 0, z - h / 2), b = project(x + w / 2, 0, z + h / 2); return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y }; }
  function where(id) {
    const seat = seats.get(id), from = gliding.get(id);
    if (!L || !seat) return null;
    const at = standing(id, seat), u = from ? soft(clamp((clock - glideEnd + TIMES.next.along) / TIMES.next.along)) : 1;
    if (u === 1) return at;
    const was = standing(id, from);
    return { ...at, x: mix(was.x, at.x, u), y: mix(was.y, at.y, u), moving: true }; // the name goes with the chips
  }
  function standing(id, seat) {
    const p = last?.view.players.find((q) => q.id === id), up = p && anyUp(p) && holds(p), mine = seat === L.me, at = up ? seat.shown : seat.cards;
    const c = project(seat.cards.x, 0, seat.cards.z), { l, r, t, b } = seat.plate;
    return { x: c.x + (l + r) / 2 - seat.at.x, y: c.y + (t + b) / 2 - seat.at.y, w: r - l, h: b - t, edge: seat.edge, cards: box(at.x, at.z, halfWide(at.s, mine || up ? seat.fan : fans.fan) * 2, H * at.s) };
  }
  // An amount is named once chips lie there.
  const told = new Set(), lies = (st) => { for (const c of st?.list ?? []) { const g = c.legs[c.legs.length - 1]; if (!g || (g.on && clock > g.at + g.ms * 0.6)) return true; } return false; };
  function whereBet(id) {
    const seat = seats.get(id);
    if (!L || !seat) return null;
    if (stacks.get("bet:" + id)?.list.length && !told.has(id)) { if (lies(stacks.get("bet:" + id))) told.add(id); else return null; }
    const at = project(seat.bet.x, 0, seat.bet.z);
    return { x: at.x + seat.bet.dx, y: at.y + seat.bet.dy };
  }
  /** The box round all shared cards, or round one row of two: its own cards and the ones both share. */
  function whereBoard(row = null) {
    if (!L) return null;
    const { x, s, gap } = rows(), up = two ? two.z[row ?? 0] ?? two.z[0] : L.board.z, low = two ? two.z[row ?? two.z.length - 1] ?? up : up, b = box(x, (up + low) / 2, gap * 4 + W * s, low - up + H * s);
    return { x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w, h: b.h };
  }
  function whereBoard2() { return L && two ? whereBoard(1) : null; }
  function wherePot(i = 0) {
    if (!L) return null;
    if (stacks.size && !told.has(i)) { let any = last.view.pots.length > 1 && lies(stacks.get("pot:" + i)); if (last.view.pots.length < 2) for (const st of stacks.values()) if (lies(st)) any = true; if (any) told.add(i); else return null; }
    const s = potSpots(last?.view.pots.length || 1)[i]; return s ? project(s.x, 0, s.z + DIA * 1.5 * s.s + 0.1) : null;
  }
  /** The middle of the one amount for everything in the middle: under the pile, or to the right of it on a wide table. */
  function whereTotal() {
    if (!wherePot(0)) return null;
    if (!two) return { ...L.total };
    const u = sliding ? soft(clamp((clock - sliding.at) / sliding.ms)) : 1; // with the pile, when it makes room for a second board
    return { x: mix(L.total.x, two.total.x, u), y: mix(L.total.y, two.total.y, u) };
  }
  /** Which payment is on: the page can name it while its chips move. */
  function stage() { let now = null; for (const s of stages) if (clock >= s.at) now = s.show; return now && { ...now }; }
  /** The middle and size of a player's cards. */
  function whereCards(id) { const c = where(id)?.cards; return c ? { x: c.x + c.w / 2, y: c.y + c.h / 2, w: c.w, h: c.h } : null; }
  /** The room kept for a player's plate, in pixels: its middle and size. The same size for everybody. */
  function wherePlate(id) { const p = where(id); return p ? { x: p.x, y: p.y, w: p.w, h: p.h, edge: p.edge } : null; }
  function landed(id) {
    if (!moving.length) return true;
    if (!id) { for (const o of moving) if (o.g) return false; return true; }
    for (const c of cards.values()) if (c.id === id) return c.g.visible && c.flip < 0.2 && c.rest?.flip === 0;
    return false;
  }
  /** What is really lying on the table, read off the things themselves. For the tests. */
  function audit() {
    const chips = [];
    for (const m of scene.children) {
      if (!m.isInstancedMesh || m.geometry !== kit.chipShape) continue;
      const v = Number(Object.keys(kit.chipSkin).find((k) => kit.chipSkin[k] === m.material)), a = m.instanceMatrix.array;
      for (let i = 0; i < m.count; i++) chips.push({ v, x: a[i * 16 + 12], y: a[i * 16 + 13], z: a[i * 16 + 14], s: a[i * 16 + 5] });
    }
    return {
      chips, moving: moving.length,
      cards: scene.children.filter((g) => g.isGroup && g.rotation.order === "YXZ").map((g) => { const map = g.children[0].material.map, c = [...cards.values()].find((q) => q.g === g); return { id: c?.id ?? null, stray: !c, printed: map !== kit.back, up: Math.cos(g.rotation.z) > 0, shown: g.visible, x: g.position.x, y: g.position.y, z: g.position.z, s: g.scale.x, dim: c?.dim ?? 0 }; }),
      button: button.m.visible ? { x: button.m.position.x, z: button.m.position.z } : null,
      seats: Object.fromEntries([...seats].map(([id, s]) => [id, s])), plan: L, two, pots: potSpots(last?.view.pots.length || 1), counts: kit.counts(),
    };
  }
  /** Every piece there is, also those on their way out, each with its own number. For the tests. */
  let count = 0;
  function pieces() {
    const all = new Set(), name = (o) => (o.n ??= ++count), way = (o) => ({ n: name(o), x: o.x, y: o.y, z: o.z, s: o.s, legs: o.legs.length, lands: o.legs[0]?.on ? o.legs[0].at + o.legs[0].ms : 0, off: o.legs[0]?.rail ? 1 : 0, ends: endOf(o) });
    const pileOf = new Map(); for (const st of stacks.values()) for (const c of st.list) { all.add(c); pileOf.set(c, st.key); }
    for (const o of moving) if (o.v) all.add(o);
    const chips = [...all].map((c) => ({ ...way(c), v: c.v, foot: c.foot >= 0, pile: pileOf.get(c) ?? null })), key = new Map([...cards].map(([k, c]) => [c, k])), held = new Set(cards.values());
    for (const o of moving) if (o.g) held.add(o);
    const room = []; // where a full pot may stand
    if (last?.view.pots.length) potSpots(last.view.pots.length).forEach((at, i) => { for (const [a, b] of at.cells) room.push({ pot: "pot:" + i, x: at.x + a * DIA * at.s, z: at.z + b * DIA * at.s, s: at.s }); });
    return {
      room, chips, cards: [...held].map((c) => ({ ...way(c), key: key.get(c) ?? null, id: c.id, printed: c.top.material.map !== kit.back, r: c.turn, flip: c.g.rotation.z, tip: c.g.rotation.x, dim: c.dim, bend: c.bend.value, shown: c.g.visible })),
      discs: discs.map((d) => ({ ...way(d), y: d.m.position.y, s: d.m.scale.x, r: d.r, shown: d.m.visible, what: "button" })),
      cam: { x: camera.position.x, y: camera.position.y, z: camera.position.z }, key: L.key, deck: { ...L.deck }, homes: [...L.side, L.me].flatMap((q) => [q.home, q.tuck]), table: { A: L.A, B: L.B, n: L.n },
    };
  }
  function dispose() {
    dead = true;
    cancelAnimationFrame(raf);
    document.removeEventListener("visibilitychange", onHide);
    for (const m of furniture.children) m.geometry.dispose();
    for (const m of [feltSkin, leather, trim, floorSkin]) { m.map?.dispose(); m.dispose(); }
    for (const d of discs) for (const m of d.m.material) m.dispose();
    show.dispose(); kit.dispose(); glow.dispose(); lamp.shadow.map?.dispose(); renderer.dispose();
    moving.length = 0; paid = []; cards.clear(); stacks.clear();
  }

  return { inAir: () => show.flying(), sync, resize, where, whereCards, whereBet, whereBoard, whereBoard2, stage, wherePot, whereTotal, wherePlate, landed, finish, dispose, audit, pieces, sums: () => Object.fromEntries([...stacks].map(([k, st]) => [k, sum(st.list)])), tall: () => L?.kind === "tall", idle: () => !moving.length && !glideEnd && !show.busy(), cuts: () => cuts, stats: () => renderer.info.render, project };
}
