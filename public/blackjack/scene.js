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
    const all = view.players, i = all.findIndex((p) => p.id === you), map = new Map();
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
