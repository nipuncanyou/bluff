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

  const faces = new Map();
  function face(id) {
    const r = id.slice(0, -2), s = id.at(-2), key = r + s;
    if (faces.has(key)) return faces.get(key);
    const paint = (court) => (c, w, h) => {
      cut(c, w, h);
      c.fillStyle = "#FBFAF6"; c.fillRect(0, 0, w, h);
      if (court) c.drawImage(court, w * 0.245, h * 0.1, w * 0.51, h * 0.8);
      c.fillStyle = s === "H" || s === "D" ? RED : INK;
      if (PIPS[r]) for (const [x, y] of PIPS[r]) pip(c, s, w * (0.37 + 0.26 * x / 100), h * (0.17 + 0.66 * y / 100), w * (r === "A" ? 0.52 : 0.185), y > 50);
      for (const turn of [0, 1]) {
        c.save();
        if (turn) { c.translate(w, h); c.rotate(Math.PI); }
        c.font = font(w * (r === "10" ? 0.25 : 0.29)); c.textAlign = "center"; c.textBaseline = "alphabetic";
        c.fillText(r, w * 0.145, h * 0.175, w * 0.25);
        pip(c, s, w * 0.145, h * 0.25, w * 0.17);
        c.restore();
      }
    };
    const t = sheet(256, 357, paint(null));
    faces.set(key, t);
    if (!PIPS[r]) load(`/cards/${key}.svg`).then((img) => { if (!img) return; const c = t.image.getContext("2d"); paint(img)(c, 256, 357); t.needsUpdate = true; poke(); });
    return t;
  }
  const backArt = await load("/cards/back.svg");
  const back = sheet(256, 357, (c, w, h) => { cut(c, w, h); c.fillStyle = "#FBFAF6"; c.fillRect(0, 0, w, h); c.fillStyle = "#A81218"; c.fillRect(14, 14, w - 28, h - 28); if (backArt) c.drawImage(backArt, 14, 14, w - 28, h - 28); });

  // ---- cards: two sheets that can bend ----
  const flat = new T.PlaneGeometry(W, H, 12, 1).rotateX(-Math.PI / 2);
  const under = new T.PlaneGeometry(W, H, 12, 1).rotateX(Math.PI / 2).translate(0, -0.004, 0);
  function paper(texture) {
    const m = new T.MeshPhysicalMaterial({ map: texture, roughness: 0.62, bumpMap: linen, bumpScale: 0.25, clearcoat: 0.14, clearcoatRoughness: 0.4, specularIntensity: 0.35, alphaTest: 0.5, alphaToCoverage: true });
    const bend = { value: 0 };
    m.onBeforeCompile = (s) => {
      s.uniforms.bend = bend;
      s.vertexShader = "uniform float bend;\n" + s.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed.y += bend * position.x * position.x;");
    };
    m.customProgramCacheKey = () => "paper";
    m.userData.bend = bend;
    return m;
  }
  function makeCard(id) {
    const g = new T.Group();
    const top = new T.Mesh(flat, paper(id ? face(id) : back)), low = new T.Mesh(under, paper(back));
    top.castShadow = low.castShadow = top.receiveShadow = low.receiveShadow = true;
    g.add(top, low);
    g.rotation.order = "YXZ";
    scene.add(g);
    return { g, id, top, bend(v) { top.material.userData.bend.value = low.material.userData.bend.value = v; }, pos: { x: 0, y: 0, z: 0, turn: 0, flip: Math.PI, s: 1 }, stop: null };
  }
  function put(c, p) {
    c.pos = p;
    c.g.position.set(p.x, p.y, p.z);
    c.g.rotation.set(0, p.turn, p.flip);
    c.g.scale.setScalar(p.s);
  }
  function drop(c) { c.stop?.(); scene.remove(c.g); c.top.material.dispose(); c.g.children[1].material.dispose(); }
  function moveCard(c, to, { ms = 480, wait = 0, lift = 0.7, curl = 0.5, spin = 0, ease = out, done } = {}) {
    c.stop?.();
    let from = null;
    const target = { turn: 0, flip: 0, s: 1, ...to };
    c.to = target;
    c.stop = job(ms, wait, (t) => {
      from ??= { ...c.pos };
      const u = ease(t), arc = Math.sin(Math.PI * t);
      put(c, {
        x: mix(from.x, target.x, u), z: mix(from.z, target.z, u), y: mix(from.y, target.y, u) + arc * lift,
        turn: mix(from.turn + spin, target.turn, u), flip: mix(from.flip, target.flip, both(Math.min(1, Math.max(0, (t - 0.18) / 0.7)))), s: mix(from.s, target.s, u),
      });
      c.bend(arc * curl);
    }, () => { c.stop = null; put(c, target); c.bend(0); done?.(); });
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
  let felt = null;
  function paintFelt(L) {
    felt?.material.map.dispose();
    const S = 2048, U = 15, WIDE = 45, k = S / U;
    const map = sheet(S, S, (c) => {
      c.fillStyle = FELT; c.fillRect(0, 0, S, S);
      c.translate(S / 2, S / 2); c.scale(k, k);
      c.fillStyle = PRINT; pip(c, "S", 0, L.print.z, L.print.size);
      c.fillStyle = "rgba(255,255,255,.8)";
      const arc = (text, radius, size) => {
        c.font = font(100, 800);
        const s = size / 100, wide = [...text].map((x) => (c.measureText(x).width + 9) * s), full = wide.reduce((a, b) => a + b, 0);
        let a = full / 2 / radius;
        [...text].forEach((x, i) => {
          a -= wide[i] / 2 / radius;
          c.save(); c.translate(0, L.arc.z); c.rotate(a); c.translate(0, radius); c.scale(s, s); c.textAlign = "center"; c.fillText(x, 0, 0); c.restore();
          a -= wide[i] / 2 / radius;
        });
      };
      arc("BLACKJACK PAYS 3 TO 2", L.arc.r, L.arc.size);
      arc("DEALER STANDS ON 17", L.arc.r + L.arc.size * 1.05, L.arc.size * 0.52);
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
  const shoe = new T.Group();
  { const a = solid(0.92, 0.62, 1.25, "#3A3532", 0.3); a.position.y = 0.31; const b = solid(0.92, 0.2, 0.5, "#3A3532", 0.3); b.position.set(0, 0.1, 0.8); const c = new T.Mesh(flat, new T.MeshStandardMaterial({ map: back, roughness: 0.5, alphaTest: 0.5 })); c.position.set(0, 0.22, 0.72); c.rotation.x = 0.28; shoe.add(a, b, c); }
  const pileMat = [0, 0, 1, 1, 0, 0].map((x) => new T.MeshStandardMaterial(x ? { map: back, roughness: 0.5 } : { color: "#E8E9E7", roughness: 0.7 }));
  const pile = new T.Mesh(new T.BoxGeometry(W, 1, H), pileMat);
  pile.castShadow = pile.receiveShadow = true;
  let used = 0;
  const setPile = (n) => { used = n; pile.visible = n > 0; const h = Math.max(0.01, n * 0.006); pile.scale.y = h; pile.position.y = h / 2; };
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
      arc: tall ? { z: -5.2, r: 4.05, size: 0.2 } : { z: -7.2, r: 6.6, size: 0.3 }, print: tall ? { z: 0.35, size: 3.4 } : { z: 0.3, size: 5 },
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
      shoe.position.set(L.shoe.x, 0, L.shoe.z); shoe.rotation.y = -0.5; shoe.scale.setScalar(L.tall ? 0.8 : 1);
      pile.position.x = L.used.x; pile.position.z = L.used.z; pile.rotation.y = 0.35;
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
  const stacks = new Map(); // "bet:id:hand" / "win:id:hand" -> {list, at, s}
  const rings = new Map();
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
  function spot(seat, n, i, h, hands) {
    const gap = hands > 1 ? (seat === L.me ? (L.tall ? 1.1 : 1.2) : 0.62) : 0;
    const step = (hands > 1 ? Math.min(0.2, 0.42 / Math.max(1, n - 1)) : Math.min(0.32, 1.3 / Math.max(1, n - 1))) * seat.s;
    return { x: seat.x + (h - (hands - 1) / 2) * gap * seat.s + (i - (n - 1) / 2) * step, y: 0.004 + i * THIN * 1.4, z: seat.z - (hands > 1 ? i * 0.1 * seat.s : 0), s: seat.s, turn: 0, flip: 0 };
  }
  const dealerStep = (n) => Math.min(0.72, (L.tall ? 1.3 : 2.6) / Math.max(1, n - 1)) * L.dealer.s;
  const same = (a, b) => a && Math.abs(a.x - b.x) + Math.abs(a.z - b.z) + Math.abs(a.s - b.s) + Math.abs(a.flip - b.flip) < 0.001;
  const land = (key) => { landed.add(key); sound("card"); onChange(); };

  // ---- piles of chips on the cloth ----
  const COL = 10, LAG = 13; // chips in one column; how much later each higher chip starts to move, in ms
  const T_CUT = 500, T_RAKE = 650, T_HOME = 4150; // inside the pay time: the cards are swept just before T_HOME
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

  function setStack(key, amount, at, from, s, { wait = 0, chips, ms = 700, ease = rest, via = null, fade = 0, hiss = 0.6 } = {}) {
    let st = stacks.get(key);
    const sum = st ? st.list.reduce((n, c) => n + c.v, 0) : 0, loud = !instant;
    if (st && sum > amount) { clearStack(key, from, 0, { fade: -Math.abs(fade) }); st = null; }
    if (!st) stacks.set(key, st = { list: [], at, s });
    const add = (chips && !sum ? chips : chipsFor(amount - (st.list.length ? sum : 0))).slice(0, COL * 3 - st.list.length);
    if (st.at !== at || st.s !== s) { st.at = at; st.s = s; st.list.forEach((c, i) => { c.s = s; c.m.scale.setScalar(s); c.shade?.scale.setScalar(CHIP_R * 3.1 * s); slideChip(c, stackAt(at, i, s), { ms: 420 }); }); }
    if (sum === amount) return;
    const pile = !st.list.length && add.length > 1;
    if (pile && loud) soon(wait, () => sound("slide", hiss));
    add.forEach((v, k) => {
      const i = st.list.length, c = makeChip(v, s, i % COL === 0), to = stackAt(at, i, s);
      st.list.push(c);
      if (pile || !i) {
        // A pile is pushed in as it stands; the higher chips drag a little behind.
        const p = stackAt(from, i, s);
        c.m.position.set(p.x, p.y, p.z); c.m.rotation.y = to.r + wobble(i, 9) * 20;
        slideChip(c, to, { ms, wait: wait + (i % COL) * LAG, ease, via, fade, done: loud && k === add.length - 1 ? () => sound(pile ? "stack" : "clay") : null });
      } else {
        // One more chip is carried low and set down on top.
        c.m.position.set(from.x + wobble(i, 5) * 8, CHIP_H * s, from.z); c.m.rotation.y = to.r - 0.5;
        slideChip(c, to, { ms: 400, wait: wait + k * 80, carry: 0.11 * s, fade, done: loud ? () => sound("clay") : null });
      }
    });
  }
  /** The whole pile slides away as it stands, then is taken off the table. */
  function clearStack(key, to, wait, { ms = 760, ease = shove, via = null, fade = 0 } = {}) {
    const st = stacks.get(key);
    if (!st) return;
    stacks.delete(key);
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
        const j = have.length, c = makeChip(v, s), wait = (paying ? T_RAKE + 1050 : 0) + n * 45, py = y(j);
        have.push(c);
        c.m.position.set(x + wobble(j, i + 1), py + 0.12, z + wobble(j, i + 7)); c.m.rotation.y = turnOf(j + i * 5);
        c.stop = job(150, wait, (t) => { c.m.visible = true; c.m.position.y = py + 0.12 * (1 - t * t); }, () => { c.stop = null; if (loud && !(n % 3)) sound("clay"); });
      });
    });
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
    const want = [];
    view.players.forEach((p, a) => p.hands.forEach((h, k) => h.cards.forEach((id, i) => want.push({ key: id, id, order: i * 10 + a, to: spot(seats.get(p.id), h.cards.length, i, k, p.hands.length) }))));
    view.dealer.forEach((id, i) => want.push({ key: id ?? "hole", id, order: i * 10 + 9, to: { ...spot(L.dealer, view.dealer.length, i, 0, 1), flip: id ? 0 : Math.PI, x: L.dealer.x + (i - (view.dealer.length - 1) / 2) * dealerStep(view.dealer.length) } }));
    want.sort((a, b) => a.order - b.order);

    // The hole card is the same piece of paper before and after it is turned.
    const hole = cards.get("hole"), shown = view.dealer[1];
    if (hole && shown && lastRound === view.round) {
      cards.delete("hole");
      cards.set(shown, hole);
      hole.id = shown;
      hole.top.material.map = face(shown);
      const to = want.find((x) => x.key === shown).to;
      moveCard(hole, to, { ms: 1000, wait: 350, lift: 1.05, curl: 1.1, ease: both, done: () => { landed.add(shown); sound("flip"); onChange(); } });
      soon(350, () => sound("swish"));
    }

    const keys = new Set(want.map((x) => x.key));
    const gone = [...cards].filter(([k]) => !keys.has(k) || (k === "hole" && lastRound !== view.round));
    sweep(gone, 0);

    let n = 0;
    const fresh = phase === "deal";
    for (const { key, id, to } of want) {
      const c = cards.get(key);
      if (c) { if (!same(c.to, to)) moveCard(c, to, { ms: 300, lift: 0.15, curl: 0 }); continue; }
      const made = makeCard(id);
      cards.set(key, made);
      put(made, { x: L.shoe.x, y: 0.24, z: L.shoe.z + 0.7, turn: -0.5, flip: Math.PI, s: to.s });
      made.g.visible = false;
      const wait = fresh ? n++ * 230 : n++ * 260;
      soon(wait, () => { made.g.visible = true; sound("deal"); });
      moveCard(made, to, { wait, ms: 540, lift: id ? 0.42 : 0.1, curl: id ? 0.55 : 0.12, spin: 0.35, ease: slide, done: () => land(key) });
    }

    // Bets, and what they win.
    const live = new Set();
    for (const p of view.players) {
      const seat = seats.get(p.id), mine = p.id === you, s = mine ? 1.12 : L.tall ? 0.72 : 0.9;
      if (!seat) continue; // a player who deals has a bank, not a bet
      const hands = p.hands.length ? p.hands : [{ bet: mine && !p.bet ? draft.reduce((a, b) => a + b, 0) : p.bet, chips: mine ? draft : null }];
      hands.forEach((h, k) => {
        const key = `bet:${p.id}:${k}`;
        const at = seat.bets?.[hands.length]?.[k] ?? ((seat.bets ??= {})[hands.length] ??= hands.map((_, i) => ({ x: seat.bet.x + (i - (hands.length - 1) / 2) * 0.56 * seat.s, z: seat.bet.z })))[k];
        live.add(key);
        if (phase === "pay" && was !== "pay") return payOut(p.id, k, h, at, seat, s, first, hands.length);
        if (phase === "pay") return;
        if (h.bet) setStack(key, h.bet, at, edge(seat, at, s), s, { chips: h.chips?.length ? h.chips : null, fade: mine ? 0 : 1 });
        else if (stacks.has(key)) clearStack(key, edge(seat, at, s), 0, { fade: mine ? 0 : -1 });
      });
    }
    if (phase !== "pay") for (const key of [...stacks.keys()]) if (!live.has(key)) clearStack(key, bankDoor(1), 0, { fade: -1 });
    setBank(view, phase === "pay" && was !== "pay" && !first);
    if (phase === "pay" && was !== "pay") {
      soon(first ? 0 : 250, () => { results = true; onChange(); });
      soon(3900, () => { if (phase === "pay") { sweep([...cards], 0); } });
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
    if (view.shuffled && phase === "bet") setPile(0);
    if (first) instant = false;
    poke();
  }

  function sweep(list, wait) {
    list.forEach(([key, c], i) => {
      cards.delete(key);
      landed.delete(key);
      moveCard(c, { x: L.used.x, y: 0.02 + (used + i) * 0.006, z: L.used.z, turn: 0.35, flip: Math.PI, s: 1 }, { ms: 520, wait: wait + i * 45, lift: 0.5, curl: 0.5, ease: both, done: () => { drop(c); setPile(Math.min(120, used + 1)); } });
    });
    if (list.length) { sound("swish"); onChange(); }
  }

  function payOut(id, k, h, at, seat, s, first, hands = 1) {
    const key = `bet:${id}:${k}`, round = last.view.round, loud = !instant;
    if (first) return;
    const away = edge(seat, at, s), fade = seat === L.me ? 0 : -1;
    if (!stacks.has(key)) setStack(key, h.bet, at, away, s, { fade: -fade });
    const side = at.x < -0.4 ? -1 : 1, door = bankDoor(side), late = k * 140, profit = h.paid - h.bet;
    if (!h.paid) {
      // Lost: the bet is raked along the cloth to the bank.
      if (loud) soon(T_RAKE + late, () => sound("slide", 0.9));
      return clearStack(key, door, T_RAKE + late, { ms: 1250, via: bankVia(side, at), fade: -1 });
    }
    const keys = [key];
    if (profit > 0) {
      // Paid beside the bet, on the open side; behind it when the hand was split.
      const hx = away.x - at.x, hz = away.z - at.z, hl = Math.hypot(hx, hz), d = { x: hx / hl, z: hz / hl }, n = { x: d.z, z: -d.x };
      if (Math.abs(n.z) > 0.3 ? n.z > 0 : n.x > 0 === at.x > 0.5) { n.x = -n.x; n.z = -n.z; }
      const gap = (stacks.get(key).list.length > COL || profit > h.bet * 1.5 || chipsFor(profit).length > COL ? 1.1 : 0.62) * s; // big piles need more room
      const F = hands > 1 ? { x: at.x - d.x * gap, z: at.z - d.z * gap } : { x: at.x + n.x * gap, z: at.z + n.z * gap };
      if (h.result === "blackjack") keys.push(...pushLot(`win:${id}:${k}`, profit, { x: F.x - d.x * 0.22 * s, z: F.z - d.z * 0.22 * s }, d, n, door, side, s, T_CUT + late));
      else {
        // The dealer cuts the amount from the tray and sets it down.
        setStack(`win:${id}:${k}`, profit, F, door, s, { wait: T_CUT + late, ms: 1050, ease: shove, via: bankVia(side, F), fade: 1, hiss: 0.9 });
        keys.push(`win:${id}:${k}`);
      }
    }
    // Then the whole lot is drawn in by the player: a push just goes back.
    soon(T_HOME + late / 2, () => {
      if (phase !== "pay" || last.view.round !== round) return;
      if (loud) sound("slide", 0.8);
      for (const q of keys) { const st = stacks.get(q); if (st) clearStack(q, { x: st.at.x + away.x - at.x, z: st.at.z + away.z - at.z }, 0, { ms: 850, fade }); }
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
        slideChip(c, to, { ms: 1550, wait: wait + (g ? 190 : 0) + i * LAG * 1.6, ease: shove, via, fade: 1, done: top ? () => { if (g) { if (loud) sound("stack"); } else spill(st, dir, loud); } : null });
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
      c.stop = job(420 + e * 70, (n - e) * 40, (t) => {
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
    if (!L || kind !== "blackjack" || calm.matches || document.hidden) return;
    const round = last?.view.round;
    focus(0.06, L.me.bet.x * 0.4, L.me.bet.z * 0.45, 1700);
    soon(3500, () => { if (phase === "pay" && last.view.round === round) focus(0, 0, 0, 1300); });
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

  return { sync, resize, where, win, burst: () => win("blackjack"), shake, landed: (k) => landed.has(k), get results() { return results; }, get tall() { return !!L?.tall; }, idle: () => !jobs.size, stats: () => renderer.info.render };
}
