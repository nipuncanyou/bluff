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
//   landed(card)   -> that card is lying face up. landed() with nothing: every card has come to rest
//   finish()       puts everything where it belongs at once      dispose()  takes the table down
import * as T from "../blackjack/three.js";
import { createKit, W, H, THIN, CHIP_R, CHIP_H, FELT, PRINT, VALUES } from "./kit.js";

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const mix = (a, b, t) => a + (b - a) * t;
const clamp = (t) => Math.min(1, Math.max(0, t));
// How things move: pitched and slowed by the cloth, set down by a hand, pushed by a hand, and one that moves only at the end.
const pitch = (t) => 1 - (1 - t) ** 2.3;
const both = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const soft = (t) => t * t * (3 - 2 * t);
const shove = (t) => (t < 0.3 ? t * t / 0.3 : 1 - (1 - t) ** 2 / 0.7);
const late = (t) => both(clamp((t - 0.6) / 0.4));
const jitter = (i, k) => Math.sin(i * 12.9 + k * 7.3);
// The big moments, all their times in one place (ms). Each is over inside the server's own time for that step (TIME in src/poker.js).
const MOMENT = {
  allIn: 720, // a whole stack goes in; when it is a call, it and the sweep into the pot have 1450 before the next card
  riverDown: 420, river: 1290, // the last card when nobody can bet any more: 1800 before the pot is paid
  read: 850, unseen: 420, // the pot waits while the winning five are lifted, or a moment if no cards were shown
  cut: 360, push: 900, rest: 40, draw: 400, apart: 130, // then it is divided, pushed over, stops, and is drawn in: 2600 for a pot
};
/** A whole stack shoved with both hands: the higher a chip, the later it follows and the further it slips on when the stack stops. `high` is 0 to 1. */
const SLIP = 0.06, STOP = 0.72;
const shoved = (high, far) => (t) => {
  const a = clamp((t - 0.05 * high) / STOP), b = clamp((t - STOP) / (1 - STOP));
  return shove(a) + Math.sin(Math.PI * b) * (1 - b) * high * SLIP / Math.max(0.5, far);
};
/** The slow turn of a last card: one long side is peeled up, held for a beat, then the card goes over. Gives [turned over 0..1, how bent]. */
const peeled = (t) => { const up = t < 0.46 ? both(t / 0.46) : 1, over = both(clamp((t - 0.62) / 0.38)); return [mix(0.135 * up, 1, over), up * 0.5 * (1 - over) + Math.sin(Math.PI * over) * 0.3]; };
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
    const z = q ? { top: -2.33, up: -1.88, board: -0.72, mid: 0.5, low: 1.95, me: 2.02, pot: 0.26, bet: 1.06, deck: -1.63 } : { top: -3.18, up: -2.26, board: -0.82, mid: 0.46, low: 1.82, me: 2.78, pot: 0.2, bet: 1.5, deck: -1.73 };
    const big = q ? 0.84 : 0.9, s = 0.6, side = all7((d, edge) => [
      seatAt(edge, d * X, z.low, s, big, "under", [q ? 0.76 : 0.86, 0.04], q ? [1.1, -0.66] : [1.2, -0.52], [q ? 0.78 : 0.86, -0.5], 0.42),
      seatAt(edge, d * X, z.mid, s, big, "under", [q ? 0.76 : 0.86, 0.04], [1.2, 0.46], [q ? 0.78 : 0.86, 0.45], 0.42),
      seatAt(edge, d * X, z.up, s, big, "over", [q ? 0.76 : 0.86, -0.02], [q ? 1.14 : 1.2, 0.41], [q ? 0.78 : 0.86, 0.4], 0.42),
    ]);
    side[3] = seatAt("top", 0, z.top, s, big, "over", [0.74, 0.02], [0, 0.6], [-0.66, 0.1], 0.42);
    const b = q ? 1.16 : Math.min(1.14, A * 0.475), mine = q ? 1.3 : 1.42, myX = q ? -0.235 : -0.32;
    return {
      kind: q ? "squat" : "tall", key: (q ? "q" : "t") + A, A, B: q ? 2.74 : 3.56, n: q ? 6.5 : 3.7, tilt: 0.28, fit: { x: A + 0.2, z0: z.top - 0.3, z1: z.me + mine * H / 2 + 0.02 }, side,
      me: { edge: "bottom", tag: "under", dir: 1, tip: 0.12, fan: q ? 0.52 : 0.66, cards: { x: myX, z: z.me, s: mine }, shown: { x: myX, z: z.me, s: mine }, stack: q ? { x: 0.72, z: z.me + 0.3 } : { x: 1.06, z: z.me + 0.22 }, bet: { x: 0, z: z.bet }, button: q ? { x: -0.72, z: 1.16 } : { x: -1.46, z: z.me + 0.3 } },
      other: q ? 0.5 : 0.58, mine: q ? 0.56 : 0.84, board: { x: 0, z: z.board, s: b, gap: q ? 0.815 : (A * 2 - 0.24) / 5 }, pot: { x: 0, z: z.pot, s: 0.7, wide: 0.6 },
      deck: { x: q ? 0.74 : 0.33, z: z.deck, s: 0.48 }, muck: { x: q ? -0.74 : -0.33, z: z.deck, s: 0.48 }, line: { a: A - 0.12, b: q ? 2.52 : 3.34, z: 0, n: q ? 6 : 3.5 }, print: { z: 0.4, size: 2.5 },
    };
  }
  if (ratio > 3) {
    const u = (room - 8) / (3.95 * 0.94), A = step(Math.min(8.2, Math.max(5.4, w / u / 2 - 0.35)), 0.1), X = A - 1.7, side = all7((d, edge) => [
      seatAt(edge, d * X * 0.68, 1.36, 0.7, 0.95, "out", [0.98, 0.1], [0.98, -0.62], [0.6, -0.5]),
      seatAt(edge, d * X, 0, 0.7, 0.95, "out", [0.98, 0.1], [1.35, -0.42], [0.6, -0.5]),
      seatAt(edge, d * X * 0.68, -1.36, 0.7, 0.95, "out", [0.98, 0], [0.98, 0.7], [0.6, 0.5]),
    ]);
    side[3] = seatAt("top", 0, -1.4, 0.7, 0.95, "out", [0.98, -0.02], [0, 0.6], [-0.62, 0.3]);
    return {
      kind: "strip", key: "s" + A, A, B: 1.98, n: 3.2, tilt: 0.34, fit: { x: A + 0.3, z0: -1.98, z1: 1.98 }, side,
      me: { edge: "bottom", tag: "out", dir: 1, tip: 0.16, fan: 0.66, cards: { x: 0, z: 1.3, s: 1.22 }, shown: { x: 0, z: 1.3, s: 1.22 }, stack: { x: 1.25, z: 1.5 }, bet: { x: 1.15, z: 0.74 }, front: { x: 1.6, z: 0.74 }, button: { x: -1.02, z: 0.9 } },
      other: 0.62, mine: 0.78, board: { x: 0, z: -0.06, s: 1.16, gap: 0.82 }, pot: { x: 2.7, z: 0, s: 0.66, wide: 0.6 },
      deck: { x: 1.75, z: -0.98, s: 0.55 }, muck: { x: -2.6, z: 0, s: 0.55 }, line: { a: A - 2.6, b: 1.0, z: 0, n: 3 }, print: { z: 0, size: 2.6 },
    };
  }
  const u = high / (5.1 * 0.9), A = step(Math.min(6.2, Math.max(4.2, w / u / 2 - 0.5)), 0.1), X = A - 0.76, snug = A < 4.8, big = snug ? 0.96 : 1, fan = snug ? 0.44 : 0.54, by = snug ? 0.88 : 1.16, side = all7((d, edge) => [
    seatAt(edge, d * X * (snug ? 0.8 : 0.83), 1.72, 0.74, big, "under", [by + (snug ? 0 : 0.06), snug ? -0.02 : 0.1], [0.92, -0.8], [0.62, -0.42], fan),
    seatAt(edge, d * X, 0.1, 0.74, big, "under", [by + 0.02, 0.2], [snug ? 1.25 : 1.6, snug ? -0.5 : -0.4], [0.62, -0.56], fan),
    seatAt(edge, d * X * (snug ? 0.78 : 0.82), -1.62, 0.74, big, "over", [by, 0], snug ? [0.86, 0.84] : [1.06, 0.68], [-0.1, 0.6], fan),
  ]);
  side[3] = seatAt("top", 0, -2.12, 0.74, big, "over", [by, -0.02], [0, 0.78], [-0.66, 0.36], fan);
  return {
    kind: "wide", key: "w" + A, A, B: 2.74, n: 2.7, tilt: 0.5, fit: { x: A + 0.5, z0: -2.5, z1: 2.62 }, side,
    me: { edge: "bottom", tag: "under", dir: 1, tip: 0.24, fan: 0.66, cards: { x: 0, z: 2.02, s: 1.32 }, shown: { x: 0, z: 2.02, s: 1.32 }, stack: { x: snug ? 1.3 : 1.36, z: snug ? 2.34 : 2.28 }, bet: { x: 0.55, z: 1 }, front: { x: 1.5, z: 1 }, button: { x: -1.16, z: 1.5 } },
    other: snug ? 0.58 : 0.68, mine: snug ? 0.74 : 0.86, board: { x: 0, z: -0.34, s: snug ? 1.14 : 1.24, gap: snug ? 0.8 : 0.88 }, pot: { x: -0.35, z: 0.5, s: snug ? 0.7 : 0.8, wide: 0.74 },
    deck: { x: snug ? 1.06 : 1.24, z: -1.36, s: snug ? 0.52 : 0.56 }, muck: { x: snug ? -1.06 : -1.24, z: -1.36, s: snug ? 0.52 : 0.56 }, line: { a: A - 1.3, b: 1.62, z: -0.1, n: 2.8 }, print: { z: 0.1, size: 3.6 },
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

  const LAG = 1100; // a path may run this late behind the server, then it is cut short
  const endOf = (o) => (o.legs.length ? o.legs[o.legs.length - 1].at + o.legs[o.legs.length - 1].ms : 0);
  /** Adds a leg to a thing's path. It starts after `wait`, and never before the legs already there are done. */
  function go(o, to, { at = 0, ms = 500, ease = soft, lift = 0, curl = 0, spin = 0, via = null, hop = null, snd = null, how, end = null, endHow, done = null, turn = null, rise = null } = {}) {
    const now = performance.now();
    let begin = Math.max(at, now);
    const busy = endOf(o);
    if (busy > begin) { if (busy - begin > LAG) o.legs.length = 0; else begin = busy; }
    o.rest = to;
    o.legs.push({ to, at: begin, ms, ease, lift, curl, spin, via, hop, snd, how, end, endHow, done, turn, rise, on: false, x: 0, y: 0, z: 0, r: 0, flip: 0, tip: 0, s: 1, dim: 0 });
    if (!o.on) { o.on = true; moving.push(o); }
    poke();
    return begin + ms;
  }
  function put(o, to) { o.legs.length = 0; o.rest = to; place(o, to); }
  function place(o, p) {
    if (o.g) { o.g.visible = true; setCard(o, p.x, p.y, p.z, p.r, p.flip, p.tip, p.s, p.dim, 0); }
    else if (o.v) setChip(o, p.x, p.y, p.z, p.r, p.s);
    else { o.x = p.x; o.z = p.z; o.r = p.r; o.m.position.set(p.x, p.y, p.z); o.m.rotation.y = p.r; o.m.scale.setScalar(p.s); o.m.visible = true; }
  }
  /** One step along the path. Returns false once there is no path left. Makes nothing. */
  function step(o, now) {
    while (o.legs.length) {
      const g = o.legs[0], to = g.to;
      if (now < g.at) return true;
      if (!g.on) {
        g.on = true;
        g.x = o.x; g.y = o.g ? o.y - clear(o.flip, o.s) * (o.lean ? 0 : 1) : o.v ? o.y : o.m.position.y; g.z = o.z; g.r = o.g ? o.turn : o.r; g.flip = o.flip; g.tip = o.tip; g.s = o.g || o.v ? o.s : o.m.scale.x; g.dim = o.dim;
        if (o.g) o.g.visible = true; else if (o.m) o.m.visible = true;
        if (g.snd && !still && now - g.at < 250) sound(g.snd, g.how);
      }
      const t = g.ms ? Math.min(1, (now - g.at) / g.ms) : 1;
      if (t === 1) {
        o.legs.shift();
        place(o, to);
        if (g.end && !still && now - g.at - g.ms < 250) sound(g.end, g.endHow);
        g.done?.(o);
        continue;
      }
      const u = g.ease(t), w = 1 - u, arc = Math.sin(Math.PI * t);
      const x = g.via ? w * w * g.x + 2 * w * u * g.via.x + u * u * to.x : mix(g.x, to.x, u);
      const z = g.via ? w * w * g.z + 2 * w * u * g.via.z + u * u * to.z : mix(g.z, to.z, u);
      const r = mix(g.r - g.spin, to.r, u), s = mix(g.s, to.s, u);
      if (o.g) {
        const [turned, bend] = g.turn ? g.turn(t) : [both(clamp((t - 0.1) / 0.8)), arc * g.curl], flip = mix(g.flip, to.flip, turned);
        // A card passes over a pile of chips on its way, never through it.
        let over = 0;
        if (g.hop) { const d = ((x - g.hop.x) ** 2 + (z - g.hop.z) ** 2) / 0.62; if (d < 1) over = g.hop.y * (1 - d * d) * Math.min(1, t * 6, (1 - t) * 9); }
        setCard(o, x, mix(g.y, to.y - clear(to.flip, to.s), u) + Math.max(over, arc * g.lift) + clear(flip, s), z, r, flip, mix(g.tip, to.tip, u), s, mix(g.dim, to.dim, u), bend);
      } else if (o.v) setChip(o, x, mix(g.y, to.y, u) + arc * g.lift + (g.rise ? g.rise(clamp(u)) : 0), z, r, s);
      else { o.x = x; o.z = z; o.r = r; o.m.position.set(x, mix(g.y, to.y, u) + arc * g.lift, z); o.m.rotation.y = r; o.m.scale.setScalar(s); }
      return true;
    }
    o.on = false;
    return false;
  }
  /** The height a card needs so its edge clears the cloth while it is turned over. */
  const clear = (flip, s) => Math.abs(Math.sin(flip)) * W / 2 * s;
  function frame() {
    raf = 0;
    if (dead) return;
    const now = performance.now();
    advance(now);
    renderer.render(scene, camera);
    onFrame();
    if (moving.length || cam.ms) poke();
  }
  function advance(now) {
    const before = moving.length;
    for (let i = 0; i < moving.length;) if (step(moving[i], now)) i++; else { moving[i] = moving[moving.length - 1]; moving.pop(); }
    if (cam.ms) {
      const t = Math.min(1, (now - cam.at) / cam.ms), u = both(t);
      cam.push = mix(cam.p0, cam.p1, u); cam.z = mix(cam.z0, cam.z1, u);
      if (t === 1) cam.ms = 0;
      aim();
    }
    if (before && !moving.length) { tidy(); onChange(); }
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
    const high = Math.max(0.001, n * PER);
    pack.scale.y = high; packTop.position.y = high + 0.002;
    packEdge.repeat.set(1, Math.max(1, Math.round(n / 5)));
    deckTop = high * L.deck.s;
  }
  let deckTop = 0.2;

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
  let far = 12;
  function aim() {
    const d = far * (1 - cam.push), n = Math.hypot(1, L.tilt);
    eye.set(0, d / n, cam.z + d * L.tilt / n);
    camera.position.copy(eye);
    camera.lookAt(0, 0, cam.z);
    camera.updateMatrixWorld();
  }
  function focus(push, z, ms) {
    if (cam.p1 === push && cam.z1 === z) return;
    cam.p0 = cam.push; cam.z0 = cam.z; cam.p1 = push; cam.z1 = z; cam.at = performance.now(); cam.ms = ms;
    if (!ms) { cam.push = push; cam.z = z; aim(); }
    poke();
  }
  const project = (x, y, z) => { v3.set(x, y, z).project(camera); return { x: (v3.x + 1) / 2 * size.w, y: (1 - v3.y) / 2 * size.h }; };
  function resize(w = innerWidth, h = innerHeight, top = 52, bottom = h < 480 ? 108 : h < 640 ? 164 : w < 700 ? 196 : 176) {
    if (L && size.w === w && size.h === h && size.top === top && size.bottom === bottom) return;
    const room = Math.max(120, h - top - bottom), next = plan(w, room), high = room - (next.kind === "strip" ? 8 : TAG * 2), was = L?.key;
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
    if (was !== L.key) build();
    if (last) { const l = last; last = null; sync(l.view, l.you); }
    poke();
  }

  // ---- what is lying where ----
  const cards = new Map(); // "p:id:0", "b:3", "m:5" -> card
  const stacks = new Map(); // "stack:id", "bet:id", "pot:0" -> {list, at, s, kind}
  let last = null, seats = new Map();

  function seatsOf(view, you) {
    const all = [...view.players].sort((a, b) => a.spot - b.spot), i = all.findIndex((p) => p.id === you), map = new Map();
    if (i >= 0) map.set(you, L.me);
    const rest = i >= 0 ? [...all.slice(i + 1), ...all.slice(0, i)] : all;
    if (rest.length > 7) map.set(rest.shift().id, L.me); // eight players and a watcher
    const slots = SLOTS[Math.min(7, rest.length)];
    rest.forEach((p, k) => { if (slots[k] !== undefined) map.set(p.id, L.side[slots[k]]); });
    return map;
  }

  // Chips stand in columns by value, ten high at most, a few of the next value on top if they fit; a small bet is one pile; a pot is a crowd of short ones.
  const COLS = [[0, 0], [1, 0], [0.5, -0.87], [1.5, -0.87], [2, 0], [2.5, -0.87], [0, -1.74], [1, -1.74], [2, -1.74]];
  const HEAP = [[0, 0], [1, 0.1], [0.45, 0.92], [-0.55, 0.88], [-1.02, 0.08], [1.5, 0.98], [-1.55, 0.95], [2.05, 0.1], [-2.05, 0.05], [2.5, 0.95], [-2.55, 0.9], [3.05, 0.1], [-3.05, 0.05]], HIGH = [5, 4, 6, 3, 5, 4, 2, 4, 3, 5, 3, 4, 3];
  const crowd = []; for (let k = 0; k < HEAP.length; k++) for (let j = 0; j < HIGH[k]; j++) crowd.push([k, j]);
  // Side by side, pots are narrower and higher. Your own stack on a phone grows away from the rail.
  const TIGHT = [[0, 0], [1, 0.1], [-1, 0.06], [0.45, 0.92], [-0.55, 0.9]], TALL = [7, 5, 6, 8, 6], beside = []; for (let k = 0; k < TIGHT.length; k++) for (let j = 0; j < TALL[k]; j++) beside.push([k, j]);
  const MINE = [[0, 0], [1, 0], [0.5, -0.87], [1.5, -0.87], [1, -1.74], [2, -1.74], [0.5, -2.61], [1.5, -2.61], [2.5, -2.61]];
  const many = (list, v) => { let n = 0; for (const c of list) if (c.v === v) n++; return n; };
  /** Puts every chip of a pile in its place: `rest` is where, and the last leg of its path is made to end there. */
  function arrange(st, coming = null, when = 0) {
    const { list, at, s, kind } = st;
    if (kind !== "pot") list.sort((a, b) => b.v - a.v);
    let col = -1, j = 0, prev = 0;
    const single = kind === "bet" && list.length <= 10, dir = st.dir;
    const cols = kind === "bet" && !single ? 2 : 1, mid = single ? 0 : kind === "bet" ? Math.min(cols, 2) / 2 - 0.5 : 0;
    list.forEach((c, i) => {
      let ox, oz;
      if (kind === "pot") {
        const all = at.tight ? beside : crowd, places = at.tight ? TIGHT : HEAP, [k, up] = all[i % all.length]; j = up + Math.floor(i / all.length) * (at.tight ? TALL : HIGH)[k];
        ox = places[k][0] * 1.04 + jitter(k, 3) * 0.06; oz = places[k][1] * 1.04 + jitter(k, 5) * 0.06;
      } else {
        if (single) { if (!i) { col = 0; j = 0; } else j++; }
        else if (col < 0 || j >= 9 || (c.v !== prev && j + many(list, c.v) > 9)) { col++; j = 0; } else j++;
        prev = c.v;
        const cells = at === L.me.stack && (L.kind === "tall" || L.kind === "squat") ? MINE : COLS, o = cells[col % cells.length]; ox = (o[0] - mid) * dir; oz = o[1];
      }
      const loose = kind === "pot" ? 0.022 : 0.009;
      const to = { x: at.x + (ox * DIA + jitter(i, 1) * loose) * s, y: (CHIP_H / 2 + j * (CHIP_H + 0.002)) * s, z: at.z + (oz * DIA + jitter(i, 2) * loose) * s, r: jitter(i * 7.1, 4) * 3, s };
      kit.setFoot(c, j === 0);
      if (coming?.has(c) && !still) { c.rest = to; return; } // its path is about to be made
      if (still || !c.rest) return put(c, to);
      const end = c.legs[c.legs.length - 1];
      if (when) { if (Math.abs(c.rest.x - to.x) + Math.abs(c.rest.y - to.y) + Math.abs(c.rest.z - to.z) > 0.0005) go(c, to, { at: when, ms: MOMENT.draw, ease: soft }); return; }
      if (end) { end.to = to; c.rest = to; }
      else if (Math.abs(c.x - to.x) + Math.abs(c.y - to.y) + Math.abs(c.z - to.z) + Math.abs(c.s - to.s) > 0.0005) go(c, { ...to }, { ms: 260 });
    });
  }
  /** The top of a player's stack, for cards that have to pass over it. */
  function hopOver(id) { const st = stacks.get("stack:" + id); if (!st?.list.length) return null; let y = 0, x = 0, z = 0; for (const c of st.list) { y = Math.max(y, c.rest.y); x += c.rest.x; z += c.rest.z; } return { x: x / st.list.length, y: y + 0.12, z: z / st.list.length }; }
  /** The way across the cloth: chips are carried over the cards of the board, and go round your own cards. */
  function way(from, to, mine) {
    const b = L.board, half = b.gap * 2 + W * b.s / 2 + 0.1, crosses = last.view.board.length && (from.z - b.z) * (to.z - b.z) < 0;
    const x = crosses ? mix(from.x, to.x, (b.z - from.z) / (to.z - from.z)) : 9;
    return { lift: Math.abs(x - b.x) < half ? 0.34 : 0, via: mine ? { x: L.me.stack.x, z: L.me.bet.z } : null };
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
  /** One chip of a pile is changed for these, on the spot and still going where it was going. */
  function change(st, c, values) {
    const list = [], legs = c.legs.slice();
    mint(values, c.x, c.y, c.z, c.s, list);
    for (const n of list) for (const g of legs) go(n, { ...g.to }, { at: g.at, ms: g.ms, ease: g.ease });
    kit.dropChip(c);
    st.list.splice(st.list.indexOf(c), 1, ...list);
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
        const small = chipsFor(left);
        got.push(...change(st, c, [...small, ...chipsFor(c.v - left)]).slice(0, small.length));
      }
    }
    st.list = st.list.filter((c) => !got.includes(c));
    return got;
  }
  /** Chips out of one pile and into another, all the way across the cloth. Returns when they arrive. */
  function carry(chips, st, opts) {
    st.list.push(...chips);
    arrange(st, new Set(chips), opts.when);
    if (still) return 0;
    let end = 0;
    const loud = chips.length > 2;
    // Each chip's place is known now; the higher ones drag a little behind.
    chips.forEach((c, i) => {
      const to = c.rest, lag = Math.min(9, Math.round(to.y / (CHIP_H * c.s))) * 5;
      end = Math.max(end, go(c, { ...to }, { ...opts, at: opts.at + lag, snd: i ? null : loud ? "slide" : null, how: opts.ms / 1000, end: i === chips.length - 1 ? (loud ? "stack" : "clay") : null }));
    });
    return end;
  }
  function recolour(st) {
    const n = sum(st.list), least = st.kind === "stack" ? Math.min(26, Math.max(13, st.list.length)) : 24;
    for (const c of st.list) kit.dropChip(c);
    st.list = [];
    mint(rich(n, least), st.at.x, 0, st.at.z, st.s, st.list);
    const was = still; still = true; arrange(st); still = was;
  }
  /** Once all is still, a pile that has grown far too tall is changed for bigger chips. */
  function tidy() { for (const st of stacks.values()) if (st.list.length > (st.kind === "stack" ? 64 : 80)) { recolour(st); poke(); } }

  const potSpots = (n) => { // the main pot, and side pots beside it
    const p = L.pot, w = p.wide;
    if (n <= 1) return [{ x: p.x, z: p.z, s: p.s }];
    const slim = L.kind === "tall", s = p.s * (n === 2 ? (slim ? 0.74 : 0.84) : n === 3 ? 0.72 : 0.52), gap = (n === 2 ? w * (slim ? 1.34 : 1.5) : n === 3 ? w * 1.36 : Math.min(w, w * 4.2 / n));
    return Array.from({ length: n }, (_, i) => ({ x: p.x + (i - (n - 1) / 2) * gap, z: p.z, s, tight: true }));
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
    const mark = (to, id, own, away = -1) => {
      if (!best.size || !id) return to;
      if (best.has(id)) { to.y += 0.1 * to.s; to.z += away * 0.07 * to.s; to.s *= 1.05; } else { to.dim = own ? 0.45 : 0.55; }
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
        list.push({ key: `p:${p.id}:${k}`, id, k, p, mine, up, to: mark({ x: at.x + (k - 0.5) * side * at.s, y: 0.005 + base + k * 0.016 * (at.s + tip), z: at.z + (mine || up ? 0 : k * 0.03), r: mine || up ? (0.5 - k) * 0.03 : off * 0.05 + (0.5 - k) * 0.16, flip: up ? 0 : FACE_DOWN, tip, s: at.s, dim: 0 }, up ? id : null, mine, seat.tag === "over" ? 1 : -1) });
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

  function sync(view, you) {
    if (!L) { last = { view, you }; return; }
    const prev = last?.view, jump = !prev || last.you !== you || document.hidden || calm.matches || !follows(prev, view);
    last = { view, you };
    seats = seatsOf(view, you);
    if (jump) { still = true; advance(Infinity); }
    const now = performance.now(), fresh = !prev || prev.hand !== view.hand;
    const paying = !!view.results && !prev?.results && !jump, settled = moveChips(view, prev, now, fresh, jump, paying);
    moveCards(view, you, prev, now, settled, fresh, jump, paying);
    moveDiscs(view, now, jump);
    const tense = runOut(view), step = view.board.length;
    if (tense) focus(0.03 + 0.018 * Math.max(0, step - 2), L.board.z * 0.1, jump ? 0 : 1500); else focus(0, 0, jump ? 0 : 1000);
    if (jump) { still = false; tidy(); }
    onChange();
    poke();
  }

  // ---- chips ----
  /** All in: the whole stack is shoved over the line as it stands. What already lay there is set on it as it stops. */
  function allIn(from, to, at, across) {
    const chips = take(from, sum(from.list)), ms = MOMENT.allIn, far = Math.hypot(to.at.x - from.at.x, to.at.z - from.at.z), top = chips.reduce((y, c) => Math.max(y, c.rest.y), 0.01);
    to.list.push(...chips);
    arrange(to, new Set(chips), at + ms * STOP - 200);
    chips.forEach((c, i) => go(c, c.rest, { ...across, at, ms, ease: shoved(c.rest.y / Math.max(top, c.rest.y), far), snd: i ? null : "slide", how: ms / 1000 }));
    if (chips.length) { const last = chips[chips.length - 1].legs.at(-1); last.end = "stack"; }
    return at + ms;
  }
  function moveChips(view, prev, now, fresh, jump, payday) {
    const want = new Map(), pots = view.pots.map((p) => p.amount), spots = potSpots(pots.length), before = new Map(prev?.players.map((p) => [p.id, p]));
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
    if (fresh) for (const st of stacks.values()) if (st.kind === "stack" && st.list.length && (st.list.length < 8 || st.list.length > 34) && !st.list.some((c) => c.legs.length)) recolour(st);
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
    // 1. What each player put in since the last view goes over the line from their stack.
    if (!fresh || view.phase === "deal" || view.phase === "bet") for (const p of view.players) {
      const a = stacks.get("stack:" + p.id), b = stacks.get("bet:" + p.id), old = fresh ? 0 : before.get(p.id)?.total ?? 0, put = Math.min(p.total - old, a ? sum(a.list) : 0);
      if (!a || put <= 0) continue;
      const at = now + (fresh ? 200 : 0), across = way(a.at, b.at, seats.get(p.id) === L.me);
      pushed = Math.max(pushed, put === sum(a.list) ? allIn(a, b, at, across) : carry(take(a, put), b, { at, ms: 560, ease: shove, ...across }));
    }
    for (const [st] of want) if (st.kind === "bet") for (const c of st.list) pushed = Math.max(pushed, Math.min(now + 900, endOf(c)));
    // 2. The part of a bet nobody matched comes back: whatever lies in front of a player beyond what they have in the pot.
    if (!fresh) for (const p of view.players) {
      const a = stacks.get("bet:" + p.id), b = stacks.get("stack:" + p.id), old = before.get(p.id);
      const extra = a && old ? sum(a.list) - (p.total - (old.total - old.bet)) : 0;
      if (extra > 0 && p.total) carry(take(a, extra), b, { at: pushed + 120, ms: 620, ease: soft, ...way(a.at, b.at, seats.get(p.id) === L.me) });
    }
    if (payday) payOut(view, pushed);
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
        if (n <= 0) continue;
        from[1] -= n; to[1] -= n;
        const k = from[0].kind, chips = take(from[0], n);
        const how = st.kind === "pot" ? { at: pushed + 60, ms: 520, ease: soft } : k === "pot" ? { at: now + 700, ms: 1250, ease: shove } : { at: k === "bet" ? pushed + 80 : now, ms: 600, ease: soft };
        const end = carry(chips, st, { ...how, ...way(from[0].at, st.at, st.at === L.me.stack) });
        if (st.kind === "pot") settled = Math.max(settled, end);
      }
      // Chips from off the table: somebody sat down or bought more.
      if (to[1] > 0) {
        const seat = seats.get(st.key.slice(st.key.indexOf(":") + 1)), list = [], from = seat ? outside(seat) : { x: L.pot.x, z: L.pot.z };
        mint(st.list.length ? chipsFor(to[1]) : rich(to[1]), from.x, 0.05, from.z, st.s, list);
        carry(list, st, { at: now, ms: 700, ease: shove });
      }
    }
    for (const [st, n] of over) if (n > 0) { // and off it again
      const from = st.at, side = Math.abs(from.x) / L.A > Math.abs(from.z) / L.B, x = side ? Math.sign(from.x) * (L.A + 1.6) : from.x, z = side ? from.z : Math.sign(from.z || 1) * (L.B + 1.6);
      for (const c of take(st, n)) go(c, { x: x + c.x - from.x, y: c.y, z: z + c.z - from.z, r: c.r, s: c.s }, { at: now, ms: 700, ease: shove, done: kit.dropChip });
    }
    for (const [st] of want) { arrange(st); if (!st.list.length) stacks.delete(st.key); }
    return settled;
  }

  // The end of a hand: the last bets go in, the pots are left for all to see, and one after another they are pushed to
  // whoever won them. These are the server's own times: a pot every 2.6 seconds, from the fourth on all together.
  const POT = 2600;
  let paidAt = 0;
  const potTime = (i) => paidAt + Math.min(i, 2) * POT;
  function payOut(view, pushed) {
    const main = pile("pot:0", "pot", potSpots(1)[0], potSpots(1)[0].s), bets = [...stacks.values()].filter((st) => st.kind === "bet" && st.list.length);
    const pots = [...stacks.values()].filter((st) => st.kind === "pot" && st !== main), seen = view.results.some((r) => r.winners[0]?.best?.length);
    paidAt = performance.now();
    if (view.results.length > 1) spread(view.results.length); // pots stay where they were
    let end = 0;
    for (const st of bets) end = Math.max(end, carry(take(st, sum(st.list)), main, { at: pushed + 60, ms: 520, ease: soft, ...way(st.at, main.at) }));
    if (view.results.length === 1) for (const st of pots) if (st.list.length) carry(take(st, sum(st.list)), main, { at: pushed + 60, ms: 420, ease: soft });
    if (end) paidAt = end;
    view.results.forEach((r, i) => {
      const from = stacks.get("pot:" + i);
      if (!from) return;
      const at = potTime(i) + (seen ? MOMENT.read : MOMENT.unseen), many = r.winners.length;
      const shares = many > 1 ? cut(from, r.winners.map((w) => w.amount)) : [take(from, Math.min(r.winners[0].amount, sum(from.list)))];
      r.winners.forEach((w, k) => {
        const seat = seats.get(w.id), to = stacks.get("stack:" + w.id);
        if (to && shares[k].length) pushPot(shares[k], from, to, seat, at + k * Math.min(MOMENT.apart, 400 / many), many > 1 ? { k, many, at: at - MOMENT.cut - 40 } : null);
        else from.list.push(...shares[k]);
      });
    });
  }
  /** Divides a pile so that all shares look alike: a chip that would be left over is changed first, then each goes to whoever is owed the most. */
  function cut(from, owed) {
    const shares = owed.map(() => []), left = owed.slice();
    for (const v of VALUES) if (SMALLER[v]) {
      const same = from.list.filter((c) => c.v === v), [small, n] = SMALLER[v];
      for (let i = same.length % owed.length; i > 0; i--) change(from, same[i - 1], Array(n).fill(small));
    }
    for (const c of [...from.list].sort((a, b) => b.v - a.v)) {
      const k = left.indexOf(Math.max(...left));
      if (left[k] >= c.v) { shares[k].push(c); left[k] -= c.v; from.list.splice(from.list.indexOf(c), 1); }
    }
    left.forEach((n, k) => { if (n > 0) shares[k].push(...take(from, Math.min(n, sum(from.list)))); });
    return shares;
  }
  /** A pot, or one share of it, is pushed over in one piece, stops in front of the winner, and is drawn in to their stack. */
  function pushPot(chips, from, to, seat, at, share) {
    const s = from.s, k = to.s / s, front = seat.front ?? seat.bet, draw = at + MOMENT.push + MOMENT.rest;
    let mid = from.at;
    if (share) { // first cut into heaps side by side
      mid = { x: from.at.x + (share.k - (share.many - 1) / 2) * Math.min(2.7 * DIA * s, 3.4 / share.many), z: from.at.z };
      chips.forEach((c, i) => {
        const [col, up] = beside[i % beside.length], j = up + Math.floor(i / beside.length) * TALL[col];
        go(c, { x: mid.x + TIGHT[col][0] * 0.95 * DIA * s, y: (CHIP_H / 2 + j * (CHIP_H + 0.002)) * s, z: mid.z + TIGHT[col][1] * DIA * s, r: c.r, s }, { at: share.at, ms: MOMENT.cut, ease: soft, snd: i || share.k ? null : "slide", how: 0.3 });
      });
    }
    const heap = chips.map((c) => ({ x: c.rest.x - mid.x, y: c.rest.y, z: c.rest.z - mid.z, r: c.rest.r })), top = heap.reduce((y, h) => Math.max(y, h.y), 0.01), dx = front.x - mid.x, dz = front.z - mid.z, far = Math.hypot(dx, dz);
    // It clears the cards of the board, and any pot still lying in its way, by just enough.
    const over = way(mid, front, false).lift ? 0.15 : 0;
    let past = 0;
    for (const st of stacks.values()) if (st.kind === "pot" && st !== from && st.list.length) {
      const u = clamp(((st.at.x - mid.x) * dx + (st.at.z - mid.z) * dz) / (far * far));
      if (Math.hypot(mid.x + dx * u - st.at.x, mid.z + dz * u - st.at.z) < 3 * DIA * s) for (const c of st.list) past = Math.max(past, c.rest.y + 0.06);
    }
    const rise = over || past ? (u) => Math.max(over * Math.min(1, 7 * u), past * Math.min(1, 7 * u, 4 * (1 - u))) - over * u : null;
    chips.forEach((c, i) => { const h = heap[i]; go(c, { x: front.x + h.x * k, y: h.y * k + over, z: front.z + h.z * k, r: h.r, s: to.s }, { at, ms: MOMENT.push, ease: shoved(h.y / top, far), rise, snd: i ? null : "slide", how: 0.9, end: i ? null : "stack" }); });
    to.list.push(...chips);
    arrange(to, new Set(chips), draw);
    chips.forEach((c, i) => go(c, c.rest, { at: draw, ms: MOMENT.draw, ease: soft, via: seat === L.me ? { x: to.at.x, z: front.z } : null, end: i ? null : "clay" }));
  }
  const spread = (n) => { const at = potSpots(n); for (let i = 0; i < n; i++) { const st = stacks.get("pot:" + i); if (st) pile(st.key, "pot", at[i], at[i].s); } };
  const outside = (seat) => { const side = seat !== L.me && Math.abs(seat.cards.x) / L.A > Math.abs(seat.cards.z) / L.B; return side ? { x: Math.sign(seat.cards.x) * (L.A + 1.2), z: seat.stack.z } : { x: seat.stack.x, z: Math.sign(seat.cards.z) * (L.B + 1.2) }; };

  // ---- cards ----
  const PITCH = 430, GAP = 170;
  const fromDeck = (c, high = 0) => { setCard(c, L.deck.x, deckTop + 0.01 + high, L.deck.z, 0.06, FACE_DOWN, 0, L.deck.s, 0, 0); c.g.visible = false; };
  function moveCards(view, you, prev, now, settled, fresh, jump, paying) {
    const list = wanted(view, you), keys = new Map(list.map((x) => [x.key, x]));
    if (jump) {
      for (const [k, c] of [...cards]) if (!keys.has(k) || (c.id && c.id !== keys.get(k).id)) { cards.delete(k); kit.dropCard(c); }
      for (const x of list) { let c = cards.get(x.key); if (!c) cards.set(x.key, c = kit.makeCard()); kit.print(c, x.id); put(c, x.to); }
      setDeck(52 - list.length);
      return faces();
    }
    let t0 = now;
    // The last hand is gathered in to the dealer.
    const old = fresh ? [...cards] : view.board.length < prev.board.length ? [...cards].filter(([k]) => !keys.has(k)) : [];
    if (old.length) {
      old.forEach(([k, c], i) => { cards.delete(k); c.legs.length = 0; go(c, { x: L.deck.x, y: deckTop + 0.02 + i * 0.006, z: L.deck.z, r: 0.06, flip: FACE_DOWN, tip: 0, s: L.deck.s, dim: 0 }, { at: now + i * 14, ms: 400, lift: 0.12, ease: both, snd: i ? null : "swish", done: kit.dropCard }); });
      t0 = now + 360;
    }
    // Hands that were folded slide to the muck, face down.
    const loose = [...cards].filter(([k]) => k[0] === "p" && !keys.has(k)), spare = list.filter((x) => x.key[0] === "m" && !cards.has(x.key));
    loose.forEach(([k, c], i) => {
      cards.delete(k);
      const x = spare.shift(), opts = { at: now + (i % 2) * 45, ms: 620, ease: pitch, lift: c.flip < 1 ? 0.1 : 0.03, spin: 0, snd: i % 2 ? null : "swish", end: i % 2 ? null : "card", hop: hopOver(k.split(":")[1]) };
      if (x) { cards.set(x.key, c); go(c, x.to, { ...opts, done: blank }); } else go(c, { x: L.muck.x, y: 0.05, z: L.muck.z, r: 0.3, flip: FACE_DOWN, tip: 0, s: L.muck.s, dim: 0 }, { ...opts, done: kit.dropCard });
    });
    // Burnt cards leave the pack before the street is dealt.
    let street = Math.max(now, settled) + (settled > now ? 60 : 0);
    const dealt = list.filter((x) => x.key[0] === "b" && !cards.has(x.key));
    for (const x of spare) { const c = kit.makeCard(); cards.set(x.key, c); fromDeck(c); go(c, x.to, { at: street, ms: 340, ease: pitch, lift: 0.05, snd: "deal", done: blank }); }
    // The muck gives back a hand its owner decided to show.
    const extra = [...cards].filter(([k]) => k[0] === "m" && !keys.has(k)).map(([k, c]) => { cards.delete(k); return c; });

    // Two cards each, one at a time, starting left of the button.
    const b0 = buttonAt(view), turnOf = (p) => (p.spot - b0 + 7) % 8, hole = list.filter((x) => x.key[0] === "p" && !cards.has(x.key)).sort((a, b) => a.k - b.k || turnOf(a.p) - turnOf(b.p));
    let mine = 0;
    hole.forEach((x, n) => {
      const c = extra.pop() ?? kit.makeCard(), again = c.rest;
      cards.set(x.key, c);
      kit.print(c, x.id);
      if (again) return void go(c, x.to, { at: now + x.k * 90, ms: 700, ease: both, lift: 0.16, curl: 0.3, snd: "swish", end: "flip" });
      fromDeck(c);
      const at = t0 + n * GAP;
      if (x.up) { // it lands face down in front of you, and waits for the other
        const seat = seats.get(x.p.id), s = seat.cards.s * (x.mine ? 0.86 : 1), landing = { x: seat.cards.x + (x.k - 0.5) * 0.36 * s, y: 0.006 + x.k * 0.014, z: seat.cards.z - (x.mine ? 0.12 : 0), r: (0.5 - x.k) * 0.2, flip: FACE_DOWN, tip: 0, s, dim: 0 };
        go(c, landing, { at, ms: PITCH + 40, ease: pitch, lift: 0.13, spin: 2.6, snd: "deal", end: "card" });
        mine = Math.max(mine, at + PITCH + 40);
      } else go(c, x.to, { at, ms: PITCH, ease: pitch, lift: 0.13, spin: 2.6, snd: "deal", end: "card", hop: hopOver(x.p.id) });
    });
    for (const x of hole) if (x.up) { const c = cards.get(x.key); if (c.legs.length === 1 && c.rest !== x.to) go(c, x.to, { at: mine + 110 + x.k * 80, ms: 560, ease: both, lift: 0.3 * x.to.s, curl: 0.45, snd: x.k ? null : "swish", end: "flip", done: onChange }); }

    // The board. The flop comes as one packet, is turned over together and spread in one move.
    const tense = runOut(view);
    dealt.forEach((x, i) => {
      const c = kit.makeCard(), n = dealt.length, B = x.to;
      cards.set(x.key, c);
      kit.print(c, x.id);
      fromDeck(c, i * 0.004);
      const down = (p, y) => ({ ...p, y, flip: FACE_DOWN, dim: 0 });
      if (n === 3) {
        const first = list.find((q) => q.key === "b:0").to, y = 0.005 + i * 0.014, wait = tense ? 300 : 20;
        go(c, down(first, 0.005 + (2 - i) * 0.014), { at: street + 100, ms: 360, ease: pitch, lift: 0.05, snd: i ? null : "deal", end: i ? null : "card" });
        go(c, { ...first, y, flip: 0 }, { at: street + 470 + wait, ms: 360, ease: both, lift: 0.05, curl: 0.25, end: i ? null : "flip" });
        go(c, B, { at: street + 840 + wait, ms: 440, ease: both, snd: i ? null : "slide", how: 0.35, done: onChange });
      } else {
        go(c, down(B, 0.006), { at: street + 80, ms: 370, ease: pitch, lift: 0.05, snd: "deal", end: "card" });
        const beat = (x.i === 4 ? 230 : 140) + (tense ? 420 : 0);
        if (tense && x.i === 4) go(c, B, { at: street + MOMENT.riverDown, ms: MOMENT.river, ease: late, lift: 0.03, turn: peeled, end: "flip", done: onChange });
        else go(c, B, { at: street + 450 + beat, ms: tense ? 640 : 420, ease: both, lift: 0.1, curl: 0.5, end: "flip", done: onChange });
      }
    });
    // Everything else: hands turned up at the showdown, seats that moved.
    const pots = paying ? view.results.length : 1, first = pots > 1 ? new Map(wanted(view, you, 0).map((x) => [x.key, x.to])) : null;
    for (const x of list) {
      const c = cards.get(x.key), to = first?.get(x.key) ?? x.to;
      if (x.id) kit.print(c, x.id);
      if (near(c.rest, to)) continue;
      if (c.rest.flip !== to.flip) go(c, to, { at: Math.max(now, settled) + (x.k ?? 0) * 110, ms: 640, ease: both, lift: 0.14, curl: 0.4, snd: x.k ? null : "swish", end: "flip", done: onChange });
      else go(c, to, { at: paying ? paidAt + 120 : now, ms: 480, ease: both });
    }
    // With side pots, the five that count change as each pot is pushed.
    for (let i = 1; i < pots; i++) for (const x of wanted(view, you, i)) { const c = cards.get(x.key); if (!near(c.rest, x.to)) go(c, x.to, { at: potTime(i) + 60, ms: 460, ease: both, wait: true }); }
    for (const c of extra) go(c, { ...c.rest, x: L.deck.x, z: L.deck.z, s: L.deck.s }, { at: now, ms: 400, done: kit.dropCard });
    setDeck(52 - list.length);
    if (fresh) faces();
  }
  /** Face down for good: nobody may turn it over and find something printed there. */
  function blank(c) { if (c.rest?.flip === FACE_DOWN && c.id) { c.id = null; c.top.material.map = c.top.material.emissiveMap = kit.back; } }
  function faces() { const held = new Set(); for (const c of cards.values()) if (c.id) held.add(c.id); for (const o of moving) if (o.g && o.id) held.add(o.id); kit.tidyFaces(held); }

  // ---- the button and the all-in plates ----
  function moveDiscs(view, now, jump) {
    const spot = buttonAt(view), seat = seats.get(view.players.find((p) => p.spot === spot)?.id);
    if (!seat || !view.hand) button.m.visible = false;
    else {
      const mine = seat === L.me, to = { x: seat.button.x, y: 0.028, z: seat.button.z, r: 1.45, s: Math.max(0.74, mine ? L.mine : L.other) };
      if (jump || !button.m.visible) put(button, to);
      else if (Math.abs(button.rest.x - to.x) + Math.abs(button.rest.z - to.z) > 0.001) go(button, to, { at: now, ms: 820, ease: soft, snd: "slide", how: 0.5, end: "clay" });
    }
    const live = new Set();
    for (const p of view.players) {
      const at = seats.get(p.id);
      if (p.state !== "allin" || p.chips || !at) continue;
      live.add(p.id);
      const to = { x: at.stack.x + at.dir * 0.12, y: 0.028, z: at.stack.z, r: Math.PI / 2 + jitter(p.spot, 3) * 0.12, s: (at === L.me ? L.mine : L.other) * 1.15 };
      let o = plates.get(p.id);
      if (!o) { plates.set(p.id, o = discs.find((d) => d.free) ?? newPlate()); o.free = false; if (jump) put(o, to); else { const e = outside(at); put(o, { ...to, x: e.x, z: e.z }); o.m.visible = false; go(o, to, { at: now + MOMENT.allIn + 60, ms: 520, ease: soft, end: "clay" }); } }
      else if (Math.abs(o.rest.x - to.x) + Math.abs(o.rest.z - to.z) > 0.001) { if (jump) put(o, to); else go(o, to, { at: now, ms: 480 }); }
    }
    for (const [pid, o] of plates) if (!live.has(pid)) { plates.delete(pid); o.legs.length = 0; o.m.visible = false; o.free = true; }
  }

  // ---- for the page ----
  function box(x, z, w, h) { const a = project(x - w / 2, 0, z - h / 2), b = project(x + w / 2, 0, z + h / 2); return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y }; }
  function where(id) {
    const seat = seats.get(id);
    if (!L || !seat) return null;
    const p = last?.view.players.find((q) => q.id === id), up = p && known(p) && holds(p), mine = seat === L.me;
    const small = box(seat.cards.x, seat.cards.z, halfWide(seat.cards.s, mine ? seat.fan : FAN) * 2, H * seat.cards.s), large = mine ? small : box(seat.shown.x, seat.shown.z, halfWide(seat.shown.s, seat.fan) * 2, H * seat.shown.s);
    let x = small.x + small.w / 2, y = small.y + small.h / 2;
    if (seat.tag === "under") y = small.y + small.h + TAG / 2 + (mine ? 0 : 1);
    else if (seat.tag === "over") y = small.y - TAG / 2 - 1;
    else x = seat.edge === "right" ? Math.max(small.x + small.w, large.x + large.w) + 46 : Math.min(small.x, large.x) - 46;
    return { x, y, edge: seat.edge, cards: up ? large : small };
  }
  function whereBet(id) { const seat = seats.get(id); if (!L || !seat) return null; const s = seat === L.me ? L.mine : L.other;
    // Beside the chips: towards the middle, or on a wide or small table towards the player, where it can cover neither the board nor a stack.
    const dir = (seat.edge === "right" ? -1 : 1) * ((L.kind === "wide" || L.kind === "squat") && seat.edge !== "top" && seat !== L.me ? -1 : 1);
    let wide = 0;
    for (const c of stacks.get("bet:" + id)?.list ?? []) wide = Math.max(wide, (c.rest.x - seat.bet.x) * dir);
    const at = project(seat.bet.x + (wide + CHIP_R * s) * dir, 0, seat.bet.z);
    at.x += dir * 18;
    return at;
  }
  function whereBoard() { if (!L) return null; const b = box(L.board.x, L.board.z, L.board.gap * 4 + W * L.board.s, H * L.board.s); return { x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w, h: b.h }; }
  function wherePot(i = 0) { if (!L) return null; const s = potSpots(last?.view.pots.length || 1)[i]; return s ? project(s.x, 0, s.z + DIA * 1.5 * s.s + 0.1) : null; }
  /** The middle and size of a player's cards. */
  function whereCards(id) { const c = where(id)?.cards; return c ? { x: c.x + c.w / 2, y: c.y + c.h / 2, w: c.w, h: c.h } : null; }
  function landed(id) {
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

  return { sync, resize, where, whereCards, whereBet, whereBoard, wherePot, landed, finish, dispose, audit, sums: () => Object.fromEntries([...stacks].map(([k, st]) => [k, sum(st.list)])), tall: () => L?.kind === "tall" || L?.kind === "squat", idle: () => !moving.length && !cam.ms, stats: () => renderer.info.render, project };
}
