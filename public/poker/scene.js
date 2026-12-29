// The Poker table in 3D. sync(view, you) is given what the server says; every motion is worked out from
// what is lying on the table now and what the view says should be there. Nothing here decides the game.
//
// How it stays right: a card or chip always belongs to one named place, and the last leg of its path is
// always that place. So whatever is interrupted, skipped or doubled, everything ends where the view says.
//
// For the page:
//   resize(w, h, top, bottom)  all optional; top and bottom are the pixels the bars take
//   where(id)      -> {x, y, edge, cards}  middle of a name label; edge is "left", "right", "top" or "bottom", the
//                     side of the screen it sits by; cards is the box {x, y, w, h} (left, top) of that player's cards
//   whereBet(id), wherePot(i) -> {x, y}    middle of the amount under those chips
//   whereBoard(), whereCards(id) -> {x, y, w, h}   middle and size of the board, or of one hand
//                     null while no chips lie there yet, so that no amount is named before it is there
//   landed(card)   -> that card is lying face up, or all is at rest. landed() with nothing: every card has come to rest
//   finish()       puts everything where it belongs at once      dispose()  takes the table down
import * as T from "../blackjack/three.js";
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
 * The waits fit the server's clock: a street leaves about a second, a pot 2.6.
 */
export const TIMES = {
  deal: { gap: 170, pitch: 430, look: 110, turn: 560, lift: 0.3 },
  bet: { push: 560, raked: 520, returned: 620 },
  allIn: { push: 720, plateWait: 780, plate: 520 },
  fold: { turn: 300, slide: 620 },
  flop: { after: 180, slide: 360, wait: 20, tense: 300, turn: 360, spread: 440 },
  turn: { slide: 370, beat: 140, turn: 420, tense: 420, tenseTurn: 640 },
  river: { slide: 370, beat: 230, turn: 420, peel: 1190 },
  show: { turn: 640 },
  win: { pot: 2600, read: 850, unseen: 420, swept: 120, cut: 360, push: 900, round: 1200, stop: 40, draw: 400, share: 130, rise: 120, lift: 480 },
  next: { flip: 300, gather: 320, far: 75, posted: 300, deal: 340, button: 820, along: 520 },
  camera: { push: 0.03, more: 0.018, ms: 1500, back: 1000 },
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
/** Drawn into a stack, a heap opens into columns of one colour, changes height, and closes again: which part of the way each takes. */
const APART = 0.3;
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
/** The same amount in enough chips to look like a player's stack. */
function rich(n, least = 13) {
  const list = chipsFor(n);
  while (list.length < least) {
    const i = list.findIndex((v) => SMALLER[v] && v > 10);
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
const TAG = 36; // pixels kept for a name label above the top cards and below yours
const FAN = 0.3; // how far apart two unseen cards lie; shown ones lie `fan` apart, so that both corners can be read
/** Half the width of two cards of size s. */
const halfWide = (s, fan = FAN) => (fan + W) / 2 * s;
/**
 * A seat: where its cards lie unseen (x, z, size s), how big they are once shown, where the name goes ("over" or "under"
 * the cards, or "out" beside them), and its stack, bet and button as steps [in towards the middle, down] from the cards.
 * Shown cards grow inwards and away from the name, so the name never has to move.
 */
function seatAt(edge, x, z, s, big, tag, stack, bet, button, fan = 0.62) {
  const dir = x > 0.01 ? -1 : 1, grow = (big - s) * H / 2, at = ([a, b]) => ({ x: x + a * dir, z: z + b });
  return {
    edge, tag, dir, fan, cards: { x, z, s }, stack: at(stack), bet: at(bet), button: at(button),
    shown: { x: edge === "top" ? x : x + dir * (halfWide(big, fan) - halfWide(s)), z: tag === "under" ? z - grow : tag === "over" ? z + grow : z, s: big },
  };
}
const all7 = (row) => [...row(-1, "left"), null, ...row(1, "right").reverse()];
function plan(w, room) {
  const high = Math.max(80, room - TAG * 2), ratio = w / high, step = (n, by) => Math.round(n / by) * by;
  if (ratio < 1.45) {
    const q = ratio >= 0.88, tall = q ? 5.3 : 6.95, u = high / (tall * 0.962), A = step(Math.min(q ? 3.9 : 2.7, Math.max(q ? 2.45 : 2.05, w / u / 2 - 0.2)), 0.05), X = A - 0.44;
    const z = q ? { top: -2.33, up: -1.88, board: -0.72, mid: 0.5, low: 1.95, me: 2.02, pot: 0.26, bet: 1.06, deck: -1.54 } : { top: -3.18, up: -2.26, board: -0.82, mid: 0.46, low: 1.82, me: 2.78, pot: 0.2, bet: 1.5, deck: -1.73 };
    const big = q ? 0.8 : 0.9, s = 0.6, side = all7((d, edge) => [
      seatAt(edge, d * X, z.low, s, big, "under", [q ? 0.7 : 0.86, 0.04], q ? [1.14, -0.71] : [1.2, -0.52], [q ? 0.78 : 0.86, -0.5], 0.42),
      seatAt(edge, d * X, z.mid, s, big, "under", [q ? 0.76 : 0.86, 0.04], [1.2, 0.46], q ? [0.78, 0.45] : [0.82, 0.67], 0.42),
      seatAt(edge, d * X, z.up, s, big, "over", [q ? 0.76 : 0.86, -0.02], [q ? 1.17 : 0.86, 0.41], q ? [0.76, 0.42] : [0.1, 0.74], 0.42),
    ]);
    side[3] = seatAt("top", 0, z.top, s, q ? 0.8 : big, "over", [0.74, 0.02], q ? [0.76, 0.44] : [0, 0.6], [-0.66, 0.1], 0.42);
    const b = q ? 1.16 : Math.min(1.14, A * 0.475), mine = q ? 1.24 : 1.42, myX = q ? -0.19 : -0.32;
    return {
      kind: q ? "squat" : "tall", key: (q ? "q" : "t") + A, A, B: q ? 2.74 : 3.56, n: q ? 6.5 : 4.8, tilt: 0.28, fit: { x: A + 0.2, z0: z.top - 0.3, z1: z.me + mine * H / 2 + 0.02 }, side,
      me: { edge: "bottom", tag: "under", dir: 1, tip: 0.12, fan: q ? 0.52 : 0.66, cards: { x: myX, z: z.me, s: mine }, shown: { x: myX, z: z.me, s: mine }, stack: q ? { x: 0.72, z: z.me + 0.3 } : { x: 1.06, z: z.me + 0.22 }, bet: { x: 0, z: z.bet }, button: q ? { x: -0.445, z: 1.2 } : { x: -1.52, z: z.me + 0.3 } },
      other: q ? 0.5 : 0.58, mine: q ? 0.56 : 0.84, board: { x: 0, z: z.board, s: b, gap: q ? 0.815 : (A * 2 - 0.24) / 5 }, pot: { x: 0, z: z.pot, s: 0.7, wide: 0.6 },
      deck: { x: q ? 0.37 : 0.27, z: z.deck, s: q ? 0.4 : 0.48 }, muck: { x: q ? -0.37 : -0.27, z: z.deck, s: q ? 0.4 : 0.48 }, line: { a: A - 0.12, b: q ? 2.52 : 3.34, z: 0, n: q ? 6 : 4.5 }, print: { z: 0.4, size: 2.5 },
    };
  }
  if (ratio > 5) {
    const u = (room - 8) / (3.95 * 0.94), A = step(Math.min(8.2, Math.max(7, w / u / 2 - 0.35)), 0.1), X = A - 1.7, side = all7((d, edge) => [
      seatAt(edge, d * X * 0.68, 1.36, 0.7, 0.95, "out", [1.1, 0.1], [0.98, -0.62], [0.5, -0.64]),
      seatAt(edge, d * X, 0, 0.7, 0.95, "out", [1.1, 0.1], [1.35, -0.42], [0.5, -0.64]),
      seatAt(edge, d * X * 0.68, -1.36, 0.7, 0.95, "out", [1.1, 0], [0.98, 0.7], [0.5, 0.64]),
    ]);
    side[3] = seatAt("top", 0, -1.4, 0.7, 0.95, "out", [1.1, -0.02], [0, 0.68], [-0.84, 0.1]);
    return {
      kind: "strip", key: "s" + A, A, B: 1.98, n: 3.2, tilt: 0.34, fit: { x: A + 0.3, z0: -1.98, z1: 1.98 }, side,
      me: { edge: "bottom", tag: "out", dir: 1, tip: 0.16, fan: 0.66, cards: { x: 0, z: 1.3, s: 1.22 }, shown: { x: 0, z: 1.3, s: 1.22 }, stack: { x: 1.25, z: 1.5 }, bet: { x: 1.15, z: 0.74 }, button: { x: -1.02, z: 0.9 } },
      other: 0.62, mine: 0.78, board: { x: 0, z: -0.06, s: 1.16, gap: 0.82 }, pot: { x: 2.86, z: 0, s: 0.66, wide: 0.6 },
      deck: { x: 1.75, z: -0.98, s: 0.55 }, muck: { x: -2.6, z: 0, s: 0.55 }, line: { a: A - 2.6, b: 1.0, z: 0, n: 3 }, print: { z: 0, size: 2.6 },
    };
  }
  const u = high / (5.1 * 0.9), A = step(Math.min(6.2, Math.max(4.2, w / u / 2 - 0.5)), 0.1), X = A - 0.76, snug = A < 4.8, big = snug ? 0.96 : 1, fan = snug ? 0.44 : 0.54, by = snug ? 0.88 : 1.16, side = all7((d, edge) => [
    seatAt(edge, d * X * (snug ? 0.8 : 0.83), 1.72, 0.74, big, "under", [by + (snug ? 0 : 0.06), snug ? -0.02 : 0.1], [0.92, -0.8], [0.36, -0.78], fan),
    seatAt(edge, d * X, 0.1, 0.74, big, "under", [by + 0.02, 0.2], [snug ? 1.25 : 1.6, snug ? -0.5 : -0.4], [0.36, -0.8], fan),
    seatAt(edge, d * X * (snug ? 0.78 : 0.82), -1.62, 0.74, big, "over", [by, 0], snug ? [0.86, 0.84] : [1.06, 0.68], [0.2, 0.8], fan),
  ]);
  side[3] = seatAt("top", 0, -2.12, 0.74, big, "over", [by, -0.02], [0, 0.82], [-0.84, 0], fan);
  return {
    kind: "wide", snug, key: "w" + A, A, B: 2.74, n: 2.7, tilt: 0.5, fit: { x: A + 0.5, z0: -2.5, z1: 2.62 }, side,
    me: { edge: "bottom", tag: "under", dir: 1, tip: 0.24, fan: 0.66, cards: { x: 0, z: 2.02, s: 1.32 }, shown: { x: 0, z: 2.02, s: 1.32 }, stack: { x: snug ? 1.3 : 1.36, z: snug ? 2.34 : 2.28 }, bet: { x: snug ? 0.88 : 0.95, z: 1 }, button: { x: -1.16, z: 1.5 } },
    other: snug ? 0.58 : 0.68, mine: snug ? 0.74 : 0.86, board: { x: 0, z: -0.34, s: snug ? 1.14 : 1.24, gap: snug ? 0.8 : 0.88 }, pot: { x: -0.35, z: 0.6, s: snug ? 0.7 : 0.8, wide: 0.74 },
    deck: { x: snug ? 0.96 : 1.24, z: -1.36, s: snug ? 0.52 : 0.56 }, muck: { x: snug ? -0.96 : -1.24, z: -1.36, s: snug ? 0.52 : 0.56 }, line: { a: A - 1.3, b: 1.62, z: -0.1, n: 2.8 }, print: { z: 0.1, size: 3.6 },
  };
}

export async function createScene(canvas, { onFrame = () => {}, onChange = () => {}, sound = () => {} } = {}) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.toneMapping = T.NeutralToneMapping;
  const scene = new T.Scene();
  scene.background = new T.Color("#0A0807");
  const camera = new T.PerspectiveCamera(32, 1, 1, 60);

  scene.add(new T.AmbientLight("#F2EFE8", 0.5));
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

  // The table's own clock. If a frame comes very late the clock waits, so things arrive late instead of leaping; it then
  // runs a little fast until it is level again.
  const LATE = 120;
  let seen = performance.now(), behind = 0;
  function time() {
    const real = performance.now(), gap = real - seen;
    seen = real;
    if (!moving.length && !cam.ms && !glideEnd) behind = 0;
    else if (gap > LATE) behind += gap - LATE;
    else behind = Math.max(0, behind - gap * 0.12);
    return real - behind;
  }

  // How far the table may run behind the server. Later than that, or when several things came between two pictures, all
  // that is under way is put down at once and only the newest thing is shown (see `sync`).
  const CATCH = 3200, LAG = 4000;
  const endOf = (o) => (o.legs.length ? o.legs[o.legs.length - 1].at + o.legs[o.legs.length - 1].ms : 0);
  /** Adds a leg to a thing's path. It starts after `wait`, and never before the legs already there are done. */
  function go(o, to, { at = 0, ms = 500, ease = soft, lift = 0, curl = 0, spin = 0, via = null, rail = 0, pack = 0, team = null, flock = team, turn = null, path = null, sort = null, block = null, rise = 0, big = 0, snd = null, how, end = null, endHow, done = null } = {}) {
    const now = time();
    let begin = Math.max(at, now);
    const busy = endOf(o);
    if (busy > begin) begin = busy; // what is in the air lands first
    o.rest = to;
    o.legs.push({ o, to, at: begin, ms, ease, lift, curl, spin, via, rail, pack, team, flock, turn, path, sort, block, rise, big, snd, how, end, endHow, done, on: false, bumps: null, hold: 0, lvl: 0, seen: 0, turnTo: 0, x: 0, y: 0, z: 0, r: 0, flip: 0, tip: 0, s: 1, dim: 0 });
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
    const now = time();
    o.legs[o.legs.length - 1] = { ...end, to, at: now, ms: Math.max(260, end.at + end.ms - now), ease: glide, lift: 0, curl: 0, spin: 0, via: null, path: null, sort: null, block: null, snd: null, on: false, bumps: null };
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
        const y = fall(g, now, o.y, low + Math.max(g.team ? together(g.team, u) - (g.rise ? low - g.rise : 0) : over(g, x, z, low, g.spin ? 0.24 * s * w : 0), arc * g.lift) + clear(flip, Math.max(s, g.big)) + (g.turn ? Math.max(0, -Math.cos(flip) * bend) * W * W / 4 * s : 0)); // bent, its edge hangs lower
        // Cards turned together as one packet: each keeps its distance from the middle one.
        if (g.pack) setCard(o, x - Math.sin(flip) * g.pack * LAYER, y + (Math.cos(flip) - mix(-1, 1, u)) * g.pack * LAYER, z, r, flip, mix(g.tip, to.tip, u), s, 0, arc * g.curl);
        else setCard(o, x, y, z, r, flip, mix(g.tip, to.tip, u), s, mix(g.dim, to.dim, u), bend);
      } else {
        const y = g.rail ? g.lvl + overRail(x, z, over(g, x, z)) : fall(g, now, o.v ? o.y : o.m.position.y, mix(g.y, to.y, g.sort ? soft(clamp(((u - g.sort.from) / (1 - g.sort.from) - APART) / (1 - 2 * APART))) : u) + Math.max(g.block ? block(g, now, t) : over(g, x, z), arc * g.lift));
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
    if (g.sort) { const q = g.sort, v = clamp((u - q.from) / (1 - q.from)), k = soft(Math.min(1, Math.min(v, 1 - v) / APART)); px += k * (q.x - mix(g.x - q.x0, to.x - q.x1, u)); pz += k * (q.z - mix(g.z - q.z0, to.z - q.z1, u)); }
  }
  /** Low things are slid over, a tall pile is slid round. What travels together takes the same way round. */
  function round(g) {
    const dx = g.to.x - g.x, dz = g.to.z - g.z, long = Math.hypot(dx, dz), b = g.bumps, mx = (g.x + g.to.x) / 2, mz = (g.z + g.to.z) / 2;
    if (long < 0.6 || g.path || g.sort) return false;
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
    // A card leaves the pack level, and only comes down once it is clear of it.
    g.hold = o.g && g.s === L.deck.s && apart(g.x - L.deck.x, g.z - L.deck.z, W / 2 * L.deck.s + hx, H / 2 * L.deck.s + hz) === 0 ? Math.min(0.25, apart(to.x - L.deck.x, to.z - L.deck.z, W / 2 * L.deck.s + hx, H / 2 * L.deck.s + hz)) : 0;
    g.hx = g.spin ? 0.57 * s : hx; g.hz = g.spin ? 0.57 * s : hz;
    add(L.deck.x, L.deck.z, W / 2 * L.deck.s, H / 2 * L.deck.s, deckTop);
    // What is on its way takes up all the cloth between where it is and where it will lie.
    for (const c of cards.values()) if (c !== o && c.g.visible && !(o.g && c.mate === o.mate && o.mate)) {
      const q = c.rest, m = c.mate === "b" ? 0.05 : 0, lift = c.mate === "b" ? 0.14 : 0.01; // the board may be about to lift
      if (waits(c)) { add(c.x, c.z, box2(c.turn, c.s, W, H) + m, box2(c.turn, c.s, H, W) + m, c.y + H / 2 * c.s * Math.sin(c.tip) + lift, m + 0.02); if (Math.abs(q.x - c.x) + Math.abs(q.z - c.z) < 0.05) continue; }
      else if (c.y > 0.3 || Math.hypot(q.x - c.x, q.z - c.z) > 1.2) { /* high up or far off: only its place counts */ }
      else { add((q.x + c.x) / 2, (q.z + c.z) / 2, Math.abs(q.x - c.x) / 2 + W / 2 * q.s + 0.05, Math.abs(q.z - c.z) / 2 + H / 2 * q.s + 0.05, Math.max(q.y, c.y) + lift, 0.05); continue; }
      add(q.x, q.z, box2(q.r, q.s, W, H) + m, box2(q.r, q.s, H, W) + m, q.y + H / 2 * q.s * Math.sin(q.tip) + lift, m + 0.02);
    }
    if (!o.out) for (const c of moving) if (c.g && c.out && c.g.visible && c.legs.length && waits(c)) add(c.x, c.z, box2(c.turn, c.s, W, H), box2(c.turn, c.s, H, W), c.y + 0.01, 0.02);
    for (const st of stacks.values()) {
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
  function over(g, x, z, low = 0, more = 0) {
    const b = g.bumps;
    let y = 0;
    if (g.hold) { const d = apart(x - L.deck.x, z - L.deck.z, W / 2 * L.deck.s + g.hx, H / 2 * L.deck.s + g.hz) / g.hold; if (d < 1) y = Math.max(0, g.y - low) * soft(1 - d); }
    if (b) for (let i = 0; i < b.length; i += 6) { const d = apart(x - b[i], z - b[i + 1], b[i + 2] + more, b[i + 3] + more) / Math.abs(b[i + 5]); if (d < 1) y = Math.max(y, b[i + 4] * soft(1 - d) * (b[i + 5] < 0 ? soft(clamp(Math.min(Math.hypot(x - g.x, z - g.z), Math.hypot(x - g.to.x, z - g.to.z)) / Math.max(0.14, b[i + 4] * 0.3))) : 1)); }
    return y;
  }
  /** Cards that travel together rise together, as high as any of them must. */
  function together(team, u) { let y = 0; for (const g of team) if (g.on) { along(g, u); y = Math.max(y, over(g, px, pz, mix(g.y, g.to.y, u))); } return y; }
  /** How far outside the cloth a spot is; below nothing on it. */
  const beyond = (x, z) => { const f = (Math.abs(x / L.A) ** L.n + Math.abs(z / L.B) ** L.n) ** (1 / L.n); return f > 0.01 ? Math.hypot(x, z) * (1 - 1 / f) : -9; };
  /** Over the padded rail and down on the far side, for chips that come to the table or leave it. */
  function overRail(x, z, least) {
    const d = beyond(x, z);
    return Math.max(least, 0.38 * soft(clamp((d + 0.6) / 0.5))) - 2.1 * soft(clamp((d - 0.95) / 0.65));
  }
  function frame() {
    raf = 0;
    if (dead) return;
    drawn = true;
    advance(time());
    renderer.render(scene, camera);
    onFrame();
    if (moving.length || cam.ms || clock < glideEnd) poke();
  }
  let drawn = true, cuts = 0, clock = 0; // whether the last news has been seen, how often it had to catch up, the time shown
  const gliding = new Map(); // names on their way to another chair: id -> {from, at, ms}
  let glideEnd = 0;
  function advance(now) {
    const before = moving.length;
    clock = now;
    if (gliding.size && now >= glideEnd) { gliding.clear(); glideEnd = 0; }
    for (let i = 0; i < moving.length; i++) ready(moving[i], now);
    for (let i = 0; i < moving.length;) if (step(moving[i], now)) i++; else { moving[i] = moving[moving.length - 1]; moving.pop(); }
    if (cam.ms) {
      const t = Math.min(1, (now - cam.at) / cam.ms), u = both(t);
      cam.push = mix(cam.p0, cam.p1, u); cam.z = mix(cam.z0, cam.z1, u);
      if (t === 1) cam.ms = 0;
      aim();
    }
    if (before && !moving.length) {
      for (const [k, c] of cards) if (k[0] === "m") blank(c);
      if (inPack !== packed) setDeck(packed);
      if (later) { later = false; if (size.w) relayout(); }
      tidy(); onChange();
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
      c.strokeStyle = "rgba(240,232,212,.62)"; c.lineWidth = 0.034; c.lineJoin = "round";
      c.beginPath(); outline(L.line.a, L.line.b, L.line.n).forEach(([x, z], i) => (i ? c.lineTo(x, z + L.line.z) : c.moveTo(x, z + L.line.z))); c.closePath(); c.stroke();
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
    lamp.shadow.camera.updateProjectionMatrix();
    deck.position.set(L.deck.x, 0, L.deck.z); deck.scale.setScalar(L.deck.s);
  }

  // The pack the dealer deals from, on its cut card.
  const deck = new T.Group(), PER = 0.0052;
  const packEdge = kit.keep(sheet(8, 64, (c, w, h) => { c.fillStyle = "#EFEDE6"; c.fillRect(0, 0, w, h); c.fillStyle = "#B9B6AD"; for (let y = 0; y < h; y += 8) c.fillRect(0, y, w, 2); }));
  packEdge.wrapS = packEdge.wrapT = T.RepeatWrapping;
  const packSkin = new T.MeshStandardMaterial({ map: packEdge, roughness: 0.8 }), topSkin = new T.MeshStandardMaterial({ map: kit.back, roughness: 0.6, alphaTest: 0.5 });
  const packBox = kit.keep(new T.BoxGeometry(W - 0.04, 1, H - 0.04).translate(0, 0.5, 0));
  const pack = new T.Mesh(packBox, packSkin), packTop = new T.Mesh(kit.flat, topSkin);
  pack.castShadow = pack.receiveShadow = packTop.receiveShadow = packTop.castShadow = true;
  deck.add(pack, packTop); deck.rotation.y = 0.06;
  scene.add(deck);
  function setDeck(n) {
    inPack = packed = n;
    const high = Math.max(0.001, n * PER);
    pack.scale.y = high; packTop.position.y = high + 0.002;
    packEdge.repeat.set(1, Math.max(1, Math.round(n / 5)));
    deckTop = high * L.deck.s;
  }
  let deckTop = 0.2, shift = 0, packed = 52, inPack = 52;
  const back1 = (c) => { kit.dropCard(c); setDeck(packed); };
  const moved = new Set();

  // The dealer's button and the plates for players who are all in: turned plastic, engraved.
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
  const button = (Math.min(innerWidth, innerHeight) < 600 ? disc(["D"], 150, "#F4F1E8", "#14110F") : disc(["DEALER"], 50, "#F4F1E8", "#14110F"))(), newPlate = disc(["ALL", "IN"], 82, "#B31419", "#FFFFFF"), plates = new Map();

  // ---- the camera ----
  let L = null, size = { w: 1, h: 1, top: 0, bottom: 0 };
  const cam = { push: 0, z: 0, at: 0, ms: 0, p0: 0, p1: 0, z0: 0, z1: 0 }, eye = new T.Vector3(), v3 = new T.Vector3();
  let far = 12, later = false;
  function aim() {
    const d = far * (1 - cam.push), n = Math.hypot(1, L.tilt);
    eye.set(0, d / n, cam.z + d * L.tilt / n);
    camera.position.copy(eye);
    camera.lookAt(0, 0, cam.z);
    camera.updateMatrixWorld();
  }
  function focus(push, z, ms) {
    if (cam.p1 === push && cam.z1 === z) return;
    cam.p0 = cam.push; cam.z0 = cam.z; cam.p1 = push; cam.z1 = z; cam.at = time(); cam.ms = ms;
    if (!ms) { cam.push = push; cam.z = z; aim(); }
    poke();
  }
  const project = (x, y, z) => { v3.set(x, y, z).project(camera); return { x: (v3.x + 1) / 2 * size.w, y: (1 - v3.y) / 2 * size.h }; };
  function resize(w = innerWidth, h = innerHeight, top = 52, bottom = h < 480 ? 108 : h < 640 ? 164 : w < 700 ? 196 : 176) {
    if (L && size.w === w && size.h === h && size.top === top && size.bottom === bottom) return;
    // On a phone the browser's own bars come and go: while things are moving the table keeps its shape and only the camera
    // makes room. The new shape comes once all is still.
    const room = Math.max(120, h - top - bottom), keep = L && !still && moving.length > 0 && size.w === w && Math.abs(room - (size.h - size.top - size.bottom)) < 130;
    later = keep && plan(w, room).key !== L.key;
    const next = keep ? L : plan(w, room), high = room - (next.kind === "strip" ? 8 : TAG * 2), was = L?.key;
    size = { w, h, top, bottom };
    L = next;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setSize(w, h); // also the size on the page: beside the buttons on a low, wide screen it is not the whole width
    camera.aspect = w / h;
    camera.clearViewOffset();
    camera.updateProjectionMatrix();
    const push = cam.push, z = cam.z;
    cam.push = cam.z = 0;
    // The nearest camera that still shows the whole table between the bars.
    let lo = 3, hi = 60, mid = 0;
    for (let i = 0; i < 24; i++) {
      far = (lo + hi) / 2; aim();
      const a = project(-L.fit.x, 0, L.fit.z0), b = project(L.fit.x, 0, L.fit.z1);
      if (b.x - project(-L.fit.x, 0, L.fit.z1).x <= w && b.y - a.y <= high) hi = far; else lo = far;
      mid = (a.y + b.y) / 2;
    }
    camera.setViewOffset(w, h, 0, mid - (top + room / 2), w, h);
    cam.push = push; cam.z = z;
    aim();
    if (was !== L.key) { build(); if (last) { const l = last; last = null; sync(l.view, l.you); } }
    poke();
  }
  function relayout() { const { w, h, top, bottom } = size; size = { ...size, w: 0 }; resize(w, h, top, bottom); }

  // ---- what is lying where ----
  const cards = new Map(); // "p:id:0", "b:3", "m:5" -> card
  const stacks = new Map(); // "stack:id", "bet:id", "pot:0" -> {list, at, s, kind}
  let last = null, seats = new Map();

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

  // Chips stand in columns by value, ten high as long as there is room, four columns at most, a few of the next value on top if they fit; a small bet is one pile; a pot is a crowd of short ones.
  const COLS = [[0, 0], [1, 0], [0.5, -0.87], [1.5, -0.87]];
  const HEAP = [[0, 0], [1, 0.1], [0.45, 0.92], [-0.55, 0.88], [-1.02, 0.08], [1.5, 0.98], [-1.55, 0.95]], HIGH = [5, 4, 6, 5, 5, 3, 4];
  const crowd = [], lean = []; for (let k = 0; k < HEAP.length; k++) for (let j = 0; j < HIGH[k]; j++) { crowd.push([k, j]); if (k < 5) lean.push([k, j]); }
  // Side by side, pots are narrower and higher.
  const TIGHT = [[0, 0], [1, 0.1], [-1, 0.06], [0.45, 0.92], [-0.55, 0.9]], TALL = [7, 5, 6, 8, 6], beside = []; for (let k = 0; k < TIGHT.length; k++) for (let j = 0; j < TALL[k]; j++) beside.push([k, j]);
  const many = (list, v) => { let n = 0; for (const c of list) if (c.v === v) n++; return n; };
  const SET = 200; // chips set straight as others join them
  /** Puts every chip of a pile in its place: `rest` is where, and the last leg of its path is made to end there. With `when`, chips already lying there wait until then. */
  function arrange(st, coming = null, when = 0) {
    const { list, at, s, kind } = st;
    if (kind !== "pot") list.sort((a, b) => b.v - a.v);
    let col = -1, j = 0, prev = 0;
    const most = kind === "bet" ? 2 : L.kind === "tall" || L.kind === "squat" ? 2 : 4, high = Math.max(9, Math.ceil(list.length / most) + 1);
    const single = kind === "bet" && list.length <= 10, dir = st.dir;
    const cols = kind === "bet" && !single ? 2 : 1, mid = single ? 0 : kind === "bet" ? Math.min(cols, 2) / 2 - 0.5 : 0;
    list.forEach((c, i) => {
      let ox, oz;
      if (kind === "pot") {
        const all = at.tight ? beside : L.kind === "tall" || L.kind === "squat" || L.snug ? lean : crowd, places = at.tight ? TIGHT : HEAP, [k, up] = all[i % all.length]; j = up + Math.floor(i / all.length) * (at.tight ? TALL : HIGH)[k];
        ox = places[k][0] * 1.04 + jitter(k, 3) * 0.06; oz = (places[k][1] * 1.04 + jitter(k, 5) * 0.06) * (at.up ?? 1);
      } else {
        if (single) { if (!i) { col = 0; j = 0; } else j++; }
        else if (col < 0 || (col < most - 1 && (j >= high || (c.v !== prev && j + many(list, c.v) > high)))) { col++; j = 0; } else j++;
        prev = c.v;
        const o = COLS[col]; ox = (o[0] - mid) * dir; oz = kind === "bet" ? 0 : o[1]; if (kind === "bet") ox = (col - mid) * dir;
      }
      const loose = kind === "pot" ? 0.022 : 0.009;
      const to = { x: at.x + (ox * DIA + jitter(i, 1) * loose) * s, y: (CHIP_H / 2 + j * (CHIP_H + 0.002)) * s, z: at.z + (oz * DIA + jitter(i, 2) * loose) * s, r: jitter(i * 7.1, 4) * 3, s };
      kit.setFoot(c, j === 0);
      if (coming?.has(c) && !still) { c.rest = to; return; } // its path is about to be made
      if (still || !c.rest) return put(c, to);
      if (when) { if (Math.abs(c.rest.x - to.x) + Math.abs(c.rest.y - to.y) + Math.abs(c.rest.z - to.z) > 0.0005) go(c, to, { at: when, ms: SET, ease: soft }); return; }
      const end = c.legs[c.legs.length - 1];
      if (end) retarget(c, to);
      else if (Math.abs(c.x - to.x) + Math.abs(c.y - to.y) + Math.abs(c.z - to.z) + Math.abs(c.s - to.s) > 0.0005) go(c, { ...to }, shift ? { at: shift + 160, ms: TIMES.next.along, ease: soft } : { ms: 260 });
    });
  }
  /** Chips go round your own cards, not over them. */
  const way = (mine) => ({ via: mine ? { x: L.me.stack.x + (L.kind === "squat" ? 0.3 : 0), z: L.me.bet.z } : null });
  /** Bets from the far side go to the pot round the end of the board, not over it, wherever there is an end to go round. */
  function aside(at) {
    const n = cards.has("b:4") ? 5 : cards.has("b:3") ? 4 : cards.has("b:0") ? 3 : 0;
    if (!n || L.kind !== "wide" || at.z > L.board.z) return null;
    if (Math.abs(at.x) > L.board.gap * 1.6) return { via: { x: at.x, z: L.pot.z - 0.1 } };
    const end = L.board.x + (n - 3) * L.board.gap + W / 2 * L.board.s + 0.36;
    return n < 5 ? { via: { x: end * 2.1 - (at.x + L.pot.x) / 2, z: L.board.z + 0.05 }, ms: TIMES.bet.raked + (n - 2) * 90 } : null;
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
    const loud = chips.length > 2;
    // Each chip's place is known now; the higher ones drag a little behind.
    chips.forEach((c, i) => {
      const to = c.rest, lag = Math.min(9, Math.round(to.y / (CHIP_H * c.s))) * 11;
      end = Math.max(end, go(c, { ...to }, { ...opts, at: opts.at + lag, snd: i ? null : loud ? "slide" : null, how: opts.ms / 1000, end: i === chips.length - 1 ? (loud ? "stack" : "clay") : null }));
    });
    return end;
  }
  function recolour(st) {
    const n = sum(st.list), least = st.kind === "stack" ? 13 : 24;
    for (const c of st.list) kit.dropChip(c);
    st.list = [];
    mint(rich(n, least), st.at.x, 0, st.at.z, st.s, st.list);
    const was = still; still = true; arrange(st); still = was;
  }
  /** A player changes the chips of a stack: the old ones go over the rail, the others come back. */
  function exchange(st, lies = st.at) { // where the old ones lie: its owner may be about to move along
    const seat = seats.get(st.key.slice(6)), n = sum(st.list), list = [];
    if (!seat) return; // its owner is leaving
    if (still) return recolour(st);
    leaveTable(st.list, lies, time());
    st.list = [];
    const from = outside(st.at), least = 13;
    mint(rich(n, least), from.x, -1.6, from.z, st.s, list);
    carry(list, st, { at: Math.max(time() + 260, lies === st.at ? 0 : shift + 160), ms: 760, ease: soft, rail: -1 });
  }
  /** When a player's cards have come to rest: chips wait for that before they are taken away. */
  function cleared(id) { let end = time(); for (const k of [0, 1]) { const c = cards.get(`p:${id}:${k}`); if (c) end = Math.max(end, endOf(c)); } return end; }
  function leaveTable(list, at, when) {
    const to = outside(at);
    for (const c of list) go(c, { x: to.x + c.x - at.x, y: -1.6, z: to.z + c.z - at.z, r: c.r, s: c.s }, { at: when, ms: 760, ease: soft, rail: 1, done: kit.dropChip });
  }
  const MOST = 120;
  /** Once all is still, a stack that has grown far too tall is changed for bigger chips. */
  function tidy() { for (const st of stacks.values()) if (st.kind === "stack" && st.list.length > 64) { exchange(st); poke(); } }

  const potSpots = (n) => { // the main pot, and side pots beside it
    const p = L.pot, w = p.wide;
    if (n <= 1) return [{ x: p.x, z: p.z, s: p.s }];
    const slim = L.kind === "tall", low = slim || L.kind === "squat", strip = L.kind === "strip"; // on a phone they are small, and their second row stands behind the first
    const full = p.s * (n === 2 ? (slim ? 0.74 : 0.84) : n === 3 ? (low ? 0.51 : 0.72) : low ? 0.43 : 0.52), gap = n === 2 ? w * (slim ? 1.34 : 1.5) : n === 3 ? w * (low ? 0.94 : 1.36) : Math.min(w, w * (low ? 3.07 : 4.2) / n), s = n > 3 ? Math.min(full, gap / 1.6) : full; // however many there are, they never stand in each other
    return Array.from({ length: n }, (_, i) => ({ x: strip ? p.x - 0.26 + i * gap : p.x + (i - (n - 1) / 2) * gap, z: p.z, s, tight: true, up: low ? -1 : 1 }));
  };
  const buttonAt = (view) => view.players.find((p) => p.id === view.button)?.spot ?? view.buttonSpot ?? -1;
  const burnt = (n) => (n >= 3 ? n - 2 : 0);
  const known = (p) => !!p.cards?.[0];
  /** Which cards lie at a player's seat. Folded hands are in the muck, unless their owner turned them up. */
  const holds = (p) => !!p.cards && (p.state !== "folded" || (p.shown && known(p)));

  /** Every card the view puts on the table: name, face if it may be seen, and place. */
  function wanted(view, you, pot = (view.results?.length ?? 0) - 1) {
    const list = [], best = new Set();
    for (const w of view.results?.[pot]?.winners ?? []) for (const id of w.best ?? []) best.add(id);
    const mark = (to, id, own, away = -1, under = false) => { // a card with another on top of it is drawn out, not lifted through it
      if (!best.size || !id) return to;
      if (best.has(id)) { to.y += under ? 0 : 0.1 * to.s; to.z += away * (under ? 0.1 : 0.07) * to.s; to.s *= 1.05; } else { to.dim = own ? 0.45 : 0.55; }
      return to;
    };
    view.board.forEach((id, i) => list.push({ key: "b:" + i, id, i, to: mark({ x: L.board.x + (i - 2) * L.board.gap, y: 0.004, z: L.board.z, r: 0, flip: 0, tip: 0, s: L.board.s, dim: 0 }, id) }));
    let folded = 0;
    for (const p of view.players) {
      const seat = seats.get(p.id);
      if (!holds(p)) { if (p.state === "folded" || p.state === "in" || p.state === "allin") folded += 2; continue; } // folded, or beaten and thrown away unseen
      if (!seat) continue;
      const up = known(p), mine = seat === L.me, at = up ? seat.shown : seat.cards, tip = mine ? seat.tip : 0;
      const side = mine || up ? seat.fan : FAN, off = jitter(p.spot, 2);
      p.cards.forEach((id, k) => {
        const base = H / 2 * at.s * Math.sin(tip);
        list.push({ key: `p:${p.id}:${k}`, id, k, p, mine, up, to: mark({ x: at.x + (k - 0.5) * side * at.s, y: 0.005 + base + (mine || up ? k : 1 - k) * 0.016 * (at.s + tip), z: at.z + (mine || up ? 0 : k * 0.03), r: mine || up ? (0.5 - k) * 0.03 : off * 0.05 + (0.5 - k) * 0.16, flip: up ? 0 : FACE_DOWN, tip, s: at.s, dim: 0 }, up ? id : null, mine, seat.tag === "over" ? 1 : -1, up && k === 0 && !best.has(p.cards[1])) });
      });
    }
    for (let j = 0, n = folded + burnt(view.board.length); j < n; j++) list.push({ key: "m:" + j, id: null, j, to: { x: L.muck.x + jitter(j, 1) * 0.1 * L.muck.s, y: 0.005 + j * 0.0085, z: L.muck.z + jitter(j, 8) * 0.1 * L.muck.s, r: jitter(j, 5) * 0.5, flip: FACE_DOWN, tip: 0, s: L.muck.s, dim: 0 } });
    return list;
  }
  const near = (a, b) => a && Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z) + Math.abs(a.s - b.s) + Math.abs(a.flip - b.flip) + Math.abs(a.dim - b.dim) + Math.abs(a.tip - b.tip) + Math.abs(a.r - b.r) < 0.001;

  const ORDER = ["wait", "deal", "bet", "street", "showdown", "pay"];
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

  const facts = (v) => JSON.stringify([v.hand, v.phase, v.board, v.pots.map((p) => p.amount), !!v.results, v.button, v.buttonSpot, v.players.map((p) => [p.id, p.spot, p.bet, p.total, p.chips, p.state, p.cards, p.shown])]);
  const moveOf = (v) => JSON.stringify([v.hand, v.phase, v.board.length, v.players.map((p) => p.total)]);
  /** The next street or a new hand is here while the board is still far from laid, or anything is far behind.
   * Less than that is caught up with: things wait for each other and come a little later, in the right order. */
  function tooLate(prev, view) {
    const now = time();
    let far = 0, board = 0;
    for (const o of moving) far = Math.max(far, endOf(o) - now);
    for (const [k, c] of cards) if (k[0] === "b") board = Math.max(board, endOf(c) - now);
    return (far > CATCH && moveOf(prev) !== moveOf(view)) || (board > 2200 && (view.hand !== prev.hand || view.board.length > prev.board.length));
  }

  function sync(view, you) {
    if (!L) { last = { view, you }; return; }
    const prev = last?.view, jump = !prev || last.you !== you || document.hidden || calm.matches || !follows(prev, view);
    if (!jump && facts(prev) !== facts(view)) {
      if (!drawn || tooLate(prev, view)) { finish(); cuts++; }
      drawn = false;
    }
    last = { view, you };
    const sat = seats;
    seats = seatsOf(view, you);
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
    const paying = !!view.results && !prev?.results && !jump, settled = moveChips(view, prev, now, fresh, jump, paying);
    moveCards(view, you, prev, now, settled, fresh, jump, paying);
    moveDiscs(view, now, jump);
    const tense = runOut(view), step = view.board.length;
    if (tense && !calm.matches) focus(TIMES.camera.push + TIMES.camera.more * Math.max(0, step - 2), L.board.z * 0.1, jump ? 0 : TIMES.camera.ms); else focus(0, 0, jump ? 0 : TIMES.camera.back);
    if (jump) { still = false; tidy(); }
    onChange();
    poke();
  }

  // ---- chips ----
  /** All in: the whole stack is shoved over the line as it stands. What already lay there is set on it as it stops. */
  function allIn(chips, st, opts) {
    const { at, ms } = opts, far = Math.hypot(st.at.x - chips[0].x, st.at.z - chips[0].z), flock = {};
    st.list.push(...chips);
    arrange(st, new Set(chips), at + ms * STOP - SET);
    const top = Math.max(...chips.map((c) => c.rest.y));
    let end = 0;
    chips.forEach((c, i) => { end = Math.max(end, go(c, c.rest, { ...opts, flock, ease: shoved(c.rest.y / top, far), snd: i ? null : "slide", how: ms / 1000, end: i === chips.length - 1 ? "stack" : null })); });
    return end;
  }
  function moveChips(view, prev, now, fresh, jump, payday) {
    const want = new Map(), pots = view.pots.map((p) => p.amount), spots = potSpots(pots.length), before = new Map(prev?.players.map((p) => [p.id, p]));
    const lay = new Map([...stacks.values()].map((st) => [st, st.at]));
    for (const p of view.players) {
      const seat = seats.get(p.id);
      if (!seat) continue;
      const s = seat === L.me ? L.mine : L.other;
      want.set(pile("stack:" + p.id, "stack", seat.stack, s, seat.dir), p.chips);
      want.set(pile("bet:" + p.id, "bet", seat.bet, s, seat.dir), p.bet);
    }
    pots.forEach((n, i) => want.set(pile("pot:" + i, "pot", spots[i], spots[i].s), n));
    for (const st of stacks.values()) if (!want.has(st)) want.set(st, 0);

    // Between hands a player with a few big chips changes them for a proper stack, and one with too many small ones for bigger.
    // All together they never hold more than one pot can take in, so nothing is changed while it lies there.
    if (fresh && !jump) {
      const own = [...stacks.values()].filter((st) => st.kind === "stack" && st.list.length && !st.list.some((c) => c.legs.length)).sort((a, b) => b.list.length - a.list.length);
      let all = 0;
      for (const st of own) all += st.list.length;
      for (const st of own) if (st.list.length < 8 || st.list.length > 34 || (all > MOST && st.list.length > 14)) { all -= st.list.length; exchange(st, lay.get(st) && Math.hypot(lay.get(st).x - st.at.x, lay.get(st).z - st.at.z) > 0.01 ? lay.get(st) : st.at); all += st.list.length; }
    }
    // What was still waiting to be paid when the next hand began goes now.
    const cleaned = fresh || (prev && view.board.length < prev.board.length);
    if (cleaned) for (const o of moving) if (o.v && o.legs.length && !o.legs[0].on && o.legs[0].at > now) { const d = o.legs[0].at - now; for (const g of o.legs) g.at -= d; }
    if (jump) {
      for (const [st, n] of want) {
        for (const c of st.list) kit.dropChip(c);
        st.list = [];
        mint(rich(n, st.kind === "stack" ? 13 : st.kind === "pot" ? 9 : 1), 0, 0, 0, st.s, st.list);
        arrange(st); if (!st.list.length) stacks.delete(st.key);
      }
      return now;
    }
    let pushed = now;
    chipsDown = now;
    if (cleaned) for (const st of stacks.values()) for (const c of st.list) chipsDown = Math.max(chipsDown, endOf(c) - 120);
    betBy = 0;
    let folding = 0; // a hand on its way to the muck is nearly there before the next chips cross its path
    for (const [k, c] of cards) if (k[0] === "m") folding = Math.max(folding, endOf(c) - 220);
    for (const c of moving) if (c.g && c.out) folding = Math.max(folding, endOf(c) - 220);
    let dealt = now, open = now; // when the board lies, and when every card lies
    for (const [k, c] of cards) { open = Math.max(open, endOf(c)); if (k[0] === "b") dealt = Math.max(dealt, endOf(c)); }
    // 1. What each player put in since the last view goes over the line from their stack.
    if (!fresh || view.phase === "deal" || view.phase === "bet") for (const p of view.players) {
      const a = stacks.get("stack:" + p.id), b = stacks.get("bet:" + p.id), old = fresh ? 0 : before.get(p.id)?.total ?? 0, put = Math.min(p.total - old, a ? sum(a.list) : 0);
      if (!a || put <= 0) continue;
      const all = put === sum(a.list), ms = all ? TIMES.allIn.push : TIMES.bet.push;
      pushed = Math.max(pushed, (all ? allIn : carry)(take(a, put), b, { at: fresh ? now : Math.min(now + LAG, Math.max(cleared(p.id), dealt, folding)), ms, ease: shove, ...way(seats.get(p.id) === L.me) }));
      betBy = pushed;
    }
    for (const [st] of want) if (st.kind === "bet") for (const c of st.list) pushed = Math.max(pushed, betBy = Math.max(betBy, Math.min(now + LAG, endOf(c))));
    // Hands on their way to the muck, now or already, get there first.
    let muck = 0;
    for (const [k, c] of cards) if (k[0] === "m") muck = Math.max(muck, endOf(c));
    if (!fresh) for (const p of prev.players) if (p.cards && p.state !== "folded" && (view.players.find((q) => q.id === p.id)?.state ?? "folded") === "folded") muck = Math.max(cleared(p.id), betBy, muck - TIMES.fold.slide + 240) + (p.id === last.you ? TIMES.fold.turn : 0) + TIMES.fold.slide;
    pushed = Math.max(pushed, muck - 60);
    // 2. The part of a bet nobody matched comes back: whatever lies in front of a player beyond what they have in the pot.
    if (!fresh) for (const p of view.players) {
      const a = stacks.get("bet:" + p.id), b = stacks.get("stack:" + p.id), old = before.get(p.id);
      const extra = a && old ? sum(a.list) - (p.total - (old.total - old.bet)) : 0;
      if (extra > 0 && p.total) carry(take(a, extra), b, { at: pushed + 120, ms: TIMES.bet.returned, ease: soft, ...way(seats.get(p.id) === L.me) });
    }
    if (payday) payOut(view, pushed, Math.max(pushed, Math.min(open, now + LAG)));
    // 3. Whatever a pile has too much of goes to the piles that are short: bets into the pot, pots to the winners.
    let settled = now;
    const over = [], short = [];
    for (const [st, n] of want) { const d = sum(st.list) - n; if (d > 0) over.push([st, d]); else if (d < 0) short.push([st, -d]); }
    const rank = { pot: 0, stack: 1, bet: 2 };
    short.sort((a, b) => rank[a[0].kind] - rank[b[0].kind]);
    for (const to of short) {
      const [st] = to, own = st.key.slice(st.key.indexOf(":"));
      for (const from of [...over].sort((a, b) => (b[0].key.endsWith(own) && b[0].kind !== "pot") - (a[0].key.endsWith(own) && a[0].kind !== "pot"))) {
        const n = Math.min(from[1], to[1]);
        if (n <= 0 || (from[0].kind === "stack" && st.kind !== "pot" && !from[0].key.endsWith(own))) continue; // nobody takes chips from another stack
        from[1] -= n; to[1] -= n;
        const k = from[0].kind, chips = take(from[0], n);
        const how = st.kind === "pot" ? { at: pushed + 60, ms: TIMES.bet.raked, ease: soft } : k === "pot" ? { at: now + 700, ms: TIMES.win.push + TIMES.win.draw, ease: shove } : { at: k === "bet" ? pushed + 80 : now, ms: 600, ease: soft };
        const end = carry(chips, st, { ...how, ...way(st.at === L.me.stack || from[0].at === L.me.stack) , ...(st.kind === "pot" && k === "bet" ? aside(from[0].at) : null) });
        if (st.kind === "pot") settled = Math.max(settled, end);
      }
      // Chips from off the table: somebody sat down or bought more.
      if (to[1] > 0) {
        const seat = seats.get(st.key.slice(st.key.indexOf(":") + 1)), list = [], from = seat ? outside(st.at) : { x: L.pot.x, z: L.pot.z };
        mint(st.list.length ? chipsFor(to[1]) : rich(to[1]), from.x, -1.6, from.z, st.s, list);
        carry(list, st, { at: now, ms: 760, ease: soft, rail: seat ? -1 : 0 });
      }
    }
    for (const [st, n] of over) if (n > 0) { // and off it again
      leaveTable(take(st, n), st.at, cleared(st.key.slice(st.key.indexOf(":") + 1)) + TIMES.fold.slide);
    }
    for (const [st] of want) { arrange(st); if (!st.list.length) stacks.delete(st.key); }
    if (view.phase !== "pay" && !fresh) for (const o of moving) if (o.v) settled = Math.max(settled, Math.min(now + LAG, endOf(o)));
    if (view.phase !== "pay" && !fresh) settled = Math.max(settled, muck - 150);
    return settled;
  }

  // The end of a hand: the last bets go in, the pots are left for all to see, and one after another they are pushed to
  // whoever won them. These are the server's own times: a pot every 2.6 seconds, from the fourth on all together.
  let paidAt = 0, betBy = 0, chipsDown = 0;
  const potTime = (i) => paidAt + Math.min(i, 2) * TIMES.win.pot;
  function payOut(view, pushed, open) {
    const main = pile("pot:0", "pot", potSpots(1)[0], potSpots(1)[0].s), bets = [...stacks.values()].filter((st) => st.kind === "bet" && st.list.length);
    const pots = [...stacks.values()].filter((st) => st.kind === "pot" && st !== main), seen = view.results.some((r) => r.winners[0]?.best?.length);
    paidAt = Math.max(time(), open);
    if (view.results.length > 1) spread(view.results.length); // pots stay where they were
    let end = 0;
    for (const st of bets) end = Math.max(end, carry(take(st, sum(st.list)), main, { at: pushed + 60, ms: TIMES.bet.raked, ease: soft, ...aside(st.at) }));
    if (view.results.length === 1) for (const st of pots) if (st.list.length) carry(take(st, sum(st.list)), main, { at: pushed + 60, ms: 420, ease: soft });
    if (end) paidAt = Math.max(paidAt, end);
    const lying = [{ x: L.deck.x, z: L.deck.z, w: W / 2 * L.deck.s, h: H / 2 * L.deck.s }], round = (c, by) => ({ x: c.x, z: c.z, w: W / 2 * c.s + by, h: H / 2 * c.s + by });
    for (const x of wanted(view, last.you)) lying.push(round(x.to, x.key[0] === "m" ? 0.03 : 0.07));
    if (button.m.visible) lying.push({ x: button.rest.x, z: button.rest.z, w: 0.2, h: 0.2 });
    view.results.forEach((r, i) => {
      const from = stacks.get("pot:" + i);
      if (!from || !r.winners.length) return;
      // Won without a showdown, there is nothing to read: only the cards just thrown away have to be out of its path.
      const at = seen ? potTime(i) + TIMES.win.read : Math.max(potTime(i) + (end ? TIMES.win.swept : TIMES.win.unseen), pushed), many = r.winners.length, taken = [];
      const shares = many > 1 ? cut(from, r.winners.map((w) => w.amount)) : [take(from, Math.min(r.winners[0].amount, sum(from.list)))];
      r.winners.forEach((w, k) => {
        const to = stacks.get("stack:" + w.id), seat = seats.get(w.id);
        if (!to || !seat || !shares[k].length) return void from.list.push(...shares[k]);
        if (many > 1) heapUp(shares[k], from, k - (many - 1) / 2, many, at - TIMES.win.cut - 40);
        pushPot(shares[k], from, to, seat, at + k * Math.min(TIMES.win.share, 400 / many), time() + (Math.min(i, 2) + 1) * TIMES.win.pot - 100, lying, taken);
      });
    });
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
  /** The places of a narrow heap, from its middle, one for each chip. Its columns stay as they are, and what stood further out goes on top of them. */
  function narrow(chips, s, from, up) {
    const cols = TIGHT.map(() => []), out = [], far = [], order = chips.map((_, i) => i).sort((a, b) => chips[a].rest.y - chips[b].rest.y);
    for (const i of order) {
      const c = chips[i].rest, x = (c.x - from.x) / DIA / c.s, z = (c.z - from.z) / DIA / c.s * up, k = TIGHT.findIndex(([a, b]) => Math.hypot(a - x, b - z) < 0.3);
      (k < 0 ? far : cols[k]).push(i);
    }
    for (const i of far) cols.reduce((a, b) => (b.length < a.length ? b : a)).push(i);
    cols.forEach((col, k) => col.forEach((i, j) => out[i] = { x: TIGHT[k][0] * DIA * s, y: (CHIP_H / 2 + j * (CHIP_H + 0.002)) * s, z: TIGHT[k][1] * DIA * s * up }));
    return out;
  }
  /** One share of a pot is set beside the others. */
  function heapUp(chips, { at, s }, side, many, when) {
    const x = at.x + side * Math.min(3.2 * DIA * s, 3.4 / many), to = narrow(chips, s, at, at.up ?? 1);
    chips.forEach((c, i) => go(c, { x: x + to[i].x, y: to[i].y, z: at.z + to[i].z, r: c.r, s }, { at: when, ms: TIMES.win.cut, ease: soft, snd: i ? null : "slide", how: 0.3 }));
  }
  /** A pot, or one share of it, is pushed over in one piece, stops on free cloth by the winner, and is drawn in to their stack. */
  function pushPot(chips, from, to, seat, at, end, lying, taken) {
    chips.sort((a, b) => a.rest.y - b.rest.y); // of one colour, the lower chip lies lower in the stack too
    const k = to.s / from.s, mid = middle(chips);
    const stops = [chips.map((c) => ({ x: (c.rest.x - mid.x) * k, y: c.rest.y * k, z: (c.rest.z - mid.z) * k })), narrow(chips, to.s, from.at, from.at.up ?? 1)];
    const piles = [...stacks.values()].filter((st) => st !== from).flatMap((st) => st.list.map((c) => ({ x: c.rest.x, z: c.rest.z, w: CHIP_R * c.s, h: CHIP_R * c.s }))), all = [...lying, ...piles, ...taken];
    let heap = null, spot = null;
    for (const clear of [true, false]) for (heap of stops) if (spot ??= freeSpot(heap, seat, to.s, all, clear ? mid : null)) break;
    if (spot && Math.hypot(spot.x - mid.x, spot.z - mid.z) < 0.7) spot = null; // it lies beside the winner already
    const push = spot?.path ? Math.max(TIMES.win.push, Math.min(TIMES.win.round, end - at - TIMES.win.draw - TIMES.win.stop)) : TIMES.win.push, draw = at + push + TIMES.win.stop, mine = seat === L.me, flock = {}, back = {}, one = { legs: [] }, two = { legs: [] };
    to.list.push(...chips);
    if (spot) {
      const top = Math.max(...heap.map((h) => h.y)), far = Math.hypot(spot.x - mid.x, spot.z - mid.z);
      taken.push(spot.room);
      chips.forEach((c, i) => go(c, { x: spot.x + heap[i].x, y: heap[i].y, z: spot.z + heap[i].z, r: c.rest.r, s: to.s }, { at, ms: push, flock, block: one, path: spot.path, ease: shoved(heap[i].y / top, far), snd: i ? null : "slide", how: 0.9, end: i ? null : "stack" }));
    }
    const a = spot ?? mid, ms = spot ? TIMES.win.draw : draw + TIMES.win.draw - at, when = spot ? draw : at, lanes = new Map();
    arrange(to, new Set(chips), when + ms * (spot ? 0.63 : 0.68) - SET); // room is made before the heap closes over it
    const b = middle(chips);
    for (const c of chips) { const n = lanes.get(c.v) ?? lanes.set(c.v, []).get(c.v); n.push(c); }
    const columns = [...lanes.values()].flatMap((n) => Array.from({ length: Math.ceil(n.length / 12) }, (_, i) => n.slice(i * 12, i * 12 + 12)));
    columns.forEach((n, i) => { const [x, z] = HEAP[i % HEAP.length], q = { x: (x + (mine ? 0 : seat.dir * 0.7)) * DIA * to.s, z: z * DIA * to.s, x0: a.x, z0: a.z, x1: b.x, z1: b.z, from: spot ? 0 : 0.55 }; // without a stop on the way it stays one heap until it is nearly there
      for (const c of n) c.sort = columns.length > 1 ? q : null; });
    chips.forEach((c, i) => go(c, c.rest, { at: when, ms, ease: spot ? soft : shove, sort: c.sort, ...way(mine && !spot), flock: back, block: two, end: i ? null : "clay" }));
  }
  const middle = (chips) => { const xs = chips.map((c) => c.rest.x), zs = chips.map((c) => c.rest.z); return { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 }; };
  /** The way round an end of the board from one place to another, as points at equal steps, if a heap this wide passes everything there. */
  function roundBoard(a, b, w, h, dx, dz, lying) {
    const n = cards.has("b:4") ? 5 : cards.has("b:3") ? 4 : cards.has("b:0") ? 3 : 0, { x, gap, s } = L.board;
    for (const side of b.x < a.x ? [-1, 1] : [1, -1]) {
      const turn = side < 0 ? x - 2 * gap - W / 2 * s - 0.1 - w - dx : x + (n - 3) * gap + W / 2 * s + 0.1 + w - dx;
      for (const more of [0, 0.15, 0.3, 0.5, 0.8]) {
        const e = turn + side * more, corners = [[a.x, a.z], [e, a.z], [e, b.z], [b.x, b.z]], line = [];
        corners.forEach(([x, z], i) => { // each corner is cut round
          const p = corners[i - 1], q = corners[i + 1];
          if (!p || !q) return void line.push(x, z);
          const l = Math.hypot(p[0] - x, p[1] - z) || 1, m = Math.hypot(q[0] - x, q[1] - z) || 1, u = Math.min(0.5, l / 2) / l, v = Math.min(0.5, m / 2) / m;
          for (let t = 0; t <= 1; t += 0.125) line.push((1 - t) ** 2 * mix(x, p[0], u) + 2 * t * (1 - t) * x + t * t * mix(x, q[0], v), (1 - t) ** 2 * mix(z, p[1], u) + 2 * t * (1 - t) * z + t * t * mix(z, q[1], v));
        });
        const path = even(line, 40);
        let free = true;
        for (let i = 0; free && i < path.length; i += 2) free = open(path[i] + dx, path[i + 1] + dz, w, h, lying, 0.02);
        if (free) return path;
      }
    }
    return null;
  }
  function even(line, n) {
    const far = [0], out = [];
    for (let i = 2; i < line.length; i += 2) far.push(far[far.length - 1] + Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]));
    for (let k = 0, i = 0; k <= n; k++) { const d = far[far.length - 1] * k / n; while (i < far.length - 2 && far[i + 1] < d) i++; const f = clamp((d - far[i]) / (far[i + 1] - far[i] || 1)); out.push(mix(line[i * 2], line[i * 2 + 2], f), mix(line[i * 2 + 1], line[i * 2 + 3], f)); }
    return out;
  }
  /** A heap here is on the cloth and touches nothing. */
  const open = (x, z, w, h, lying, by = 0) => (Math.abs((Math.abs(x) + w) / L.A)) ** L.n + ((Math.abs(z) + h) / L.B) ** L.n < 1 && !lying.some((b) => Math.abs(b.x - x) < b.w + w + by && Math.abs(b.z - z) < b.h + h + by);
  /** The place nearest to a player's bet where a heap stands clear of every card and pile, or nothing. With `start`, only one it can be pushed to without crossing a thing. */
  function freeSpot(heap, seat, s, lying, start) {
    const r = CHIP_R * s + 0.03, xs = heap.map((h) => h.x), zs = heap.map((h) => h.z), x0 = Math.min(...xs) - r, x1 = Math.max(...xs) + r, z0 = Math.min(...zs) - r, z1 = Math.max(...zs) + r, w = (x1 - x0) / 2, h = (z1 - z0) / 2, dx = (x0 + x1) / 2, dz = (z0 + z1) / 2;
    const places = [];
    for (let i = -10; i <= 10; i++) for (let j = -10; j <= 10; j++) {
      const x = seat.bet.x + i * 0.12, z = seat.bet.z + j * 0.12, far = Math.hypot(i, j) * 0.12 + Math.hypot(x - seat.stack.x, z - seat.stack.z) * 0.4;
      if (far < (start ? 2.1 : 1.6) && open(x + dx, z + dz, w, h, lying)) places.push({ x, z, far, path: null, room: { x: x + dx, z: z + dz, w, h } });
    }
    places.sort((a, b) => a.far - b.far);
    if (!start) return places[0] ?? null;
    for (let i = 0; i < places.length && i < 40; i += i < 6 ? 1 : 3) {
      const p = places[i];
      let straight = true;
      for (let k = 1; straight && k < 20; k++) straight = open(mix(start.x, p.x, k / 20) + dx, mix(start.z, p.z, k / 20) + dz, w, h, lying);
      if (straight || (p.path = roundBoard(start, p, w, h, dx, dz, lying))) return p;
    }
    return null;
  }
  const spread = (n) => { const at = potSpots(n); for (let i = 0; i < n; i++) { const st = stacks.get("pot:" + i); if (st) pile(st.key, "pot", at[i], at[i].s); } };
  /** Where chips for this spot come over the rail, or leave: the nearest way that crosses no cards and no other chips. */
  function outside(at) {
    let best = null, least = 1e9, dir = 0;
    for (const q of seats.values()) if (q.stack === at) dir = q.dir;
    for (let k = 0; k < 48; k++) {
      const a = k / 48 * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a);
      let far = 0.2, out = 0;
      while (beyond(at.x + dx * far, at.z + dz * far) < 0) far += 0.1;
      while (beyond(at.x + dx * (far + out), at.z + dz * (far + out)) < 1.65 && out < 4) out += 0.1;
      let cost = far * 0.5;
      for (let d = 0.3; d < far + 0.5; d += 0.12) {
        const x = at.x + dx * d + dir * 0.18, z = at.z + dz * d - 0.1; // the middle of the columns
        for (const c of cards.values()) { const q = c.rest; if (apart(x - q.x, z - q.z, box2(q.r, q.s, W, H) + 0.42, box2(q.r, q.s, H, W) + 0.3) === 0) cost += 1; }
        for (const st of stacks.values()) if (st.at !== at && st.list.length && Math.hypot(x - st.at.x, z - st.at.z) < 0.7) cost += 0.6;
        for (const o of discs) if (o.m.visible && Math.hypot(x - o.x, z - o.z) < 0.45) cost += 0.3;
      }
      if (cost < least) { least = cost; best = { x: at.x + dx * (far + out), z: at.z + dz * (far + out) }; }
    }
    return best;
  }

  // ---- cards ----
  const { pitch: PITCH, gap: GAP } = TIMES.deal;
  const fromDeck = (c, high = 0) => { setCard(c, L.deck.x, Math.max(deckTop, packed * PER * L.deck.s) + 0.01 + high, L.deck.z, 0.06, FACE_DOWN, 0, L.deck.s, 0, 0); c.g.visible = false; };
  function moveCards(view, you, prev, now, settled, fresh, jump, paying) {
    const list = wanted(view, you), keys = new Map(list.map((x) => [x.key, x]));
    if (jump) {
      for (const [k, c] of [...cards]) if (!keys.has(k) || (c.id && c.id !== keys.get(k).id)) { cards.delete(k); kit.dropCard(c); }
      for (const x of list) { let c = cards.get(x.key); if (!c) cards.set(x.key, c = kit.makeCard()); kit.print(c, x.id); put(c, x.to); }
      setDeck(52 - list.length);
      return faces();
    }
    packed = 52 - list.length;
    let t0 = now + (fresh ? TIMES.next.deal : 0);
    // The last hand is gathered in to the dealer.
    for (const [k, c] of [...cards]) if ((fresh || !keys.has(k)) && !c.g.visible) { cards.delete(k); kit.dropCard(c); } // never left the pack
    const old = fresh ? [...cards] : view.board.length < prev.board.length ? [...cards].filter(([k]) => !keys.has(k)) : [];
    if (packed < inPack) setDeck(packed); // it grows once cards are back on it
    if (old.length) {
      // Turned face down where they lie, then swept in all together: the nearest on top, the folded ones lowest, each keeping its height, so no two ever cross.
      const heaps = new Map(), face = old.some(([, c]) => Math.cos(c.flip) > -0.99);
      for (const [k, c] of old) { cards.delete(k); c.out = true; const h = k[0] === "p" ? k.slice(0, k.lastIndexOf(":")) : k[0]; heaps.get(h)?.push(c) ?? heaps.set(h, [c]); }
      const away = ([h, [c]]) => (h === "m" ? 99 : Math.hypot(c.x - L.deck.x, c.z - L.deck.z));
      const first = Math.max(now, Math.min(now + 2000, chipsDown - 150)), team = [], last = old.reduce((d, [, c]) => Math.max(d, Math.hypot(c.x - L.deck.x, c.z - L.deck.z)), 1), ms = TIMES.next.gather + TIMES.next.far * (last - 1), flip = face || old.length > 0 ? TIMES.next.flip : 0;
      let height = old.length * 0.013 + heaps.size * 0.02, floor = deckTop + 0.035; // high enough for all of them to pass over the chips beside the pack
      for (const st of stacks.values()) for (const { rest: q } of st.list) if (Math.abs(q.x - L.deck.x) < 1 && Math.abs(q.z - L.deck.z) < 0.7) floor = Math.max(floor, q.y + 0.05);
      const order = [...heaps].sort((a, b) => away(a) - away(b)), lifts = [];
      for (let n = order.length - 1, low = 0; n >= 0; n--) { const heap = order[n][1], h = order[n][0] === "m" ? 0 : Math.max(held(heap), low); lifts[n] = h; if (h > 0.05) low = h + heap.length * 0.014 + 0.02; }
      order.forEach(([h, heap], n) => {
        heap.sort((a, b) => (h === "m" || a.flip > 1 ? b.y - a.y : a.x - b.x));
        const start = first + flip;
        height -= heap.length * 0.013 + 0.02;
        t0 = Math.max(t0, start + ms + TIMES.next.deal - TIMES.next.gather);
        heap.forEach((c, i) => {
          const high = heap.length - i, up = Math.cos(c.flip) > -0.99 && c.g.visible;
          c.legs.length = 0;
          if (up || (lifts[n] > 0.05 && c.g.visible)) go(c, { x: c.x, y: lifts[n] + high * 0.014, z: c.z, r: c.turn, flip: FACE_DOWN, tip: 0, s: c.s, dim: 0 }, { at: first, ms: TIMES.next.flip, ease: both, lift: 0.05, big: heap.reduce((m, q) => Math.max(m, q.s), 0) });
          go(c, { x: L.deck.x, y: floor + height + high * 0.013, z: L.deck.z, r: 0.06, flip: FACE_DOWN, tip: 0, s: L.deck.s, dim: 0 }, { at: start, ms, lift: 0.02, rise: height + high * 0.013, team, ease: soft, snd: i ? null : "swish", done: back1 });
        });
      });
      const late = shift ? first + flip + ms - shift - 100 : 0; // the chairs move once the pack is whole
      if (late > 0) { for (const o of moving) if (o.v) for (const g of o.legs) if (g.at >= shift) g.at += late; shift += late; glideEnd += late; }
    }
    if (fresh) for (const c of moving) if (c.g && c.out) t0 = Math.max(t0, endOf(c) + TIMES.next.deal - TIMES.next.gather); // some may be on their way since the last hand
    if (shift) t0 = Math.max(t0, shift + 700);
    // The blinds are posted once the last hand is out of the way.
    if (fresh) for (const st of stacks.values()) if (st.kind === "bet") for (const c of st.list) if (c.legs.length && !c.legs[0].on) { const g = c.legs[c.legs.length - 1], d = t0 - TIMES.next.posted - g.at; if (d > 0) g.at += d; else t0 -= d; }
    // Hands that were folded slide to the muck, face down.
    const loose = [...cards].filter(([k]) => k[0] === "p" && !keys.has(k)).sort((a, b) => (a[0] < b[0] ? 1 : -1)), spare = list.filter((x) => x.key[0] === "m" && !cards.has(x.key));
    let team = null, whole = true, begin = now, lastFold = 0;
    const folds = () => { for (const [k, c] of cards) if (k[0] === "m") lastFold = Math.max(lastFold, endOf(c)); for (const c of moving) if (c.g && c.out) lastFold = Math.max(lastFold, endOf(c)); };
    folds();
    loose.forEach(([k, c], i) => {
      cards.delete(k);
      if (i % 2 === 0) { // both cards of a hand go together, once both have arrived
        team = [];
        begin = Math.max(now, i ? begin + 300 : 0, Math.min(now + LAG, lastFold - TIMES.fold.slide + 300), Math.min(betBy, now + LAG), endOf(c), loose[i + 1] ? endOf(loose[i + 1][1]) : 0);
        if (begin > now + LAG + 1) { begin = now; c.legs.length = 0; if (loose[i + 1]) loose[i + 1][1].legs.length = 0; }
      }
      if (i % 2 === 0) whole = spare.length > 1; // a hand is never torn apart
      const x = whole ? spare.shift() : null, up = Math.cos(c.flip) > -0.99, opts = { at: begin + (up ? TIMES.fold.turn : 0), ms: TIMES.fold.slide, ease: soft, lift: 0.03, team, snd: i % 2 ? null : "swish", end: i % 2 ? null : "card" };
      if (up) go(c, { x: c.x, y: 0.008 + (i % 2) * 0.014, z: c.z, r: c.turn, flip: FACE_DOWN, tip: 0, s: c.s, dim: 0 }, { at: begin, ms: TIMES.fold.turn, ease: both, lift: 0.05 });
      c.out = !x;
      if (x) { cards.set(x.key, c); go(c, x.to, { ...opts, rise: x.to.y, done: blank }); } else go(c, { x: L.deck.x, y: deckTop + 0.02 + (i % 2) * 0.013, z: L.deck.z, r: 0.06, flip: FACE_DOWN, tip: 0, s: L.deck.s, dim: 0 }, { ...opts, rise: 0.008 + (i % 2) * 0.013, lift: 0.09, done: back1 });
    });
    folds();
    // Burnt cards leave the pack before the street is dealt.
    let street = Math.max(now, settled) + (settled > now ? 60 : 0);
    for (const [k, c] of cards) if (k[0] === "b") street = Math.max(street, Math.min(now + LAG, endOf(c)));
    for (const x of list) if (x.up && x.p && !x.mine && cards.has(x.key)) street = Math.max(street, Math.min(now + LAG, endOf(cards.get(x.key))));
    if (list.some((x) => x.up && x.p && cards.get(x.key)?.rest?.flip)) street = Math.max(street, Math.max(now, settled) + TIMES.show.turn + 40); // hands are turned up first
    const dealt = list.filter((x) => x.key[0] === "b" && !cards.has(x.key));
    for (const x of spare) { const c = kit.makeCard(); cards.set(x.key, c); fromDeck(c); go(c, x.to, { at: fresh ? Math.max(street, t0) : street, ms: 340, ease: pitch, lift: 0.05, snd: "deal", done: blank }); }
    // The muck gives back a hand its owner decided to show.
    const extra = [...cards].filter(([k]) => k[0] === "m" && !keys.has(k)).map(([k, c]) => { cards.delete(k); c.out = true; return c; });

    // Two cards each, one at a time, starting left of the button.
    const b0 = buttonAt(view), turnOf = (p) => (p.spot - b0 + 7) % 8, hole = list.filter((x) => x.key[0] === "p" && !cards.has(x.key)).sort((a, b) => b.k - a.k || turnOf(a.p) - turnOf(b.p));
    let mine = 0;
    const back = {};
    const gap = Math.max(150, GAP - (t0 - now) / Math.max(1, hole.length)); // time spent on gathering is made up for here
    hole.forEach((x, n) => {
      const c = (extra.length > 1 && x.k ? extra.splice(-2, 1)[0] : extra.pop()) ?? kit.makeCard(), again = c.rest;
      c.out = false;
      cards.set(x.key, c);
      c.mate = x.p.id;
      kit.print(c, x.id);
      if (again) { // back out of the muck: slid to its place as it lay, then turned over like any other hand
        const q = seats.get(x.p.id).cards, two = back[x.p.id] ??= [[], []];
        go(c, { x: q.x + (x.k - 0.5) * FAN * q.s, y: 0.005 + (1 - x.k) * 0.016 * q.s, z: q.z + x.k * 0.03, r: (0.5 - x.k) * 0.16, flip: FACE_DOWN, tip: 0, s: q.s, dim: 0 }, { at: now, ms: TIMES.fold.slide, ease: soft, lift: 0.03, team: two[0], snd: x.k ? null : "swish" });
        return void go(c, x.to, { at: now, ms: TIMES.show.turn, ease: both, team: two[1], lift: 0.14, curl: 0.4, end: x.k ? null : "flip", done: onChange });
      }
      fromDeck(c);
      const at = t0 + n * gap;
      if (x.up) { // it lands face down in front of you, and waits for the other
        const seat = seats.get(x.p.id), s = seat.cards.s * (x.mine ? 0.86 : 1), landing = { x: seat.cards.x + (x.k - 0.5) * 0.36 * s, y: 0.006 + (1 - x.k) * 0.014, z: seat.cards.z - (x.mine ? 0.12 : 0), r: (0.5 - x.k) * 0.2, flip: FACE_DOWN, tip: 0, s, dim: 0 };
        go(c, landing, { at, ms: PITCH + 40, ease: pitch, lift: 0.13, spin: Math.PI, snd: "deal", end: "card" });
        mine = Math.max(mine, at + PITCH + 40);
      } else go(c, x.to, { at, ms: PITCH, ease: pitch, lift: 0.13, spin: Math.PI, snd: "deal", end: "card" });
    });
    for (const x of hole) if (x.up) { const c = cards.get(x.key); if (c.legs.length === 1 && c.rest !== x.to) go(c, x.to, { at: mine + TIMES.deal.look, ms: TIMES.deal.turn, ease: both, lift: TIMES.deal.lift * x.to.s, curl: 0.45, snd: x.k ? null : "swish", end: "flip", done: onChange }); }

    // The board. The flop comes as one packet, is turned over together and spread in one move.
    const tense = runOut(view);
    const packet = [];
    dealt.forEach((x, i) => {
      const c = kit.makeCard(), n = dealt.length, B = x.to;
      cards.set(x.key, c);
      c.mate = "b";
      kit.print(c, x.id);
      fromDeck(c, dealt.length === 3 ? (2 - i) * LAYER : 0);
      const F = TIMES.flop, R = x.i === 4 ? TIMES.river : TIMES.turn, down = (p, y) => ({ ...p, y, flip: FACE_DOWN, dim: 0 });
      if (n === 3) {
        const first = list.find((q) => q.key === "b:0").to, y = 0.005 + i * LAYER, wait = tense ? F.tense : F.wait, up = street + F.after + 10 + F.slide + wait;
        go(c, down(first, 0.005 + (2 - i) * LAYER), { at: street + F.after, ms: F.slide, ease: pitch, lift: 0.05, team: packet, snd: i ? null : "deal", end: i ? null : "card" });
        go(c, { ...first, y, flip: 0 }, { at: up, ms: F.turn, ease: both, lift: 0.05, curl: 0.25, pack: i - 1, end: i ? null : "flip" });
        go(c, B, { at: up + F.turn + 10, ms: F.spread, ease: both, snd: i ? null : "slide", how: 0.35, done: onChange });
      } else {
        go(c, down(B, 0.006), { at: street + F.after, ms: R.slide, ease: pitch, lift: 0.05, snd: "deal", end: "card" });
        if (tense && x.i === 4) go(c, B, { at: street + F.after + R.slide, ms: R.peel, ease: late, lift: 0.03, turn: peeled, end: "flip", done: onChange });
        else go(c, B, { at: street + F.after + R.slide + R.beat + (tense ? R.tense : 0), ms: tense ? R.tenseTurn : R.turn, ease: both, lift: 0.1, curl: 0.5, end: "flip", done: onChange });
      }
    });
    // Everything else: hands turned up at the showdown, seats that moved.
    const pots = paying ? view.results.length : 1, first = pots > 1 ? new Map(wanted(view, you, 0).map((x) => [x.key, x.to])) : null;
    const pairs = {};
    for (const x of list) {
      const c = cards.get(x.key), to = first?.get(x.key) ?? x.to;
      if (x.id) kit.print(c, x.id);
      c.mate = x.p ? x.p.id : x.key[0];
      const pair = x.p ? pairs[x.p.id] ??= [] : null, mate = x.p && c.legs.length ? cards.get(`p:${x.p.id}:${1 - x.k}`) : null, other = mate && (first ?? keys).get(`p:${x.p.id}:${1 - x.k}`);
      if (near(c.rest, to) && (!mate || near(mate.rest, other.to ?? other))) continue;
      if (shift && x.p && moved.has(x.p.id)) { // held up while the chips move along
        go(c, to, { at: shift, ms: 780, ease: soft, lift: 0.6, team: pair, done: onChange });
      } else if (c.rest.flip !== to.flip) go(c, to, { at: Math.max(now, settled), ms: TIMES.show.turn, ease: both, team: pair, lift: 0.14, curl: 0.4, snd: x.k ? null : "swish", end: "flip", done: onChange });
      else go(c, to, { at: paying ? paidAt + TIMES.win.rise : now, ms: TIMES.win.lift, ease: both, team: pair });
    }
    // With side pots, the five that count change as each pot is pushed.
    for (let i = 1; i < pots; i++) for (const x of wanted(view, you, i)) { const c = cards.get(x.key); if (!near(c.rest, x.to)) go(c, x.to, { at: potTime(i) + 60, ms: 460, ease: both }); }
    extra.sort((a, b) => a.y - b.y).forEach((c, i) => go(c, { ...c.rest, x: L.deck.x, y: deckTop + 0.02 + i * 0.012, z: L.deck.z, s: L.deck.s }, { at: Math.max(now, lastFold), ms: 400, rise: 0.01 + i * 0.012, lift: 0.09, done: back1 }));
    if (fresh) faces();
  }
  /** How high a hand is held while it is turned, so that it clears the chips and the pack right next to it. */
  function held(hand) {
    let top = 0.008;
    for (const c of hand) if (apart(c.x - L.deck.x, c.z - L.deck.z, (W * c.s + W * L.deck.s) / 2, (H * c.s + H * L.deck.s) / 2) < 0.14) top = Math.max(top, deckTop + 0.02);
    for (const c of hand) for (const st of stacks.values()) for (const { rest: q } of st.list) if (q.y > 0 && Math.abs(q.x - c.x) < W / 2 * c.s + CHIP_R * q.s + 0.12 && Math.abs(q.z - c.z) < H / 2 * c.s + CHIP_R * q.s + 0.12) top = Math.max(top, q.y + 0.06);
    return top;
  }
  /** Face down for good: nobody may turn it over and find something printed there. */
  function blank(c) { if (c.rest?.flip === FACE_DOWN && c.id) { c.id = null; c.top.material.map = c.top.material.emissiveMap = kit.back; } }
  function faces() { const held = new Set(); for (const c of cards.values()) if (c.id) held.add(c.id); for (const o of moving) if (o.g && o.id) held.add(o.id); kit.tidyFaces(held); }

  // ---- the button and the all-in plates ----
  function moveDiscs(view, now, jump) {
    const spot = buttonAt(view), seat = seats.get(chairs.list.find((p) => p.spot === spot)?.id);
    if (!seat || !view.hand) { // whoever had it has left: it goes back to the house
      if (jump || !button.m.visible) { button.legs.length = 0; button.m.visible = false; } else if (button.rest.y > 0) go(button, { x: L.muck.x, y: -1.6, z: -L.B - 1.6, r: 1.45, s: button.rest.s }, { at: now, ms: 900, ease: soft, rail: 1, done: () => { button.m.visible = false; } });
    }
    else {
      const mine = seat === L.me, to = { x: seat.button.x, y: 0.028, z: seat.button.z, r: 1.45, s: Math.max(0.74, mine ? L.mine : L.other) };
      if (jump) put(button, to);
      else if (!button.m.visible) { put(button, { ...to, x: L.muck.x, y: -1.6, z: -L.B - 1.6 }); button.m.visible = false; go(button, to, { at: now, ms: 900, ease: soft, rail: -1, end: "clay" }); }
      else if (Math.abs(button.rest.x - to.x) + Math.abs(button.rest.z - to.z) > 0.001) go(button, to, { at: now, ms: TIMES.next.button, rail: button.rest.y < 0 ? -1 : 0, ease: soft, snd: "slide", how: 0.5, end: "clay" });
    }
    const live = new Set();
    for (const p of view.players) {
      const at = seats.get(p.id);
      if (p.state !== "allin" || p.chips || !at) continue;
      live.add(p.id);
      const to = { x: at.stack.x + at.dir * 0.12, y: 0.028, z: at.stack.z, r: Math.PI / 2 + jitter(p.spot, 3) * 0.12, s: (at === L.me ? L.mine : L.other) * 1.15 };
      let o = plates.get(p.id);
      if (!o) { plates.set(p.id, o = discs.find((d) => d.free) ?? newPlate()); o.free = false; if (jump) put(o, to); else { const e = outside(at.stack); put(o, { ...to, x: e.x, y: -1.6, z: e.z }); o.m.visible = false; go(o, to, { at: now + TIMES.allIn.plateWait, ms: TIMES.allIn.plate, ease: soft, rail: -1, end: "clay" }); } }
      else if (Math.abs(o.rest.x - to.x) + Math.abs(o.rest.z - to.z) > 0.001) { if (jump) put(o, to); else go(o, to, { at: shift ? shift + 160 : now, ms: TIMES.next.along, ease: soft }); }
    }
    for (const [pid, o] of plates) if (!live.has(pid)) {
      plates.delete(pid);
      const gone = () => { o.m.visible = false; o.free = true; }, side = Math.abs(o.x) / L.A > Math.abs(o.z) / L.B;
      const unseen = !o.m.visible;
      o.legs.length = 0;
      if (jump || unseen) gone(); else go(o, { ...o.rest, x: side ? Math.sign(o.x) * (L.A + 1.6) : o.x, y: -1.6, z: side ? o.z : Math.sign(o.z || 1) * (L.B + 1.6) }, { at: now, ms: 700, ease: soft, rail: 1, done: gone });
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
    const p = last?.view.players.find((q) => q.id === id), up = p && known(p) && holds(p), mine = seat === L.me;
    const small = box(seat.cards.x, seat.cards.z, halfWide(seat.cards.s, mine ? seat.fan : FAN) * 2, H * seat.cards.s), large = mine ? small : box(seat.shown.x, seat.shown.z, halfWide(seat.shown.s, seat.fan) * 2, H * seat.shown.s);
    let x = small.x + small.w / 2, y = small.y + small.h / 2;
    if (seat.tag === "under") y = small.y + small.h + TAG / 2 + (mine ? 0 : 1);
    else if (seat.tag === "over") y = small.y - TAG / 2 - 1;
    else x = seat.edge === "right" ? Math.max(small.x + small.w, large.x + large.w) + 46 : Math.min(small.x, large.x) - 46;
    return { x, y, edge: seat.edge, cards: up ? large : small };
  }
  // An amount is named once chips lie there.
  const told = new Set(), lies = (st) => { for (const c of st?.list ?? []) { const g = c.legs[c.legs.length - 1]; if (!g || (g.on && clock > g.at + g.ms * 0.6)) return true; } return false; };
  function whereBet(id) { const seat = seats.get(id); if (!L || !seat) return null; const s = seat === L.me ? L.mine : L.other;
    // Beside the chips: towards the middle, or on a wide or small table towards the player, where it can cover neither the board nor a stack.
    const dir = (seat.edge === "right" ? -1 : 1) * ((L.kind === "wide" || L.kind === "squat") && seat.edge !== "top" && seat !== L.me ? -1 : 1);
    let wide = 0;
    if (stacks.get("bet:" + id)?.list.length && !told.has(id)) { if (lies(stacks.get("bet:" + id))) told.add(id); else return null; }
    for (const c of stacks.get("bet:" + id)?.list ?? []) wide = Math.max(wide, (c.rest.x - seat.bet.x) * dir);
    const at = project(seat.bet.x + (wide + CHIP_R * s) * dir, 0, seat.bet.z);
    at.x += dir * 18;
    return at;
  }
  function whereBoard() { if (!L) return null; const b = box(L.board.x, L.board.z, L.board.gap * 4 + W * L.board.s, H * L.board.s); return { x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w, h: b.h }; }
  function wherePot(i = 0) {
    if (!L) return null;
    if (stacks.size && !told.has(i)) { let any = last.view.pots.length > 1 && lies(stacks.get("pot:" + i)); if (last.view.pots.length < 2) for (const st of stacks.values()) if (st.kind !== "stack" && lies(st)) any = true; if (any) told.add(i); else return null; }
    const s = potSpots(last?.view.pots.length || 1)[i]; return s ? project(s.x, 0, s.z + DIA * 1.5 * s.s + 0.1) : null;
  }
  /** The middle and size of a player's cards. */
  function whereCards(id) { const c = where(id)?.cards; return c ? { x: c.x + c.w / 2, y: c.y + c.h / 2, w: c.w, h: c.h } : null; }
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
      button: button.m.visible ? { x: button.m.position.x, z: button.m.position.z } : null, plates: discs.filter((d) => d !== button && d.m.visible).map((d) => ({ x: d.m.position.x, z: d.m.position.z })),
      seats: Object.fromEntries([...seats].map(([id, s]) => [id, s])), plan: L, pots: potSpots(last?.view.pots.length || 1), counts: kit.counts(),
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
    if (last) potSpots(last.view.pots.length || 1).forEach((at, i) => { const places = at.tight ? TIGHT : HEAP.slice(0, L.kind === "wide" && !L.snug || L.kind === "strip" ? 7 : 5); if (last.view.pots.length) places.forEach(([a, b], k) => room.push({ pot: "pot:" + i, x: at.x + (a * 1.04 + jitter(k, 3) * 0.06) * DIA * at.s, z: at.z + (b * 1.04 + jitter(k, 5) * 0.06) * (at.up ?? 1) * DIA * at.s, s: at.s })); });
    return {
      room, chips, cards: [...held].map((c) => ({ ...way(c), key: key.get(c) ?? null, id: c.id, printed: c.top.material.map !== kit.back, r: c.turn, flip: c.g.rotation.z, tip: c.g.rotation.x, dim: c.dim, bend: c.bend.value, shown: c.g.visible })),
      discs: discs.map((d) => ({ ...way(d), y: d.m.position.y, s: d.m.scale.x, r: d.r, shown: d.m.visible, what: d === button ? "button" : "plate" })),
      cam: { x: camera.position.x, y: camera.position.y, z: camera.position.z, push: cam.push }, key: L.key, deck: { ...L.deck, top: deckTop }, table: { A: L.A, B: L.B, n: L.n },
    };
  }
  function dispose() {
    dead = true;
    cancelAnimationFrame(raf);
    document.removeEventListener("visibilitychange", onHide);
    for (const m of furniture.children) m.geometry.dispose();
    for (const m of [feltSkin, leather, trim, floorSkin, packSkin, topSkin]) { m.map?.dispose(); m.dispose(); }
    for (const d of discs) for (const m of d.m.material) m.dispose();
    kit.dispose(); glow.dispose(); lamp.shadow.map?.dispose(); renderer.dispose();
    moving.length = 0; cards.clear(); stacks.clear();
  }

  return { sync, resize, where, whereCards, whereBet, whereBoard, wherePot, landed, finish, dispose, audit, pieces, sums: () => Object.fromEntries([...stacks].map(([k, st]) => [k, sum(st.list)])), tall: () => L?.kind === "tall" || L?.kind === "squat", idle: () => !moving.length && !cam.ms && !glideEnd, cuts: () => cuts, stats: () => renderer.info.render, project };
}
