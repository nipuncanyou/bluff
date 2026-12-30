// The table itself, in 3D. sync() is given what the server says and moves real things from where they
// are to where they should be. Nothing here decides anything about the game.
import * as T from "./three.js";
import { PIPS } from "../pips.js";

const W = 0.66, H = 0.92, THIN = 0.012; // a card
const CHIP_R = 0.24, CHIP_H = 0.062;
const INK = "#14110F", WHITE = "#FFFFFF", RED = "#C4161C", FELT = "#0F4A36", PRINT = "#0C3F2E";
export const CHIPS = [[500, "#1F7A4D", WHITE], [100, INK, WHITE], [50, RED, WHITE], [10, WHITE, INK], [5, "#8C9390", WHITE]];
export const BIG_CHIPS = [[5000, "#6B3F26", WHITE], [1000, "#DDB321", INK]]; // for bets past the usual chips
export const SUITS = {
  S: "M12 1.8C16.4 7 22 10.2 22 14.6c0 2.7-2 4.5-4.3 4.5-1.9 0-3.5-1-4.6-2.7.2 2.7 1 4.5 2.700 5.800H8.200c1.700-1.300 2.500-3.100 2.700-5.800-1.100 1.700-2.700 2.700-4.600 2.700C4 19.100 2 17.300 2 14.600 2 10.200 7.600 7 12 1.800z",
  H: "M12 21.5C5.2 15.8 2 12 2 8.1 2 5 4.3 2.8 7 2.8c2.200 0 4 1.300 5 3.400 1-2.100 2.800-3.400 5-3.400 2.700 0 5 2.200 5 5.300 0 3.900-3.200 7.700-10 13.400z",
  D: "M12 1.5 20.5 12 12 22.5 3.500 12z",
  C: "M12 1.800a4.900 4.900 0 0 1 4.300 7.250a4.900 4.900 0 1 1-2.900 7.850c.2 2.300 1 4 2.800 5.300H7.800c1.800-1.300 2.600-3 2.800-5.300a4.900 4.900 0 1 1-2.900-7.850A4.900 4.900 0 0 1 12 1.800z",
};
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const out = (t) => 1 - (1 - t) ** 3;
const slide = (t) => 1 - (1 - t) ** 2.4;
const both = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const mix = (a, b, t) => a + (b - a) * t;

/** Chips for an amount, biggest first. Never more than a pile can show. */
export function chipsFor(n, most = 30) {
  const list = [];
  for (const [v] of [...BIG_CHIPS, ...CHIPS]) while (n >= v && list.length < most) { list.push(v); n -= v; }
  return list;
}

export async function createScene(canvas, { onFrame, onChange, sound }) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.toneMapping = T.NeutralToneMapping;
  const scene = new T.Scene();
  scene.background = new T.Color("#07110D");
  const camera = new T.PerspectiveCamera(32, 1, 1, 60);

  scene.add(new T.AmbientLight("#F2EFE8", 0.5));
  const lamp = new T.SpotLight("#FFF6EA", 260, 0, 0.62, 0.75, 1.7);
  lamp.position.set(-2.4, 10.6, 1.9);
  lamp.target.position.set(0, 0, 0.2);
  lamp.castShadow = true;
  const map = Math.min(innerWidth, innerHeight) < 600 ? 1024 : 2048;
  lamp.shadow.mapSize.set(map, map);
  lamp.shadow.camera.near = 3; lamp.shadow.camera.far = 18;
  lamp.shadow.bias = -0.0006; lamp.shadow.normalBias = 0.01; lamp.shadow.radius = 4;
  scene.add(lamp, lamp.target);

  // A dark card room with lamps over the table: only seen as reflections and soft fill.
  {
    const room = new T.Scene(), lampBox = (w, d, x, y, z, power, tint = "#FFF1DC") => { const m = new T.Mesh(new T.BoxGeometry(w, 0.1, d), new T.MeshBasicMaterial({ color: new T.Color(tint).multiplyScalar(power) })); m.position.set(x, y, z); room.add(m); };
    room.background = new T.Color("#0B0D0C");
    lampBox(6, 1.4, 0, 6, 4.5, 15); lampBox(1.2, 5, -7, 5, 3, 7); lampBox(1.2, 5, 7, 5, 3, 7); lampBox(9, 0.4, 0, 1.6, -10, 5, "#FFE2BD");
    const maker = new T.PMREMGenerator(renderer);
    scene.environment = maker.fromScene(room, 0.03).texture;
    scene.environmentIntensity = 0.55;
    maker.dispose();
  }

  // ---- time ----
  const jobs = new Set();
  let raf = 0;
  const poke = () => { raf ||= requestAnimationFrame(frame); };
  function frame() {
    raf = 0;
    const now = performance.now();
    for (const j of [...jobs]) {
      if (now < j.at) continue;
      const t = j.ms ? Math.min(1, (now - j.at) / j.ms) : 1;
      j.run(t);
      if (t === 1) { jobs.delete(j); j.done?.(); }
    }
    renderer.render(scene, camera);
    onFrame();
    if (jobs.size) poke();
  }
  function job(ms, wait, run, done) {
    const quick = calm.matches || instant;
    const j = { at: performance.now() + (quick ? 0 : wait), ms: quick ? 0 : ms, run, done };
    jobs.add(j);
    poke();
    const stop = () => jobs.delete(j);
    stop.end = () => { if (jobs.delete(j)) { j.run(1); j.done?.(); } }; // straight to its last moment
    return stop;
  }
  const soon = (wait, fn) => job(0, wait, () => {}, fn);
  let instant = false;

  // ---- pictures ----
  const load = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
  const sheet = (w, h, draw) => {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    draw(c.getContext("2d"), w, h);
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return t;
  };
  const font = (px, weight = 900, stretch = "normal") => `${stretch} ${weight} ${px}px "Archivo Variable", sans-serif`.replace("normal ", "");
  await Promise.all([document.fonts.load(font(40)), document.fonts.ready]);
  const paths = Object.fromEntries(Object.entries(SUITS).map(([k, d]) => [k, new Path2D(d)]));
  const pip = (c, s, x, y, size, turn) => { c.save(); c.translate(x, y); if (turn) c.rotate(Math.PI); c.scale(size / 24, size / 24); c.translate(-12, -12); c.fill(paths[s]); c.restore(); };

  const cut = (c, w, h) => { c.clearRect(0, 0, w, h); c.beginPath(); c.roundRect(0, 0, w, h, w * 0.055); c.clip(); };
  // Linen finish, as on casino cards, and woven cloth for the table. Heights only.
  const heights = (size, n, draw) => { const t = sheet(size, size, draw); t.colorSpace = ""; t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(n, n); return t; };
  const linen = heights(64, 26, (c, w) => { c.fillStyle = "#808080"; c.fillRect(0, 0, w, w); for (let i = 0; i < 4; i++) { c.fillStyle = "rgba(255,255,255,.5)"; c.fillRect(i * 16, 0, 7, w); c.fillStyle = "rgba(0,0,0,.35)"; c.fillRect(0, i * 16, w, 7); } });
  const weave = heights(256, 22, (c, w) => { c.fillStyle = "#808080"; c.fillRect(0, 0, w, w); for (let i = 0; i < 5200; i++) { const v = Math.random() * 255 | 0; c.strokeStyle = `rgba(${v},${v},${v},.5)`; c.lineWidth = 1.4; const x = Math.random() * w, y = Math.random() * w, a = Math.random() * 6.3; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * 9, y + Math.sin(a) * 9); c.stroke(); } });
  const grain = heights(256, 1, (c, w) => { c.fillStyle = "#909090"; c.fillRect(0, 0, w, w); for (let i = 0; i < 900; i++) { c.fillStyle = `rgba(0,0,0,${0.1 + Math.random() * 0.25})`; c.beginPath(); c.arc(Math.random() * w, Math.random() * w, 2 + Math.random() * 4, 0, 7); c.fill(); } });
  grain.repeat.set(36, 3);

  // ---- card faces and the back: drawn once each, at a size that suits the screen ----
  const SMALL = Math.min(screen.width, screen.height) < 600;
  const CW = SMALL ? 384 : 512, CH = Math.round(CW * H / W);
  const PAPER = "#FCFBF8", BACK = "#B31419";
  const sharp = renderer.capabilities.getMaxAnisotropy();
  const cardSheet = (draw) => { const t = sheet(CW, CH, draw); t.anisotropy = sharp; return t; };
  const faces = new Map();
  function face(id) {
    const r = id.slice(0, -2), s = id.at(-2), key = r + s;
    if (faces.has(key)) return faces.get(key);
    const paint = (court) => (c, w, h) => {
      cut(c, w, h);
      c.fillStyle = PAPER; c.fillRect(0, 0, w, h);
      // Court figures keep their own shape and frame, between the two corner marks.
      if (court) { const cw = w * 0.61, ch = cw * 262.8 / 166.8; c.drawImage(court, (w - cw) / 2, (h - ch) / 2, cw, ch); }
      c.fillStyle = s === "H" || s === "D" ? RED : INK;
      if (PIPS[r]) for (const [x, y] of PIPS[r]) pip(c, s, w * (0.345 + 0.31 * x / 100), h * (0.175 + 0.65 * y / 100), w * (r === "A" ? 0.46 : 0.205), y > 50);
      for (const turn of [0, 1]) {
        c.save();
        if (turn) { c.translate(w, h); c.rotate(Math.PI); }
        c.font = font(w * 0.31, 800, r === "10" ? "extra-condensed" : "condensed"); c.textAlign = "center"; c.textBaseline = "alphabetic";
        c.fillText(r, w * (r === "10" ? 0.124 : 0.116), w * 0.3, w * 0.2);
        pip(c, s, w * 0.116, w * 0.405, w * 0.15);
        c.restore();
      }
    };
    const t = cardSheet(paint(null));
    faces.set(key, t);
    if (!PIPS[r]) load(`/cards/${key}.svg`).then((img) => { if (!img || faces.get(key) !== t) return; const c = t.image.getContext("2d"); c.setTransform(1, 0, 0, 1, 0, 0); paint(img)(c, CW, CH); t.needsUpdate = true; poke(); });
    return t;
  }
  /** Faces no card on the table is using are let go, so a long evening does not fill the memory. */
  function tidyFaces() {
    if (faces.size < 22) return;
    const held = new Set();
    for (const c of cards.values()) if (c.id) held.add(c.id.slice(0, -1));
    for (const [key, t] of faces) if (!held.has(key)) { t.dispose(); faces.delete(key); }
  }
  // The back: a white border, a red field with a diamond lattice, and a small medallion. The same either way up.
  const back = cardSheet((c, w, h) => {
    cut(c, w, h);
    c.fillStyle = PAPER; c.fillRect(0, 0, w, h);
    const m = w * 0.062, r = w * 0.028, box = (inset, rad) => { c.beginPath(); c.roundRect(inset, inset, w - inset * 2, h - inset * 2, rad); };
    c.fillStyle = BACK; box(m, r); c.fill();
    c.save();
    box(m + w * 0.04, r * 0.5); c.clip();
    c.strokeStyle = "rgba(255,255,255,.92)"; c.lineWidth = w * 0.0075;
    const step = w * 0.082;
    c.beginPath();
    for (let x = -h; x < w + h; x += step) { c.moveTo(x, 0); c.lineTo(x + h * 0.62, h); c.moveTo(x + h * 0.62, 0); c.lineTo(x, h); }
    c.stroke();
    c.restore();
    c.strokeStyle = PAPER; c.lineWidth = w * 0.011; box(m + w * 0.04, r * 0.5); c.stroke();
    const gem = (k, fill) => { c.beginPath(); c.moveTo(w / 2, h / 2 - w * 0.31 * k); c.lineTo(w / 2 + w * 0.2 * k, h / 2); c.lineTo(w / 2, h / 2 + w * 0.31 * k); c.lineTo(w / 2 - w * 0.2 * k, h / 2); c.closePath(); c.fillStyle = fill; c.fill(); };
    gem(1, PAPER); gem(0.86, BACK); gem(0.5, PAPER); gem(0.36, BACK);
  });

  // ---- cards: two sheets and a paper edge, which can bend together ----
  const DEEP = 0.007, ROUND = W * 0.055;
  const flat = new T.PlaneGeometry(W, H, 12, 1).rotateX(-Math.PI / 2);
  const under = new T.PlaneGeometry(W, H, 12, 1).rotateX(Math.PI / 2).translate(0, -DEEP, 0);
  const rim = (() => { // the cut edge of the paper, all the way round
    const ring = [], q = 5, n = 12, corner = (cx, cz, a0) => { for (let i = 0; i <= q; i++) { const a = a0 + i / q * Math.PI / 2; ring.push([cx + Math.cos(a) * ROUND, cz + Math.sin(a) * ROUND, Math.cos(a), Math.sin(a)]); } };
    const x = W / 2 - ROUND, z = H / 2 - ROUND;
    corner(x, z, 0);
    for (let i = 1; i < n; i++) ring.push([x - i / n * x * 2, H / 2, 0, 1]);
    corner(-x, z, Math.PI / 2); corner(-x, -z, Math.PI);
    for (let i = 1; i < n; i++) ring.push([-x + i / n * x * 2, -H / 2, 0, -1]);
    corner(x, -z, Math.PI * 1.5);
    ring.push(ring[0]);
    const g = new T.PlaneGeometry(1, 1, ring.length - 1, 1), at = g.attributes.position, nor = g.attributes.normal;
    ring.forEach(([px, pz, nx, nz], i) => { for (const row of [0, 1]) { const k = row * ring.length + i; at.setXYZ(k, px, row ? -DEEP : 0, pz); nor.setXYZ(k, nx, 0, nz); } });
    return g;
  })();
  const bendable = (m, bend, key) => {
    m.onBeforeCompile = (s) => {
      s.uniforms.bend = bend;
      s.vertexShader = "uniform float bend;\n" + s.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed.y += bend * position.x * position.x;");
    };
    m.customProgramCacheKey = () => key;
    return m;
  };
  const paper = (texture, bend) => bendable(new T.MeshPhysicalMaterial({ map: texture, roughness: 0.7, bumpMap: linen, bumpScale: 0.18, clearcoat: 0.05, clearcoatRoughness: 0.5, specularIntensity: 0.22, envMapIntensity: 0.5, emissive: "#FFFFFF", emissiveMap: texture, emissiveIntensity: 0.2, alphaTest: 0.5, alphaToCoverage: true }), bend, "paper");
  function makeCard(id) {
    const g = new T.Group(), bend = { value: 0 };
    const top = new T.Mesh(flat, paper(id ? face(id) : back, bend)), low = new T.Mesh(under, paper(back, bend));
    const edge = new T.Mesh(rim, bendable(new T.MeshStandardMaterial({ color: "#E4E2DB", roughness: 0.85, side: 2 }), bend, "rim"));
    top.castShadow = low.castShadow = top.receiveShadow = low.receiveShadow = true;
    g.add(top, low, edge);
    g.rotation.order = "YXZ";
    scene.add(g);
    return { g, id, top, bend(v) { bend.value = v; }, pos: { x: 0, y: 0, z: 0, turn: 0, flip: Math.PI, s: 1 }, stop: null };
  }
  /** Where a card is. Nothing is made here, so it can be called for every card on every frame. */
  function set(c, x, y, z, turn, flip, s) {
    const p = c.pos;
    p.x = x; p.y = y; p.z = z; p.turn = turn; p.flip = flip; p.s = s;
    c.g.position.set(x, y, z);
    c.g.rotation.set(0, turn, flip);
    c.g.scale.setScalar(s);
  }
  const put = (c, p) => set(c, p.x, p.y, p.z, p.turn, p.flip, p.s);
  function drop(c) { c.stop?.(); scene.remove(c.g); for (const m of c.g.children) m.material.dispose(); }
  /** A card is where it was going. What was due when it landed happens now, also when a later move took over on the way. */
  function arrive(c, to) { const due = c.due; c.stop = null; c.due = null; put(c, to); c.bend(0); due?.(); }
  const clamp = (t) => Math.min(1, Math.max(0, t));
  /** The height a card needs so its edge clears the felt while it is turned over. */
  const clear = (flip, s) => Math.abs(Math.sin(flip)) * W / 2 * s;
  function moveCard(c, to, { ms = 480, wait = 0, lift = 0.7, curl = 0.5, spin = 0, ease = out } = {}) {
    c.stop?.();
    let from = null;
    const target = { turn: 0, flip: 0, s: 1, ...to };
    c.to = target;
    c.stop = job(ms, wait, (t) => {
      from ??= { ...c.pos };
      const u = ease(t), arc = Math.sin(Math.PI * t), flip = mix(from.flip, target.flip, both(clamp((t - 0.18) / 0.7))), s = mix(from.s, target.s, u);
      set(c, mix(from.x, target.x, u), mix(from.y, target.y, u) + arc * lift + clear(flip, s), mix(from.z, target.z, u), mix(from.turn + spin, target.turn, u), flip, s);
      c.bend(arc * curl);
    }, () => arrive(c, target));
  }
  /** A card is drawn out from under the lip of the shoe face down, slid across the felt and turned over where it lands. */
  const DEAL = 840;
  function dealCard(c, to, { wait = 0, over: chips = null, done } = {}) {
    c.stop?.();
    c.due = done;
    const target = { turn: 0, flip: 0, s: 1, ...to }, a = mouth.in, b = mouth.out, yaw = shoe.rotation.y + Math.PI / 2, s0 = shoe.scale.x;
    c.to = target;
    set(c, a.x, a.y, a.z, yaw, Math.PI, s0);
    c.stop = job(DEAL, wait, (t) => {
      const pull = out(clamp(t / 0.36)), go = slide(clamp((t - 0.14) / 0.86)), over = both(clamp((t - 0.4) / 0.56));
      const flip = mix(Math.PI, target.flip, over), s = mix(s0, target.s, go), x = mix(mix(a.x, b.x, pull), target.x, go), z = mix(mix(a.z, b.z, pull), target.z, go);
      // It is carried over the bet in front of the seat, never through it.
      const near = chips ? Math.max(0, 1 - ((x - chips.x) ** 2 + (z - chips.z) ** 2) / 0.9) : 0;
      set(c, x, mix(mix(a.y, b.y, pull), target.y, go) + Math.max(clear(flip, s), near * near * (1 - go ** 6) * 0.75 * s) + Math.sin(Math.PI * go) * 0.05, z, mix(yaw, target.turn, go), flip, s);
      c.bend(target.flip ? 0 : Math.sin(Math.PI * over) * 0.4);
    }, () => arrive(c, target));
  }

  // ---- chips ----
  // Clay chips turned on a lathe: a flat face and a rolled edge. One picture per value holds the face
  // (drawn from above) and, under it, the strip that wraps the edge.
  const ALL_CHIPS = [...BIG_CHIPS, ...CHIPS], PIC = 576, FACE = 250;
  const Geometry = Object.getPrototypeOf(T.PlaneGeometry); // the plain geometry class, without another export
  const chipShape = (() => {
    const N = 36, R = CHIP_R, h = CHIP_H / 2, b = 0.011;
    // radius, height, normal (out, up), and how far down the edge strip (0 = on the face)
    const rings = [[0, h, 0, 1, 0], [R - b, h, 0, 1, 0], [R - b, h, 0, 1, 0.01], [R - b * 0.3, h - b * 0.3, 0.71, 0.71, 0.2], [R, h - b, 1, 0, 0.36],
      [R, b - h, 1, 0, 0.64], [R - b * 0.3, b * 0.3 - h, 0.71, -0.71, 0.8], [R - b, -h, 0, -1, 0.99], [R - b, -h, 0, -1, 0], [0, -h, 0, -1, 0]];
    const pos = [], nor = [], uv = [], idx = [];
    rings.forEach(([r, y, no, nu, strip], k) => {
      for (let s = 0; s <= N; s++) {
        const a = s / N * Math.PI * 2, cx = Math.cos(a), cz = Math.sin(a);
        pos.push(r * cx, y, r * cz); nor.push(no * cx, nu, no * cz);
        if (strip) uv.push(s / N, 1 - (522 + strip * 52) / PIC);
        else uv.push(0.5 + (nu > 0 ? 1 : -1) * cx * r / R * FACE / 512, 1 - (256 + cz * r / R * FACE) / PIC);
      }
      if (!k || k === 2 || k === 8) return; // the face and the edge only meet
      for (let s = 0; s < N; s++) { const a = (k - 1) * (N + 1) + s, c = k * (N + 1) + s; idx.push(a, c + 1, c, a, a + 1, c + 1); }
    });
    const g = new Geometry();
    g.setAttribute("position", new T.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute("normal", new T.BufferAttribute(new Float32Array(nor), 3));
    g.setAttribute("uv", new T.BufferAttribute(new Float32Array(uv), 2));
    g.setIndex(idx);
    return g;
  })();
  // What the mould pressed in: a sunk label, a lip, small marks round the rim, and the grit of clay.
  const chipDents = sheet(512, PIC, (c) => {
    c.fillStyle = "#808080"; c.fillRect(0, 0, 512, PIC);
    c.save(); c.translate(256, 256);
    c.strokeStyle = "#9C9C9C"; c.lineWidth = 14; c.beginPath(); c.arc(0, 0, 241, 0, 7); c.stroke();
    c.fillStyle = "#A2A2A2";
    for (let i = 0; i < 24; i++) { c.save(); c.rotate(i * Math.PI / 12); c.translate(0, -200); c.rotate(Math.PI / 4); c.fillRect(-9, -9, 18, 18); c.restore(); }
    c.fillStyle = "#666666"; c.beginPath(); c.arc(0, 0, 156, 0, 7); c.fill();
    c.restore();
    for (let i = 0; i < 5200; i++) { const v = 128 + (Math.random() - 0.5) * 90 | 0; c.fillStyle = `rgba(${v},${v},${v},.5)`; c.fillRect(Math.random() * 512, Math.random() * PIC, 2, 2); }
    c.fillStyle = "#6A6A6A"; c.fillRect(0, 546, 512, 4);
  });
  chipDents.colorSpace = "";
  const chipSkin = Object.fromEntries(ALL_CHIPS.map(([v, base, mark]) => {
    const map = sheet(512, PIC, (c) => {
      const dots = (n, far) => { for (let i = 0; i < n; i++) { const a = Math.random() * 7, r = Math.sqrt(Math.random()) * far; c.fillStyle = i % 2 ? "rgba(255,255,255,.07)" : "rgba(0,0,0,.08)"; c.beginPath(); c.arc(Math.cos(a) * r, Math.sin(a) * r, 1 + Math.random() * 5, 0, 7); c.fill(); } };
      c.fillStyle = base; c.fillRect(0, 0, 512, PIC);
      c.save(); c.translate(256, 256);
      c.fillStyle = mark;
      for (let i = 0; i < 8; i++) { c.save(); c.rotate((i + 0.5) * Math.PI / 4); c.fillRect(-31, -256, 62, 70); c.restore(); }
      c.strokeStyle = mark; c.lineWidth = 9; c.beginPath(); c.arc(0, 0, 157, 0, 7); c.stroke();
      c.font = font(v > 999 ? 108 : v > 99 ? 132 : 168); c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(String(v), 0, 12);
      // Wear: handled clay is mottled, scuffed across the rim and darker where fingers hold it.
      dots(420, 250);
      c.strokeStyle = "rgba(255,255,255,.13)"; c.lineWidth = 2;
      for (let i = 0; i < 22; i++) { const a = Math.random() * 7, r = 190 + Math.random() * 55; c.beginPath(); c.arc(Math.cos(a) * 30, Math.sin(a) * 30, r, a, a + 0.12 + Math.random() * 0.3); c.stroke(); }
      c.strokeStyle = "rgba(0,0,0,.2)"; c.lineWidth = 8; c.beginPath(); c.arc(0, 0, 250, 0, 7); c.stroke();
      c.restore();
      c.fillStyle = base; c.fillRect(0, 514, 512, 62);
      c.fillStyle = mark; for (let i = 0; i < 8; i++) c.fillRect(i * 64 + 18, 514, 28, 62);
      c.fillStyle = "rgba(255,255,255,.16)"; c.fillRect(0, 522, 512, 6); c.fillRect(0, 568, 512, 6);
      c.fillStyle = "rgba(0,0,0,.14)"; c.fillRect(0, 545, 512, 5);
    });
    return [v, new T.MeshStandardMaterial({ map, bumpMap: chipDents, bumpScale: 0.7, roughness: 0.76 })];
  }));
  // A soft dark patch under every pile, so it sits on the cloth.
  const shadeShape = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const shadeSkin = new T.MeshBasicMaterial({ transparent: true, depthWrite: false, map: sheet(64, 64, (c) => { const g = c.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, "rgba(0,0,0,.62)"); g.addColorStop(0.62, "rgba(0,0,0,.5)"); g.addColorStop(1, "rgba(0,0,0,0)"); c.fillStyle = g; c.fillRect(0, 0, 64, 64); }) });
  const wobble = (i, k) => Math.sin(i * 12.9 + k * 7.3) * 0.012;
  const rest = (t) => 1 - (1 - t) ** 2; // let go, and stopped by the cloth
  const shove = (t) => (t < 0.28 ? t * t / 0.28 : 1 - (1 - t) ** 2 / 0.72); // pushed by a hand, then let go
  function makeChip(v, s = 1, foot = false) {
    const m = new T.Mesh(chipShape, chipSkin[v]);
    m.castShadow = m.receiveShadow = true;
    m.scale.setScalar(s);
    m.visible = false; // until it first moves
    scene.add(m);
    const c = { m, v, s, stop: null, shade: null, lean: false };
    if (foot) { c.shade = new T.Mesh(shadeShape, shadeSkin); c.shade.scale.setScalar(CHIP_R * 3.1 * s); c.shade.position.y = 0.003; c.shade.visible = false; scene.add(c.shade); }
    return c;
  }
  function dropChip(c) { c.stop?.(); c.stop = null; scene.remove(c.m); if (c.shade) scene.remove(c.shade); }
  /** A chip slides over the cloth: straight, or round a corner (via). carry lifts it in a hand and sets it down. */
  function slideChip(c, to, { ms = 620, wait = 0, ease = rest, via = null, carry = 0, fade = 0, done } = {}) {
    c.stop?.();
    let got = false, fx = 0, fy = 0, fz = 0, fr = 0;
    c.stop = job(ms, wait, (t) => {
      const p = c.m.position;
      if (!got) { got = true; fx = p.x; fy = p.y; fz = p.z; fr = c.m.rotation.y; c.m.visible = true; if (c.shade) c.shade.visible = true; }
      const u = ease(t), w = 1 - u;
      p.x = via ? w * w * fx + 2 * w * u * via.x + u * u * to.x : mix(fx, to.x, u);
      p.z = via ? w * w * fz + 2 * w * u * via.z + u * u * to.z : mix(fz, to.z, u);
      p.y = carry ? (t < 0.74 ? mix(fy, to.y + carry, Math.min(1, t / 0.25)) : to.y + carry * (1 - ((t - 0.74) / 0.26) ** 2)) : mix(fy, to.y, u);
      if (!c.lean) c.m.rotation.y = mix(fr, to.r ?? fr, u);
      const k = fade > 0 ? mix(0.6, 1, Math.min(1, t / 0.22)) : fade < 0 ? mix(1, 0.5, Math.max(0, (t - 0.8) / 0.2)) : 1;
      if (fade) c.m.scale.setScalar(c.s * k);
      if (c.shade) { c.shade.position.x = p.x; c.shade.position.z = p.z; if (fade) c.shade.scale.setScalar(CHIP_R * 3.1 * c.s * k); }
    }, () => { c.stop = null; done?.(); });
  }

  // ---- the furniture ----
  let felt = null, decks = null;
  function paintFelt(L) {
    felt?.material.map.dispose();
    const S = 2048, U = 15, WIDE = 45, k = S / U;
    const map = sheet(S, S, (c) => {
      c.fillStyle = FELT; c.fillRect(0, 0, S, S);
      c.translate(S / 2, S / 2); c.scale(k, k);
      c.fillStyle = PRINT; pip(c, "S", 0, L.print.z, L.print.size);
      c.fillStyle = "rgba(255,255,255,.8)";
      // Words printed on the cloth, on a curve. Each line is as wide as its place allows and no wider.
      let radius = L.arc.r;
      const arc = (text, size, wide = L.arc.wide) => {
        c.font = font(100, 800);
        const gap = 9, raw = [...text].reduce((n, x) => n + c.measureText(x).width + gap, 0) / 100;
        const s = Math.min(size, wide / raw) / 100, each = [...text].map((x) => (c.measureText(x).width + gap) * s);
        let a = each.reduce((n, x) => n + x, 0) / 2 / radius;
        [...text].forEach((x, i) => {
          a -= each[i] / 2 / radius;
          c.save(); c.translate(0, L.arc.z); c.rotate(a); c.translate(0, radius); c.scale(s, s); c.textAlign = "center"; c.fillText(x, 0, 0); c.restore();
          a -= each[i] / 2 / radius;
        });
        radius += s * 100 * 0.45;
      };
      const line = (text, size, wide) => { radius += size; arc(text, size, wide); };
      if (L.tall) { arc("BLACKJACK", L.arc.size); line("PAYS 3 TO 2", L.arc.size * 0.74); }
      else arc("BLACKJACK PAYS 3 TO 2", L.arc.size);
      line("DEALER STANDS ON 17", L.arc.size * 0.5);
      if (decks) line(`${decks} ${decks === 1 ? "DECK" : "DECKS"}`, L.arc.size * 0.5);
      // Cloth: short threads, light and dark.
      c.setTransform(1, 0, 0, 1, 0, 0);
      for (let i = 0; i < 42000; i++) {
        c.fillStyle = i % 2 ? "rgba(255,255,255,.035)" : "rgba(0,0,0,.07)";
        const x = Math.random() * S, y = Math.random() * S;
        c.fillRect(x, y, i % 3 ? 5 : 2, i % 3 ? 2 : 5);
      }
      c.strokeStyle = FELT; c.lineWidth = 24; c.strokeRect(0, 0, S, S); // plain edge: it runs on outwards
    });
    if (!felt) {
      const cloth = new T.PlaneGeometry(WIDE, WIDE).rotateX(-Math.PI / 2), uv = cloth.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) - 0.5) * WIDE / U + 0.5, (uv.getY(i) - 0.5) * WIDE / U + 0.5);
      felt = new T.Mesh(cloth, new T.MeshPhysicalMaterial({ roughness: 1, bumpMap: weave, bumpScale: 1.6, sheen: 0.55, sheenRoughness: 0.6, sheenColor: new T.Color("#2E8A68") }));
      felt.position.y = -0.006;
      felt.receiveShadow = true;
      scene.add(felt);
    }
    felt.material.map = map;
    felt.material.needsUpdate = true;
  }
  const solid = (w, h, d, color, rough = 0.4, metal = 0) => { const m = new T.Mesh(new T.BoxGeometry(w, h, d), new T.MeshStandardMaterial({ color, roughness: rough, metalness: metal })); m.castShadow = m.receiveShadow = true; return m; };
  const house = new T.Group();
  const rail = solid(30, 0.5, 1.4, "#241A16", 0.42);
  rail.material.bumpMap = grain; rail.material.bumpScale = 2;
  const tray = solid(3.2, 0.12, 0.92, "#2A2624", 0.35, 0.3);
  // The shoe: cards stand in it on their long edge and lean on the front plate. The pack gets shorter as they are dealt.
  const PER = 0.0027, LEAN = 0.3; // how thick one card is in a pack, and how far the pack leans back
  const stripes = () => { const t = sheet(8, 64, (c, w, h) => { c.fillStyle = "#EFEDE6"; c.fillRect(0, 0, w, h); c.fillStyle = "#B9B6AD"; for (let y = 0; y < h; y += 8) c.fillRect(0, y, w, 2); }); t.wrapS = t.wrapT = T.RepeatWrapping; return t; };
  const shoe = new T.Group(), mouth = { in: new T.Vector3(), out: new T.Vector3() };
  const packEdge = stripes(), pack = new T.Mesh(new T.BoxGeometry(H, 0.6, 1).translate(0, 0.3, -0.5), new T.MeshStandardMaterial({ map: packEdge, roughness: 0.8 }));
  const roller = new T.Mesh(new T.CylinderGeometry(0.15, 0.15, 0.9, 20).rotateZ(Math.PI / 2), new T.MeshStandardMaterial({ color: "#8E8A84", roughness: 0.3, metalness: 0.85 }));
  {
    const black = (w, h, d, x, y, z) => { const m = solid(w, h, d, "#191715", 0.22); m.position.set(x, y, z); shoe.add(m); return m; };
    black(1.1, 0.06, 1.66, 0, 0.03, -0.3); // floor, running out in front as the lip the card slides over
    black(0.05, 0.6, 1.5, -0.525, 0.33, -0.38); black(0.05, 0.6, 1.5, 0.525, 0.33, -0.38); black(1.1, 0.6, 0.05, 0, 0.33, -1.105);
    // Front plate, leaning back, with a window that shows the next card and a slot under it.
    for (const [w, h, x, y] of [[0.3, 0.56, -0.4, 0], [0.3, 0.56, 0.4, 0], [0.5, 0.2, 0, 0.18]]) { const m = black(w, h, 0.045, x, 0.4 + y * Math.cos(LEAN), 0.275 - y * Math.sin(LEAN)); m.rotation.x = -LEAN; }
    const next = new T.Mesh(new T.PlaneGeometry(W, H).rotateZ(Math.PI / 2), new T.MeshStandardMaterial({ map: back, roughness: 0.6, alphaTest: 0.5 }));
    next.position.set(0, 0.07 + W / 2 * Math.cos(LEAN), 0.372 - W / 2 * Math.sin(LEAN)); next.rotation.x = -LEAN;
    pack.matrixAutoUpdate = roller.matrixAutoUpdate = false;
    pack.castShadow = roller.castShadow = true;
    shoe.add(pack, roller, next);
    shoe.userData.next = next;
  }
  let inShoe = { left: 0, total: 0 }, shoeStop = null;
  function drawShoe(left) {
    const len = Math.max(0.004, Math.min(1.12, left * PER));
    // Sheared so that every card leans back like the plate it rests on.
    pack.matrix.set(1, 0, 0, 0, 0, 1, 0, 0.06, 0, -Math.tan(LEAN), len, 0.365, 0, 0, 0, 1);
    packEdge.repeat.set(1, Math.max(1, Math.round(left / 6)));
    pack.visible = shoe.userData.next.visible = left > 0;
    roller.matrix.makeTranslation(0, 0.21, 0.16 - len);
    poke();
  }
  /** How full the shoe is: the pack is as long as the cards left in it, with the roller pressing from behind. */
  function setShoe(left, total) { shoeStop?.(); shoeStop = null; inShoe = { left, total }; drawShoe(left); }
  setShoe(208, 208);
  // The discard holder: used cards lie in it face down, and the pile grows through the shoe.
  const pile = new T.Group(), THICK = 0.0026;
  const pileEdge = stripes(), pileTop = new T.MeshStandardMaterial({ map: back, roughness: 0.6, alphaTest: 0.5 }), pileSide = new T.MeshStandardMaterial({ map: pileEdge, roughness: 0.8 });
  const heap = new T.Mesh(new T.BoxGeometry(W - ROUND, 1, H - ROUND).translate(0, 0.5, 0), pileSide), heapTop = new T.Mesh(flat, pileTop);
  {
    // A dark base and two walls of smoked clear plastic, open towards the dealer's hand.
    const wall = (w, h, d, x, y, z, clear) => { const m = solid(w, h, d, clear ? "#9AA39F" : "#191715", 0.22); if (clear) { Object.assign(m.material, { transparent: true, opacity: 0.3, depthWrite: false }); m.castShadow = false; } m.position.set(x, y, z); pile.add(m); };
    wall(W + 0.2, 0.05, H + 0.2, -0.03, 0.025, -0.03); wall(W + 0.2, 0.5, 0.04, -0.03, 0.3, -H / 2 - 0.11, true); wall(0.04, 0.5, H + 0.2, -W / 2 - 0.11, 0.3, -0.03, true);
    heap.castShadow = heap.receiveShadow = heapTop.receiveShadow = true;
    heap.position.y = 0.05;
    pile.add(heap, heapTop);
  }
  let used = 0;
  const pileHigh = (n) => 0.05 + Math.max(0, n) * THICK;
  function setPile(n) {
    used = Math.max(0, n);
    heap.visible = heapTop.visible = used > 0;
    heap.scale.y = Math.max(0.001, used * THICK);
    heapTop.position.y = pileHigh(used) + 0.001;
    pileEdge.repeat.set(1, Math.max(1, Math.round(used / 6)));
    poke();
  }
  /** A new shoe: the used cards leave the holder and the shoe fills again. */
  function refill(left, total) {
    const from = used, was = inShoe.left;
    setShoe(left, total);
    if (from) sound("swish");
    shoeStop = job(900, 0, (t) => { setPile(Math.round(mix(from, 0, both(clamp(t / 0.6))))); drawShoe(Math.round(mix(was, left, both(clamp((t - 0.3) / 0.7))))); }, () => { shoeStop = null; });
  }
  house.add(rail, tray, shoe, pile);
  { // Rows of chips standing on edge in the dealer's tray.
    const m4 = new T.Matrix4(), q = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI / 2), one = new T.Vector3(1, 1, 1);
    [[500, [0]], [100, [1, 2]], [50, [3, 4]], [10, [5]]].forEach(([v, rows]) => {
      const mesh = new T.InstancedMesh(chipShape, chipSkin[v], rows.length * 12);
      rows.forEach((r, a) => { for (let i = 0; i < 12; i++) mesh.setMatrixAt(a * 12 + i, m4.compose(new T.Vector3((r - 2.5) * 0.51, 0.16, (i - 5.5) * (CHIP_H + 0.004)), q, one)); });
      mesh.castShadow = mesh.receiveShadow = true;
      tray.add(mesh);
    });
  }
  scene.add(house);
  setPile(0);

  // ---- where everything goes ----
  let L = null, size = { w: 1, h: 1, top: 0, bottom: 0 };
  const SLOTS = [[], [0], [0, 5], [0, 1, 5], [0, 1, 4, 5], [0, 1, 2, 4, 5], [0, 1, 2, 3, 4, 5]]; // seats beside you, clockwise
  function plan(w, h) {
    const tall = innerWidth < innerHeight;
    const side = tall
      ? [[-1.42, 0.8], [-1.42, -0.52], [-1.42, -1.84], [1.42, -1.84], [1.42, -0.52], [1.42, 0.8]]
      : [[-2.75, 1.82], [-4.3, 0.42], [-4.1, -1.15], [4.1, -1.15], [4.3, 0.42], [2.75, 1.82]];
    const s = tall ? 0.66 : 0.86;
    return {
      tall,
      me: { x: 0, z: tall ? 2.62 : 2.1, s: tall ? 1.18 : 1.15, bet: { x: 0, z: tall ? 1.3 : 0.85 }, home: { x: 0, z: 5.2 } },
      side: side.map(([x, z]) => ({ x, z, s, bet: tall ? { x: x * 0.5, z: z - 0.3 } : { x: x * 0.7, z: z - 0.62 - z * 0.12 }, home: { x: x * 1.7, z: z + 0.4 } })),
      dealer: { x: 0, z: tall ? -2.55 : -1.95, s: tall ? 1.05 : 1.08 },
      tray: { x: 0, z: tall ? -3.85 : -3.3 }, shoe: { x: tall ? 1.72 : 3.3, z: tall ? -3.7 : -2.75 }, used: { x: tall ? -1.6 : -3.3, z: tall ? -3.6 : -2.75 },
      arc: tall ? { z: -5.37, r: 4.05, size: 0.2, wide: 1.26 } : { z: -7.2, r: 6.6, size: 0.3, wide: 9 }, print: tall ? { z: 0.35, size: 3.4 } : { z: 0.3, size: 5 },
      fit: tall ? { x: 1.98, z0: -4.55, z1: 3.3 } : { x: 4.75, z0: -4.05, z1: 3 },
      tilt: tall ? 0.3 : 0.56,
    };
  }
  const cam = { push: 0, x: 0, z: 0, shake: 0, low: 0 };
  let base = { d: 12, y: 0 };
  const eye = new T.Vector3();
  function aim() {
    const d = base.d * (1 - cam.push), tz = -0.25 + cam.z, tilt = L.tilt + cam.low;
    const n = Math.hypot(1, tilt);
    eye.set(cam.x + cam.shake * 0.4, d / n, tz + d * tilt / n);
    camera.position.copy(eye);
    camera.lookAt(cam.x, 0, tz + cam.shake);
    camera.updateMatrixWorld();
  }
  const v3 = new T.Vector3();
  const project = (x, y, z) => { v3.set(x, y, z).project(camera); return { x: (v3.x + 1) / 2 * size.w, y: (1 - v3.y) / 2 * size.h }; };
  function resize(w, h, top, bottom) {
    if (L && size.w === w && size.h === h && size.top === top && size.bottom === bottom) return;
    size = { w, h, top, bottom };
    const next = plan(w, h - top - bottom);
    const changed = !L || L.tall !== next.tall;
    L = next;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.clearViewOffset();
    camera.updateProjectionMatrix();
    const keep = { ...cam };
    Object.assign(cam, { push: 0, x: 0, z: 0, shake: 0, low: 0 });
    // The nearest camera that still shows the whole table between the bars.
    let lo = 4, hi = 45, mid = 0;
    for (let i = 0; i < 22; i++) {
      base.d = (lo + hi) / 2; aim();
      const a = project(-L.fit.x, 0, L.fit.z0), b = project(L.fit.x, 0, L.fit.z1);
      if (b.x - project(-L.fit.x, 0, L.fit.z1).x <= w && b.y - a.y <= h - top - bottom) hi = base.d; else lo = base.d;
      mid = (a.y + b.y) / 2;
    }
    camera.setViewOffset(w, h, 0, mid - (top + (h - top - bottom) / 2), w, h);
    Object.assign(cam, keep);
    aim();
    if (changed) {
      paintFelt(L);
      rail.position.set(0, 0.2, L.tray.z - 1.2);
      tray.position.set(L.tray.x, 0.05, L.tray.z);
      tray.scale.setScalar(L.tall ? 0.72 : 1);
      shoe.position.set(L.shoe.x - (L.tall ? 0.27 : 0), 0, L.shoe.z + (L.tall ? 0.38 : 0.25)); shoe.rotation.y = -0.5; shoe.scale.setScalar(L.tall ? 0.68 : 1);
      shoe.updateMatrixWorld();
      mouth.in.set(0, 0.075, 0.2).applyMatrix4(shoe.matrixWorld); mouth.out.set(0, 0.03, 1).applyMatrix4(shoe.matrixWorld);
      pile.position.x = L.used.x; pile.position.z = L.used.z + (L.tall ? 0.2 : 0.25); pile.rotation.y = 0.35; pile.scale.setScalar(L.tall ? 0.72 : 1);
    }
    if (last) { instant = true; sync(last.view, last.you, last.draft); instant = false; }
    poke();
  }
  let camStop = null, camTurn = 0;
  function focus(push, x, z, ms = 900, low = 0) {
    camTurn++;
    if (calm.matches) return; // reduced motion: the camera stays where it is
    camStop?.();
    const from = { ...cam };
    camStop = job(ms, 0, (t) => { const u = both(t); cam.push = mix(from.push, push, u); cam.x = mix(from.x, x, u); cam.z = mix(from.z, z, u); cam.low = mix(from.low, low, u); aim(); });
  }
  /** The camera drops in closer and lower over your own hand, stays for `hold` ms, and eases back unless something else took it. */
  function lean(ms, hold, back = 1100) {
    if (calm.matches || instant || document.hidden) return;
    focus(L.tall ? 0.2 : 0.26, L.me.x, mix(L.me.bet.z, L.me.z, 0.45) + 0.25, ms, L.tall ? 0.1 : 0.16);
    const mine = camTurn;
    soon(ms + hold, () => { if (camTurn === mine) focus(0, 0, 0, back); });
  }
  const shake = (px = 0.05) => job(360, 0, (t) => { cam.shake = Math.sin(t * 26) * px * (1 - t); aim(); });

  // ---- keeping up with the game ----
  const cards = new Map(); // card id, or "hole"
  const taken = new Set(), busting = new Set(); // cards of hands that went over and were picked up at once
  const stacks = new Map(); // "bet:id:hand" / "win:id:hand" -> {list, at, s}
  const rings = new Map();
  const held = new Set(); // side bets and insurance that are being settled: they leave by themselves
  const draftSum = (d) => (d.chips ?? []).reduce((a, b) => a + b, 0);
  const landed = new Set();
  let last = null;
  let phase = null;
  let results = false;

  const placeOf = (view, you) => {
    const all = view.players.filter((p) => p.id !== view.dealerId), i = all.findIndex((p) => p.id === you), map = new Map();
    if (i >= 0) map.set(you, L.me);
    const rest = i >= 0 ? [...all.slice(i + 1), ...all.slice(0, i)] : all;
    const slots = SLOTS[Math.min(6, rest.length)];
    rest.forEach((p, k) => map.set(p.id, L.side[slots[k]]));
    return map;
  };
  /** One or more hands at a seat: how big the cards are, how far apart the hands lie, and where the middle is. */
  function layout(seat, hands) {
    const phone = L.tall;
    if (hands < 2) return { s: seat.s, gap: 0, x: seat.x };
    if (seat === L.me) {
      const g = phone ? 1.12 : 1.24, s = Math.min(seat.s, (phone ? 3.8 : 4.1) / ((hands - 1) * g + 1.02));
      return { s, gap: g * s, x: seat.x };
    }
    // At a side seat: smaller cards, closer together, every corner mark still in view, and nothing over the edge of the table.
    const s = seat.s * (hands === 2 ? (phone ? 0.8 : 1) : hands === 3 ? (phone ? 0.7 : 0.86) : phone ? 0.56 : 0.66);
    const wide = hands === 2 ? (phone ? 0.44 : 0.533) : phone ? 0.78 : 1.24, half = (wide + (W + 0.2) * s) / 2;
    // On a wide screen the seats next to you make room for your hands.
    const near = !phone && seat.z > 1 ? 2.3 + half : 0;
    return { s, half, gap: wide / (hands - 1), x: Math.sign(seat.x) * Math.min(Math.max(near, Math.abs(seat.x)), L.fit.x + 0.05 - half) };
  }
  function spot(seat, n, i, h, hands) {
    const { s, gap, x } = layout(seat, hands), small = seat !== L.me && L.tall;
    const step = (hands > 1 ? (small ? Math.min(0.15, 0.3 / Math.max(1, n - 1)) : Math.min(0.2, 0.42 / Math.max(1, n - 1))) : Math.min(0.32, 1.3 / Math.max(1, n - 1))) * s;
    return { x: x + (h - (hands - 1) / 2) * gap + (i - (n - 1) / 2) * step, y: 0.004 + i * THIN * 1.4, z: seat.z - (hands > 1 ? i * (small ? 0.06 : 0.1) * s : 0), s, turn: 0, flip: 0 };
  }
  /** Where the bet of each hand stands, how big its chips are and its ring. The same object every time, so piles know when they are moved. */
  function betSpot(seat, hands, h) {
    const all = seat.bets ??= {};
    return (all[hands] ??= Array.from({ length: hands }, (_, i) => {
      if (seat !== L.me && hands > 1) {
        // Small piles in a row, from the inner edge of the cards towards the middle; next to you, above the cards.
        const lay = layout(seat, hands), side = Math.sign(seat.x), gap = L.tall ? Math.min(0.25, 0.5 / (hands - 1)) : Math.min(0.32, 0.8 / (hands - 1)), above = !L.tall && seat.z > 1;
        const x = above ? Math.abs(lay.x) + gap * (hands - 1) / 2 - 0.45 - i * gap : Math.abs(lay.x) - lay.half - gap * 0.6 - i * gap;
        return { x: side * x, z: above ? 0.78 : seat.z - (L.tall ? 0.06 : 0.3), s: gap / 0.53, ring: gap / 0.84 };
      }
      const me = seat === L.me, base = me ? 1.12 : L.tall ? 0.72 : 0.9;
      const wide = hands < 2 ? 0 : hands === 2 ? 1 : L.tall ? 1.66 : 1.95, gap = hands < 2 ? 9 : wide / (hands - 1);
      return { x: seat.bet.x + (i - (hands - 1) / 2) * (hands < 2 ? 0 : gap), z: seat.bet.z + (me && hands > 1 && L.tall ? 0.12 : 0), s: Math.min(hands > 1 && me ? 0.98 : base, gap / 0.52), ring: Math.min(hands > 1 && me ? 0.98 : base, gap / 0.84) };
    }))[h];
  }
  /** Side bets and insurance stand in front of their bet, towards the dealer. */
  function extraSpot(seat, hands, h, kind) {
    const all = seat.extras ??= {}, key = `${kind}${hands}.${h}`, b = betSpot(seat, hands, h), me = seat === L.me;
    const small = !me && hands > 1, off = small ? b.s * 0.27 : me ? (L.tall ? 0.15 : 0.2) : 0.13;
    return all[key] ??= { x: b.x + (kind === "pair" ? -1 : kind === "three" ? 1 : 0) * off, z: b.z - (small ? b.s * 0.52 : me ? 0.58 : L.tall ? 0.3 : 0.42), s: small ? b.s * 0.52 : me ? (L.tall ? 0.52 : 0.66) : L.tall ? 0.42 : 0.5 };
  }
  /** A hand keeps its name when the hand before it is split: which hand it was dealt as, and which half. */
  const nameOf = (p, k) => { const box = p.hands[k]?.box ?? k; let n = 0; for (let i = 0; i < k; i++) if ((p.hands[i]?.box ?? i) === box) n++; return `${box}.${n}`; };
  const dealerStep = (n) => Math.min(0.72, (L.tall ? 1.3 : 2.6) / Math.max(1, n - 1)) * L.dealer.s;
  const same = (a, b) => a && Math.abs(a.x - b.x) + Math.abs(a.z - b.z) + Math.abs(a.s - b.s) + Math.abs(a.flip - b.flip) < 0.001;
  const land = (key) => { landed.add(key); if (!catching) sound("card"); onChange(); };
  /** After a stall many updates come at once. What the earlier ones began is finished on the spot, so only the newest is played. */
  let catching = false, turnedAt = -1e9;
  function catchUp() {
    catching = true;
    for (const c of cards.values()) { c.g.visible = true; c.stop?.end(); }
    for (const st of stacks.values()) for (const c of [...st.list]) { c.m.visible = true; c.stop?.end(); }
    catching = false;
  }
  const points = (ids) => { let n = 0, ace = false; for (const id of ids) { if (!id) continue; const r = id.slice(0, -2); ace ||= r === "A"; n += r === "A" ? 1 : Math.min(10, Number(r) || 10); } return ace && n <= 11 ? n + 10 : n; };
  /** A blackjack: the two cards are lifted, squared together and pressed down on the cloth, then let go. */
  function snap(ids, mine, close = true) {
    const pair = ids.map((id) => cards.get(id));
    if (pair.some((c) => !c || c.stop || !c.to) || instant) return;
    const mid = (pair[0].to.x + pair[1].to.x) / 2, high = mine ? 0.2 : 0.1;
    pair.forEach((c, k) => {
      const to = c.to;
      c.stop = job(mine ? 1100 : 820, 0, (t) => {
        // up and together, down hard, held under the hand, then spread again
        const up = t < 0.42 ? out(t / 0.42) : t < 0.54 ? 1 - ((t - 0.42) / 0.12) ** 2 : 0, close = t < 0.42 ? both(t / 0.42) : t < 0.72 ? 1 : 1 - both((t - 0.72) / 0.28);
        set(c, mix(to.x, mid + (k - 0.5) * 0.2 * to.s, close * 0.8), to.y + up * high, to.z, (k ? -1 : 1) * 0.05 * up, to.flip, to.s * (1 + up * 0.05));
        c.bend(up * 0.22 - (t > 0.54 && t < 0.72 ? 0.05 : 0));
      }, () => { c.stop = null; put(c, to); c.bend(0); });
    });
    soon((mine ? 1100 : 820) * 0.54, () => { sound("card"); sound("clay"); if (mine) knock(0.5); });
    if (mine && close) lean(760, 1000, 1100);
  }
  /** The table is struck: everything lying still hops a hair and settles. Nothing is made while it runs. */
  function knock(power = 1) {
    if (calm.matches || instant) return;
    const high = 0.035 * power;
    job(300, 0, (t) => {
      const hop = t < 0.45 ? Math.sin(Math.PI * t / 0.45) * high : Math.sin(Math.PI * (t - 0.45) / 0.55) * high * 0.22;
      for (const c of cards.values()) if (!c.stop) c.g.position.y = c.pos.y + hop * 0.6;
      for (const st of stacks.values()) for (let i = 0; i < st.list.length; i++) { const c = st.list[i]; if (!c.stop && !c.lean) c.m.position.y = (CHIP_H / 2 + (i % COL) * (CHIP_H + 0.002)) * st.s + hop * (1 + (i % COL) * 0.12); }
    });
    shake(0.035 * power);
  }
  /** The hole card: the corner is peeled up slowly, held for a beat, then the card is turned. */
  function turnHole(c, to, done) {
    c.stop?.();
    const from = { ...c.pos };
    c.to = to;
    c.due = done;
    c.stop = job(2350, 150, (t) => {
      const peel = t < 0.5 ? both(t / 0.5) : 1, over = both(clamp((t - 0.64) / 0.36));
      const flip = mix(Math.PI - 0.42 * peel, to.flip, over), u = both(clamp((t - 0.6) / 0.4));
      set(c, mix(from.x, to.x, u), mix(from.y, to.y, u) + clear(flip, to.s) + Math.sin(Math.PI * over) * 0.05, mix(from.z, to.z, u), 0, flip, to.s);
      c.bend(peel * 0.55 * (1 - over) + Math.sin(Math.PI * over) * 0.3);
    }, () => arrive(c, to));
  }
  /** A card the dealer draws: slid out face down, held, then turned. hard = it lands with a knock (the dealer is over). */
  function dealerDraw(c, to, { wait = 0, hold = 300, hard = false, done } = {}) {
    c.stop?.();
    const a = mouth.in, b = mouth.out, yaw = shoe.rotation.y + Math.PI / 2, s0 = shoe.scale.x, IN = 660, TURN = 560, ms = IN + hold + TURN;
    c.to = to;
    c.due = done;
    set(c, a.x, a.y, a.z, yaw, Math.PI, s0);
    c.stop = job(ms, wait, (t) => {
      const now = t * ms, pull = out(clamp(now / 150)), go = slide(clamp((now - 60) / (IN - 60))), over = clamp((now - IN - hold) / TURN), e = hard ? over * over : both(over);
      const flip = mix(Math.PI, to.flip, e), s = mix(s0, to.s, go);
      set(c, mix(mix(a.x, b.x, pull), to.x, go), mix(mix(a.y, b.y, pull), to.y, go) + clear(flip, s) + Math.sin(Math.PI * over) * (hard ? 0.16 : 0.03), mix(mix(a.z, b.z, pull), to.z, go), mix(yaw, 0, go), flip, s);
      c.bend(Math.sin(Math.PI * over) * (hard ? 0.5 : 0.3));
    }, () => { arrive(c, to); if (hard && !catching) { sound("slam"); knock(1); } });
  }

  // ---- piles of chips on the cloth ----
  const COL = 10, LAG = 13; // chips in one column; how much later each higher chip starts to move, in ms
  const T_CUT = 1300, T_RAKE = 1300, T_HOME = 6200; // inside the pay time: the cards are swept just before T_HOME
  const COLS = [[0, 0], [-0.27, -0.47], [0.27, -0.47]];
  const turnOf = (i) => Math.sin(i * 91.7 + 1.3) * 3.1; // every chip lies turned its own way
  function stackAt(at, i, s) { const k = Math.min(2, i / COL | 0), j = i - k * COL; return { x: at.x + COLS[k][0] * s + wobble(i, 1), y: (CHIP_H / 2 + j * (CHIP_H + 0.002)) * s, z: at.z + COLS[k][1] * s + wobble(i, 2), r: turnOf(i) }; }
  /** Where a seat's chips come from and go back to: under your own edge of the screen, or a hand's reach towards the others. */
  function edge(seat, at, s) {
    if (seat === L.me) return { x: at.x, z: L.fit.z1 + 0.75 };
    const dx = seat.home.x - at.x, dz = seat.home.z - at.z, k = Math.min(1, 2.3 * s / Math.hypot(dx, dz));
    return { x: at.x + dx * k, z: at.z + dz * k };
  }
  // The bank is the end of the tray: chips go in there and are cut from there, round the dealer's cards.
  const bankDoor = (side) => ({ x: L.tray.x + side * (L.tall ? 1.02 : 1.42), z: L.tray.z });
  const bankVia = (side, at) => ({ x: side * (L.tall ? 1.25 : 2.55), z: mix(at.z, L.tray.z, 0.6) });

  function setStack(key, amount, at, from, s, { wait = 0, chips, ms = 880, ease = rest, via = null, fade = 0, hiss = 0.6 } = {}) {
    let st = stacks.get(key);
    const sum = st ? st.list.reduce((n, c) => n + c.v, 0) : 0, loud = !instant;
    if (st && sum > amount) { clearStack(key, from, 0, { fade: -Math.abs(fade) }); st = null; }
    if (!st) stacks.set(key, st = { list: [], at, s });
    const add = (chips && !sum ? chips : chipsFor(amount - (st.list.length ? sum : 0))).slice(0, COL * 3 - st.list.length);
    if (st.at !== at || st.s !== s) { st.at = at; st.s = s; st.list.forEach((c, i) => { c.s = s; c.m.scale.setScalar(s); c.shade?.scale.setScalar(CHIP_R * 3.1 * s); slideChip(c, stackAt(at, i, s), { ms: 420 }); }); }
    if (sum === amount) return;
    const pile = !st.list.length && add.length > 1, heavy = 1 + Math.min(0.7, add.length / 24); // a big pile moves slower
    if (pile) ms *= heavy;
    if (pile && loud) soon(wait, () => sound("slide", hiss * heavy));
    add.forEach((v, k) => {
      const i = st.list.length, c = makeChip(v, s, i % COL === 0), to = stackAt(at, i, s);
      st.list.push(c);
      if (pile || !i) {
        // A pile is pushed in as it stands; the higher chips drag a little behind.
        const p = stackAt(from, i, s);
        c.m.position.set(p.x, p.y, p.z); c.m.rotation.y = to.r + wobble(i, 9) * 20;
        slideChip(c, to, { ms, wait: wait + (i % COL) * LAG, ease, via, fade, done: k === add.length - 1 ? () => { if (loud) sound(pile ? "stack" : "clay"); if (add.length >= 8) shiver(st); } : null });
      } else {
        // One more chip is carried low and set down on top.
        c.m.position.set(from.x + wobble(i, 5) * 8, CHIP_H * s, from.z); c.m.rotation.y = to.r - 0.5;
        slideChip(c, to, { ms: 500, wait: wait + k * 110, carry: 0.11 * s, fade, done: loud ? () => sound("clay") : null });
      }
    });
  }
  /** A big pile that has just stopped: its chips tremble against each other for a moment and are still. */
  function shiver(st) {
    if (calm.matches || instant) return;
    job(280, 0, (t) => {
      for (let i = 0; i < st.list.length; i++) {
        const c = st.list[i], j = i % COL, k = Math.min(2, i / COL | 0);
        if (c.stop || c.lean) continue;
        const a = Math.sin(t * 34 + i * 1.7) * 0.0045 * j * (1 - t) * st.s;
        c.m.position.x = st.at.x + COLS[k][0] * st.s + wobble(i, 1) + a; c.m.position.z = st.at.z + COLS[k][1] * st.s + wobble(i, 2) + a * 0.6;
      }
    });
  }
  /** The whole pile slides away as it stands, then is taken off the table. */
  function clearStack(key, to, wait, { ms = 1000, ease = shove, via = null, fade = 0 } = {}) {
    const st = stacks.get(key);
    if (!st) return;
    stacks.delete(key);
    ms *= 1 + Math.min(0.5, st.list.length / 30);
    const dx = to.x - st.at.x, dz = to.z - st.at.z;
    st.list.forEach((c, i) => {
      const p = c.m.position, goal = c.lean ? { x: p.x + dx, y: p.y, z: p.z + dz } : stackAt(to, i, st.s);
      slideChip(c, goal, { ms, wait: wait + (c.lean ? COL : i % COL) * LAG, ease, via, fade, done: () => dropChip(c) });
    });
  }

  // ---- a player's bank, when a player deals: piles standing in the tray, as many as they own ----
  const BANK = [10, 50, 100, 500, 1000, 5000], bank = BANK.map(() => []);
  /** One column for each value, small ones first, each kept topped up to ten before the next value is used. */
  function bankPlan(n) {
    let left = n - n % 10;
    return BANK.map((v, i) => {
      const next = BANK[i + 1];
      let k = Math.floor(left / v);
      if (next) { k = Math.min(k, 10); while (k > 0 && (left - k * v) % next) k--; }
      left -= k * v;
      const col = Array(Math.min(k, 20)).fill(v);
      if (!i && n % 10 >= 5) col.push(5);
      return col;
    });
  }
  function setBank(view, paying) {
    const d = view.dealerId ? view.players.find((p) => p.id === view.dealerId) : null, loud = !instant;
    for (const m of tray.children) m.visible = !d; // the house's own rows stand aside for a player's chips
    const plan = d ? bankPlan(d.chips) : null, k = L.tall ? 0.72 : 1, s = k * 0.98, top = 0.05 + 0.06 * k;
    bank.forEach((have, i) => {
      const want = plan?.[i] ?? [], x = L.tray.x + (i - 2.5) * 0.51 * k, z = L.tray.z;
      const y = (j) => top + (CHIP_H / 2 + j * (CHIP_H + 0.002)) * s;
      let keep = 0;
      while (keep < have.length && keep < want.length && have[keep].v === want[keep]) keep++;
      for (const c of have.splice(keep)) soon(paying ? T_CUT : 0, () => dropChip(c)); // cut for a win
      have.forEach((c, j) => { c.s = s; c.m.scale.setScalar(s); if (!c.stop) c.m.position.set(x + wobble(j, i + 1), y(j), z + wobble(j, i + 7)); });
      want.slice(keep).forEach((v, n) => {
        const j = have.length, c = makeChip(v, s), wait = (paying ? T_RAKE + 1600 : 0) + n * 60, py = y(j);
        have.push(c);
        c.m.position.set(x + wobble(j, i + 1), py + 0.12, z + wobble(j, i + 7)); c.m.rotation.y = turnOf(j + i * 5);
        c.stop = job(150, wait, (t) => { c.m.visible = true; c.m.position.y = py + 0.12 * (1 - t * t); }, () => { c.stop = null; if (loud && !(n % 3)) sound("clay"); });
      });
    });
  }

  function sync(view, you, draft = {}) {
    if (!L) { last = { view, you, draft }; return; }
    const first = !last || phase === null;
    const was = phase, lastRound = last?.view.round;
    if (!first && (view.phase !== phase || view.round !== lastRound || view.dealer.length !== last.view.dealer.length)) {
      const now = performance.now();
      if (now - turnedAt < 90) catchUp(); // a table never takes two steps this fast by itself
      turnedAt = now;
    }
    last = { view, you, draft };
    phase = view.phase;
    if (first) instant = true;
    const seats = placeOf(view, you);

    if (phase !== was) {
      results = false;
      if (phase === "dealer") focus(0.05, 0, L.dealer.z * 0.05, 1300);
      else if (was === "dealer" && cam.push) focus(0, 0, 0, 1200);
    }

    // Cards that should be on the table, in the order they are dealt.
    if (view.round !== lastRound) { for (const id of taken) landed.delete(id); taken.clear(); busting.clear(); }
    if ((view.decks ?? null) !== decks) { decks = view.decks ?? null; paintFelt(L); }
    const alone = (view.players.find((p) => p.id === you)?.hands.length ?? 1) < 2;
    const want = [], naturals = new Map(); // second card of a blackjack -> its two cards
    for (const p of view.players) for (const h of p.hands) if (!h.split && h.cards.length === 2 && points(h.cards) === 21) naturals.set(h.cards[1], h.cards);
    view.players.forEach((p, a) => p.hands.forEach((h, k) => {
      const seat = seats.get(p.id), hand = `${p.id}:${nameOf(p, k)}`;
      // A hand that went over is taken at once, as at a real table. Someone who arrives later never sees it.
      if (over(h) && !busting.has(hand)) { busting.add(hand); if (first) for (const id of h.cards) { taken.add(id); landed.add(id); } else takeBust(view.round, hand, h.cards); }
      h.cards.forEach((id, i) => { if (!taken.has(id)) want.push({ key: id, id, i, hand, chips: seat && betSpot(seat, p.hands.length, k), turnAt: pickOrder(seat) * 10 - k, order: i * 1000 + a * 10 + k, to: told(spot(seat, h.cards.length, i, k, p.hands.length), h, p.hands.length) }); });
    }));
    view.dealer.forEach((id, i) => want.push({ key: id ?? "hole", id, i, hand: "dealer", turnAt: 99, order: i * 1000 + 999, to: { ...spot(L.dealer, view.dealer.length, i, 0, 1), flip: id ? 0 : Math.PI, x: L.dealer.x + (i - (view.dealer.length - 1) / 2) * dealerStep(view.dealer.length) } }));
    want.sort((a, b) => a.order - b.order);

    // The hole card is the same piece of paper before and after it is turned.
    const hole = cards.get("hole"), shown = view.dealer[1];
    if (hole && shown && lastRound === view.round) {
      cards.delete("hole");
      cards.set(shown, hole);
      hole.id = shown;
      hole.top.material.map = face(shown);
      const to = want.find((x) => x.key === shown).to;
      if (instant || calm.matches) { hole.due = () => { landed.add(shown); onChange(); }; moveCard(hole, to, { ms: 600 }); }
      else { turnHole(hole, to, () => { landed.add(shown); sound("flip"); onChange(); }); soon(120, () => sound("swish")); }
    }

    const keys = new Set(want.map((x) => x.key));
    const gone = [...cards].filter(([k]) => !keys.has(k) || (k === "hole" && lastRound !== view.round));
    sweep(gone, 0);

    let n = 0;
    const fresh = phase === "deal";
    for (const { key, id, to, i, hand, turnAt, chips } of want) {
      const c = cards.get(key);
      if (c) { c.i = i; c.hand = hand; c.turnAt = turnAt; if (!same(c.to, to)) moveCard(c, to, { ms: 520, lift: 0.04, curl: 0, ease: both }); continue; }
      const made = makeCard(id);
      Object.assign(made, { i, hand, turnAt });
      cards.set(key, made);
      made.g.visible = false;
      const wait = fresh ? n++ * (view.pace ?? 360) : n++ * 420;
      soon(wait, () => { if (!made.g.visible) { made.g.visible = true; sound("deal"); } });
      if (hand === "dealer" && i > 1 && id && !instant && !calm.matches) {
        // The dealer's own draws: a hold before the turn, longer when the hand could still go over.
        const before = points(view.dealer.slice(0, i)), after = points(view.dealer.slice(0, i + 1));
        dealerDraw(made, to, { wait, hold: before >= 12 && before <= 16 ? 620 : 300, hard: after > 21, done: () => land(key) });
      } else dealCard(made, to, { wait, over: chips, done: () => { land(key); const pair = naturals.get(key); if (pair) snap(pair, hand.startsWith(you + ":"), alone); } });
    }
    // The shoe and the discard holder show the count the server gives. With no count, the shoe stays full.
    const box = view.shoe ?? null, full = (view.decks ?? 4) * 52;
    if (box && (box.left !== inShoe.left || box.total !== inShoe.total)) {
      const lying = Math.max(0, box.total - box.left - cards.size);
      if (first || instant) { setShoe(box.left, box.total); setPile(lying); }
      else if (box.left > inShoe.left) refill(box.left, box.total);
      else { if (shoeStop) setPile(lying); setShoe(box.left, box.total); }
    } else if (!box && inShoe.left !== full) setShoe(full, full);

    // Bets, and what they win.
    const live = new Set();
    if (phase === "bet" || view.round !== lastRound) held.clear();
    // Seats are settled one after another round the table, so that every result can be followed.
    const round = phase === "pay" ? view.players.filter((p) => p.hands.length && seats.get(p.id)).map((p) => seats.get(p.id)).sort((a, b) => pickOrder(a) - pickOrder(b)) : null, beat = round?.length > 1 ? Math.min(480, 1900 / (round.length - 1)) : 0;
    for (const p of view.players) {
      const seat = seats.get(p.id), mine = p.id === you;
      if (!seat) continue; // a player who deals has a bank, not a bet
      const late = round ? Math.max(0, round.indexOf(seat)) * beat : 0, laid = p.hands.length > 0, open = mine && !p.bet;
      const count = laid ? p.hands.length : open ? draft.hands ?? 1 : p.bet ? p.boxes ?? 1 : 1;
      for (let k = 0; k < count; k++) {
        const h = laid ? p.hands[k] : { bet: open ? draftSum(draft) : p.bet, chips: mine ? draft.chips : null };
        const key = `bet:${p.id}:${nameOf(p, k)}`, at = betSpot(seat, count, k), s = at.s;
        live.add(key);
        if (phase === "pay") { if (was !== "pay") payOut(p.id, key, k, h, at, seat, s, first, count, late); continue; }
        if (h.bet) setStack(key, h.bet, at, edge(seat, at, s), s, { chips: h.chips?.length ? h.chips : null, fade: mine ? 0 : 1 });
        else if (stacks.has(key)) clearStack(key, edge(seat, at, s), 0, { fade: mine ? 0 : -1 });
      }
      // Side bets and insurance. They are settled before anybody can split, so there is one place for each hand dealt.
      const boxes = laid ? p.extras?.length ?? 0 : count;
      for (let k = 0; k < boxes; k++) for (const kind of ["pair", "three", "ins"]) {
        const x = laid ? p.extras[k] : open ? draft : p.bet ? p : {}, key = `${kind}:${p.id}:${k}`, amount = x[kind] ?? 0, over = kind === "ins" ? x.insDone : x.done;
        const at = laid && stacks.get(key)?.at || extraSpot(seat, boxes, k, kind), s = at.s;
        if (laid && over) { if (stacks.has(key) && !held.has(key)) settleExtra(key, amount, x[`${kind}Paid`], at, seat, s, k, late); continue; }
        if (amount) { live.add(key); setStack(key, amount, at, edge(seat, at, s), s, { fade: mine ? 0 : 1 }); }
      }
    }
    if (phase !== "pay") for (const key of [...stacks.keys()]) if (!live.has(key) && !held.has(key)) clearStack(key, bankDoor(1), 0, { fade: -1 });
    setBank(view, phase === "pay" && was !== "pay" && !first);
    if (phase === "pay" && was !== "pay") {
      // Nobody reads a result before the cards it is about lie open, however late they came.
      let waits = 0;
      const tell = () => {
        if (phase !== "pay" || view.round !== last.view.round) return;
        if (!instant && waits++ < 20 && [...cards.values()].some((c) => c.due)) return void soon(100, tell);
        results = true; onChange(); tellCards();
      };
      soon(first ? 0 : 450, tell);
      if (!first) soon(CLEAR_AT, () => { if (phase === "pay") { sweep([...cards], 0); } });
    }

    // A ring on the felt for every seat, bright for whoever is to move.
    const ringed = new Set();
    for (const p of view.players) {
      const seat = seats.get(p.id);
      if (!seat) continue;
      const count = p.hands.length || (p.id === you && !p.bet ? draft.hands ?? 1 : p.bet ? p.boxes ?? 1 : 1);
      for (let k = 0; k < count; k++) {
        const key = `${p.id}:${k}`, at = betSpot(seat, count, k);
        ringed.add(key);
        let r = rings.get(key);
        if (!r) { r = new T.Mesh(new T.RingGeometry(0.36, 0.385, 56).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: WHITE, transparent: true })); scene.add(r); rings.set(key, r); }
        r.position.set(at.x, 0.001, at.z);
        r.scale.setScalar(at.ring);
        r.material.opacity = view.turn?.id === p.id && view.turn.h === k ? 1 : 0.5;
      }
    }
    for (const [key, r] of rings) if (!ringed.has(key)) { scene.remove(r); r.geometry.dispose(); r.material.dispose(); rings.delete(key); }
    if (view.shuffled && phase === "bet" && !box && used && !shoeStop) refill(full, full);
    if (first) instant = false;
    poke();
  }

  // ---- how a hand came out ----
  /** Once the result is out, a hand that won is raised a little. */
  function told(to, h, hands) {
    if (results && phase === "pay" && (h.result === "win" || h.result === "blackjack")) { to.y += 0.07; if (hands === 1) to.s *= 1.05; }
    return to;
  }
  /** And one that lost goes darker, the dealer's own hand too when it went over. */
  function tellCards() {
    const seats = placeOf(last.view, last.you), dark = [];
    for (const p of last.view.players) p.hands.forEach((h, k) => h.cards.forEach((id, i) => {
      const c = cards.get(id), seat = seats.get(p.id);
      if (!c || !seat) return;
      if (h.result === "lose") dark.push(c);
      const to = told(spot(seat, h.cards.length, i, k, p.hands.length), h, p.hands.length);
      if (!same(c.to, to)) { if (instant || calm.matches) { c.stop?.(); c.stop = null; c.to = to; put(c, to); } else moveCard(c, to, { ms: 620, lift: 0.03, curl: 0, ease: both }); }
    }));
    if (points(last.view.dealer) > 21) for (const id of last.view.dealer) if (cards.has(id)) dark.push(cards.get(id));
    const shade = (k) => { for (const c of dark) { c.top.material.color.setScalar(k); c.top.material.emissiveIntensity = 0.2 * k; } };
    if (!dark.length) return;
    if (instant || calm.matches) shade(0.55); else job(620, 0, (t) => shade(mix(1, 0.55, both(t))), () => shade(0.55));
  }

  // ---- taking the cards away, as a dealer does ----
  const CLEAR_AT = 5000, CLEAR_MS = 2700; // when the table is cleared after the pay starts, and the longest it may take
  /** The dealer picks up from the shoe side round to the discard side, and their own hand last. */
  const pickOrder = (seat) => { const j = L.side.indexOf(seat); return j < 0 ? 3 : j >= 3 ? j - 3 : j + 4; };
  const over = (h) => h.cards.reduce((n, id) => n + (id.startsWith("A") ? 1 : Math.min(10, Number(id.slice(0, -2)) || 10)), 0) > 21;
  function takeBust(round, hand, ids) {
    let tries = 0;
    const go = () => {
      if (last?.view.round !== round || tries++ > 40) return;
      const list = ids.map((id) => [id, cards.get(id)]);
      if (list.some(([id, c]) => !c || !landed.has(id))) return void soon(150, go); // the last card is still on its way
      soon(950, () => {
        const mine = list.filter(([id, c]) => cards.get(id) === c);
        if (last?.view.round !== round || mine.length !== list.length) return;
        for (const [id] of mine) taken.add(id);
        sweep(mine, 0, { keep: true, high: 0.5 });
      });
    };
    go();
  }
  /**
   * Each hand is squared into a packet, the packets are scooped up one after another along the table,
   * the lot is turned face down and slid into the discard holder. One job moves every card; it makes nothing as it runs.
   */
  function sweep(list, wait, { keep = false, high = 0 } = {}) {
    if (!list.length) return;
    const hands = [];
    for (const [key, c] of [...list].sort((a, b) => a[1].turnAt - b[1].turnAt || a[1].i - b[1].i)) {
      cards.delete(key);
      c.stop?.(); c.stop = null; c.bend(0);
      let h = hands.at(-1);
      if (h?.name !== c.hand) hands.push(h = { name: c.hand, keys: [], list: [], x: 0, z: 0, s: 0, sq: 0, at: 0, leg: 0 });
      h.keys.push(key); h.list.push({ c, from: { ...c.pos }, n: 0, h: hands.length - 1 });
    }
    // The timetable: square a hand, reach it, move on.
    const SQ = 320, PICK = 80, n = hands.length, all = hands.flatMap((h) => h.list), mid = (all.length - 1) / 2 * THIN, hs = pile.scale.x;
    all.forEach((x, k) => { x.n = k; });
    let clock = SQ;
    hands.forEach((h, k) => {
      for (const x of h.list) { h.x += x.from.x / h.list.length; h.z += x.from.z / h.list.length; h.s += x.from.s / h.list.length; }
      const far = k ? Math.hypot(h.x - hands[k - 1].x, h.z - hands[k - 1].z) : 0;
      h.leg = k ? Math.min(560, Math.max(280, far * 170)) : 0;
      if (k) clock += PICK + h.leg;
      h.at = clock; h.sq = Math.max(0, clock - SQ - (k ? 60 : 0));
    });
    const end = hands[n - 1], home = Math.hypot(pile.position.x - end.x, pile.position.z - end.z), LAST = Math.min(1150, Math.max(820, home * 210));
    /** How far the packet must be raised at a place, to pass over the chips standing there. */
    const overChips = (x, z) => {
      let up = 0;
      for (const st of stacks.values()) {
        const near = clamp((1.75 - Math.hypot(st.at.x - x, st.at.z - z)) / 0.8);
        if (near > 0) up = Math.max(up, both(near) * (Math.min(COL, st.list.length) * (CHIP_H + 0.002) * st.s + 0.05));
      }
      return up;
    };
    const total = clock + PICK + LAST, ms = Math.min(total, CLEAR_MS), rate = total / ms;
    let top = 0;
    job(ms, wait, (t) => {
      const now = t * total;
      // Where the packet is, and which hands are in it.
      let k = 0;
      while (k < n - 1 && now >= hands[k + 1].at) k++;
      const a = hands[k], b = hands[k + 1];
      let x = a.x, z = a.z, s = a.s, turn = 0, flip = 0, lift = 0;
      if (b) { const w = clamp((now - a.at - PICK) / b.leg), e = mix(w, both(w), 0.65); x = mix(a.x, b.x, e); z = mix(a.z, b.z, e); s = mix(a.s, b.s, e); lift = overChips(x, z) * both(clamp(w / 0.22)) * both(clamp((1 - w) / 0.22)); }
      else {
        const w = clamp((now - a.at - PICK) / LAST), e = both(w);
        if (w > 0 && !top) top = pileHigh(used) * hs + all.length * THIN * hs / 2 + 0.004;
        x = mix(a.x, pile.position.x, e); z = mix(a.z, pile.position.z, e); s = mix(a.s, hs, e); turn = pile.rotation.y * e;
        flip = Math.PI * both(clamp(w / 0.55));
        lift = clear(flip, s) + Math.sin(Math.PI * clamp(w / 0.8)) * high + top * both(clamp((w - 0.3) / 0.6));
        lift = Math.max(lift, overChips(x, z) * both(clamp(w / 0.22)) * (1 - both(clamp((w - 0.75) / 0.25))));
      }
      const cos = Math.cos(flip), sin = Math.sin(flip), cy = Math.cos(turn), sy = Math.sin(turn);
      for (const p of all) {
        const h = hands[p.h], f = p.from, o = (p.n * THIN - mid) * s;
        if (p.h <= k && now >= h.at) { // in the packet: it turns over about its own middle
          const side = -sin * o, f2 = Math.max(flip, f.flip);
          set(p.c, x + side * cy, 0.006 + (b ? p.n * THIN * s : mid * s + cos * o) + lift, z - side * sy, turn, f2, s);
        } else if (now >= h.sq) { // being squared, and raised just enough for the packet to slide under
          const e = both(clamp((now - h.sq) / SQ));
          set(p.c, mix(f.x, h.x, e), mix(f.y, 0.006 + p.n * THIN * h.s, e), mix(f.z, h.z, e), mix(f.turn, 0, e), f.flip, f.s);
        }
      }
    }, () => {
      for (const p of all) drop(p.c);
      setPile(view0() ? view0().total - view0().left - cards.size : used + all.length);
      sound("card");
      tidyFaces();
    });
    // The numbers beside a hand go when its cards do.
    hands.forEach((h) => soon(wait + h.at / rate, () => { if (!keep) for (const key of h.keys) landed.delete(key); onChange(); }));
    if (!keep && phase === "pay") for (const id of taken) landed.delete(id);
    sound("swish"); onChange();
  }
  const view0 = () => last?.view.shoe ?? null;

  /** A side bet or insurance: lost chips are raked in, a win is set down beside them and all of it goes to the player. */
  function settleExtra(key, bet, paid, at, seat, s, k, roll) {
    const side = at.x < -0.4 ? -1 : 1, door = bankDoor(side), fade = seat === L.me ? 0 : -1, loud = !instant, round = last.view.round, ending = phase === "pay";
    const start = (ending ? T_RAKE + roll : 500) + k * 160;
    if (!(paid > 0)) { if (loud) soon(start, () => sound("slide", 0.6)); return clearStack(key, door, start, { ms: 1300, via: bankVia(side, at), fade: -1 }); }
    const won = `won:${key}`, F = { x: at.x + (key.startsWith("pair") ? -1 : 1) * 0.5 * s, z: at.z - 0.12 * s };
    held.add(key).add(won);
    if (paid > bet) setStack(won, paid - bet, F, door, s, { wait: start, ms: 1400, ease: shove, via: bankVia(side, F), fade: 1, hiss: 0.8 });
    soon(ending ? T_HOME : 3000 + k * 160, () => {
      if (last.view.round !== round) return;
      if (loud) sound("slide", 0.7);
      const away = edge(seat, at, s);
      for (const q of [key, won]) { const st = stacks.get(q); if (st) clearStack(q, { x: st.at.x + away.x - at.x, z: st.at.z + away.z - at.z }, 0, { ms: 1000, fade }); }
    });
  }
  function payOut(id, key, k, h, at, seat, s, first, hands = 1, roll = 0) {
    const round = last.view.round, loud = !instant;
    if (first) return;
    const away = edge(seat, at, s), fade = seat === L.me ? 0 : -1;
    if (!stacks.has(key)) setStack(key, h.bet, at, away, s, { fade: -fade });
    const side = at.x < -0.4 ? -1 : 1, door = bankDoor(side), late = k * 140 + roll, profit = h.paid - h.bet;
    if (!h.paid) {
      // Lost: the bet is raked along the cloth to the bank.
      if (loud) soon(T_RAKE + late, () => sound("slide", 0.9));
      return clearStack(key, door, T_RAKE + late, { ms: 1700, via: bankVia(side, at), fade: -1 });
    }
    const keys = [key];
    if (profit > 0) {
      // Paid beside the bet, on the open side; behind it when the hand was split.
      const hx = away.x - at.x, hz = away.z - at.z, hl = Math.hypot(hx, hz), d = { x: hx / hl, z: hz / hl }, n = { x: d.z, z: -d.x };
      if (Math.abs(n.z) > 0.3 ? n.z > 0 : n.x > 0 === at.x > 0.5) { n.x = -n.x; n.z = -n.z; }
      const gap = (stacks.get(key).list.length > COL || profit > h.bet * 1.5 || chipsFor(profit).length > COL ? 1.1 : 0.62) * s; // big piles need more room
      // Never up against the shoe or the discard holder.
      const crowded = (q) => [shoe.position, pile.position].some((b) => Math.hypot(b.x - q.x, b.z - q.z) < 1.15 * (L.tall ? 0.72 : 1) + 0.36 * s);
      if (hands === 1 && crowded({ x: at.x + n.x * gap, z: at.z + n.z * gap }) && !crowded({ x: at.x - n.x * gap, z: at.z - n.z * gap })) { n.x = -n.x; n.z = -n.z; }
      const F = hands > 1 ? { x: at.x - d.x * gap, z: at.z - d.z * gap } : { x: at.x + n.x * gap, z: at.z + n.z * gap };
      if (h.result === "blackjack") keys.push(...pushLot(`win:${key}`, profit, { x: F.x - d.x * 0.22 * s, z: F.z - d.z * 0.22 * s }, d, n, door, side, s, T_CUT + late));
      else {
        // The dealer cuts the amount from the tray and sets it down.
        setStack(`win:${key}`, profit, F, door, s, { wait: T_CUT + late, ms: 1600, ease: shove, via: bankVia(side, F), fade: 1, hiss: 0.9 });
        keys.push(`win:${key}`);
      }
    }
    // Then the whole lot is drawn in by the player: a push just goes back.
    if (h.result === "blackjack" && seat === L.me && hands === 1) lean(1100, 3000, 1400); // down over the hand for the push and the spill
    soon(T_HOME + (late - roll) / 2, () => {
      if (phase !== "pay" || last.view.round !== round) return;
      if (loud) sound("slide", 0.8);
      for (const q of keys) { const st = stacks.get(q); if (st) clearStack(q, { x: st.at.x + away.x - at.x, z: st.at.z + away.z - at.z }, 0, { ms: 1150, fade }); }
    });
  }

  const SMALLER = { 5000: [1000, 5], 1000: [500, 2], 500: [100, 5], 100: [50, 2], 50: [10, 5], 10: [5, 2] };
  /** The same amount in more, smaller chips: a blackjack is paid generously. */
  function richChips(n) {
    const list = chipsFor(n);
    while (list.length < 9) {
      const i = list.findIndex((v) => SMALLER[v] && list.length + SMALLER[v][1] <= 17);
      if (i < 0) break;
      const [v, k] = SMALLER[list[i]];
      list.splice(i, 1, ...Array(k).fill(v));
      list.sort((a, b) => b - a);
    }
    return list;
  }
  /** Blackjack: up to three piles are pushed over slowly from the bank, and the front one spills as it stops. */
  function pushLot(name, amount, F, d, n, door, side, s, wait) {
    const rich = richChips(amount), piles = rich.length >= 9 ? 3 : rich.length >= 5 ? 2 : 1, loud = !instant;
    const back = piles === 1 ? 0 : rich.length - Math.ceil(rich.length * 0.4), half = piles === 3 ? Math.ceil(back / 2) : back;
    const parts = [rich.slice(back), rich.slice(0, half), rich.slice(half, back)].slice(0, piles);
    const spots = [[0, 0], piles === 3 ? [-0.52, 0.28] : [-0.56, 0], [-0.52, -0.28]]; // back along the push, and across it
    if (loud) soon(wait, () => sound("slide", 1.7));
    return parts.map((list, g) => {
      const G = { x: F.x + (d.x * spots[g][0] + n.x * spots[g][1]) * s, z: F.z + (d.z * spots[g][0] + n.z * spots[g][1]) * s };
      const via = { x: mix(G.x - d.x * 1.9, door.x + side * 0.9, 0.45), z: G.z - d.z * 1.9 };
      const key = `${name}:${g}`, st = { list: [], at: G, s }, sx = d.x + n.x * 0.75, sz = d.z + n.z * 0.75, sl = Math.hypot(sx, sz), dir = { x: sx / sl, z: sz / sl }; // it spills outwards, clear of the cards
      stacks.set(key, st);
      list.forEach((v, i) => {
        const c = makeChip(v, s, i === 0), to = stackAt(G, i, s), p = stackAt(door, i, s), top = i === list.length - 1;
        c.m.position.set(p.x, p.y, p.z); c.m.rotation.y = to.r + wobble(i, g + 3) * 25;
        st.list.push(c);
        // The piles behind leave the tray a moment after the front one.
        slideChip(c, to, { ms: 2000, wait: wait + (g ? 260 : 0) + i * LAG * 1.6, ease: shove, via, fade: 1, done: top ? () => { if (g) { if (loud) sound("stack"); } else spill(st, dir, loud); } : null });
      });
      return key;
    });
  }
  const tipAxis = new T.Vector3(), UP = new T.Vector3(0, 1, 0), tipTurn = new T.Quaternion();
  /** The pile stops, its top chips do not: they slide off the front and come to rest leaning on each other. */
  function spill(st, dir, loud) {
    const all = st.list.length, n = Math.min(3, all - 1), s = st.s;
    if (loud) sound(n > 0 ? "spill" : "clay");
    for (let e = 1; e <= n; e++) {
      const c = st.list[all - n + e - 1], far = (CHIP_R * 2.06 + (e - 1) * 0.2) * s, across = wobble(e, 4) * 4 * s;
      const tx = st.at.x + dir.x * far - dir.z * across, tz = st.at.z + dir.z * far + dir.x * across;
      const ty = (CHIP_H / 2 + (e > 1 ? 0.072 : 0)) * s, tilt = e > 1 ? 0.3 : 0, edgeAt = CHIP_R * s / far;
      let got = false, fx = 0, fy = 0, fz = 0, fr = 0;
      c.lean = true;
      c.stop?.();
      c.stop = job(620 + e * 90, (n - e) * 60, (t) => {
        const p = c.m.position;
        if (!got) { got = true; fx = p.x; fy = p.y; fz = p.z; fr = c.m.rotation.y; }
        const u = rest(t), fall = Math.max(0, (u - edgeAt) / (1 - edgeAt)); // held up until it is past the edge of the pile
        p.set(mix(fx, tx, u), mix(fy, ty, fall * fall), mix(fz, tz, u));
        c.m.quaternion.setFromAxisAngle(tipAxis.set(dir.z, 0, -dir.x), tilt * fall + Math.sin(Math.PI * fall) * -0.12).multiply(tipTurn.setFromAxisAngle(UP, fr + u * 0.4));
      }, () => { c.stop = null; });
    }
  }

  /** Your own hand is settled. The chips are moved for every seat by payOut; this is the table leaning in for a blackjack. */
  function win(kind) {
    if (!L || kind !== "blackjack" || calm.matches || document.hidden || last?.view.players.find((p) => p.id === last.you)?.hands.length > 1) return;
    const round = last?.view.round;
    if (!cam.push && phase === "pay" && round === last?.view.round) lean(1100, 2700, 1400); // payOut has usually done this already
  }

  /** Screen places for labels. */
  function where(id, hand = 0) {
    if (!last || !L) return null;
    if (id === "mid") return project(0, 0, L.dealer.z + 1.05 * L.dealer.s);
    if (id === "dealer") { const n = Math.max(1, last.view.dealer.length); return project(L.dealer.x + (n - 1) / 2 * dealerStep(n) + 0.4 * L.dealer.s, 0, L.dealer.z); }
    const seat = placeOf(last.view, last.you).get(id);
    if (!seat) return null;
    const p = last.view.players.find((x) => x.id === id), hands = Math.max(1, p.hands.length), n = p.hands[hand]?.cards.length || 1;
    const right = spot(seat, n, n - 1, hand, hands), left = spot(seat, n, 0, hand, hands), size1 = right.s;
    const edge = seat.x < 0 ? project(left.x - 0.4 * size1, 0, seat.z) : project(spot(seat, 1, 0, hands - 1, hands).x + 0.5 * size1, 0, seat.z);
    const count = p.hands.length || (p.bet ? p.boxes ?? 1 : 1), b = betSpot(seat, count, Math.min(hand, count - 1)), b0 = betSpot(seat, count, 0), b1 = betSpot(seat, count, count - 1);
    return { side: Math.sign(seat.x), edge, tag: project(layout(seat, hands).x, 0, seat.z + H / 2 * size1), total: project((left.x + right.x) / 2, 0, Math.min(left.z, right.z) - H / 2 * size1), bet: project((b0.x + b1.x) / 2, 0, b0.z + 0.4 * b0.ring), extra: project(b.x, 0, b.z - (seat === L.me ? 0.95 : 0.6)) };
  }

  return { sync, resize, where, win, burst: () => win("blackjack"), shake, landed: (k) => landed.has(k), get results() { return results; }, get tall() { return !!L?.tall; }, idle: () => !jobs.size, stats: () => renderer.info.render,
    /** For checks: what lies on the table, where, and where the camera is. */
    state: () => ({ cards: [...cards].map(([k, c]) => ({ k, x: c.pos.x, y: c.pos.y, z: c.pos.z, flip: c.pos.flip, to: c.to && { x: c.to.x, z: c.to.z, flip: c.to.flip } })), stacks: [...stacks].map(([k, st]) => ({ k, sum: st.list.reduce((n, c) => n + c.v, 0), off: Math.max(0, ...st.list.map((c, i) => c.lean ? 0 : Math.hypot(c.m.position.x - stackAt(st.at, i, st.s).x, c.m.position.z - stackAt(st.at, i, st.s).z))) })), cam: { ...cam }, taken: [...taken] }) };
}
