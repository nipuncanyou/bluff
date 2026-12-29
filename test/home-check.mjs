// The home page: the console launcher at /.
// node test/home-check.mjs           checks it on real screen sizes
// node test/home-check.mjs stills    draws its pictures again from the real 3D cards and chips (add a game's name for one game)
import { writeFileSync, mkdirSync, statSync } from "node:fs";
import { setup, watch, SHOTS } from "./ui-kit.mjs";

const OUT = new URL("../public/home/", import.meta.url).pathname;
const k = await setup();

/* ---- The pictures. Runs inside the page: the poker table's own cards, chips and cloth, set up as one shot per game.
   Each shot gives a table picture without its last thing, and that last thing alone, with its shadow, cut out to the pixel. ---- */
async function studio({ game, tall }) {
  const T = await import("/blackjack/three.js"), { createKit, CHIP_H, THIN } = await import("/poker/kit.js");
  const w = tall ? 900 : 1920, h = tall ? 1600 : 1080, SS = 2;
  const canvas = document.createElement("canvas");
  const gl = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  gl.setPixelRatio(1); gl.setSize(w * SS, h * SS, false);
  gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFShadowMap; gl.toneMapping = T.NeutralToneMapping;
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(30, w / h, 0.5, 60);
  const lamp = new T.SpotLight("#FFF4E2", 260, 0, 0.62, 0.75, 1.7);
  lamp.castShadow = true; lamp.shadow.mapSize.set(4096, 4096); lamp.shadow.camera.near = 2; lamp.shadow.camera.far = 24;
  lamp.shadow.bias = -0.0006; lamp.shadow.normalBias = 0.01; lamp.shadow.radius = 5;
  scene.add(new T.AmbientLight("#F2EFE8", 0.4), lamp, lamp.target);
  {
    const room = new T.Scene(), box = new T.BoxGeometry(1, 0.1, 1);
    const lampBox = (a, d, x, y, z, power, tint = "#FFF1DC") => { const m = new T.Mesh(box, new T.MeshBasicMaterial({ color: new T.Color(tint).multiplyScalar(power) })); m.scale.set(a, 1, d); m.position.set(x, y, z); room.add(m); };
    room.background = new T.Color("#0B0D0C");
    lampBox(6, 1.4, 0, 6, 4.5, 15); lampBox(1.2, 5, -7, 5, 3, 7); lampBox(1.2, 5, 7, 5, 3, 7); lampBox(9, 0.4, 0, 1.6, -10, 5, "#FFE2BD");
    scene.environment = new T.PMREMGenerator(gl).fromScene(room, 0.03).texture; scene.environmentIntensity = 0.5;
  }
  const kit = await createKit(gl, scene, () => {});
  const last = []; // the things that arrive on their own
  let mine = false, seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  const cards = [], chips = [];
  const card = (id, x, z, turn, { y = THIN, tip = 0, s = 1, bend = 0, skin = null } = {}) => {
    const c = kit.makeCard();
    if (id) kit.print(c, id);
    kit.setCard(c, x, y, z, turn, id ? 0 : Math.PI, tip, s, 0, bend); c.g.visible = true;
    if (skin) c.low.material.map = c.low.material.emissiveMap = skin;
    cards.push(c); if (mine) last.push(c);
    return c;
  };
  const chip = (v, x, y, z, foot) => { const c = kit.makeChip(v); if (foot) kit.setFoot(c, true); kit.setChip(c, x, y, z, rnd() * 6, 1); c.at = [x, y, z]; chips.push(c); if (mine) last.push(c); };
  const tower = (list, x, z) => list.forEach((v, i) => chip(v, x + rnd() * 0.022, CHIP_H * (i + 0.5), z + rnd() * 0.022, !i));
  const of = (v, n) => Array(n).fill(v);
  const cloth = (color, sheen, print) => {
    const S = 2048, map = kit.sheet(S, S, (c) => { c.fillStyle = color; c.fillRect(0, 0, S, S); print?.(c, S); });
    const m = new T.Mesh(new T.PlaneGeometry(16, 16).rotateX(-Math.PI / 2), new T.MeshPhysicalMaterial({ map, roughness: 1, bumpMap: kit.weave, bumpScale: 1.6, sheen: 0.55, sheenRoughness: 0.6, sheenColor: new T.Color(sheen) }));
    kit.weave.repeat.set(46, 46); m.receiveShadow = true; scene.add(m); return m;
  };
  const look = (from, at, fov) => { camera.position.set(...from); camera.lookAt(new T.Vector3(...at)); camera.fov = fov; camera.updateProjectionMatrix(); };
  const light = (x, y, z, power, angle, tx = 0, tz = 0) => { lamp.position.set(x, y, z); lamp.target.position.set(tx, 0, tz); lamp.intensity = power; lamp.angle = angle; };
  const ring = (r, wide, x, z) => { const m = new T.Mesh(new T.RingGeometry(r, r + wide, 96).rotateX(-Math.PI / 2), new T.MeshStandardMaterial({ color: "#D5DDD6", roughness: 1 })); m.position.set(x, 0.002, z); m.receiveShadow = true; scene.add(m); lines.push(m); };
  let floor;
  const lines = [];

  const SHOTS = {
    // The pile, two Kings on it, and the card that is no King.
    bluff() {
      floor = cloth("#A60F15", "#C83A36");
      const ink = kit.sheet(512, 714, (c, a, b) => { // Bluff's own black card back
        c.beginPath(); c.roundRect(0, 0, a, b, a * 0.055); c.clip();
        c.fillStyle = "#FCFBF8"; c.fillRect(0, 0, a, b); c.fillStyle = "#14110F"; c.fillRect(a * 0.055, a * 0.055, a * 0.89, b - a * 0.11);
        c.strokeStyle = "#FCFBF8"; c.lineWidth = a * 0.012; c.strokeRect(a * 0.1, a * 0.1, a * 0.8, b - a * 0.2); c.fillStyle = "#FCFBF8"; kit.pip(c, "S", a / 2, b / 2, a * 0.42);
      });
      for (let i = 0; i < 17; i++) card(null, rnd() * 1.1, rnd() * 1.35 - 0.05, rnd() * 5, { y: THIN * (1 + i), skin: ink });
      card("KS", -0.46, 0.0, 0.26, { y: THIN * 19, s: 1.25 });
      card("KH", 0.0, -0.14, -0.04, { y: THIN * 20.5, s: 1.25 });
      mine = true; card("7D", 0.42, 0.34, -0.3, { y: THIN * 23, s: 1.25 });
      if (tall) { look([0, 7.2, 3.7], [0, 0, -0.1], 30); light(-3.4, 8.6, -1.5, 215, 0.6); } else { look([-1.05, 4.1, 2.95], [-0.9, 0, 0.3], 32); light(-3.4, 8.6, -1.5, 215, 0.75, -0.6); }
    },
    // An Ace, then a King: the hand the game is named after.
    blackjack() {
      floor = cloth("#0F4A36", "#2E8A68");
      const [bx, bz] = tall ? [0, -0.56] : [1.36, 0.27]; // the bet: above the cards, or beside them on a wide screen
      ring(0.58, 0.025, bx, bz);
      card("AS", -0.28, 0.42, 0.13, { s: 1.35 });
      tower([...of(100, 5), ...of(50, 4)], bx - 0.25, bz + 0.06); tower([...of(50, 4), ...of(10, 3)], bx + 0.27, bz - 0.04);
      mine = true; card("KH", 0.3, 0.52, -0.1, { y: THIN * 2.6, s: 1.35 });
      if (tall) { look([0, 7.9, 3.1], [0, 0, -0.17], 28); light(-2.6, 8.4, -2.4, 265, 0.55); } else { look([-0.35, 4.3, 2.65], [-0.25, 0, 0.56], 35.5); light(-2.6, 8.4, -2.4, 265, 0.7, -0.5); }
    },
    // Three Aces: nothing in Teen Patti beats them.
    teenpatti() {
      floor = cloth("#5A1626", "#8E3A4C");
      const [cx, cz] = tall ? [0, 0.42] : [0.1, 0.22], [bx, bz] = tall ? [0, -0.66] : [1.62, 0.1];
      tower([...of(100, 6), ...of(50, 4)], bx - 0.28, bz + 0.05); tower([...of(500, 5), ...of(10, 3)], bx + 0.26, bz - 0.06); tower(of(50, 5), bx + 0.02, bz + 0.46);
      const big = tall ? 1.12 : 1.25, out = tall ? 0.38 : 0.46;
      card("AS", cx - out, cz + 0.04, 0.24, { y: THIN * 2, s: big });
      card("AH", cx, cz - 0.05, 0, { y: THIN * 4, s: big });
      mine = true; card("AD", cx + out, cz + 0.05, -0.24, { y: THIN * 6.5, s: big });
      if (tall) { look([0, 7.9, 3.1], [0, 0, -0.17], 28); light(-2.6, 8.4, -2.4, 265, 0.55); } else { look([-0.35, 4.3, 2.65], [-0.25, 0, 0.5], 35.5); light(-2.6, 8.4, -2.4, 265, 0.7, -0.5); }
    },
    // A cup turned over, and what was under it.
    async dice() {
      floor = cloth("#3B3C45", "#77787F");
      const { createScene } = await import("/dice/scene.js"), { props: p } = await createScene(document.createElement("canvas"));
      const put = (g) => { g.traverse((o) => { o.castShadow = o.receiveShadow = true; }); scene.add(g); const o = { g }; cards.push(o); if (mine) last.push(o); };
      const UP = { 1: [0, 0], 6: [Math.PI, 0], 2: [-Math.PI / 2, 0], 5: [Math.PI / 2, 0], 3: [0, Math.PI / 2], 4: [0, -Math.PI / 2] }, SZ = tall ? 0.4 : 0.46;
      const die = (v, x, z, turn, y = 0) => { const g = new T.Group(), m = new T.Mesh(p.cube, p.dieSkin); m.rotation.set(UP[v][0], 0, UP[v][1]); g.add(m); g.scale.setScalar(SZ); g.rotation.y = turn; g.position.set(x, SZ / 2 + y, z); put(g); };
      const cup = (x, z, lean, turn, s) => { const g = new T.Group(), m = new T.Group(); m.add(new T.Mesh(p.outer, p.leather), new T.Mesh(p.inner, p.lining)); m.rotation.z = lean; m.position.y = lean ? 0.93 : 0; g.add(m); g.scale.setScalar(s); g.rotation.y = turn; g.position.set(x, 0, z); put(g); };
      if (tall) {
        cup(0, -0.5, 0, 0.4, 0.55);
        die(5, -0.56, 0.42, 0.3); die(3, 0.0, 0.36, -0.2); die(6, 0.54, 0.46, 0.5);
        mine = true; die(1, -0.28, 0.94, -0.35); die(1, 0.3, 1.0, 0.22);
        look([0, 6.6, 4.6], [0, 0.1, -0.12], 28); light(-2.8, 8.2, -1.4, 285, 0.55);
      } else {
        cup(1.55, -0.12, 0, 0.4, 0.66);
        die(5, -0.3, -0.05, 0.3); die(3, 0.32, -0.22, -0.2); die(6, 0.46, 0.42, 0.5);
        mine = true; die(1, -0.16, 0.66, -0.35); die(1, 0.98, 0.86, 0.22);
        look([-0.35, 3.7, 3.7], [-0.25, 0.1, 0.18], 35.5); light(-2.8, 8.2, -1.4, 285, 0.7, -0.4);
      }
    },
    // Down at the level of the chips, and somebody goes all in.
    poker() {
      floor = cloth("#0F4A36", "#2E8A68");
      if (tall) { card("AS", -0.32, 1.02, 0.14, { y: 0.03, s: 0.98 }); card("KS", 0.2, 1.06, -0.1, { y: 0.045, s: 0.98 }); }
      else { card("AS", -1.62, 0.42, 0.2, { y: 0.03, s: 0.98 }); card("KS", -1.12, 0.5, -0.06, { y: 0.045, s: 0.98 }); } // beside the chips, where no button covers them
      for (const [x, z, v, n] of [[-0.98, -0.5, 100, 9], [-0.5, -0.62, 50, 13], [0.02, -0.7, 500, 8], [0.54, -0.6, 10, 11], [1.02, -0.48, 100, 7], [-0.24, -1.08, 100, 16], [0.3, -1.1, 50, 10], [-0.76, -1.04, 10, 8], [0.84, -1.02, 500, 12]]) tower(of(v, n), x, z);
      mine = true;
      for (const [x, z, v, n] of [[-0.5, -0.1, 100, 6], [0.0, -0.18, 50, 9], [0.5, -0.1, 100, 5], [0.26, 0.28, 10, 3], [-0.24, 0.28, 50, 3]]) tower(of(v, n), x, z);
      if (tall) { look([0, 1.72, 6.7], [0, 0.44, 0], 28); light(-2.8, 7.2, 1.6, 200, 0.5, 0, -0.1); } else { look([-0.95, 1.4, 5.1], [-0.92, 0.36, 0], 30); light(-2.8, 7.2, 1.6, 200, 0.6, -0.4, -0.1); }
    },
  };
  await document.fonts.ready;
  await SHOTS[game]();
  scene.background = new T.Color("#0A0807");
  // The kings are drawn once their pictures are in. On a busy computer that takes a while, so wait for the pictures themselves.
  await Promise.all(["KS", "KH"].map((n) => { const i = new Image(); i.src = `/cards/${n}.svg`; return i.decode(); }));
  await new Promise((r) => setTimeout(r, 1500));

  const show = (list, on) => { for (const o of list) if (o.g) o.g.visible = on; else kit.setChip(o, o.at[0], on ? o.at[1] : -90, o.at[2], o.r, 1); };
  const feet = (on) => { for (const c of last) if (c.v && c.at[1] < CHIP_H) { kit.setFoot(c, on); if (on) kit.setChip(c, ...c.at, c.r, 1); } };
  const shot = () => {
    gl.render(scene, camera);
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d", { willReadFrequently: true }); x.imageSmoothingQuality = "high"; x.drawImage(canvas, 0, 0, w, h);
    return [c, x.getImageData(0, 0, w, h)];
  };
  const [, all] = shot(), rest = [...cards, ...chips].filter((o) => !last.includes(o));
  show(last, false); feet(false);
  const [plate, bare] = shot();
  show(last, true); show(rest, false); for (const c of rest) if (c.v) kit.setFoot(c, false); for (const m of [floor, ...lines]) m.visible = false; scene.background = null;
  const [, alone] = shot(), A = all.data, B = bare.data, P = alone.data;
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const x = c.getContext("2d"), out = x.createImageData(w, h), O = out.data;
  let l = w, t = h, r = 0, b = 0;
  for (let i = 0; i < O.length; i += 4) {
    const m = P[i + 3] / 255, lum = (D) => D[i] * 0.3 + D[i + 1] * 0.59 + D[i + 2] * 0.11 + 1;
    let s = m > 0.98 ? 0 : 1 - (lum(A) + 2) / (lum(B) + 2);
    if (s < 0.05) s = 0;
    const a = m + (1 - m) * s, from = m > 0.95 ? A : P;
    if (a < 0.02) continue;
    for (let j = 0; j < 3; j++) O[i + j] = from[i + j] * m / a;
    O[i + 3] = a * 255;
    const px = i / 4 % w, py = i / 4 / w | 0;
    l = Math.min(l, px); r = Math.max(r, px); t = Math.min(t, py); b = Math.max(b, py);
  }
  x.putImageData(out, 0, 0);
  const file = (cv, q) => cv.toDataURL("image/webp", q).split(",")[1];
  // A still for the strip: a band across the whole shot, small.
  const small = document.createElement("canvas"); small.width = 280; small.height = 126;
  const y = small.getContext("2d"), band = { bluff: [60, 500, 780], blackjack: [100, 780, 700], poker: [60, 700, 780], teenpatti: [60, 690, 780], dice: [60, 660, 780] }[game]; y.imageSmoothingQuality = "high";
  for (const src of [plate, c]) y.drawImage(src, band[0], band[1], band[2], band[2] * 0.45, 0, 0, 280, 126);
  return { plate: file(plate, 0.68), last: file(c, 0.72), tile: file(small, 0.8), box: [l / w, t / h, r / w, b / h].map((n) => +n.toFixed(3)) };
}

async function stills(only) {
  const page = await k.browser.newPage();
  page.on("console", (m) => m.type() === "error" && console.log(m.text())); page.on("pageerror", (e) => console.log(e.message));
  for (const game of ["bluff", "blackjack", "poker", "teenpatti", "dice"]) for (const tall of [true, false]) {
    if (only && only !== game) continue;
    await page.goto(k.base + "/poker");
    const made = await page.evaluate(studio, { game, tall }), name = `${game}-${tall ? "tall" : "wide"}`;
    const put = (file, data) => { writeFileSync(OUT + file, Buffer.from(data, "base64")); return Math.round(statSync(OUT + file).size / 1024) + " KB"; };
    console.log(name, "plate", put(name + ".webp", made.plate), "last", put(name + "-last.webp", made.last), tall ? "tile " + put(game + "-tile.webp", made.tile) : "", made.box.join(" "));
  }
}


/* ---- The checks ---- */
const NAMES = ["Bluff", "Blackjack", "Poker", "Teen Patti", "Liar's Dice"];
const PAGE = k.base + "/", IDS = "[a-hjkmnp-z2-9]{8}";
const SIZES = [[320, 568], [375, 812], [812, 375], [768, 1024], [1440, 900]];
let failed = 0;
const check = (ok, what) => { if (!ok) { failed++; console.log("FAIL", what); } };
/** Five or nine games: the list the page gets is made longer here, never on the site. */
const LONG = ["Rummy", "Go Fish", "Crazy Eights", "Hearts", "Three Card Brag", "President"];
const longer = (n) => `import { GAMES as REAL } from "/home/games.js?real"; export const GAMES = [...REAL, ...${JSON.stringify(LONG)}.map((name, i) => ({ ...REAL[i % 5], id: "x" + i, name }))].slice(0, ${n});`;
async function open([width, height], { games = 5, hash = "#bluff", ...opts } = {}) {
  const phone = width < 1000, ctx = await k.browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1, ...opts });
  const page = await ctx.newPage();
  page.problems = watch(page); page.asked = [];
  page.on("request", (r) => page.asked.push(new URL(r.url()).pathname));
  if (games !== 5) await page.route(/home\/games\.js$/, (r) => r.fulfill({ contentType: "text/javascript", body: longer(games) }));
  await page.goto(PAGE + hash); await page.evaluate(() => document.fonts.ready); await page.waitForSelector(".title");
  return page;
}
/** Goes to the page. On a very busy computer Chrome can still be leaving the last one: then once more. */
const home = (page, hash = "#bluff") => page.goto(PAGE + hash).catch(async () => { await page.waitForTimeout(500); await page.goto(PAGE + hash); });
const settled = async (page) => { await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth) && !document.getAnimations().some((a) => a.playState === "running") && document.querySelectorAll(".shot").length === 1); await page.waitForTimeout(60); };
const chosen = (page) => page.locator(".tile[aria-selected=true]").innerText();

/** House rules from computed styles, and layout faults, for the picture that is on stage. */
const audit = (page) => page.evaluate(() => {
  const bad = [], name = (el) => `${el.tagName.toLowerCase()}.${el.getAttribute("class") || ""}`, box = (el) => el.getBoundingClientRect();
  const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  const seen = (el) => !el.closest(".sr") && getComputedStyle(el).display !== "none" && box(el).width > 0;
  const ink = (el) => { const r = document.createRange(), own = [...el.childNodes].filter((n) => n.nodeType === 3); r.setStartBefore(own[0]); r.setEndAfter(own.at(-1)); return r.getBoundingClientRect(); };
  for (const el of document.querySelectorAll("body, body *")) {
    for (const pseudo of [null, "::before", "::after"]) {
      const s = getComputedStyle(el, pseudo);
      if (pseudo && (s.content === "none" || s.content === "normal")) continue;
      if (s.boxShadow !== "none" || s.textShadow !== "none") bad.push(name(el) + " shadow");
      if (/gradient/.test(s.backgroundImage)) bad.push(name(el) + " gradient");
      if (s.filter !== "none" || (s.backdropFilter && s.backdropFilter !== "none")) bad.push(name(el) + " filter");
      if (["TopLeft", "TopRight", "BottomLeft", "BottomRight"].some((c) => parseFloat(s[`border${c}Radius`]))) bad.push(name(el) + " radius");
      if (!s.fontFamily.startsWith('"Archivo Variable"')) bad.push(name(el) + " font");
      if (parseFloat(s.transitionDuration) > 0) bad.push(name(el) + " transition");
    }
    if (!seen(el)) continue;
    const b = box(el), own = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim()), rolls = el.closest(".strip") && document.querySelector(".strip").scrollWidth > document.querySelector(".strip").clientWidth;
    if (own && parseFloat(getComputedStyle(el).fontSize) < 13) bad.push(name(el) + " small text");
    if (el.matches("button, input, a") && (b.height < 44 || b.width < 44)) bad.push(`${name(el)} too small to tap: ${Math.round(b.width)}x${Math.round(b.height)}`);
    if (own && !rolls) { const t = ink(el); if (t.left < 0 || t.right > innerWidth || t.bottom > innerHeight) bad.push(`${name(el)} off screen: ${el.textContent}`); }
    if (own && el.closest(".tile, .press, .ask button")) { const t = ink(el), o = box(el.closest("button")); if (t.left < o.left || t.right > o.right + 0.5 || t.bottom > o.bottom + 0.5) bad.push(`text cut: ${el.textContent}`); }
  }
  if (/[\u2014\u{1F300}-\u{1FAFF}\u2660-\u2667]/u.test(document.body.innerText)) bad.push("banned character");
  if (document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight) bad.push("the page scrolls");
  const parts = [...document.querySelectorAll(".top h1, .top a, .title, .facts, .dock > *, .join > *")].filter(seen);
  parts.forEach((a, i) => parts.slice(i + 1).forEach((b) => { if (!a.contains(b) && !b.contains(a) && hit(box(a), box(b))) bad.push(`${name(a)} overlaps ${name(b)}`); }));
  const title = document.querySelector(".title"), t = ink(title), col = box(title.parentNode);
  if (t.right > col.right + 1) bad.push("title wider than its column");
  for (const el of document.querySelectorAll(".panel .title")) { const w = ink(el), c = box(el.closest(".panel")); if (w.right > c.right - 8 || w.bottom > c.bottom || w.top < c.top) bad.push(`${el.textContent} is cut`); }
  // The chosen tile is in full view.
  const on = document.querySelector(".tile[aria-selected=true]"); if (on && (box(on).left < 0 || box(on).right > innerWidth)) bad.push("the chosen tile is cut");
  return [...new Set(bad)];
});

/** Lowest contrast of the words that lie straight on the picture: the picture under each, against white. */
const contrast = async (page) => {
  const boxes = await page.evaluate(() => [...document.querySelectorAll(".shot:last-child .title, .facts span, .top h1, .top a")].map((el) => { const r = document.createRange(); r.selectNodeContents(el); const b = r.getBoundingClientRect(); return [el.textContent, b.x, b.y, b.width, b.height]; }));
  await page.addStyleTag({ content: "" }).catch(() => {});
  await page.evaluate(() => { for (const el of document.querySelectorAll(".words, .top, .label")) el.style.setProperty("visibility", "hidden"); });
  const png = (await page.screenshot({ scale: "css" })).toString("base64");
  await page.evaluate(() => { for (const el of document.querySelectorAll(".words, .top, .label")) el.style.removeProperty("visibility"); });
  const lab = await (await k.browser.newContext()).newPage();
  const out = await lab.evaluate(async ({ png, boxes }) => {
    const i = new Image(); i.src = "data:image/png;base64," + png; await i.decode();
    const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; const x = c.getContext("2d"); x.drawImage(i, 0, 0);
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return boxes.map(([text, l, t, w, h]) => { const d = x.getImageData(Math.max(0, l), Math.max(0, t), Math.max(1, w), Math.max(1, h)).data, all = []; for (let j = 0; j < d.length; j += 4) all.push(0.2126 * f(d[j]) + 0.7152 * f(d[j + 1]) + 0.0722 * f(d[j + 2])); all.sort((a, b) => b - a); return [text, +(1.05 / (all[Math.floor(all.length * 0.01)] + 0.05)).toFixed(2)]; });
  }, { png, boxes });
  await lab.context().close();
  return out;
};

async function checks() {
const what = process.argv[2], only = process.argv[3]; // "look" or "use" for one half, nothing for both; "look 375" for one size
if (what !== "use") for (const size of SIZES.filter(([w]) => !only || w === +only)) {
  const tag = `${size[0]}x${size[1]}`, page = await open(size);
  await settled(page);
  const kb = await page.evaluate(() => performance.getEntriesByType("resource").map((r) => [r.name.split("/").pop(), r.encodedBodySize]));
  const total = Math.round(kb.reduce((n, [, b]) => n + b, 0) / 1024), pictures = Math.round(kb.filter(([f]) => /webp/.test(f)).reduce((n, [, b]) => n + b, 0) / 1024);
  const faults = [], low = [];
  for (const games of [3, 5, 9]) { // the front, with every game on it
    const front = await open(size, { games, hash: "" }); await settled(front); const say = (f) => `front of ${games}: ${f}`;
    faults.push(...(await audit(front)).map(say)); await front.screenshot({ path: `${SHOTS}/home-${tag}-front${games === 5 ? "" : games}.png` });
    if (games === 5) {
      faults.push(...await front.evaluate(() => { const t = [...document.querySelectorAll(".panel .title")], b = [...document.querySelectorAll(".panel")].map((p) => p.getBoundingClientRect()); return [new Set(t.map((e) => getComputedStyle(e).fontSize)).size > 1 && "names differ in size", b.some((r) => Math.abs(r.width * r.height / (b[0].width * b[0].height) - 1) > 0.03) && "pictures differ in size", t.some((e) => parseFloat(getComputedStyle(e).fontSize) < (innerWidth < 330 || innerHeight < 400 ? 28 : 32)) && "names too small"].filter(Boolean); }));
      for (const [text, c] of await contrast(front)) if (c < 3) low.push(`front "${text}" ${c}`);
      await front.locator("#ask").click(); await front.waitForTimeout(80); faults.push(...(await audit(front)).map((f) => "front, join: " + f)); await front.screenshot({ path: `${SHOTS}/home-${tag}-front-join.png` });
    }
    faults.push(...front.problems.map(say)); await front.context().close();
  }
  for (const [i, g] of ["bluff", "blackjack", "poker", "teenpatti", "dice"].entries()) {
    if (i) { await page.keyboard.press("ArrowRight"); if (g === "poker") { await page.evaluate(() => { for (const a of document.getAnimations()) { a.pause(); a.currentTime = a.effect.target.matches(".shot") ? 70 : 0; } }); await page.screenshot({ path: `${SHOTS}/home-${tag}-throw.png` }); await page.evaluate(() => document.getAnimations().forEach((a) => a.play())); } await settled(page); }
    faults.push(...(await audit(page)).map((f) => g + ": " + f));
    await page.screenshot({ path: `${SHOTS}/home-${tag}-${g}.png` });
    for (const [text, c] of await contrast(page)) if (c < (NAMES.includes(text) ? 3 : 4.5)) low.push(`${g} "${text}" ${c}`);
  }
  await page.locator("#ask").click(); await page.waitForTimeout(80);
  faults.push(...(await audit(page)).map((f) => "join: " + f)); await page.screenshot({ path: `${SHOTS}/home-${tag}-join.png` });
  await page.locator(".join .go").click(); await page.waitForSelector(".ask.bad");
  faults.push(...(await audit(page)).map((f) => "join refused: " + f)); await page.screenshot({ path: `${SHOTS}/home-${tag}-refused.png` });
  await page.context().close();
  for (const games of [9]) {
    const many = await open(size, { games }); await settled(many);
    for (let i = 1; i < games; i++) { await many.keyboard.press("ArrowRight"); if (![1, 5, games - 2, games - 1].includes(i)) continue; await settled(many); await many.waitForTimeout(400); faults.push(...(await audit(many)).map((f) => `${games} games, ${i}: ${f}`)); if (i === 5) await many.screenshot({ path: `${SHOTS}/home-${tag}-of9-long.png` }); if (i === games - 2) await many.screenshot({ path: `${SHOTS}/home-${tag}-of${games}.png` }); }
    faults.push(...many.problems); await many.context().close();
  }
  check(!faults.length && !page.problems.length, `${tag}: ${[...new Set([...faults, ...page.problems])].join(" | ")}`);
  check(!low.length, `${tag} contrast: ${low.join(" | ")}`);
  console.log(tag, `${total} KB in ${kb.length + 1} requests, ${pictures} KB of it pictures`);
}

if (what !== "look") {
  // One tap makes a table, in every game, and it is that game's table.
  // The front: every game at once. A tap opens it, Back and All games return, and a friend's table can be joined from here.
  const front = await open([375, 812], { hash: "" }); await settled(front);
  for (const name of NAMES) {
    await front.locator(".panel", { hasText: name }).tap(); await settled(front);
    check(await chosen(front) === name && front.url().endsWith("#" + ({ "Teen Patti": "teenpatti", "Liar's Dice": "dice" }[name] ?? name.toLowerCase())), "a tap opens " + name);
    if (name === "Poker") await front.goBack(); else await front.getByRole("button", { name: "All games" }).tap();
    await front.waitForSelector(".panel"); check(await front.locator(".panel").count() === 5 && await front.locator(".shot").count() === 1, "back to all the games from " + name);
  }
  await front.getByRole("button", { name: "Join a friend's table" }).tap(); check(await front.evaluate(() => document.activeElement.id === "code"), "front: the field has the keys");
  await front.getByRole("button", { name: "Back", exact: true }).tap(); check(await front.evaluate(() => document.activeElement.id === "ask"), "front: Join has the keys again");
  check(!front.problems.length, "front: " + front.problems.join(" | ")); await front.context().close();
  const keys = await open([1440, 900], { hash: "" }); await settled(keys);
  await keys.keyboard.press("ArrowRight"); check(await chosen(keys) === "Bluff", "front: the right arrow opens the first game"); await keys.context().close();

  const page = await open([375, 812]); await settled(page);
  const at = {};
  for (const [name, letter] of [["Teen Patti", "t"], ["Liar's Dice", "d"], ["Bluff", "r"], ["Blackjack", "b"], ["Poker", "p"]]) {
    await home(page); await page.waitForSelector(".tile"); await page.getByRole("tab", { name, exact: true }).tap();
    await page.getByRole("button", { name: `Create table for ${name}` }).tap();
    await page.waitForURL(new RegExp(`/${letter}/${IDS}$`)); await page.waitForSelector("#name"); at[name] = page.url().split("/").pop();
  }
  await page.goBack(); await page.waitForSelector(".tile"); await settled(page);
  check(await chosen(page) === "Poker" && await page.getByRole("button", { name: "Create table for Poker" }).isEnabled(), "back from a table: Poker is still chosen and the button works");
  // Every game's own page.
  for (const [name, url] of [["Bluff", "/bluff"], ["Blackjack", "/blackjack"], ["Poker", "/poker"], ["Teen Patti", "/teenpatti"], ["Liar's Dice", "/dice"]]) { await home(page, "#" + url.slice(1)); await page.reload(); await settled(page); await page.getByRole("link", { name: `About ${name}` }).tap(); await page.waitForURL(k.base + url); }
  // Joining, by code, by link, by a pasted message, and the ways it is refused.
  for (const [name, letter, text] of [["Bluff", "r", at.Bluff], ["Blackjack", "b", `${k.base}/b/${at.Blackjack}`], ["Poker", "p", `come play ${k.base}/p/${at.Poker} now`], ["Poker", "p", at.Poker.toUpperCase()], ["Teen Patti", "t", `${k.base}/t/${at["Teen Patti"]}`], ["Liar's Dice", "d", `${k.base}/d/${at["Liar's Dice"]}`]]) {
    await home(page); await page.getByRole("button", { name: "Join a friend's table" }).tap();
    check(await page.evaluate(() => document.activeElement.id === "code"), "join: the field has the keys");
    await page.keyboard.type(text); await page.keyboard.press("Enter"); await page.waitForURL(new RegExp(`/${letter}/${at[name]}$`)); await page.waitForSelector("#name");
  }
  await home(page); await page.getByRole("button", { name: "Join a friend's table" }).tap();
  for (const [text, says] of [["", "Paste a table link"], ["hello", "not a table link"], [`https://evil.example/r/${at.Bluff}`, "not a table link"], ["aaaaaaaa", "gone"]]) { await page.fill("#code", text); await page.locator(".join .go").tap(); await page.waitForFunction((s) => document.querySelector("#asked").textContent.includes(s), says); }
  await page.getByRole("button", { name: "Back", exact: true }).tap(); check(await page.evaluate(() => document.activeElement.id === "ask"), "back from joining: the Join button has the keys");
  // Codes and links: only this site's own tables, however they were pasted.
  const cases = await page.evaluate(async (code) => {
    const { codeFrom } = await import("/home/home.js"), host = location.host;
    const no = ["", "hello", `https://evil.example/r/${code}`, `https://${host}.evil.example/r/${code}`, `https://evil.example/?x=${host}/r/${code}`, `https://user@${host}/r/${code}`, `${host}/x/${code}`, `${host}/r/${code}/more`, `${host}/r/../r/ABC`, "javascript:alert(1)", `${host}/r/${code.slice(1)}`, "abcdefgl"];
    const yes = [code, ` ${code.toUpperCase()} `, `${host}/r/${code}`, `http://${host}/r/${code}/`, `https://${host}/b/${code}?from=chat#top`, `Come play Bluff https://${host}/r/${code}`];
    return [...no.filter((t) => codeFrom(t) !== null).map((t) => "took " + t), ...yes.filter((t) => codeFrom(t) !== code).map((t) => "refused " + t)];
  }, at.Bluff);
  check(!cases.length, "codes and links: " + cases.join(" | "));
  const asked = await page.evaluate(() => performance.getEntriesByType("resource").map((r) => new URL(r.name).pathname));
  check(!asked.some((f) => /three|joker|\/blackjack\/|\/poker\/|\/app\.js/.test(f)), "no 3D code, no joke photo and no game code on the home page: " + asked.join(" "));
  // The server says no: the reason shows, and it can be tried again.
  await page.route(/api\/rooms$/, (r) => r.fulfill({ status: 503, contentType: "application/json", body: '{"error":"Too many tables. Try again in a minute."}' }));
  await page.locator(".go").tap(); await page.waitForSelector(".say"); check((await page.locator(".say").innerText()).startsWith("Too many tables"), "a refusal shows its reason");
  check(!(await audit(page)).length, "refusal: " + (await audit(page)).join(" | ")); await page.screenshot({ path: `${SHOTS}/home-375x812-trouble.png` });
  await page.unroute(/api\/rooms$/); await page.route(/api\/rooms$/, (r) => r.abort()); await page.locator(".go").tap(); await page.waitForFunction(() => document.querySelector(".say")?.textContent.startsWith("Could not create")); await page.unroute(/api\/rooms$/);

  // A finger: a long pull and a flick move on, a short pull and an up-down pull do not. The order goes round.
  await home(page); await page.reload(); await settled(page);
  const finger = await page.context().newCDPSession(page), touch = (type, x, y) => finger.send("Input.dispatchTouchEvent", { type, touchPoints: /End|Cancel/.test(type) ? [] : [{ x, y }] });
  const pull = async (dx, dy = 0, steps = 8, ms = 16, stop = 120) => { await touch("touchStart", 190, 400); for (let i = 1; i <= steps; i++) { await touch("touchMove", 190 + dx * i / steps, 400 + dy * i / steps); await page.waitForTimeout(ms); } if (stop) await page.waitForTimeout(stop); await touch("touchEnd"); await page.waitForTimeout(100); await settled(page); };
  const was = await chosen(page), names = NAMES, from = names.indexOf(was);
  await pull(-150); check(await chosen(page) === names[(from + 1) % 5], "a pull to the left brings the next game: " + await chosen(page));
  await pull(150); check(await chosen(page) === was, "a pull to the right brings the one before");
  await pull(-40); check(await chosen(page) === was, "a short pull falls back");
  await pull(10, 160); check(await chosen(page) === was, "an up and down pull does nothing");
  // The flick carries its own clock, so a busy computer does not turn it into a slow pull.
  const t0 = Date.now() / 1000, tick = (type, n, x) => finger.send("Input.dispatchTouchEvent", { type, timestamp: t0 + n * 0.012, touchPoints: type === "touchEnd" ? [] : [{ x, y: 400 }] });
  await tick("touchStart", 0, 190); for (const n of [1, 2, 3, 4]) await tick("touchMove", n, 190 - n * 15); await tick("touchEnd", 5); await page.waitForTimeout(100); await settled(page); check(await chosen(page) === names[(from + 1) % 5], "a flick is enough");
  await touch("touchStart", 300, 400); for (let i = 1; i < 7; i++) { await touch("touchMove", 300 - i * 18, 400); await page.waitForTimeout(16); } await page.screenshot({ path: `${SHOTS}/home-375x812-pull.png` }); await touch("touchCancel"); await settled(page);
  check(page.problems.filter((p) => !/503|404|ERR_FAILED/.test(p)).length === 0, "console: " + page.problems.join(" | "));
  await page.context().close();

  // The keyboard, on a computer.
  const desk = await open([1440, 900]); await settled(desk);
  for (let i = 0; i < 3; i++) await desk.keyboard.press("Tab"); await desk.keyboard.press("ArrowRight");
  check(await desk.evaluate(() => document.activeElement.id) === "tab-blackjack", "arrows in the strip take the focus along: " + await desk.evaluate(() => document.activeElement.id));
  await settled(desk); await desk.screenshot({ path: `${SHOTS}/home-1440x900-focus.png` });
  await desk.keyboard.press("End"); check(await chosen(desk) === "Liar's Dice", "End goes to the last game");
  for (let i = 0; i < 25; i++) await desk.keyboard.press("ArrowLeft");
  await settled(desk); check(await chosen(desk) === "Liar's Dice", "25 fast presses end where they should: " + await chosen(desk));
  await desk.getByRole("tab", { name: "Poker" }).click(); await settled(desk); await desk.keyboard.press("Enter"); await desk.waitForURL(new RegExp(`/p/${IDS}$`));
  await home(desk, "#bluff"); await desk.reload(); await settled(desk);
  // A mouse can pull too, and a resize puts everything right.
  await desk.mouse.move(900, 300); await desk.mouse.down(); await desk.mouse.move(500, 310, { steps: 8 }); await desk.mouse.up(); await settled(desk); check(await chosen(desk) === "Blackjack", "a mouse can pull");
  await desk.setViewportSize({ width: 900, height: 1100 }); await desk.waitForTimeout(100); check(!(await audit(desk)).length, "after a resize: " + (await audit(desk)).join(" | "));
  // A gamepad, played by the test.
  await desk.evaluate(() => { const b = Array.from({ length: 17 }, () => ({ pressed: false })); window.b = b; Object.defineProperty(navigator, "getGamepads", { value: () => [{ buttons: b, axes: [0, 0] }] }); dispatchEvent(new Event("gamepadconnected")); });
  await desk.evaluate(() => { b[15].pressed = true; }); await desk.waitForTimeout(250); await desk.evaluate(() => { b[15].pressed = false; }); await settled(desk);
  check(await chosen(desk) === "Poker", "a gamepad moves one game a press: " + await chosen(desk));
  await desk.evaluate(() => { b[0].pressed = true; }); await desk.waitForURL(new RegExp(`/p/${IDS}$`));
  check(!desk.problems.length, "console on a computer: " + desk.problems.join(" | ")); await desk.context().close();

  // Reduced motion: nothing moves, everything still works.
  const still = await open([375, 812], { reducedMotion: "reduce" });
  await still.getByRole("tab", { name: "Poker" }).tap();
  check(await still.evaluate(() => !document.getAnimations().length && document.querySelectorAll(".shot").length === 1), "reduced motion: nothing moves"); check(await chosen(still) === "Poker", "reduced motion: the choice is there at once");
  await still.context().close();
}
}

// Whatever happens, the browser is closed.
try {
  if (process.argv[2] === "stills") await stills(process.argv[3]);
  else { await checks(); console.log(failed ? `${failed} FAILED` : "all good"); }
} catch (e) { failed++; console.log("STOPPED", e.stack); } finally { await k.done(); }
process.exit(failed ? 1 : 0);
