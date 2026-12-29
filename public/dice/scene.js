// The Liar's Dice table in 3D: leather cups, dice, dark grey cloth. Nothing here decides the game.
//
// Where a cup or a die is follows from three things only: what the server said, when it said it, and the time now. So a
// page that was asleep, reloaded or late shows the right picture at once, and every die lies on the value it was given.
// When something new begins, everything leaves from where it was seen last.
//
//   sync(view, you)      what the server says        place(w, h, L)  the screen and the places from layout.js
//   knock(id)            a cup is rapped on the table: somebody bid
import * as T from "../blackjack/three.js";
import { TIMES } from "./rules.js";

const CLOTH = "#3B3C45", LINE = "#52535E", RED = "#C4161C";
const mix = (a, b, t) => a + (b - a) * t, clamp = (t) => Math.min(1, Math.max(0, t));
const soft = (t) => t * t * (3 - 2 * t), out = (t) => 1 - (1 - t) ** 2.4, part = (t, from, to) => clamp((t - from) / (to - from));
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const TALLNESS = 1.42; // a cup's height, in halves of its width
/** What the dice of one cup do in time, in ms from the start of the roll. */
const ROLL = { down: 620, up: 760, shakeEnd: 1720, slam: TIMES.slam, open: 2450, out: 3250 };
/** How n dice lie under a cup, in dice. */
const PACKS = [[], [[0, 0]], [[-0.5, 0], [0.5, 0]], [[-0.5, -0.5], [0.5, -0.5], [0, 0.5]], [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]], [[-1, -0.5], [0, -0.5], [1, -0.5], [-0.5, 0.5], [0.5, 0.5]]];
const noise = (id, i) => { let h = 7; for (const c of id) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.sin(h + i * 12.9) * 0.5; };

export async function createScene(canvas, { now = Date.now } = {}) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.toneMapping = T.NeutralToneMapping;
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(30, 1, 0.5, 120);
  scene.background = new T.Color("#0B0908");
  scene.add(new T.AmbientLight("#F2F0EC", 0.55));
  const lamp = new T.SpotLight("#FFF3E0", 330, 0, 0.7, 0.8, 1.7);
  lamp.castShadow = true;
  const sharp = Math.min(innerWidth, innerHeight) < 600 ? 1024 : 2048;
  lamp.shadow.mapSize.set(sharp, sharp);
  lamp.shadow.camera.near = 2; lamp.shadow.camera.far = 24; lamp.shadow.bias = -0.0006; lamp.shadow.normalBias = 0.012; lamp.shadow.radius = 4;
  scene.add(lamp, lamp.target);
  { // A dark room with lamps over the table: seen only as reflections.
    const room = new T.Scene(), box = new T.BoxGeometry(1, 0.1, 1);
    const light = (w, d, x, y, z, k) => { const m = new T.Mesh(box, new T.MeshBasicMaterial({ color: new T.Color("#FFF1DC").multiplyScalar(k) })); m.scale.set(w, 1, d); m.position.set(x, y, z); room.add(m); };
    room.background = new T.Color("#0C0C0C");
    light(6, 1.6, 0, 6, 4, 14); light(1.2, 5, -7, 5, 2, 7); light(1.2, 5, 7, 5, 2, 7);
    const maker = new T.PMREMGenerator(renderer);
    scene.environment = maker.fromScene(room, 0.03).texture; scene.environmentIntensity = 0.55;
    maker.dispose();
  }

  // ---- materials ----
  const Geometry = Object.getPrototypeOf(T.PlaneGeometry);
  const sheet = (w, h, draw, colour = true) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h);
    const t = new T.CanvasTexture(c); if (colour) t.colorSpace = T.SRGBColorSpace; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); t.wrapS = t.wrapT = T.RepeatWrapping; return t;
  };
  const dots = (c, w, h, n, far, ink) => { for (let i = 0; i < n; i++) { c.fillStyle = ink(i); c.beginPath(); c.arc(Math.random() * w, Math.random() * h, 0.6 + Math.random() * far, 0, 7); c.fill(); } };
  const weave = sheet(256, 256, (c, w) => { c.fillStyle = "#808080"; c.fillRect(0, 0, w, w); for (let i = 0; i < 5200; i++) { const v = Math.random() * 255 | 0, x = Math.random() * w, y = Math.random() * w, a = Math.random() * 6.3; c.strokeStyle = `rgba(${v},${v},${v},.5)`; c.lineWidth = 1.4; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * 9, y + Math.sin(a) * 9); c.stroke(); } }, false);
  weave.repeat.set(22, 22);
  const stitch = (c, w, y, ink) => { c.strokeStyle = ink; c.lineWidth = 4; c.lineCap = "round"; for (let x = 8; x < w; x += 32) { c.beginPath(); c.moveTo(x, y); c.lineTo(x + 17, y); c.stroke(); } };
  const hideOf = (base, seams) => sheet(1024, 256, (c, w, h) => {
    c.fillStyle = base; c.fillRect(0, 0, w, h); dots(c, w, h, 2600, 8, (i) => (i % 2 ? "rgba(255,220,190,.03)" : "rgba(0,0,0,.06)"));
    for (const y of seams) { c.fillStyle = "rgba(0,0,0,.45)"; c.fillRect(0, y - 11, w, 3); stitch(c, w, y, "#D9BC93"); }
  });
  const creaseOf = (seams) => sheet(1024, 256, (c, w, h) => { c.fillStyle = "#909090"; c.fillRect(0, 0, w, h); dots(c, w, h, 9000, 2.4, () => `rgba(0,0,0,${0.05 + Math.random() * 0.13})`); for (const y of seams) { c.fillStyle = "rgba(0,0,0,.8)"; c.fillRect(0, y - 13, w, 6); stitch(c, w, y, "#C8C8C8"); } }, false);
  const hide = hideOf("#5E3019", [206, 40]), crease = creaseOf([206, 40]);
  const leather = new T.MeshPhysicalMaterial({ map: hide, bumpMap: crease, bumpScale: 0.8, roughness: 0.5, clearcoat: 0.18, clearcoatRoughness: 0.45, envMapIntensity: 0.8 });
  const lining = new T.MeshStandardMaterial({ color: "#7E1216", roughness: 1, bumpMap: weave, bumpScale: 1, side: 2 });
  const railMap = hideOf("#2B2321", [40, 200]), railBump = creaseOf([40, 200]);
  const railSkin = new T.MeshPhysicalMaterial({ map: railMap, bumpMap: railBump, bumpScale: 1.5, roughness: 0.5, clearcoat: 0.12, clearcoatRoughness: 0.5, envMapIntensity: 0.6, side: 2 });
  const wood = sheet(512, 128, (c, w, h) => { c.fillStyle = "#6E3D20"; c.fillRect(0, 0, w, h); for (let i = 0; i < 260; i++) { const y = Math.random() * h; c.strokeStyle = i % 3 ? `rgba(20,8,2,${0.08 + Math.random() * 0.2})` : "rgba(196,128,72,.12)"; c.lineWidth = 0.6 + Math.random() * 2; c.beginPath(); c.moveTo(0, y); c.bezierCurveTo(w * 0.3, y + 6, w * 0.7, y - 6, w, y); c.stroke(); } });
  const trim = new T.MeshPhysicalMaterial({ map: wood, roughness: 0.38, clearcoat: 0.6, clearcoatRoughness: 0.2, envMapIntensity: 0.9, side: 2 });
  const felt = new T.MeshPhysicalMaterial({ roughness: 1, bumpMap: weave, bumpScale: 1.6, sheen: 0.4, sheenRoughness: 0.6, sheenColor: new T.Color("#77787F") });

  // ---- shapes ----
  const shape = (pos, nor, uv, idx) => { const g = new Geometry(); for (const [k, list, n] of [["position", pos, 3], ["normal", nor, 3], ["uv", uv, 2]]) g.setAttribute(k, new T.BufferAttribute(new Float32Array(list), n)); g.setIndex(idx); return g; };
  /** A cut turned round the middle, as on a lathe. cut: [out, up]; the outside is on the left of the way it is walked. */
  function lathe(cut, turns) {
    const N = 56, pos = [], nor = [], uv = [], idx = [], m = cut.length; let far = 0;
    const run = cut.map((p, k) => (far += k ? Math.hypot(p[0] - cut[k - 1][0], p[1] - cut[k - 1][1]) : 0));
    for (let i = 0; i <= N; i++) {
      const a = i / N * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      cut.forEach(([r, y], k) => {
        const p = cut[Math.max(0, k - 1)], q = cut[Math.min(m - 1, k + 1)], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, no = (q[1] - p[1]) / l, nu = -(q[0] - p[0]) / l;
        pos.push(r * c, y, r * s); nor.push(no * c, nu, no * s); uv.push(i / N * turns, run[k] / far);
        if (i && k) { const j = (i - 1) * m + k - 1; idx.push(j, j + 1, j + m, j + 1, j + m + 1, j + m); }
      });
    }
    return shape(pos, nor, uv, idx);
  }
  const H = TALLNESS;
  const outer = lathe([[0.95, 0], [1, 0.012], [1.03, 0.05], [1.035, 0.13], [1.0, 0.18], [0.972, 0.2], [0.95, 0.42], [0.918, 0.74], [0.885, H - 0.26], [0.87, H - 0.13], [0.835, H - 0.05], [0.77, H - 0.008], [0.7, H], [0.35, H + 0.004], [0, H + 0.004]], 2);
  const inner = lathe([[0, H - 0.1], [0.7, H - 0.1], [0.79, H - 0.17], [0.93, 0.05], [0.95, 0]], 6);
  leather.side = 2;
  /** A die: a cube with rounded edges. Its six pictures lie side by side in one strip. */
  const SIDES = [[1, [0, 1, 0], [1, 0, 0]], [6, [0, -1, 0], [1, 0, 0]], [2, [0, 0, 1], [1, 0, 0]], [5, [0, 0, -1], [1, 0, 0]], [3, [1, 0, 0], [0, 0, 1]], [4, [-1, 0, 0], [0, 0, 1]]]; // value, way out, way along
  const cube = (() => {
    const pos = [], nor = [], uv = [], idx = [], N = 8, r = 0.105;
    for (const [v, n, a] of SIDES) {
      const b = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]], base = pos.length / 3;
      for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
        // More points near the edges, where the rounding is.
        const f = (k) => { const x = k / N * 2 - 1; return Math.sign(x) * (1 - (1 - Math.abs(x)) ** 1.7) / 2; }, u = f(i), w = f(j), p = [0, 1, 2].map((k) => n[k] / 2 + a[k] * u + b[k] * w);
        const q = p.map((x) => Math.max(r - 0.5, Math.min(0.5 - r, x))), d = p.map((x, k) => x - q[k]), l = Math.hypot(...d);
        for (let k = 0; k < 3; k++) { pos.push(q[k] + d[k] / l * r); nor.push(d[k] / l); }
        uv.push((v - 1 + 0.5 + u) / 6, 0.5 + w);
        if (i && j) { const o = base + (i - 1) * (N + 1) + j - 1; idx.push(o, o + N + 1, o + 1, o + 1, o + N + 1, o + N + 2); }
      }
    }
    return shape(pos, nor, uv, idx);
  })();
  const SPOTS = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, 1], [-1, 1], [1, -1]], 5: [[-1, -1], [1, 1], [-1, 1], [1, -1], [0, 0]], 6: [[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 0], [1, 1]] };
  const PX = 160, pips = (ground, ink, size) => (c, w, h) => { c.fillStyle = ground; c.fillRect(0, 0, w, h); for (let v = 1; v <= 6; v++) for (const [x, y] of SPOTS[v]) { c.fillStyle = ink(v); c.beginPath(); c.arc((v - 0.5 + x * 0.255) * PX, h / 2 + y * 0.255 * PX, PX * (v === 1 ? 0.17 : 0.108) * size, 0, 7); c.fill(); } };
  const dieSkin = new T.MeshPhysicalMaterial({ map: sheet(PX * 6, PX, pips("#FFFFFF", (v) => (v === 1 ? RED : "#15120F"), 1)), bumpMap: sheet(PX * 6, PX, pips("#FFFFFF", () => "#202020", 1.06), false), bumpScale: 1.4, roughness: 0.62, specularIntensity: 0.35, clearcoat: 0, envMapIntensity: 0.4 });
  const MOST = 48, dice = new T.InstancedMesh(cube, dieSkin, MOST), tiles = new T.InstancedMesh(new T.BoxGeometry(1, 0.03, 1), new T.MeshStandardMaterial({ color: RED, roughness: 0.9 }), MOST);
  for (const m of [dice, tiles]) { m.frustumCulled = false; m.receiveShadow = true; m.count = 0; scene.add(m); }
  dice.castShadow = true;
  const white = new T.Color("#FFFFFF"), tint = new T.Color();
  for (let i = 0; i < MOST; i++) dice.setColorAt(i, white);

  const floor = new T.Mesh(new T.PlaneGeometry(90, 90).rotateX(-Math.PI / 2), new T.MeshStandardMaterial({ color: "#17110E", roughness: 0.95 }));
  floor.position.y = -3.4; floor.receiveShadow = true; scene.add(floor);

  // ---- the table ----
  const furniture = new T.Group(); scene.add(furniture);
  function outline(a, b, n, count = 200) {
    const ring = [];
    for (let i = 0; i <= count; i++) {
      const t = i / count * Math.PI * 2, c = Math.cos(t), s = Math.sin(t), x = Math.sign(c) * a * Math.abs(c) ** (2 / n), z = Math.sign(s) * b * Math.abs(s) ** (2 / n);
      const nx = Math.sign(x) * (Math.abs(x) / a) ** (n - 1) / a, nz = Math.sign(z) * (Math.abs(z) / b) ** (n - 1) / b, l = Math.hypot(nx, nz) || 1;
      ring.push([x, z, nx / l, nz / l]);
    }
    return ring;
  }
  /** A cut, as [out, up], drawn round the table's edge. */
  function sweep(ring, cut, skin, rep) {
    const pos = [], nor = [], uv = [], idx = [], m = cut.length; let run = 0, wide = 0;
    const across = cut.map((p, k) => (wide += k ? Math.hypot(p[0] - cut[k - 1][0], p[1] - cut[k - 1][1]) : 0));
    ring.forEach(([x, z, nx, nz], i) => {
      if (i) run += Math.hypot(x - ring[i - 1][0], z - ring[i - 1][1]);
      cut.forEach(([o, y], k) => {
        const p = cut[Math.max(0, k - 1)], q = cut[Math.min(m - 1, k + 1)], l = Math.hypot(q[0] - p[0], q[1] - p[1]), up = (q[0] - p[0]) / l, no = -(q[1] - p[1]) / l;
        pos.push(x + nx * o, y, z + nz * o); nor.push(nx * no, up, nz * no); uv.push(run / rep, across[k] / wide);
        if (i && k) { const j = (i - 1) * m + k - 1; idx.push(j, j + 1, j + m, j + 1, j + m + 1, j + m); }
      });
    });
    const mesh = new T.Mesh(shape(pos, nor, uv, idx), skin);
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  }
  let built = "", box = null;
  function build(A, B, zc, n) {
    const key = [A, B, zc, n].map((v) => v.toFixed(2)).join();
    if (key === built) return;
    built = key;
    for (const m of [...furniture.children]) { furniture.remove(m); m.geometry.dispose(); }
    felt.map?.dispose();
    const ring = outline(A, B, n), U = Math.max(A, B) * 2 + 0.2, S = 1024, k = S / U;
    felt.map = sheet(S, S, (c) => {
      c.fillStyle = CLOTH; c.fillRect(0, 0, S, S);
      c.save(); c.translate(S / 2, S / 2); c.scale(k, k); c.strokeStyle = LINE; c.lineWidth = 0.035; c.beginPath(); outline(A - 0.22, B - 0.22, n).forEach(([x, z], i) => (i ? c.lineTo(x, z) : c.moveTo(x, z))); c.stroke(); c.restore();
      for (let i = 0; i < 26000; i++) { c.fillStyle = i % 2 ? "rgba(255,255,255,.03)" : "rgba(0,0,0,.07)"; c.fillRect(Math.random() * S, Math.random() * S, i % 3 ? 3 : 1, i % 3 ? 1 : 3); }
    });
    felt.needsUpdate = true;
    const pos = [0, 0, 0], uv = [0.5, 0.5], nor = [0, 1, 0], idx = [];
    ring.forEach(([x, z], i) => { pos.push(x * 1.01, 0, z * 1.01); nor.push(0, 1, 0); uv.push(x * 1.01 / U + 0.5, 0.5 - z * 1.01 / U); if (i) idx.push(0, i + 1, i); });
    const cloth = new T.Mesh(shape(pos, nor, uv, idx), felt), pad = [], R = 0.3;
    cloth.receiveShadow = true;
    for (let i = 0; i <= 14; i++) { const a = Math.PI - i / 14 * Math.PI * 1.12; pad.push([0.1 + R + Math.cos(a) * R, 0.03 + Math.sin(a) * 0.17 * (Math.sin(a) < 0 ? 1.4 : 1)]); }
    furniture.add(cloth, sweep(ring, [[-0.03, -0.02], [-0.015, 0.03], [0.02, 0.05], [0.09, 0.05], [0.13, 0.02]], trim, 2.4), sweep(ring, pad, railSkin, 1.3), sweep(ring, [[0.64, -0.02], [0.66, -0.1], [0.6, -0.5], [0.3, -0.62]], trim, 2.4));
    furniture.position.z = zc;
    const reach = Math.max(A, B) + 1;
    lamp.position.set(-A * 0.35, 12, zc - 1.2); lamp.target.position.set(0, 0, zc); lamp.angle = Math.min(1, Math.atan(reach / 12) * 1.25); lamp.shadow.camera.updateProjectionMatrix();
  }

  // ---- the camera and the places ----
  const v3 = new T.Vector3(); let size = { w: 1, h: 1, off: 0 }, seats = new Map();
  const project = (x, z) => { v3.set(x, 0, z).project(camera); return { x: (v3.x + 1) / 2 * size.w, y: (1 - v3.y) / 2 * size.h }; };
  function ground(px, py) { v3.set(px / size.w * 2 - 1, 1 - py / size.h * 2, 0.5).unproject(camera); const o = camera.position, k = -o.y / (v3.y - o.y); return { x: o.x + (v3.x - o.x) * k, z: o.z + (v3.z - o.z) * k }; }
  const view4 = (down = 0) => { camera.setViewOffset(size.w, size.h, size.side, size.off + down, size.w, size.h); camera.updateMatrixWorld(); };
  function place(w, h, L) {
    const { z, tall } = L, W = z.r - z.l, V = z.b - z.t, U = tall ? Math.min(W / 5.6, V / 6.6) : V / 6.2, tilt = tall ? 0.3 : 0.46;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const far = h / U / 2 / Math.tan(camera.fov / 2 * Math.PI / 180), n = Math.hypot(1, tilt);
    camera.position.set(0, far / n, far * tilt / n); camera.lookAt(0, 0, 0);
    size = { w, h, side: w / 2 - (z.l + z.r) / 2, off: h / 2 - (z.t + z.b) / 2 };
    camera.updateProjectionMatrix(); view4();
    const top = ground((z.l + z.r) / 2, z.t + (tall ? 3 : 12)).z, low = ground((z.l + z.r) / 2, z.b + (tall ? 14 : -6)).z, side = Math.abs(ground(L.left + (tall ? 6 : 34), (z.t + z.b) / 2).x);
    box = { A: side, zc: (top + low) / 2, B: (low - top) / 2, n: tall ? 6 : 4.4 };
    build(box.A, box.B, box.zc, box.n);
    seats = new Map();
    for (const s of L.seats.values()) {
      const at = ground(s.x, s.y), unit = project(at.x + 0.5, at.z).x - project(at.x - 0.5, at.z).x, g = { ...s, at, R: s.d / 2 / unit / 1.03, s: s.die / unit, so: s.open / unit };
      if (s.me) { g.row = ground(s.row.x, s.row.y); g.off = ground(s.aside.x, s.aside.y); g.exit = { x: g.row.x, z: box.zc + box.B + 2 }; }
      else g.off = g.exit = s.side ? { x: s.side * (box.A + g.R * 1.3 + 0.9), z: at.z } : { x: at.x, z: s.y < (z.t + z.b) / 2 ? top - g.R * 1.3 - 1.1 : low + g.R * 1.3 + 1.1 };
      seats.set(s.id, g);
    }
    for (const c of cups.values()) c.from = null; // a new screen: straight to the new places
    leftover = [];
    draw(now()); poke();
  }

  // ---- cups ----
  const cups = new Map(); // id -> {m, from, since, pose, knock}
  let view = null, you = null, leftover = [], raf = 0, dead = false;
  function cupFor(id) {
    let c = cups.get(id);
    if (!c) {
      const m = new T.Group(), a = new T.Mesh(outer, leather), b = new T.Mesh(inner, lining);
      a.castShadow = a.receiveShadow = b.receiveShadow = true; m.add(a, b); m.rotation.order = "YXZ"; scene.add(m);
      c = { m, from: null, since: 0, pose: null, knock: -1e9, turn: noise(id, 3) * 2 }; cups.set(id, c);
    }
    return c;
  }
  const hasCup = (p) => (view.phase === "lobby" ? true : view.phase === "over" && !view.reveal ? p.state === "in" : p.state === "in" || view.reveal?.steps.some((s) => s.id === p.id));
  /** Where a cup belongs at this moment. tx and tz lean it over. */
  function cupAt(p, g, i, t) {
    const o = { x: g.at.x, y: 0, z: g.at.z, tx: 0, tz: 0 }, e = t - view.phaseAt, R = g.R, away = (u, high) => { const w = soft(u); o.x = mix(o.x, g.off.x, w); o.z = mix(o.z, g.off.z, w); o.y = Math.sin(Math.PI * Math.min(1, u * 1.04)) * R * high; const lean = Math.sin(Math.PI * u) * 0.5; o.tx = g.me ? -lean * 0.8 : 0; o.tz = -Math.sign(g.off.x - g.at.x) * lean; if (!g.me) o.y -= 3 * soft(part(u, 0.72, 1)); };
    if (view.phase === "roll") {
      if (e < ROLL.down) { o.y = R * 1.7 * (1 - soft(part(e, 330, ROLL.down))); return o; }
      if (e < ROLL.slam) {
        const up = soft(part(e, ROLL.up, ROLL.up + 200)), k = calm.matches ? 0 : up * (1 - soft(part(e, ROLL.shakeEnd - 160, ROLL.shakeEnd))), a = e / 1000 * 2 * Math.PI * 3.6 + i * 1.3;
        o.y = R * (0.75 * up + 0.35 * soft(part(e, ROLL.shakeEnd - 120, ROLL.shakeEnd + 60))) + Math.abs(Math.sin(a)) * k * R * 0.28;
        o.x += Math.sin(a) * k * R * 0.34; o.z += Math.cos(a * 0.5) * k * R * 0.16; o.tz = -Math.sin(a) * k * 0.3; o.tx = Math.cos(a) * k * 0.16;
        const fall = part(e, ROLL.slam - 130, ROLL.slam); o.y *= 1 - fall * fall;
        return o;
      }
      const hop = part(e, ROLL.slam, ROLL.slam + 170); o.y = Math.sin(Math.PI * hop) * R * 0.05;
      if (g.me) { const u = part(e, ROLL.open, ROLL.out); if (u > 0) away(u, 1.25); }
      return o;
    }
    if (view.phase === "bid" && g.me) { o.x = g.off.x; o.z = g.off.z; }
    if (view.phase === "reveal" || (view.phase === "over" && view.reveal)) {
      if (g.me) { o.x = g.off.x; o.z = g.off.z; } else away(view.phase === "over" ? 1 : part(e, TIMES.call + i * 45, TIMES.call + 950 + i * 45), 1.9);
      if (view.phase === "reveal" && view.reveal.caller === p.id) { const u = part(e, 0, 420); o.y += Math.sin(Math.PI * u) * R * 0.75; }
    } else if (view.phase === "over" && g.me) { o.x = g.off.x; o.z = g.off.z; }
    return o;
  }
  function moveCups(t) {
    let i = 0;
    for (const [id, c] of cups) if (!view.players.some((p) => p.id === id && hasCup(p) && seats.has(id))) { scene.remove(c.m); cups.delete(id); }
    for (const p of view.players) {
      const g = seats.get(p.id);
      if (!g || !hasCup(p)) continue;
      const c = cupFor(p.id), o = cupAt(p, g, i++, t);
      if (c.from) {
        const long = view.phase === "roll" ? 520 : 420, u = clamp((t - c.since) / long), w = soft(u);
        if (u >= 1) c.from = null; else { for (const k of ["x", "y", "z", "tx", "tz"]) o[k] = mix(c.from[k], o[k], w); o.y += Math.sin(Math.PI * u) * Math.min(g.R * 1.2, Math.hypot(c.from.x - o.x, c.from.z - o.z) * 0.3); }
      }
      const tap = part(t - c.knock, 0, 300); if (tap > 0 && tap < 1) o.y += Math.sin(Math.PI * tap) * g.R * 0.3;
      c.pose = o; c.m.visible = o.y > -2.9;
      c.m.position.set(o.x, Math.max(-3, o.y), o.z); c.m.rotation.set(o.tx, 0, o.tz); c.m.children[0].rotation.y = c.turn; c.m.scale.setScalar(g.R);
    }
  }

  // ---- dice ----
  const Q = T.Quaternion, up = new T.Vector3(0, 1, 0), q1 = new Q(), q2 = new Q(), axis = new T.Vector3(), spot = new T.Vector3(), big = new T.Vector3(), m4 = new T.Matrix4();
  /** Turns this value to the top. */
  const FACE = Object.fromEntries(SIDES.map(([v, n]) => [v, new Q().setFromUnitVectors(new T.Vector3(...n), up)]));
  let count = 0, tileCount = 0, shown = [];
  function die(o) {
    if (count >= MOST) return;
    q1.setFromAxisAngle(up, o.yaw).multiply(FACE[o.v]);
    let y = o.s / 2;
    if (o.roll) { q2.setFromAxisAngle(axis.set(o.dz, 0, -o.dx), -o.roll); q1.premultiply(q2); y = o.s / 2 * (Math.abs(Math.cos(o.roll)) + Math.abs(Math.sin(o.roll))) * 1.02; }
    m4.compose(spot.set(o.x, y + (o.y ?? 0), o.z), q1, big.setScalar(o.s));
    dice.setMatrixAt(count, m4);
    const k = 1 - (o.dim ?? 0) * 0.66; dice.setColorAt(count, tint.setRGB(k, k, k));
    count++;
    shown.push(o);
  }
  function tile(x, z, s) { m4.compose(spot.set(x, 0.004, z), q1.identity(), big.set(s, 1, s)); tiles.setMatrixAt(tileCount++, m4); }
  /** Your own dice in order, in a row. */
  const rowOf = (g, hand, i) => { const k = hand.map((v, j) => [v, j]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).findIndex(([, j]) => j === i); return { x: g.row.x + (k - (hand.length - 1) / 2) * 1.24 * g.s, z: g.row.z }; };
  const packed = (g, n, i, s, room) => ({ x: g.at.x + PACKS[n][i][0] * s * room, z: g.at.z + PACKS[n][i][1] * s * room });
  /** The die that goes when somebody loses one: rather one that did not count. */
  function victim(hand, id) { const hit = new Set(view.reveal.steps.filter((s) => s.id === id).map((s) => s.i)); for (let i = hand.length - 1; i >= 0; i--) if (!hit.has(i)) return i; return hand.length - 1; }
  function moveDice(t) {
    count = tileCount = 0; shown = [];
    const e = t - view.phaseAt, r = view.reveal;
    if (view.phase === "roll" && e < ROLL.down) {
      const u = soft(part(e, 0, ROLL.down - 130)); // last round's dice are drawn together under the cup that comes down
      for (const o of leftover) { const g = seats.get(o.id); if (g) { const to = packed(g, o.n, Math.min(o.k, o.n - 1), g.s, 1.1); die({ ...o, x: mix(o.x, to.x, u), z: mix(o.z, to.z, u), s: mix(o.s, g.s, u), y: 0, dim: (o.dim ?? 0) * (1 - u) }); } }
      return;
    }
    for (const p of view.players) {
      const g = seats.get(p.id), hand = p.hand;
      if (!g || !hand?.length) continue;
      const n = hand.length, yaw = (i) => noise(p.id, i) * (g.me ? 0.12 : 0.36);
      if (g.me && view.phase === "roll") {
        if (e < ROLL.open) continue;
        hand.forEach((v, i) => { // they roll out from under the cup and come to rest on what they are
          const a = packed(g, n, i, g.s, 1.1), b = rowOf(g, hand, i), u = out(part(e, ROLL.open + 40 + i * 50, ROLL.out + 120 + i * 50)), far = Math.hypot(b.x - a.x, b.z - a.z) || 1, turns = Math.max(1, Math.round(far / g.s));
          die({ id: p.id, v, x: mix(a.x, b.x, u), z: mix(a.z, b.z, u), s: g.s, yaw: yaw(i), roll: (1 - u) * turns * Math.PI / 2, dx: (b.x - a.x) / far, dz: (b.z - a.z) / far });
        });
        continue;
      }
      if (!g.me && (!r || (view.phase === "reveal" && e < TIMES.call))) continue; // closed cups hide them
      const grow = g.me || view.phase === "over" ? 1 : soft(part(e, TIMES.call + 150, TIMES.call + 950)), s = g.me ? g.s : mix(g.s, g.so, grow), room = mix(1.1, 1.3, grow);
      const steps = r?.steps.filter((x) => x.id === p.id) ?? [], order = r?.steps ?? [], lastAt = !r ? 0 : steps.length ? steps.at(-1).at : doneAt(p.id, order), gone = r?.loser === p.id ? victim(hand, p.id) : -1;
      hand.forEach((v, i) => {
        let { x, z } = g.me ? rowOf(g, hand, i) : packed(g, n, i, s, room), y = 0, dim = 0, size4 = s;
        const step = steps.find((k) => k.i === i);
        if (step) { const u = part(t, step.at, step.at + 340); if (u > 0) { y = Math.sin(Math.PI * u) * s * 1.1 + 0.02; size4 = s * (1 + 0.06 * soft(u)); tile(x, z, s * 1.27 * soft(clamp(u * 2.2))); } }
        else if (r) dim = soft(part(t, lastAt + 250, lastAt + 600));
        if (i === gone) { const u = view.phase === "over" ? 1 : part(t, r.verdictAt + 1500, r.verdictAt + 2500); if (u >= 1) return; if (u > 0) { const w = u * u; x = mix(x, g.exit.x, w); z = mix(z, g.exit.z, w); y = Math.max(y * (1 - u), 0.24 * soft(part(w, 0.2, 0.6))); dim = 0; } }
        die({ id: p.id, v, x, y, z, s: size4, yaw: yaw(i), dim });
      });
    }
  }
  /** When a cup without a single matching die has been passed by the count. */
  function doneAt(id, order) {
    const r = view.reveal, ids = view.players.map((p) => p.id), from = ids.indexOf(r.bidder), way = (x) => (ids.indexOf(x) - from + ids.length - 1) % ids.length, mine = way(id);
    let at = view.phaseAt + TIMES.call + TIMES.lift; for (const s of order) if (way(s.id) < mine) at = s.at; return at;
  }

  // ---- drawing, only while something moves ----
  function busy(t) {
    if (!view) return false;
    for (const c of cups.values()) if (c.from || t - c.knock < 320) return true;
    const e = t - view.phaseAt;
    if (view.phase === "roll") return e < TIMES.roll + 100;
    if (view.phase === "reveal") return t < view.reveal.verdictAt + 2700;
    return e < 500;
  }
  function draw(t) {
    if (!view || !seats.size) { renderer.render(scene, camera); return; }
    moveCups(t); moveDice(t);
    dice.count = count; tiles.count = tileCount;
    dice.instanceMatrix.needsUpdate = tiles.instanceMatrix.needsUpdate = true; dice.instanceColor.needsUpdate = true;
    // The table feels the cups land.
    const e = t - view.phaseAt - ROLL.slam, jolt = view.phase === "roll" && e > 0 && e < 300 && !calm.matches ? Math.sin(e / 300 * Math.PI * 3) * (1 - e / 300) * 5 : 0;
    if (jolt || size.jolted) { view4(jolt); size.jolted = !!jolt; }
    renderer.render(scene, camera);
  }
  function frame() { raf = 0; if (dead) return; const t = now(); draw(t); if (busy(t)) poke(); }
  function poke() { if (!dead) raf ||= requestAnimationFrame(frame); }
  const onShow = () => { if (!document.hidden) poke(); };
  document.addEventListener("visibilitychange", onShow);

  return {
    flat: false,
    /** The things themselves, for the picture on the home page (test/home-check.mjs stills). */
    props: { cube, dieSkin, outer, inner, leather, lining, tall: TALLNESS },
    sync(v, me) {
      const old = view, t = now(), fresh = !old || old.phase !== v.phase || old.phaseAt !== v.phaseAt;
      const near = old && Math.abs(old.phaseAt - v.phaseAt) < 30 && old.phase === v.phase && old.round === v.round; // the same moment, told again: clocks differ by a hair
      if (fresh && !near && old && seats.size && me === you) {
        leftover = [];
        if (v.phase === "roll") { const n = new Map(); for (const o of shown) n.set(o.id, (n.get(o.id) ?? 0) + 1); const k = new Map(); leftover = shown.map((o) => { const j = k.get(o.id) ?? 0; k.set(o.id, j + 1); return { ...o, roll: 0, n: n.get(o.id), k: j }; }); }
        if (!document.hidden) for (const c of cups.values()) if (c.pose) { c.from = { ...c.pose }; c.since = t; }
      }
      const known = new Set(old?.players.map((p) => p.id));
      view = near ? { ...v, phaseAt: old.phaseAt } : v; you = me;
      if (old && old.players.length) for (const p of v.players) if (!known.has(p.id) && hasCup(p) && seats.has(p.id)) { const g = seats.get(p.id), c = cupFor(p.id); c.from = { x: g.exit.x, y: 0, z: g.exit.z, tx: 0, tz: 0 }; c.since = t; }
      poke();
    },
    place,
    knock(id) { const c = cups.get(id); if (c) { c.knock = now(); poke(); } },
    /** For the tests: what lies face up, as it is really turned, and where the cups are. */
    look() {
      const m = new T.Matrix4(), p = new T.Vector3(), q = new Q(), s = new T.Vector3(), way = new T.Vector3();
      return { dice: shown.map((o, i) => { dice.getMatrixAt(i, m); m.decompose(p, q, s); const top = SIDES.map(([v, n]) => [v, way.set(...n).applyQuaternion(q).y]).sort((a, b) => b[1] - a[1])[0]; const at = project(p.x, p.z); return { id: o.id, v: top[0], flat: top[1] > 0.999, x: at.x, y: at.y }; }), cups: [...cups].map(([id, c]) => ({ id, y: c.pose?.y })), busy: busy(now()), calls: renderer.info.render.calls };
    },
    dispose() { dead = true; cancelAnimationFrame(raf); document.removeEventListener("visibilitychange", onShow); renderer.dispose(); },
  };
}
