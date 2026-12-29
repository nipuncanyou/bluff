// The Teen Patti table in 3D. sync(view, you) gets what the server says; every motion is worked out from the
// difference to what lies on the table now, and always ends where the view says. Nothing here decides the game.
//
// Blind cards lie flat and untouched. Somebody who has looked holds their cards up in a fan, so the whole table can see
// who plays blind without reading a word. Lifting your own cards is one slow movement: the packet comes up off the
// cloth, turns to you with one card in front, and the other two are drawn out from behind it one after the other.
import * as T from "../blackjack/three.js";
import { createKit, W, H, CHIP_R, CHIP_H, VALUES } from "../poker/kit.js";
import { FAN, around, lie, plan } from "./layout.js";

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const CLOTH = "#43101A", PRINT = "#5A1B26", BACK = "#14110F";
const mix = (a, b, t) => a + (b - a) * t, clamp = (t) => Math.min(1, Math.max(0, t));
const soft = (t) => t * t * (3 - 2 * t), both = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const pitch = (t) => 1 - (1 - t) ** 2.3, shove = (t) => (t < 0.3 ? t * t / 0.3 : 1 - (1 - t) ** 2 / 0.7);
const DOWN = Math.PI, LAYER = 0.016;
/** Milliseconds. The deal follows the server's clock (dealGap in src/teenpatti.js is the same sum). */
export const TIMES = { gather: 620, boot: 950, bootAt: 480, dealAt: 1500, pitch: 620, joker: 1200, bet: 950, pick: 700, look: 850, squeeze: 900, wait: 260, open: 900, pack: 850, read: 1500, push: 1400 };
const gapFor = (n) => Math.max(135, Math.min(260, Math.round(3600 / (n * 3))));
function chipsFor(n) { const list = []; for (const v of VALUES) while (n >= v) { list.push(v); n -= v; } return list; }

export async function createScene(canvas, { onFrame = () => {}, onChange = () => {}, sound = () => {} } = {}) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.toneMapping = T.NeutralToneMapping;
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(30, 1, 1, 90);
  scene.background = new T.Color("#0A0807");
  scene.add(new T.AmbientLight("#F2EFE8", 0.55));
  const lamp = new T.SpotLight("#FFF4E2", 300, 0, 0.62, 0.75, 1.7);
  lamp.castShadow = true;
  const sm = Math.min(innerWidth, innerHeight) < 600 ? 1024 : 2048;
  lamp.shadow.mapSize.set(sm, sm);
  lamp.shadow.camera.near = 3; lamp.shadow.camera.far = 22;
  lamp.shadow.bias = -0.0006; lamp.shadow.normalBias = 0.01; lamp.shadow.radius = 4;
  scene.add(lamp, lamp.target);
  let mirror = null;
  { // a dark card room with lamps over the table, seen only as reflections
    const room = new T.Scene(), box = new T.BoxGeometry(1, 0.1, 1);
    const add = (w, d, x, y, z, power, tint = "#FFF1DC") => { const m = new T.Mesh(box, new T.MeshBasicMaterial({ color: new T.Color(tint).multiplyScalar(power) })); m.scale.set(w, 1, d); m.position.set(x, y, z); room.add(m); };
    room.background = new T.Color("#0D0B0B");
    add(6, 1.4, 0, 6, 4.5, 15); add(1.2, 5, -7, 5, 3, 7); add(1.2, 5, 7, 5, 3, 7); add(9, 0.4, 0, 1.6, -10, 5, "#FFE2BD");
    const maker = new T.PMREMGenerator(renderer);
    mirror = maker.fromScene(room, 0.03);
    scene.environment = mirror.texture;
    scene.environmentIntensity = 0.55;
    maker.dispose(); box.dispose();
    for (const m of room.children) m.material.dispose();
  }

  let raf = 0, dead = false, still = true;
  const moving = new Set(), poke = () => { if (!dead) raf ||= requestAnimationFrame(frame); };
  const kit = await createKit(renderer, scene, poke);
  const { sheet } = kit;

  // Black backs with a white lattice: they stand out on the red cloth, and tell this pack from the other games'.
  const back = kit.keep(sheet(384, 536, (c, w, h) => {
    c.beginPath(); c.roundRect(0, 0, w, h, w * 0.055); c.clip();
    c.fillStyle = "#FCFBF8"; c.fillRect(0, 0, w, h);
    const m = w * 0.06;
    c.fillStyle = BACK; c.beginPath(); c.roundRect(m, m, w - m * 2, h - m * 2, w * 0.03); c.fill(); c.clip();
    c.strokeStyle = "#D9D5CC"; c.lineWidth = w * 0.009;
    const s = w * 0.11;
    c.beginPath();
    for (let x = -h; x < w + h; x += s) { c.moveTo(x, 0); c.lineTo(x + h, h); c.moveTo(x, h); c.lineTo(x + h, 0); }
    c.stroke();
    c.fillStyle = BACK; c.beginPath(); c.arc(w / 2, h / 2, w * 0.25, 0, 7); c.fill();
    c.strokeStyle = "#FCFBF8"; c.lineWidth = w * 0.014; c.beginPath(); c.arc(w / 2, h / 2, w * 0.225, 0, 7); c.stroke();
    c.fillStyle = "#FCFBF8"; c.font = kit.font(w * 0.3, 900); c.textAlign = "center"; c.textBaseline = "middle"; c.fillText("3", w / 2, h / 2 + w * 0.018);
  }));

  // ---- the furniture ----
  const furniture = new T.Group();
  scene.add(furniture);
  const feltSkin = new T.MeshPhysicalMaterial({ roughness: 1, bumpMap: kit.weave, bumpScale: 1.6, sheen: 0.5, sheenRoughness: 0.6, sheenColor: new T.Color("#7A3440") });
  const hide = kit.keep(sheet(512, 256, (c, w, h) => {
    c.fillStyle = "#2B2320"; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 1500; i++) { c.fillStyle = i % 2 ? "rgba(255,230,210,.022)" : "rgba(0,0,0,.08)"; c.beginPath(); c.arc(Math.random() * w, Math.random() * h, 2 + Math.random() * 9, 0, 7); c.fill(); }
    for (const y of [38, 190]) {
      c.strokeStyle = "rgba(0,0,0,.6)"; c.lineWidth = 3; c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke();
      c.strokeStyle = "#9A8470"; c.lineWidth = 3.2; c.lineCap = "round";
      for (let x = 8; x < w; x += 32) { c.beginPath(); c.moveTo(x, y + 8); c.lineTo(x + 18, y + 8); c.stroke(); }
    }
  }));
  const creases = kit.keep(sheet(512, 256, (c, w, h) => { c.fillStyle = "#909090"; c.fillRect(0, 0, w, h); for (let i = 0; i < 5200; i++) { c.fillStyle = `rgba(0,0,0,${0.05 + Math.random() * 0.13})`; c.beginPath(); c.arc(Math.random() * w, Math.random() * h, 0.8 + Math.random() * 2.2, 0, 7); c.fill(); } }));
  creases.colorSpace = "";
  const wood = kit.keep(sheet(512, 128, (c, w, h) => { c.fillStyle = "#6E3D20"; c.fillRect(0, 0, w, h); for (let i = 0; i < 260; i++) { const y = Math.random() * h; c.strokeStyle = i % 3 ? `rgba(20,8,2,${0.08 + Math.random() * 0.2})` : "rgba(196,128,72,.12)"; c.lineWidth = 0.6 + Math.random() * 2; c.beginPath(); c.moveTo(0, y); c.bezierCurveTo(w * 0.3, y + 6 * Math.random(), w * 0.7, y - 6 * Math.random(), w, y); c.stroke(); } }));
  for (const t of [hide, creases, wood]) t.wrapS = t.wrapT = T.RepeatWrapping;
  const leather = new T.MeshPhysicalMaterial({ map: hide, bumpMap: creases, bumpScale: 1.5, roughness: 0.5, clearcoat: 0.12, clearcoatRoughness: 0.5, envMapIntensity: 0.7, side: 2 });
  const trim = new T.MeshPhysicalMaterial({ map: wood, roughness: 0.38, clearcoat: 0.6, clearcoatRoughness: 0.2, envMapIntensity: 0.9, side: 2 });
  const floorSkin = new T.MeshStandardMaterial({ color: "#1B120E", roughness: 0.95 });
  const floor = new T.Mesh(kit.keep(new T.PlaneGeometry(70, 70).rotateX(-Math.PI / 2)), floorSkin);
  floor.position.y = -3.2; floor.receiveShadow = true;
  scene.add(floor);

  const mesh = (pos, nor, uv, idx, skin) => {
    const g = new kit.Geometry();
    g.setAttribute("position", new T.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute("normal", new T.BufferAttribute(new Float32Array(nor), 3));
    g.setAttribute("uv", new T.BufferAttribute(new Float32Array(uv), 2));
    g.setIndex(idx);
    const m = new T.Mesh(g, skin);
    m.receiveShadow = true;
    return m;
  };
  function outline(a, b, n, count = 192) { // the edge of the cloth: points, with the way out at each
    const ring = [];
    for (let i = 0; i <= count; i++) {
      const t = i / count * Math.PI * 2, c = Math.cos(t), s = Math.sin(t), x = Math.sign(c) * a * Math.abs(c) ** (2 / n), z = Math.sign(s) * b * Math.abs(s) ** (2 / n);
      const nx = Math.sign(x) * (Math.abs(x) / a) ** (n - 1) / a, nz = Math.sign(z) * (Math.abs(z) / b) ** (n - 1) / b, l = Math.hypot(nx, nz) || 1;
      ring.push([x, z, nx / l, nz / l]);
    }
    return ring;
  }
  function sweep(ring, sides, skin, rep) { // a shape drawn round the table: `sides` is its cut, as [out, up]
    const pos = [], nor = [], uv = [], idx = [], m = sides.length;
    let run = 0, wide = 0;
    const across = sides.map((p, k) => (wide += k ? Math.hypot(p[0] - sides[k - 1][0], p[1] - sides[k - 1][1]) : 0));
    ring.forEach(([x, z, nx, nz], i) => {
      if (i) run += Math.hypot(x - ring[i - 1][0], z - ring[i - 1][1]);
      sides.forEach(([o, y], k) => {
        const a = sides[Math.max(0, k - 1)], b = sides[Math.min(m - 1, k + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]), up = (b[0] - a[0]) / l, out = -(b[1] - a[1]) / l;
        pos.push(x + nx * o, y, z + nz * o); nor.push(nx * out, up, nz * out); uv.push(run / rep, across[k] / wide);
        if (i && k) { const p = (i - 1) * m + k - 1; idx.push(p, p + 1, p + m, p + 1, p + m + 1, p + m); }
      });
    });
    const out = mesh(pos, nor, uv, idx, skin);
    out.castShadow = true;
    return out;
  }
  let A = 0, B = 0, built = "";
  function build() {
    const key = `${A.toFixed(2)},${B.toFixed(2)}`;
    if (key === built) return;
    built = key;
    for (const m of [...furniture.children]) { furniture.remove(m); m.geometry.dispose(); }
    feltSkin.map?.dispose();
    const N = A < B ? 8 : 4, ring = outline(A, B, N), U = Math.max(A, B) * 2 + 0.2, S = 2048, k = S / U;
    feltSkin.map = sheet(S, S, (c) => {
      c.fillStyle = CLOTH; c.fillRect(0, 0, S, S);
      c.save(); c.translate(S / 2, S / 2); c.scale(k, k); c.strokeStyle = PRINT; c.lineWidth = 0.05; // one line printed round the cloth
      c.beginPath(); outline(A - 0.32, B - 0.32, N).forEach(([x, z], i) => (i ? c.lineTo(x, z) : c.moveTo(x, z))); c.stroke();
      c.restore();
      for (let i = 0; i < 42000; i++) { c.fillStyle = i % 2 ? "rgba(255,255,255,.03)" : "rgba(0,0,0,.07)"; c.fillRect(Math.random() * S, Math.random() * S, i % 3 ? 5 : 2, i % 3 ? 2 : 5); }
    });
    feltSkin.needsUpdate = true;
    const pos = [0, -0.006, 0], uv = [0.5, 0.5], nor = [0, 1, 0], idx = [];
    ring.forEach(([x, z], i) => { pos.push(x * 1.01, -0.006, z * 1.01); nor.push(0, 1, 0); uv.push(x * 1.01 / U + 0.5, 0.5 - z * 1.01 / U); if (i) idx.push(0, i + 1, i); });
    const pad = [], R = 0.36;
    for (let i = 0; i <= 14; i++) { const a = Math.PI - i / 14 * Math.PI * 1.12; pad.push([0.12 + R + Math.cos(a) * R, 0.03 + Math.sin(a) * 0.2 * (Math.sin(a) < 0 ? 1.4 : 1)]); }
    furniture.add(mesh(pos, nor, uv, idx, feltSkin), sweep(ring, [[-0.03, -0.02], [-0.015, 0.03], [0.02, 0.055], [0.1, 0.055], [0.15, 0.03]], trim, 2.4), sweep(ring, pad, leather, 1.3), sweep(ring, [[0.76, -0.02], [0.78, -0.1], [0.72, -0.5], [0.4, -0.62]], trim, 2.4));
    const big = Math.max(A * 0.92, B);
    lamp.position.set(-A * 0.3, 11.4, 1.8);
    lamp.target.position.set(0, 0, 0.1);
    lamp.angle = Math.atan((big + 2) / 11.4) * 1.2;
    lamp.shadow.camera.updateProjectionMatrix();
  }

  // ---- things that move: each has a place now (`at`) and a list of legs still to go ----
  const X = new T.Vector3(1, 0, 0), Y = new T.Vector3(0, 1, 0), Z = new T.Vector3(0, 0, 1), q1 = new T.Quaternion(), q2 = new T.Quaternion();
  const KEYS = ["x", "y", "z", "tip", "fan", "flip", "s", "bend", "dim"];
  const pose = (p) => ({ x: 0, y: 0, z: 0, tip: 0, fan: 0, flip: 0, s: 1, bend: 0, dim: 0, ...p });
  function apply(o) {
    const p = o.at;
    if (o.v) return kit.setChip(o, p.x, p.y, p.z, p.fan, p.s);
    o.g.visible = true;
    o.g.position.set(p.x, p.y, p.z);
    o.g.quaternion.copy(q1.setFromAxisAngle(X, p.tip)).multiply(q2.setFromAxisAngle(Y, p.fan)).multiply(q2.setFromAxisAngle(Z, p.flip));
    o.g.scale.setScalar(p.s);
    o.bend.value = p.bend;
    const k = 1 - p.dim;
    o.top.material.color.setRGB(k, k, k); o.top.material.emissiveIntensity = 0.2 * k * k;
  }
  function put(o, to) { o.legs.length = 0; o.at = pose(to); moving.delete(o); apply(o); poke(); }
  /** One more leg. `wait` counts from now; a leg never begins before the one ahead of it is done. */
  function go(o, to, { wait = 0, ms = 600, ease = soft, lift = 0, curl = 0, snd = null, how, done = null } = {}) {
    if (still || calm.matches) { put(o, { ...(o.legs.at(-1)?.to ?? o.at), ...to }); done?.(); return 0; }
    const before = o.legs.at(-1), from = Math.max(performance.now() + wait, before ? before.begin + before.ms : 0);
    o.legs.push({ to: pose({ ...(before?.to ?? o.at), ...to }), begin: from, ms, ease, lift, curl, snd, how, done, on: null });
    moving.add(o);
    poke();
    return from + ms - performance.now();
  }
  function advance(now) {
    let ended = false;
    for (const o of [...moving]) {
      while (o.legs.length) {
        const g = o.legs[0];
        if (now < g.begin) break;
        if (!g.on) { g.on = { ...o.at }; if (g.snd && now - g.begin < 250) sound(g.snd, g.how); }
        const t = clamp((now - g.begin) / g.ms), u = g.ease(t), arc = Math.sin(Math.PI * t);
        for (const k of KEYS) o.at[k] = mix(g.on[k], g.to[k], u);
        o.at.y += arc * g.lift; o.at.bend += arc * g.curl;
        if (o.g) o.at.y = Math.max(o.at.y, Math.abs(Math.sin(o.at.flip)) * W / 2 * o.at.s); // turned over sideways, its edge stays above the cloth
        apply(o);
        if (t < 1) break;
        o.legs.shift(); g.done?.(); ended = true;
      }
      if (!o.legs.length) { moving.delete(o); ended = true; }
    }
    return ended;
  }
  let late = false; // names and results follow the cards: tell the page when something has come to rest
  function frame() {
    raf = 0;
    if (dead) return;
    if (advance(performance.now()) && !late) { late = true; queueMicrotask(() => { late = false; onChange(); }); }
    renderer.render(scene, camera);
    onFrame();
    if (moving.size) poke();
  }

  // ---- the camera ----
  let size = null, G = null, view = null, you = null;
  const v3 = new T.Vector3(), TILT = 0.44;
  const project = (x, y, z) => { v3.set(x, y, z).project(camera); return { x: (v3.x + 1) / 2 * size.w, y: (1 - v3.y) / 2 * size.h }; };
  /** The spot `y` above the cloth that is seen at this pixel. */
  function ground(px, py, y = 0) { v3.set(px / size.w * 2 - 1, 1 - py / size.h * 2, 0.5).unproject(camera); const o = camera.position, k = (y - o.y) / (v3.y - o.y); return { x: o.x + (v3.x - o.x) * k, z: o.z + (v3.z - o.z) * k }; }
  function look() {
    const { w, h, top, bottom } = size, H2 = h - top - bottom, tall = w / H2 < 1.15, unit = tall ? w / 5.2 : H2 / 5.6, far = h / (2 * unit * Math.tan(Math.PI / 12)), n = Math.hypot(1, TILT);
    camera.aspect = w / h; camera.clearViewOffset(); camera.updateProjectionMatrix();
    camera.position.set(0, far / n, far * TILT / n); camera.lookAt(0, 0, 0);
    camera.setViewOffset(w, h, 0, h / 2 - (top + H2 / 2), w, h);
    camera.updateMatrixWorld();
    const inset = tall ? -16 : 30, a = Math.abs(ground(inset, top + H2 / 2).x), up = Math.abs(ground(w / 2, top + G.P.h * 0.5).z), down = Math.abs(ground(w / 2, h - bottom - 14).z);
    furniture.position.z = (down - up) / 2;
    A = a - (tall ? 0.1 : 0.4); B = (up + down) / 2;
    build();
  }
  /** Units for this many pixels at this place, for something that faces the viewer. */
  const units = (px, at) => px / Math.abs(project(at.x + 0.5, 0, at.z).x - project(at.x - 0.5, 0, at.z).x);

  // ---- where cards lie ----
  const hands = new Map(); // id -> {cards, mode, hand}
  const spot = (id) => (id === you ? G.mine : G.seats.get(id)?.card);
  function rest(id, mode, i) {
    const own = id === you && G.mine, c = spot(id), h = own ? c.h : mode === "open" ? c.h : G.hidden, up = mode === "open" || (own && mode === "seen");
    const lean = up ? (own ? 0.62 : 0.5) : mode === "seen" ? 0.72 : 0;
    const mid = ground(c.x, c.y), s = units(h * 0.717, mid) / W, y = Math.sin(lean) * H / 2 * s + 0.01, at = ground(c.x, c.y, y);
    const step = (mode === "blind" ? (own ? 0.34 : 0.22) : up ? FAN : 0.34) * W * s, k = i - 1;
    const p = { x: at.x + k * step, z: at.z, y: y + (i + 1) * LAYER * s, s, bend: 0, dim: 0, fan: up ? 0 : mode === "seen" ? -k * 0.16 : -k * 0.035, tip: 0, flip: 0 };
    if (own && mode === "blind") return { ...p, tip: DOWN, fan: k * 0.035 };
    if (mode === "blind") return { ...p, flip: DOWN };
    // Three layers, each in front of the last one, along the way the cards face.
    Object.assign(p, { y: y + (i + 1) * LAYER * s * Math.cos(lean), z: at.z + (i + 1) * LAYER * s * Math.sin(lean), tip: lean });
    return up ? p : { ...p, flip: DOWN };
  }
  const packAt = (k = 0) => { const p = G.jokerOn ? G.packAside : G.pack, at = ground(p.x, p.y), s = units(p.h * 0.717, at) / W; return { x: at.x, z: at.z, y: 0.03 + k * 0.012, s, tip: 0, fan: 0, flip: DOWN, bend: 0, dim: 0 }; };
  function newCard() {
    const c = kit.makeCard();
    c.top.material.map = c.top.material.emissiveMap = c.low.material.map = c.low.material.emissiveMap = back;
    c.at = pose({}); c.legs = [];
    return c;
  }
  const face = (c, id) => { if (id) kit.print(c, id); };
  const drop = (c) => { moving.delete(c); kit.dropCard(c); };
  const deck = []; let joker = null;
  function layPack() {
    while (deck.length < 12) deck.push(newCard());
    deck.forEach((c, i) => put(c, { ...packAt(i), fan: Math.sin(i * 7) * 0.012 }));
  }
  const top = () => packAt(12);
  function toPack(c, wait, ms) { go(c, { ...top(), dim: 0 }, { wait, ms, ease: both, lift: 0.12, done: () => drop(c) }); }

  // ---- chips ----
  let heap = [], given = 0;
  const RING = [[0, 0], [1, 0], [0.5, 0.87], [-0.5, 0.87], [-1, 0], [-0.5, -0.87], [0.5, -0.87]];
  function slot(pile, level) { const at = ground(G.heap.x, G.heap.y), s = units(G.chip, at) / (CHIP_R * 2), [px, pz] = RING[pile], j = Math.sin(pile * 5 + level * 3.7); return { x: at.x + (px * 2.12 + j * 0.05) * CHIP_R * s, z: at.z + (pz * 2.12 + j * 0.04) * CHIP_R * s, y: (level + 0.5) * CHIP_H * s, s, fan: j * 3 }; }
  const chip = (v) => { const c = kit.makeChip(v); c.at = pose({}); return c; };
  const loose = (c) => { moving.delete(c); kit.dropChip(c); };
  const levels = () => { const n = Array(7).fill(0); for (const c of heap) n[c.pile]++; return n; };
  function add(amount, from, opt) {
    const n = levels(), pile = given++ % 7;
    let level = n[pile];
    chipsFor(amount).forEach((v, i) => {
      const c = chip(v), to = slot(pile, level++), at = from && ground(from.x, from.y);
      c.pile = pile; heap.push(c);
      put(c, from ? { x: at.x, z: at.z, y: (i + 0.5) * CHIP_H * to.s, s: to.s, fan: to.fan } : to);
      if (from) go(c, to, { ease: shove, ...opt, lift: level > 1 && !i ? 0.05 : 0, snd: i ? null : "slide", how: opt.ms / 1000, done: i ? null : () => { sound("stack"); kit.setFoot(c, n[pile] === 0); } });
      else kit.setFoot(c, level === 1);
    });
  }
  /** The same pot in as few chips as it takes, spread over the piles. */
  function tidy(amount) {
    heap.forEach(loose); heap = []; given = 0;
    chipsFor(amount).forEach((v, i) => { const c = chip(v), pile = i % 7, level = Math.floor(i / 7); c.pile = pile; heap.push(c); put(c, slot(pile, level)); kit.setFoot(c, !level); });
  }
  const edge = (id) => (id === you && G.mine ? G.mine.bet : G.seats.get(id)?.bet) ?? G.heap;
  /** The whole pot is pushed across the cloth to whoever won it. */
  function pay(v) {
    const due = new Map();
    for (const r of v.results ?? []) for (const w of r.winners) due.set(w.id, (due.get(w.id) ?? 0) + w.amount);
    for (const r of v.returned ?? []) due.set(r.id, (due.get(r.id) ?? 0) + r.amount);
    if (!still && due.size > 1) { // the pot is cut up first
      heap.forEach(loose); heap = [];
      const n = Array(7).fill(0);
      let i = 0;
      for (const [id, amount] of due) for (const value of chipsFor(amount)) { const c = chip(value), pile = i++ % 7; c.pile = pile; c.to = id; heap.push(c); put(c, slot(pile, n[pile]++)); }
    } else for (const c of heap) c.to = [...due.keys()][0];
    const list = heap; heap = []; given = 0;
    let first = true;
    for (const c of list) {
      kit.setFoot(c, false);
      const own = c.to === you && G.mine, p = own ? { x: G.mine.x, y: G.zone.b + 60 } : G.seats.get(c.to) ?? G.heap, at = ground(p.x, p.y), off = slot(c.pile, 0), mid = ground(G.heap.x, G.heap.y);
      go(c, { x: at.x + (off.x - mid.x) * 0.8, z: at.z + (off.z - mid.z) * 0.8 }, { wait: v.reason === "packed" ? 500 : TIMES.read, ms: TIMES.push, ease: shove, lift: 0.1, snd: first ? "slide" : null, how: 1.3, done: () => loose(c) });
      first = false;
    }
  }

  // ---- what changed ----
  function deal(v) {
    const list = v.players.filter((p) => lie(p, you) !== "none"), at = list.findIndex((p) => p.id === v.dealer), order = [...list.slice(at + 1), ...list.slice(0, at + 1)], gap = gapFor(order.length);
    for (const p of order) add(p.total, edge(p.id), { wait: TIMES.bootAt, ms: TIMES.boot });
    order.forEach((p, i) => {
      const cards = [0, 1, 2].map((r) => {
        const c = newCard(), own = p.id === you && G.mine, start = own ? { ...top(), flip: 0, tip: DOWN } : top();
        put(c, start); c.g.visible = false;
        go(c, rest(p.id, "blind", r), { wait: TIMES.dealAt + (r * order.length + i) * gap, ms: TIMES.pitch, ease: pitch, lift: 0.16, snd: "deal", done: () => sound("card") });
        return c;
      });
      hands.set(p.id, { cards, mode: "blind" });
    });
    if (v.joker) turnJoker(v, TIMES.dealAt + order.length * 3 * gap + 700);
  }
  function turnJoker(v, wait) {
    if (joker) drop(joker);
    joker = newCard(); face(joker, v.joker);
    const at = ground(G.joker.x, G.joker.y), s = units(G.joker.h * 0.717, at) / W, to = { x: at.x, z: at.z, y: 0.02, s, flip: 0 };
    if (still) return put(joker, to);
    put(joker, top());
    go(joker, to, { wait, ms: TIMES.joker, ease: both, lift: 0.3, snd: "flip" });
  }
  /** Your own cards come up, and are drawn apart one by one. */
  function reveal(h) {
    const held = rest(you, "seen", 2), first = rest(you, "seen", 0), mid = { x: (held.x + first.x) / 2, lift: 0.55 * held.s };
    sound("flip");
    h.cards.forEach((c, i) => go(c, { ...held, x: mid.x + W * held.s * 0.1, y: held.y + mid.lift - (2 - i) * LAYER * held.s, z: held.z - 0.1 - (2 - i) * 0.012, tip: 0.78, fan: 0, s: held.s * 1.12 }, { ms: TIMES.look, ease: soft, curl: 0.16 }));
    const step = W * held.s * 1.12 * FAN;
    // The middle one slips out from behind the front card, then the last one, slowly, corner first.
    go(h.cards[1], { x: mid.x + W * held.s * 0.1 - step }, { wait: TIMES.look + TIMES.wait, ms: TIMES.squeeze, ease: both, snd: "cardSlide" });
    go(h.cards[0], { x: mid.x + W * held.s * 0.1 - step }, { wait: TIMES.look + TIMES.wait, ms: TIMES.squeeze, ease: both });
    go(h.cards[0], { x: mid.x + W * held.s * 0.1 - step * 2 }, { wait: TIMES.look + TIMES.wait * 2 + TIMES.squeeze, ms: TIMES.squeeze * 1.35, ease: both, snd: "cardSlide" });
    const down = TIMES.look + TIMES.wait * 3 + TIMES.squeeze * 2.35;
    h.cards.forEach((c, i) => go(c, rest(you, "seen", i), { wait: down, ms: 520, ease: soft, done: i ? null : () => sound("card") }));
  }
  function change(id, h, mode, cards, order) {
    const own = id === you && G.mine, was = h.mode;
    h.mode = mode;
    if (cards?.[0]) h.cards.forEach((c, i) => face(c, cards[i]));
    if (still) return h.cards.forEach((c, i) => put(c, rest(id, mode, i)));
    if (own && was === "blind") return mode === "seen" ? reveal(h) : h.cards.forEach((c, i) => go(c, rest(id, mode, i), { wait: i * 140, ms: TIMES.open, ease: both, curl: 0.2, snd: i ? null : "flip" }));
    if (own && was === "seen" && mode === "open") return; // they face you already
    const ms = mode === "open" || was === "open" ? TIMES.open : TIMES.pick;
    h.cards.forEach((c, i) => go(c, rest(id, mode, i), { wait: order * 200 + i * 120, ms, ease: both, lift: 0.18, curl: 0.12, snd: i ? null : mode === "open" ? "flip" : "cardSlide" }));
  }

  let lastPot = 0;
  function sync(v, me) {
    const old = view, sameHand = old && old.hand === v.hand && you === me;
    view = v; you = me;
    if (!size) return;
    const joined = !sameHand || JSON.stringify(old.players.map((p) => [p.id, p.spot])) !== JSON.stringify(v.players.map((p) => [p.id, p.spot]));
    if (joined || !G) arrange();
    const fresh = v.phase === "deal" && !sameHand;
    if (!old || (!sameHand && !fresh)) return reset();
    if (fresh) {
      const gather = hands.size ? TIMES.gather : 0;
      for (const h of hands.values()) for (const c of h.cards) toPack(c, 0, gather || 1);
      hands.clear();
      if (joker) { const j = joker; joker = null; toPack(j, 0, gather); }
      heap.forEach(loose); heap = []; given = 0;
      deal(v); lastPot = v.pot;
      return;
    }
    let n = 0;
    for (const p of v.players) {
      const mode = lie(p, me), h = hands.get(p.id);
      if (!h) continue;
      if (mode === "none") { hands.delete(p.id); h.cards.forEach((c, i) => { c.legs.length = 0; go(c, { flip: p.id === me ? 0 : DOWN, tip: p.id === me ? DOWN : 0, y: 0.05 + i * 0.02, bend: 0 }, { ms: 260 }); toPack(c, 0, TIMES.pack); if (!i) sound("swish"); }); }
      else if (mode !== h.mode) change(p.id, h, mode, p.cards, n++);
    }
    for (const [id, h] of hands) if (!v.players.some((p) => p.id === id)) { hands.delete(id); h.cards.forEach((c) => toPack(c, 0, TIMES.pack)); }
    if (v.phase === "wait") { heap.forEach(loose); heap = []; for (const h of hands.values()) h.cards.forEach((c) => toPack(c, 0, TIMES.pack)); hands.clear(); if (joker) { drop(joker); joker = null; } lastPot = 0; return; }
    if (v.pot > lastPot) { add(v.pot - lastPot, edge(v.lastAct?.id), { ms: TIMES.bet }); lastPot = v.pot; if (heap.length > 70 && moving.size < 12) setTimeout(() => { if (view === v && !dead) tidy(v.pot); }, TIMES.bet + 200); }
    if (v.phase === "pay" && old.phase !== "pay") { pay(v); lastPot = 0; }
  }
  /** Everything straight to its place: the first picture, another hand than the one that was watched, a new screen. */
  function reset() {
    still = true;
    for (const h of hands.values()) h.cards.forEach(drop);
    hands.clear();
    for (const c of [...moving]) if (c.g && c !== joker) drop(c); else if (c.v) loose(c);
    moving.clear(); heap = [];
    if (joker) { drop(joker); joker = null; }
    layPack();
    for (const p of view.players) { const mode = lie(p, you); if (mode === "none") continue; const h = { cards: [0, 1, 2].map(newCard), mode }; hands.set(p.id, h); h.cards.forEach((c, i) => { face(c, p.cards[i]); put(c, rest(p.id, mode, i)); }); }
    if (view.joker) turnJoker(view, 0);
    tidy(view.pot); lastPot = view.pot;
    still = false;
    poke();
  }
  function arrange() {
    G = plan({ l: 4, t: size.top, r: size.w - 4, b: size.h - size.bottom }, around(view?.players ?? [], you), !!view?.players.some((p) => p.id === you));
    G.jokerOn = view?.settings?.variation === "joker";
    look();
    if (deck.length) layPack();
    // Somebody sat down or left between hands: what lies on the table goes to its new place at once.
    if (!moving.size) { const was = still; still = true; for (const [id, h] of hands) if (spot(id)) h.cards.forEach((c, i) => put(c, rest(id, h.mode, i))); if (heap.length) tidy(view.pot); still = was; }
  }
  function resize(w, h, t, b) {
    const same = size && size.w === w && size.h === h && size.top === t && size.bottom === b;
    if (same) return;
    size = { w, h, top: t, bottom: b };
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    arrange();
    if (view) reset(); else { still = true; layPack(); still = false; }
    poke();
  }
  const onHide = () => { if (!document.hidden) poke(); };
  document.addEventListener("visibilitychange", onHide);

  return {
    sync, resize,
    plan: () => G,
    idle: () => !moving.size,
    /** Whether somebody's cards have come to rest the way they lie now. */
    settled: (id) => { const h = hands.get(id); return !h || h.cards.every((c) => !c.legs.length); },
    /** Your finger under your own cards: 0 is flat on the cloth, 1 as far as they come up before you really look. */
    peek(k, quick = true) {
      const h = hands.get(you);
      if (!h || h.mode !== "blind" || !G.mine) return;
      h.cards.forEach((c, i) => {
        const p = rest(you, "blind", i), a = 0.95 * k, up = Math.sin(a) * H / 2 * p.s, to = { ...p, tip: DOWN - a, y: p.y + up, z: p.z - (1 - Math.cos(a)) * H / 2 * p.s, bend: 0.3 * k };
        if (quick) put(c, to); else { c.legs.length = 0; go(c, to, { ms: 260 }); }
      });
    },
    stats: () => ({ cards: kit.counts().cards, chips: kit.counts().chips, moving: moving.size, pot: heap.reduce((n, c) => n + c.v, 0) }),
    finish() { for (const o of moving) for (const g of o.legs) { g.begin = 0; g.ms = 1; } poke(); },
    dispose() { dead = true; cancelAnimationFrame(raf); document.removeEventListener("visibilitychange", onHide); kit.dispose(); mirror.dispose(); renderer.dispose(); },
  };
}
