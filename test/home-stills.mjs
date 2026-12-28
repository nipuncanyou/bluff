// Draws the pictures of the real blackjack table used on the home page: node test/home-stills.mjs
// One picture of the table before the cards, then each card cut out where it lands, so the page can slide them in
// without loading the 3D table. Run it again whenever the table's look changes.
import { writeFileSync } from "node:fs";
import { setup } from "./ui-kit.mjs";

const OUT = new URL("../public/home/", import.meta.url).pathname;
const VIEW = { width: 1400, height: 1000 }, DPR = 2;
const CROP = { x: 100, y: 0, w: 1200, h: 800 }; // the part of the view that becomes the picture
const PLATE_W = 1680; // pixels across in the saved picture
const SHOE = { x: 1040, y: 236 }; // where cards leave the shoe, in the view
const BET = 760, CHIPS = 1240;

const k = await setup();
const page = await (await k.browser.newContext({ viewport: VIEW, deviceScaleFactor: DPR, reducedMotion: "reduce" })).newPage();
const seats = [{ id: "p0", name: "You", bot: false, online: true, photo: null }];
const state = (dealer, cards) => ({ id: "fixture1", hostId: "p0", youId: "p0", seats, chat: [], log: [],
  game: { phase: "deal", round: 1, turn: null, deadline: null, dealer, can: { hit: false, stand: false, double: false, split: false },
    players: [{ id: "p0", spot: 0, chips: CHIPS, refills: 0, bet: BET, last: BET, hands: [{ cards, bet: BET, over: false, result: null, paid: 0 }] }] } });
const STEPS = [state([], []), state([], ["AS0"]), state(["9H0"], ["AS0"]), state(["9H0"], ["AS0", "KH0"]), state(["9H0", null], ["AS0", "KH0"])];
let sock;
await page.routeWebSocket(/\/ws/, (ws) => { sock = ws; ws.onMessage((m) => { if (JSON.parse(m).t !== "hello") return; ws.send(JSON.stringify({ t: "welcome", id: "p0", token: "tok", now: Date.now() })); ws.send(JSON.stringify({ t: "state", now: Date.now(), room: STEPS[0] })); }); });
await page.goto(k.base + "/b/fixture1");
await page.waitForFunction(() => window.__scene, null, { timeout: 30000 });
await page.evaluate(() => { document.getElementById("app").style.visibility = "hidden"; });
const shots = [];
for (const room of STEPS) {
  sock.send(JSON.stringify({ t: "state", now: Date.now(), room }));
  await page.waitForTimeout(700);
  await page.waitForFunction(() => window.__scene.idle(), null, { timeout: 15000 });
  await page.waitForTimeout(300);
  shots.push("data:image/png;base64," + (await page.screenshot({ type: "png", clip: { x: CROP.x, y: CROP.y, width: CROP.w, height: CROP.h } })).toString("base64"));
}

// The cutting is done in a blank page, where a canvas may be read back.
const lab = await (await k.browser.newContext()).newPage();
const made = await lab.evaluate(async ({ shots, PLATE_W }) => {
  const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
  const imgs = await Promise.all(shots.map(load));
  const W = imgs[0].width, H = imgs[0].height, scale = PLATE_W / W;
  const pixels = (img) => { const c = new OffscreenCanvas(W, H), x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0); return x.getImageData(0, 0, W, H); };
  const data = imgs.map(pixels);
  const small = (source, w, h, type, q) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(source, 0, 0, w, h); return c.toDataURL(type, q); };
  const out = { plate: small(imgs[0], PLATE_W, Math.round(H * scale), "image/webp", 0.8), w: W, h: H, cards: [] };
  const STRONG = 30;
  const differ = (a, b) => { const d = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) d[i] = Math.max(Math.abs(a[i * 4] - b[i * 4]), Math.abs(a[i * 4 + 1] - b[i * 4 + 1]), Math.abs(a[i * 4 + 2] - b[i * 4 + 2])); return d; };
  /** The box around everything that changed, inside the rows from top to bottom. */
  const box = (diff, top = 0, bottom = H) => {
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    for (let y = top; y < bottom; y++) for (let x = 0; x < W; x++) if (diff[y * W + x] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return { x0: Math.max(0, x0 - 4), y0: Math.max(0, y0 - 4), x1: Math.min(W - 1, x1 + 4), y1: Math.min(H - 1, y1 + 4) };
  };
  /** Cuts one card out of a picture: solid between its first and last clearly changed pixel, its shadow left soft. */
  const cut = (img, diff, { x0, y0, x1, y1 }) => {
    const w = x1 - x0 + 1, h = y1 - y0 + 1, at = (x, y) => diff[(y + y0) * W + x + x0];
    const inRow = new Uint8Array(w * h), inCol = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) { let f = -1, l = -1; for (let x = 0; x < w; x++) if (at(x, y) > STRONG) { if (f < 0) f = x; l = x; } for (let x = f; f >= 0 && x <= l; x++) inRow[y * w + x] = 1; }
    for (let x = 0; x < w; x++) { let f = -1, l = -1; for (let y = 0; y < h; y++) if (at(x, y) > STRONG) { if (f < 0) f = y; l = y; } for (let y = f; f >= 0 && y <= l; y++) inCol[y * w + x] = 1; }
    const c = new OffscreenCanvas(w, h), cx = c.getContext("2d"), part = cx.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = ((y + y0) * W + x + x0) * 4, j = (y * w + x) * 4;
      part.data[j] = img[i]; part.data[j + 1] = img[i + 1]; part.data[j + 2] = img[i + 2];
      part.data[j + 3] = inRow[y * w + x] && inCol[y * w + x] ? 255 : Math.max(0, Math.min(255, (at(x, y) - 4) * 9));
    }
    cx.putImageData(part, 0, 0);
    return { src: small(c, Math.round(w * scale), Math.round(h * scale), "image/webp", 0.86), x0, y0, w, h, slide: 0 };
  };
  // The table spreads a hand around its middle, so the first card of each hand moves aside when the second lands.
  // First cards are cut where they first lie; second cards are cut from the finished table, at the far end of the pair.
  const px = data.map((d) => d.data), last = px[4], whole = differ(px[0], last), half = H >> 1;
  const first = [cut(px[1], differ(px[0], px[1]), box(differ(px[0], px[1]))), cut(px[2], differ(px[1], px[2]), box(differ(px[1], px[2])))];
  const second = first.map((one) => {
    const pair = one.y0 > half ? box(whole, half, H) : box(whole, 0, half);
    one.slide = pair.x0 - one.x0;
    return cut(last, whole, { ...pair, x0: pair.x1 - one.w + 1 });
  });
  out.cards = [first[0], first[1], second[0], second[1]];
  return out;
}, { shots, PLATE_W });
await k.done();

const bytes = (url) => Buffer.from(url.split(",")[1], "base64");
const pct = (n) => Math.round(n * 1e4) / 100;
writeFileSync(OUT + "table.webp", bytes(made.plate));
const list = made.cards.map((c, i) => {
  writeFileSync(`${OUT}card${i + 1}.webp`, bytes(c.src));
  const from = { x: (SHOE.x - CROP.x) * DPR, y: (SHOE.y - CROP.y) * DPR };
  // Place and size in percent of the picture; the way back to the shoe in card widths and heights.
  return { src: `/home/card${i + 1}.webp`, x: pct(c.x0 / made.w), y: pct(c.y0 / made.h), w: pct(c.w / made.w), h: pct(c.h / made.h),
    dx: Math.round((from.x - (c.x0 + c.w / 2)) / c.w * 100), dy: Math.round((from.y - (c.y0 + c.h / 2)) / c.h * 100), slide: Math.round(c.slide / c.w * 1000) / 10 };
});
writeFileSync(OUT + "stills.js", `// Made by test/home-stills.mjs from the real blackjack table. Do not edit by hand.\nexport const TABLE = { src: "/home/table.webp", ratio: ${Math.round(made.w / made.h * 1000) / 1000}, bet: ${BET} };\nexport const CARDS = ${JSON.stringify(list, null, 1).replace(/\n\s+(?!\{|\])/g, " ").replace(/\n\s+\{/g, "\n  {")};\n`);
console.log("table.webp", bytes(made.plate).length, list.map((c, i) => `card${i + 1} ${bytes(made.cards[i].src).length}b ${c.w}x${c.h}%`).join(", "));
