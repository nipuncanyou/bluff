// The table itself, in 3D. sync() is given what the server says and moves real things from where they
// are to where they should be. Nothing here decides anything about the game.
import * as T from "./three.js";
import { PIPS } from "../pips.js";

const W = 0.66, H = 0.92, THIN = 0.012; // a card
const CHIP_R = 0.24, CHIP_H = 0.062;
const INK = "#14110F", WHITE = "#FFFFFF", RED = "#C4161C", FELT = "#0F4A36", PRINT = "#0C3F2E";
export const CHIPS = [[500, "#1F7A4D", WHITE], [100, INK, WHITE], [50, RED, WHITE], [10, WHITE, INK], [5, "#8C9390", WHITE]];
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

/** Chips for an amount, biggest first. */
export function chipsFor(n) {
  const list = [];
  for (const [v] of CHIPS) while (n >= v && list.length < 24) { list.push(v); n -= v; }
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
    return () => jobs.delete(j);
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
  const clamp = (t) => Math.min(1, Math.max(0, t));
  /** The height a card needs so its edge clears the felt while it is turned over. */
  const clear = (flip, s) => Math.abs(Math.sin(flip)) * W / 2 * s;
  function moveCard(c, to, { ms = 480, wait = 0, lift = 0.7, curl = 0.5, spin = 0, ease = out, done } = {}) {
    c.stop?.();
    let from = null;
    const target = { turn: 0, flip: 0, s: 1, ...to };
    c.to = target;
    c.stop = job(ms, wait, (t) => {
      from ??= { ...c.pos };
      const u = ease(t), arc = Math.sin(Math.PI * t), flip = mix(from.flip, target.flip, both(clamp((t - 0.18) / 0.7))), s = mix(from.s, target.s, u);
      set(c, mix(from.x, target.x, u), mix(from.y, target.y, u) + arc * lift + clear(flip, s), mix(from.z, target.z, u), mix(from.turn + spin, target.turn, u), flip, s);
      c.bend(arc * curl);
    }, () => { c.stop = null; put(c, target); c.bend(0); done?.(); });
  }
  /** A card is drawn out from under the lip of the shoe face down, slid across the felt and turned over where it lands. */
  const DEAL = 540;
  function dealCard(c, to, { wait = 0, over: chips = null, done } = {}) {
    c.stop?.();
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
    }, () => { c.stop = null; put(c, target); c.bend(0); done?.(); });
  }

  // ---- chips ----
  const chipShape = new T.CylinderGeometry(CHIP_R, CHIP_R, CHIP_H, 40);
  const chipSkin = Object.fromEntries(CHIPS.map(([v, base, mark]) => {
    const side = sheet(512, 32, (c, w, h) => { c.fillStyle = base; c.fillRect(0, 0, w, h); c.fillStyle = mark; for (let i = 0; i < 8; i++) c.fillRect(i * 64 + 18, 0, 28, h); });
    const top = sheet(256, 256, (c, w) => {
      const m = w / 2;
      c.fillStyle = base; c.fillRect(0, 0, w, w);
      c.translate(m, m);
      c.fillStyle = mark;
      for (let i = 0; i < 8; i++) { c.save(); c.rotate((i + 0.5) * Math.PI / 4); c.fillRect(-16, -m, 32, 34); c.restore(); }
      c.strokeStyle = mark; c.lineWidth = 6; c.beginPath(); c.arc(0, 0, m * 0.62, 0, 7); c.stroke();
      c.font = font(v > 99 ? 66 : 84); c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(String(v), 0, 6);
    });
    const make = (map) => new T.MeshPhysicalMaterial({ map, roughness: 0.55, clearcoat: 0.12, clearcoatRoughness: 0.45, specularIntensity: 0.5 });
    const cap = make(top);
    return [v, [make(side), cap, cap]];
  }));
  const wobble = (i, k) => Math.sin(i * 12.9 + k * 7.3) * 0.012;
  function makeChip(v) {
    const m = new T.Mesh(chipShape, chipSkin[v]);
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
    return { m, v, stop: null };
  }
  function moveChip(c, to, { ms = 420, wait = 0, lift = 0.45, tumble = 0, ease = out, done } = {}) {
    c.stop?.();
    let from = null;
    c.stop = job(ms, wait, (t) => {
      from ??= c.m.position.clone();
      const u = ease(t);
      const hop = t < 0.78 ? Math.sin(Math.PI * t / 0.78) * lift : Math.sin(Math.PI * (t - 0.78) / 0.22) * lift * 0.1;
      c.m.position.set(mix(from.x, to.x, u), mix(from.y, to.y, u) + hop, mix(from.z, to.z, u));
      c.m.rotation.set(tumble * (1 - u), to.r ?? 0, 0);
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
      ? [[-1.42, 1.36], [-1.42, -0.2], [-1.42, -1.76], [1.42, -1.76], [1.42, -0.2], [1.42, 1.36]]
      : [[-2.75, 1.75], [-4.3, 0.5], [-4.1, -1.15], [4.1, -1.15], [4.3, 0.5], [2.75, 1.75]];
    const s = tall ? 0.66 : 0.86;
    return {
      tall,
      me: { x: 0, z: tall ? 2.62 : 2.1, s: tall ? 1.18 : 1.15, bet: { x: 0, z: tall ? 1.3 : 0.85 }, home: { x: 0, z: 5.2 } },
      side: side.map(([x, z]) => ({ x, z, s, bet: tall ? { x: x * 0.5, z: z - 0.24 } : { x: x * 0.7, z: z - 0.62 - z * 0.12 }, home: { x: x * 1.7, z: z + 0.4 } })),
      dealer: { x: 0, z: tall ? -2.55 : -1.95, s: tall ? 1.05 : 1.08 },
      tray: { x: 0, z: tall ? -3.85 : -3.3 }, shoe: { x: tall ? 1.72 : 3.3, z: tall ? -3.7 : -2.75 }, used: { x: tall ? -1.6 : -3.3, z: tall ? -3.6 : -2.75 },
      arc: tall ? { z: -5.37, r: 4.05, size: 0.2, wide: 1.26 } : { z: -7.2, r: 6.6, size: 0.3, wide: 9 }, print: tall ? { z: 0.35, size: 3.4 } : { z: 0.3, size: 5 },
      fit: tall ? { x: 1.98, z0: -4.55, z1: 3.3 } : { x: 4.75, z0: -4.05, z1: 3 },
      tilt: tall ? 0.3 : 0.56,
    };
  }
  const cam = { push: 0, x: 0, z: 0, shake: 0 };
  let base = { d: 12, y: 0 };
  const eye = new T.Vector3();
  function aim() {
    const d = base.d * (1 - cam.push), tz = -0.25 + cam.z;
    const n = Math.hypot(1, L.tilt);
    eye.set(cam.x + cam.shake * 0.4, d / n, tz + d * L.tilt / n);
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
    Object.assign(cam, { push: 0, x: 0, z: 0, shake: 0 });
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
  let camStop = null;
  function focus(push, x, z, ms = 900) {
    camStop?.();
    const from = { ...cam };
    camStop = job(ms, 0, (t) => { const u = both(t); cam.push = mix(from.push, push, u); cam.x = mix(from.x, x, u); cam.z = mix(from.z, z, u); aim(); });
  }
  const shake = (px = 0.05) => job(360, 0, (t) => { cam.shake = Math.sin(t * 26) * px * (1 - t); aim(); });

  // ---- keeping up with the game ----
  const cards = new Map(); // card id, or "hole"
  const taken = new Set(), busting = new Set(); // cards of hands that went over and were picked up at once
  const stacks = new Map(); // "bet:id:hand" / "win:id:hand" -> {list, at, s}
  const rings = new Map();
  const landed = new Set();
  let last = null;
  let phase = null;
  let results = false;

  const placeOf = (view, you) => {
    const all = view.players, i = all.findIndex((p) => p.id === you), map = new Map();
    if (i >= 0) map.set(you, L.me);
    const rest = i >= 0 ? [...all.slice(i + 1), ...all.slice(0, i)] : all;
    const slots = SLOTS[Math.min(6, rest.length)];
    rest.forEach((p, k) => map.set(p.id, L.side[slots[k]]));
    return map;
  };
  function spot(seat, n, i, h, hands) {
    // Two hands beside each other at a side seat on a phone: smaller cards, closer together, every corner mark still in view.
    const tight = hands > 1 && seat !== L.me && L.tall, s = seat.s * (tight ? 0.8 : 1);
    const gap = hands > 1 ? (seat === L.me ? (L.tall ? 1.1 : 1.2) : tight ? 0.58 : 0.62) : 0;
    const step = (hands > 1 ? (tight ? Math.min(0.15, 0.3 / Math.max(1, n - 1)) : Math.min(0.2, 0.42 / Math.max(1, n - 1))) : Math.min(0.32, 1.3 / Math.max(1, n - 1))) * s;
    return { x: seat.x + (h - (hands - 1) / 2) * gap * seat.s + (i - (n - 1) / 2) * step, y: 0.004 + i * THIN * 1.4, z: seat.z - (hands > 1 ? i * (tight ? 0.06 : 0.1) * s : 0), s, turn: 0, flip: 0 };
  }
  const dealerStep = (n) => Math.min(0.72, (L.tall ? 1.3 : 2.6) / Math.max(1, n - 1)) * L.dealer.s;
  const same = (a, b) => a && Math.abs(a.x - b.x) + Math.abs(a.z - b.z) + Math.abs(a.s - b.s) + Math.abs(a.flip - b.flip) < 0.001;
  const land = (key) => { landed.add(key); sound("card"); onChange(); };

  function stackAt(at, i, s) { return { x: at.x + wobble(i, 1), y: (CHIP_H / 2 + i * (CHIP_H + 0.002)) * s, z: at.z + wobble(i, 2), r: i * 1.7 }; }
  function setStack(key, amount, at, from, s, { wait = 0, chips } = {}) {
    let st = stacks.get(key);
    const sum = st ? st.list.reduce((n, c) => n + c.v, 0) : 0;
    if (st && sum > amount) { clearStack(key, from, 0); st = null; }
    if (!st) stacks.set(key, st = { list: [], at, s });
    const add = chips && !sum ? chips : chipsFor(amount - (st.list.length ? sum : 0));
    if (st.at !== at || st.s !== s) { st.at = at; st.s = s; st.list.forEach((c, i) => { c.m.scale.setScalar(s); moveChip(c, stackAt(at, i, s), { lift: 0 }); }); }
    if (sum === amount) return;
    add.forEach((v, k) => {
      const c = makeChip(v), i = st.list.length;
      c.m.scale.setScalar(s);
      c.m.position.set(from.x + wobble(k, 5) * 12, 0.2, from.z);
      c.m.visible = false;
      st.list.push(c);
      const delay = wait + k * 55;
      soon(delay, () => { c.m.visible = true; });
      moveChip(c, stackAt(at, i, s), { wait: delay, tumble: 5, done: () => sound("chip") });
    });
  }
  function clearStack(key, to, wait, ms = 520) {
    const st = stacks.get(key);
    if (!st) return;
    stacks.delete(key);
    st.list.forEach((c, i) => moveChip(c, { x: to.x + wobble(i, 3), y: c.m.position.y, z: to.z, r: i }, { ms, wait: wait + i * 18, lift: 0.12, ease: both, done: () => scene.remove(c.m) }));
  }

  function sync(view, you, draft = []) {
    if (!L) { last = { view, you, draft }; return; }
    const first = !last || phase === null;
    const was = phase, lastRound = last?.view.round;
    last = { view, you, draft };
    phase = view.phase;
    if (first) instant = true;
    const seats = placeOf(view, you);

    if (phase !== was) {
      results = false;
      if (phase === "dealer") focus(0.1, 0, L.dealer.z * 0.06, 800);
      else if (cam.push) focus(0, 0, 0, 700);
    }

    // Cards that should be on the table, in the order they are dealt.
    if (view.round !== lastRound) { for (const id of taken) landed.delete(id); taken.clear(); busting.clear(); }
    if ((view.decks ?? null) !== decks) { decks = view.decks ?? null; paintFelt(L); }
    const want = [];
    view.players.forEach((p, a) => p.hands.forEach((h, k) => {
      const seat = seats.get(p.id), hand = `${p.id}:${k}`;
      // A hand that went over is taken at once, as at a real table. Someone who arrives later never sees it.
      if (over(h) && !busting.has(hand)) { busting.add(hand); if (first) for (const id of h.cards) { taken.add(id); landed.add(id); } else takeBust(view.round, hand, h.cards); }
      h.cards.forEach((id, i) => { if (!taken.has(id)) want.push({ key: id, id, i, hand, chips: seat.bet, turnAt: pickOrder(seat) * 10 - k, order: i * 10 + a, to: spot(seat, h.cards.length, i, k, p.hands.length) }); });
    }));
    view.dealer.forEach((id, i) => want.push({ key: id ?? "hole", id, i, hand: "dealer", turnAt: 99, order: i * 10 + 9, to: { ...spot(L.dealer, view.dealer.length, i, 0, 1), flip: id ? 0 : Math.PI, x: L.dealer.x + (i - (view.dealer.length - 1) / 2) * dealerStep(view.dealer.length) } }));
    want.sort((a, b) => a.order - b.order);

    // The hole card is the same piece of paper before and after it is turned.
    const hole = cards.get("hole"), shown = view.dealer[1];
    if (hole && shown && lastRound === view.round) {
      cards.delete("hole");
      cards.set(shown, hole);
      hole.id = shown;
      hole.top.material.map = face(shown);
      const to = want.find((x) => x.key === shown).to;
      moveCard(hole, to, { ms: 900, wait: 350, lift: 0.08, curl: 0.55, ease: both, done: () => { landed.add(shown); sound("flip"); onChange(); } });
      soon(350, () => sound("swish"));
    }

    const keys = new Set(want.map((x) => x.key));
    const gone = [...cards].filter(([k]) => !keys.has(k) || (k === "hole" && lastRound !== view.round));
    sweep(gone, 0);

    let n = 0;
    const fresh = phase === "deal";
    for (const { key, id, to, i, hand, turnAt, chips } of want) {
      const c = cards.get(key);
      if (c) { c.i = i; c.hand = hand; c.turnAt = turnAt; if (!same(c.to, to)) moveCard(c, to, { ms: 320, lift: 0.04, curl: 0, ease: both }); continue; }
      const made = makeCard(id);
      Object.assign(made, { i, hand, turnAt });
      cards.set(key, made);
      made.g.visible = false;
      const wait = fresh ? n++ * 230 : n++ * 260;
      soon(wait, () => { made.g.visible = true; sound("deal"); });
      dealCard(made, to, { wait, over: chips, done: () => land(key) });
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
    for (const p of view.players) {
      const seat = seats.get(p.id), mine = p.id === you, s = mine ? 1.12 : L.tall ? 0.72 : 0.9;
      const hands = p.hands.length ? p.hands : [{ bet: mine && !p.bet ? draft.reduce((a, b) => a + b, 0) : p.bet, chips: mine ? draft : null }];
      hands.forEach((h, k) => {
        const key = `bet:${p.id}:${k}`;
        const at = seat.bets?.[hands.length]?.[k] ?? ((seat.bets ??= {})[hands.length] ??= hands.map((_, i) => ({ x: seat.bet.x + (i - (hands.length - 1) / 2) * 0.56 * seat.s, z: seat.bet.z })))[k];
        live.add(key);
        if (phase === "pay" && was !== "pay") return payOut(p.id, k, h, at, seat, s, first);
        if (phase === "pay") return;
        if (h.bet) setStack(key, h.bet, at, seat.home, s, { chips: h.chips?.length ? h.chips : null });
        else if (stacks.has(key)) clearStack(key, seat.home, 0);
      });
    }
    if (phase !== "pay") for (const key of [...stacks.keys()]) if (!live.has(key)) clearStack(key, { x: 0, z: L.tray.z }, 0);
    if (phase === "pay" && was !== "pay") {
      soon(first ? 0 : 250, () => { results = true; onChange(); });
      if (!first) soon(CLEAR_AT, () => { if (phase === "pay") { sweep([...cards], 0); } });
    }

    // A ring on the felt for every seat, bright for whoever is to move.
    for (const [id, r] of rings) if (!seats.has(id)) { scene.remove(r); rings.delete(id); }
    for (const [id, seat] of seats) {
      let r = rings.get(id);
      if (!r) { r = new T.Mesh(new T.RingGeometry(0.36, 0.385, 56).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: WHITE, transparent: true })); scene.add(r); rings.set(id, r); }
      r.position.set(seat.bet.x, 0.001, seat.bet.z);
      r.scale.setScalar(id === you ? 1.12 : L.tall ? 0.72 : 0.9);
      r.material.opacity = view.turn?.id === id ? 1 : 0.5;
    }
    if (view.shuffled && phase === "bet" && !box && used && !shoeStop) refill(full, full);
    if (first) instant = false;
    poke();
  }

  // ---- taking the cards away, as a dealer does ----
  const CLEAR_AT = 3300, CLEAR_MS = 2200; // when the table is cleared after the pay starts, and the longest it may take
  /** The dealer picks up from the shoe side round to the discard side, and their own hand last. */
  const pickOrder = (seat) => { const j = L.side.indexOf(seat); return j < 0 ? 3 : j >= 3 ? j - 3 : j + 4; };
  const over = (h) => h.cards.reduce((n, id) => n + (id.startsWith("A") ? 1 : Math.min(10, Number(id.slice(0, -2)) || 10)), 0) > 21;
  function takeBust(round, hand, ids) {
    let tries = 0;
    const go = () => {
      if (last?.view.round !== round || tries++ > 40) return;
      const list = ids.map((id) => [id, cards.get(id)]);
      if (list.some(([id, c]) => !c || !landed.has(id))) return void soon(150, go); // the last card is still on its way
      soon(750, () => {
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
    const SQ = 210, PICK = 50, n = hands.length, all = hands.flatMap((h) => h.list), mid = (all.length - 1) / 2 * THIN, hs = pile.scale.x;
    all.forEach((x, k) => { x.n = k; });
    let clock = SQ;
    hands.forEach((h, k) => {
      for (const x of h.list) { h.x += x.from.x / h.list.length; h.z += x.from.z / h.list.length; h.s += x.from.s / h.list.length; }
      const far = k ? Math.hypot(h.x - hands[k - 1].x, h.z - hands[k - 1].z) : 0;
      h.leg = k ? Math.min(400, Math.max(190, far * 120)) : 0;
      if (k) clock += PICK + h.leg;
      h.at = clock; h.sq = Math.max(0, clock - SQ - (k ? 60 : 0));
    });
    const end = hands[n - 1], home = Math.hypot(pile.position.x - end.x, pile.position.z - end.z), LAST = Math.min(820, Math.max(560, home * 150));
    const total = clock + PICK + LAST, ms = Math.min(total, CLEAR_MS), rate = total / ms;
    let top = 0;
    job(ms, wait, (t) => {
      const now = t * total;
      // Where the packet is, and which hands are in it.
      let k = 0;
      while (k < n - 1 && now >= hands[k + 1].at) k++;
      const a = hands[k], b = hands[k + 1];
      let x = a.x, z = a.z, s = a.s, turn = 0, flip = 0, lift = 0;
      if (b) { const w = clamp((now - a.at - PICK) / b.leg), e = mix(w, both(w), 0.65); x = mix(a.x, b.x, e); z = mix(a.z, b.z, e); s = mix(a.s, b.s, e); }
      else {
        const w = clamp((now - a.at - PICK) / LAST), e = both(w);
        if (w > 0 && !top) top = pileHigh(used) * hs + all.length * THIN * hs / 2 + 0.004;
        x = mix(a.x, pile.position.x, e); z = mix(a.z, pile.position.z, e); s = mix(a.s, hs, e); turn = pile.rotation.y * e;
        flip = Math.PI * both(clamp(w / 0.55));
        lift = clear(flip, s) + Math.sin(Math.PI * clamp(w / 0.8)) * high + top * both(clamp((w - 0.3) / 0.6));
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

  function payOut(id, k, h, at, seat, s, first) {
    const key = `bet:${id}:${k}`, bank = { x: 0, z: L.tray.z };
    if (first) return;
    if (!stacks.has(key)) setStack(key, h.bet, at, seat.home, s);
    const profit = h.paid - h.bet;
    if (!h.paid) return clearStack(key, bank, 650 + k * 120);
    if (profit > 0) {
      const beside = { x: at.x + (at.x > 0.5 ? -0.56 : 0.56) * s, z: at.z };
      setStack(`win:${id}:${k}`, profit, beside, bank, s, { wait: 600 + k * 200 });
      clearStackLater(`win:${id}:${k}`, seat.home, 2900);
    }
    clearStackLater(key, seat.home, 2900);
  }
  const clearStackLater = (key, to, wait) => soon(wait, () => { sound("chip"); clearStack(key, to, 0, 620); });

  /** Blackjack: chips burst out of your circle and fall off the table. */
  function burst() {
    if (calm.matches || document.hidden) return;
    const from = L.me.bet;
    for (let i = 0; i < 46; i++) {
      const c = makeChip([500, 100, 50, 10][i % 4]);
      const a = i * 2.399, v = 1.1 + (i * 0.618 % 1) * 2.6, up = 5.6 + (i * 0.371 % 1) * 3.2;
      const spin = 5 + (i % 5) * 2;
      c.m.visible = false;
      soon(i * 14, () => { c.m.visible = true; });
      job(1900, i * 14, (t) => {
        const s = t * 1.9;
        c.m.position.set(from.x + Math.cos(a) * v * s, 0.2 + up * s - 6.2 * s * s, from.z + Math.sin(a) * v * s * 0.8);
        c.m.rotation.set(spin * s, a, spin * 0.7 * s);
      }, () => scene.remove(c.m));
    }
    shake(0.07);
  }

  /** Screen places for labels. */
  function where(id, hand = 0) {
    if (!last || !L) return null;
    if (id === "mid") return project(0, 0, L.dealer.z + 1.05 * L.dealer.s);
    if (id === "dealer") { const n = Math.max(1, last.view.dealer.length); return project(L.dealer.x + (n - 1) / 2 * dealerStep(n) + 0.4 * L.dealer.s, 0, L.dealer.z); }
    const seat = placeOf(last.view, last.you).get(id);
    if (!seat) return null;
    const p = last.view.players.find((x) => x.id === id), hands = Math.max(1, p.hands.length), n = p.hands[hand]?.cards.length || 1;
    const right = spot(seat, n, n - 1, hand, hands), left = spot(seat, n, 0, hand, hands);
    const edge = seat.x < 0 ? project(left.x - 0.4 * seat.s, 0, seat.z) : project(right.x + 0.4 * seat.s, 0, seat.z);
    return { side: Math.sign(seat.x), edge, tag: project(seat.x, 0, seat.z + H / 2 * seat.s), total: project((left.x + right.x) / 2, 0, Math.min(left.z, right.z) - H / 2 * seat.s), bet: project(seat.bet.x, 0, seat.bet.z + 0.4 * (id === last.you ? 1.12 : L.tall ? 0.72 : 0.9)) };
  }

  return { sync, resize, where, burst, shake, landed: (k) => landed.has(k), get results() { return results; }, get tall() { return !!L?.tall; }, idle: () => !jobs.size, stats: () => renderer.info.render };
}
