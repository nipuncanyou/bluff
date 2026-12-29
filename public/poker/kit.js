// The things on the Poker table: cards, clay chips, cloth and leather. Cards, chips and cloth are the
// Blackjack table's own (copied, so neither table can break the other). Nothing here knows the game.
import * as T from "../blackjack/three.js";
import { PIPS } from "../pips.js";

export const W = 0.66, H = 0.92, THIN = 0.012; // a card
export const CHIP_R = 0.24, CHIP_H = 0.062;
const INK = "#14110F", WHITE = "#FFFFFF", RED = "#C4161C";
export const FELT = "#0F4A36", PRINT = "#0C3F2E";
const CHIPS = [[500, "#1F7A4D", WHITE], [100, INK, WHITE], [50, RED, WHITE], [10, WHITE, INK], [5, "#8C9390", WHITE]];
const BIG_CHIPS = [[100000, "#274B86", WHITE], [25000, "#B4562A", WHITE], [5000, "#6B3F26", WHITE], [1000, "#DDB321", INK]];
/** Every chip there is, biggest first. */
export const VALUES = [...BIG_CHIPS, ...CHIPS].map(([v]) => v);
export const SUITS = {
  S: "M12 1.8C16.4 7 22 10.2 22 14.6c0 2.7-2 4.5-4.3 4.5-1.9 0-3.5-1-4.6-2.7.2 2.7 1 4.5 2.700 5.800H8.200c1.700-1.300 2.500-3.100 2.700-5.800-1.100 1.700-2.700 2.700-4.600 2.700C4 19.100 2 17.300 2 14.600 2 10.200 7.600 7 12 1.800z",
  H: "M12 21.5C5.2 15.8 2 12 2 8.1 2 5 4.3 2.8 7 2.8c2.200 0 4 1.300 5 3.400 1-2.100 2.800-3.400 5-3.400 2.700 0 5 2.200 5 5.300 0 3.900-3.200 7.700-10 13.400z",
  D: "M12 1.5 20.5 12 12 22.5 3.500 12z",
  C: "M12 1.800a4.900 4.900 0 0 1 4.300 7.250a4.900 4.900 0 1 1-2.900 7.850c.2 2.300 1 4 2.800 5.300H7.800c1.800-1.300 2.600-3 2.800-5.300a4.900 4.900 0 1 1-2.900-7.850A4.900 4.900 0 0 1 12 1.800z",
};
const Geometry = Object.getPrototypeOf(T.PlaneGeometry); // the plain geometry class, without another export

export async function createKit(renderer, scene, redraw, simple = Math.min(screen.width, screen.height) < 600) {
  const load = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
  const loose = []; // everything that must be given back when the table is taken down
  const keep = (x) => (loose.push(x), x);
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
  const faces = new Map(), courts = {};
  if (!simple) for (const r of "KQJ") for (const x of "SHDC") courts[r + x] = load(`/cards/${r + x}.svg`); // ready before they are dealt
  function face(id) {
    const r = id.slice(0, -1), s = id.at(-1), key = r + s;
    if (faces.has(key)) return faces.get(key);
    const paint = (court) => (c, w, h) => {
      cut(c, w, h);
      if (simple) { // one big rank and one big suit: read at arm's length on a phone, also where the next card covers half of it
        c.fillStyle = PAPER; c.fillRect(0, 0, w, h);
        c.fillStyle = s === "H" || s === "D" ? RED : INK;
        c.font = font(w * 0.78, 800, r === "10" ? "extra-condensed" : "condensed"); c.textAlign = "left"; c.textBaseline = "alphabetic";
        const m = c.measureText(r), wide = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
        c.fillText(r, w * 0.09 + m.actualBoundingBoxLeft, w * 0.67, w * 0.62); void wide;
        return pip(c, s, w * 0.62, h * 0.735, w * 0.62);
      }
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
    if (!PIPS[r] && !simple) (courts[key] ??= load(`/cards/${key}.svg`)).then((img) => { if (!img || faces.get(key) !== t) return; const c = t.image.getContext("2d"); c.setTransform(1, 0, 0, 1, 0, 0); paint(img)(c, CW, CH); t.needsUpdate = true; redraw(); });
    return t;
  }
  /** Faces nobody is holding are let go, so a long evening does not fill the memory. */
  function tidyFaces(held) {
    if (faces.size < 24) return;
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
  // ---- a card: kept and used again, so a long evening makes no new ones ----
  const spare = [], made = [];
  function makeCard() {
    let c = spare.pop();
    if (!c) {
      const g = new T.Group(), bend = { value: 0 };
      const top = new T.Mesh(flat, paper(back, bend)), low = new T.Mesh(under, paper(back, bend));
      const edge = new T.Mesh(rim, bendable(new T.MeshStandardMaterial({ color: "#E4E2DB", roughness: 0.85, side: 2 }), bend, "rim"));
      top.castShadow = low.castShadow = top.receiveShadow = low.receiveShadow = true;
      g.add(top, low, edge);
      g.rotation.order = "YXZ";
      c = { g, top, low, bend, id: null, x: 0, y: 0, z: 0, turn: 0, flip: Math.PI, tip: 0, s: 1, dim: 0, legs: [], rest: null, on: false };
      made.push(c);
    }
    c.id = null; c.rest = null; c.legs.length = 0;
    c.top.material.map = c.top.material.emissiveMap = back;
    c.g.visible = false;
    scene.add(c.g);
    return c;
  }
  function print(c, id) {
    if (!id || c.id === id) return;
    c.id = id;
    c.top.material.map = c.top.material.emissiveMap = face(id);
  }
  function dropCard(c) { c.legs.length = 0; scene.remove(c.g); spare.push(c); }
  /** Where a card is. Makes nothing, so it can be called for every card on every frame. */
  function setCard(c, x, y, z, turn, flip, tip, s, dim, bend) {
    c.x = x; c.y = y; c.z = z; c.turn = turn; c.flip = flip; c.tip = tip; c.s = s;
    c.g.position.set(x, y, z);
    c.g.rotation.set(tip, turn, flip);
    c.g.scale.setScalar(s);
    c.bend.value = bend;
    if (dim !== c.dim) { c.dim = dim; const k = 1 - dim; c.top.material.color.setRGB(k, k, k); c.top.material.emissiveIntensity = 0.2 * k * k; }
  }

  // ---- chips ----
  // Clay chips turned on a lathe. One picture per value holds the face and, under it, the strip that wraps the edge.
  const ALL_CHIPS = [...BIG_CHIPS, ...CHIPS], PIC = 576, FACE = 250;
  const chipShape = (() => {
    const N = 32, R = CHIP_R, h = CHIP_H / 2, b = 0.011;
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
      c.font = font(v > 999 && v < 10000 ? 108 : v > 99 ? 132 : 168); c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(v >= 10000 ? v / 1000 + "K" : String(v), 0, 12);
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
  // All chips of one value are drawn in one go. A chip knows its place in that list.
  const shadeShape = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const shadeSkin = new T.MeshBasicMaterial({ transparent: true, depthWrite: false, map: sheet(64, 64, (c) => { const g = c.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, "rgba(0,0,0,.62)"); g.addColorStop(0.62, "rgba(0,0,0,.5)"); g.addColorStop(1, "rgba(0,0,0,0)"); c.fillStyle = g; c.fillRect(0, 0, 64, 64); }) });
  const pools = new Map();
  function pool(key) {
    let p = pools.get(key);
    if (!p) { p = { key, who: [], mesh: null, room: 0 }; pools.set(key, p); }
    return p;
  }
  function grow(p) {
    const old = p.mesh;
    p.room = Math.max(48, p.room * 2);
    p.mesh = new T.InstancedMesh(p.key ? chipShape : shadeShape, p.key ? chipSkin[p.key] : shadeSkin, p.room);
    p.mesh.castShadow = p.mesh.receiveShadow = !!p.key;
    p.mesh.frustumCulled = false;
    if (old) { p.mesh.instanceMatrix.array.set(old.instanceMatrix.array); scene.remove(old); old.dispose(); }
    scene.add(p.mesh);
  }
  function enter(p, c, slot) {
    if (p.who.length === p.room) grow(p);
    c[slot] = p.who.length; p.who.push(c); p.mesh.count = p.who.length;
  }
  function leave(p, c, slot) {
    const end = p.who.pop(), i = c[slot], a = p.mesh.instanceMatrix.array;
    if (end !== c) { p.who[i] = end; end[slot] = i; a.copyWithin(i * 16, p.who.length * 16, p.who.length * 16 + 16); }
    c[slot] = -1; p.mesh.count = p.who.length; p.mesh.instanceMatrix.needsUpdate = true;
  }
  const cell = (a, o, x, y, z, r, s) => {
    const cs = Math.cos(r) * s, sn = Math.sin(r) * s;
    a[o] = cs; a[o + 1] = 0; a[o + 2] = -sn; a[o + 3] = 0; a[o + 4] = 0; a[o + 5] = s; a[o + 6] = 0; a[o + 7] = 0;
    a[o + 8] = sn; a[o + 9] = 0; a[o + 10] = cs; a[o + 11] = 0; a[o + 12] = x; a[o + 13] = y; a[o + 14] = z; a[o + 15] = 1;
  };
  function makeChip(v) {
    const c = { v, slot: -1, foot: -1, x: 0, y: 0, z: 0, r: 0, s: 1, legs: [], rest: null, on: false };
    enter(pool(v), c, "slot");
    return c;
  }
  function setChip(c, x, y, z, r, s) {
    c.x = x; c.y = y; c.z = z; c.r = r; c.s = s;
    const p = pools.get(c.v);
    cell(p.mesh.instanceMatrix.array, c.slot * 16, x, y, z, r, s);
    p.mesh.instanceMatrix.needsUpdate = true;
    if (c.foot >= 0) { const q = pools.get(0); cell(q.mesh.instanceMatrix.array, c.foot * 16, x, 0.003, z, 0, CHIP_R * 3.1 * s); q.mesh.instanceMatrix.needsUpdate = true; }
  }
  /** The lowest chip of a pile carries the soft dark patch that sits the pile on the cloth. */
  function setFoot(c, on) { if (on === c.foot >= 0) return; if (on) { enter(pool(0), c, "foot"); setChip(c, c.x, c.y, c.z, c.r, c.s); } else leave(pools.get(0), c, "foot"); }
  function dropChip(c) { c.legs.length = 0; setFoot(c, false); leave(pools.get(c.v), c, "slot"); }

  return {
    sheet, font, pip, weave, grain, keep, Geometry, back, flat, chipShape, chipSkin,
    makeCard, print, dropCard, setCard, tidyFaces, makeChip, setChip, setFoot, dropChip,
    counts: () => ({ cards: made.length - spare.length, chips: [...pools].reduce((n, [k, p]) => n + (k ? p.who.length : 0), 0), faces: faces.size }),
    dispose() {
      for (const c of made) for (const m of c.g.children) m.material.dispose();
      for (const p of pools.values()) { scene.remove(p.mesh); p.mesh.dispose(); }
      for (const t of faces.values()) t.dispose();
      for (const m of [...Object.values(chipSkin), shadeSkin]) { m.map.dispose(); m.dispose(); }
      for (const x of [flat, under, rim, chipShape, shadeShape, chipDents, back, linen, weave, grain, ...loose]) x.dispose();
    },
  };
}
