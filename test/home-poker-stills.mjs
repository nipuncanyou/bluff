// Draws the pictures of the real poker table used on the home page: node test/home-poker-stills.mjs
// One picture of the table before the board, then the five board cards cut out where they lie. Run it again when the table's look changes.
import { writeFileSync, readFileSync } from "node:fs";
import { setup } from "./ui-kit.mjs";

const OUT = new URL("../public/home/", import.meta.url).pathname, DPR = 2, PLATE_W = 1500;
const VIEW = { width: 1180, height: 1000 }, CROP = { x: 0, y: 132, width: 1180, height: 600 }; // the part of the view that becomes the picture
const HOLE = ["AS", "KS"], BOARD = ["QS", "4H", "10S", "9D", "JS"];
const seats = ["You", "Riya", "Dev", "Ananya"].map((name, i) => ({ id: "p" + i, name, bot: false, online: true, photo: null }));
const state = (board) => ({ id: "fixture1", hostId: "p0", youId: "p0", seats, chat: [], log: [], game: {
  hand: 12, phase: "bet", street: board.length ? "river" : "preflop", actionSeq: 40 + board.length, settings: { smallBlind: 5, bigBlind: 10, minBuy: 200, maxBuy: 2000, rebuy: true, turnTime: 30, autoStart: true },
  button: "p1", blinds: { small: "p2", big: "p3" }, board, pots: [{ amount: 1860, ids: seats.map((s) => s.id) }], toCall: 0, minTo: 10, turn: null, lastAct: null, can: null, canShow: false, canRebuy: false, results: null, returned: null,
  proof: { root: "0".repeat(64), seen: [] }, deadline: null,
  players: seats.map((s, i) => ({ id: s.id, name: s.name, spot: i * 2, chips: 1240 - i * 135, bet: 0, total: 465, state: "in", sittingOut: false, bought: 1000, cards: i ? [null, null] : HOLE, shown: false, handName: null, last: null })) } });

const k = await setup();
const page = await (await k.browser.newContext({ viewport: VIEW, deviceScaleFactor: DPR, reducedMotion: "reduce" })).newPage();
let sock; const file = readFileSync(new URL("../public/poker/index.html", import.meta.url));
await page.route(/\/p\/fixture1$/, (r) => r.fulfill({ body: file, contentType: "text/html; charset=utf-8" }));
await page.routeWebSocket(/\/ws/, (ws) => { sock = ws; ws.onMessage((m) => { if (JSON.parse(m).t !== "hello") return; ws.send(JSON.stringify({ t: "welcome", id: "p0", token: "tok", now: Date.now() })); ws.send(JSON.stringify({ t: "state", now: Date.now(), room: state([]) })); }); });
await page.goto(k.base + "/p/fixture1");
await page.waitForFunction(() => window.__scene, null, { timeout: 30000 });
await page.evaluate(() => { document.getElementById("app").style.opacity = "0"; });
const shots = [];
for (const board of [[], BOARD]) {
  sock.send(JSON.stringify({ t: "state", now: Date.now(), room: state(board) }));
  await page.waitForTimeout(900);
  await page.waitForFunction(() => { const s = window.__scene; return typeof s.idle === "function" ? s.idle() : s.idle; }, null, { timeout: 25000 });
  await page.waitForTimeout(400);
  shots.push("data:image/png;base64," + (await page.screenshot({ type: "png", clip: CROP })).toString("base64"));
}
writeFileSync("test/shots/home-poker-full.png", Buffer.from(shots[1].split(",")[1], "base64"));

const lab = await (await k.browser.newContext()).newPage();
const made = await lab.evaluate(async ({ shots, PLATE_W }) => {
  const imgs = await Promise.all(shots.map((src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; })));
  const W = imgs[0].width, H = imgs[0].height, scale = PLATE_W / W;
  const px = imgs.map((img) => { const c = new OffscreenCanvas(W, H), x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0); return x.getImageData(0, 0, W, H).data; });
  const diff = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) diff[i] = Math.max(...[0, 1, 2].map((c) => Math.abs(px[0][i * 4 + c] - px[1][i * 4 + c])));
  const small = (src, w, h, q) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(src, 0, 0, w, h); return c.toDataURL("image/webp", q); };
  // Connected areas that clearly changed: the five cards.
  const seen = new Uint8Array(W * H), areas = [];
  for (let s = 0; s < W * H; s++) {
    if (seen[s] || diff[s] < 60) continue;
    const box = { x0: W, y0: H, x1: 0, y1: 0, n: 0 }, stack = [s]; seen[s] = 1;
    while (stack.length) { const i = stack.pop(), x = i % W, y = (i / W) | 0; box.n++; box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y);
      for (const j of [i - 1, i + 1, i - W, i + W]) if (j >= 0 && j < W * H && !seen[j] && diff[j] >= 60) { seen[j] = 1; stack.push(j); } }
    if (box.n > 4000) areas.push(box);
  }
  // The discard pile also changes; it is smaller than any board card and simply stays in the picture.
  areas.sort((a, b) => b.n - a.n).splice(5);
  areas.sort((a, b) => a.x0 - b.x0);
  const cards = areas.map((a) => {
    const m = 6, x0 = a.x0 - m, y0 = a.y0 - m, w = a.x1 - a.x0 + 1 + 2 * m, h = a.y1 - a.y0 + 1 + 2 * m, at = (x, y) => diff[(y + y0) * W + x + x0];
    const rows = new Uint8Array(w * h), cols = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) { let f = -1, l = -1; for (let x = 0; x < w; x++) if (at(x, y) > 60) { if (f < 0) f = x; l = x; } for (let x = f; f >= 0 && x <= l; x++) rows[y * w + x] = 1; }
    for (let x = 0; x < w; x++) { let f = -1, l = -1; for (let y = 0; y < h; y++) if (at(x, y) > 60) { if (f < 0) f = y; l = y; } for (let y = f; f >= 0 && y <= l; y++) cols[y * w + x] = 1; }
    const c = new OffscreenCanvas(w, h), cx = c.getContext("2d"), part = cx.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = ((y + y0) * W + x + x0) * 4, j = (y * w + x) * 4; for (let q = 0; q < 3; q++) part.data[j + q] = px[1][i + q]; part.data[j + 3] = rows[y * w + x] && cols[y * w + x] ? 255 : Math.min(255, Math.max(0, (at(x, y) - 4) * 9)); }
    cx.putImageData(part, 0, 0);
    return { src: small(c, Math.round(w * scale), Math.round(h * scale), 0.86), x: x0 / W * 100, y: y0 / H * 100, w: w / W * 100, h: h / H * 100 };
  });
  // The table without the board: the finished picture, with the felt put back where the cards lie.
  const plate = new OffscreenCanvas(W, H), p2 = plate.getContext("2d"); p2.drawImage(imgs[1], 0, 0);
  for (const a of areas) { const m = 26, b = [a.x0 - m, a.y0 - m, a.x1 - a.x0 + 2 * m, a.y1 - a.y0 + 2 * m]; p2.drawImage(imgs[0], ...b, ...b); }
  return { plate: small(plate, PLATE_W, Math.round(H * scale), 0.8), ratio: W / H, cards };
}, { shots, PLATE_W });
await k.done();
const bytes = (u) => Buffer.from(u.split(",")[1], "base64"), r = (n) => Math.round(n * 100) / 100;
if (made.cards.length !== 5) { console.log("FAILED: found", made.cards.length, "cards"); process.exit(1); }
writeFileSync(OUT + "poker.webp", bytes(made.plate));
const list = made.cards.map((c, i) => { writeFileSync(`${OUT}board${i + 1}.webp`, bytes(c.src)); return { src: `/home/board${i + 1}.webp`, x: r(c.x), y: r(c.y), w: r(c.w), h: r(c.h) }; });
writeFileSync(OUT + "poker-stills.js", `// Made by test/home-poker-stills.mjs from the real poker table. Do not edit by hand.\nexport const POKER = { src: "/home/poker.webp", ratio: ${Math.round(made.ratio * 1000) / 1000} };\nexport const BOARD = [\n${list.map((c) => "  " + JSON.stringify(c)).join(",\n")},\n];\n`);
console.log("poker.webp", bytes(made.plate).length, JSON.stringify(list));
