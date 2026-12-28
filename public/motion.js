// Game motion. Real cards on the table are moved from where they came from to where they now are,
// so nothing here changes the game: skip every animation and the screen is already right.
const calm = matchMedia("(prefers-reduced-motion: reduce)");
export const still = () => calm.matches || document.hidden;

/* The reveal: cards turn one by one, then the verdict lands, then the pile moves. Milliseconds. */
const gap = (n) => Math.min(170, 900 / n);
export const turnAt = (i, n) => 350 + i * gap(n);
export const verdictAt = (n) => turnAt(n - 1, n) + 480;
export const pileAt = (n) => verdictAt(n) + 800;

const one = (q) => document.querySelector(q);
const all = (q) => [...document.querySelectorAll(q)];
const box = (el) => { const r = el?.getBoundingClientRect(); return r?.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height } : null; };
const seatOf = (id) => one(`[data-seat="${id}"]`);
const seatBox = (id) => box(seatOf(id)?.querySelector(".held")) || box(seatOf(id));
const table = () => box(one(".table"));
const EASE = "cubic-bezier(.22,.7,.2,1)";

function fly(el, from, { delay = 0, time = 420, spin = 0, lift = 40, size } = {}) {
  const to = box(el);
  if (!to || !from || !el.animate) return;
  const x = from.x - to.x, y = from.y - to.y, s = size || Math.max(0.3, Math.min(1.6, from.w / to.w));
  el.animate([
    { translate: `${x}px ${y}px`, scale: s, rotate: `${spin}deg` },
    { translate: `${x * 0.42}px ${y * 0.42 - lift}px`, scale: Math.max(1, s) * 1.12, rotate: `${spin * 0.4}deg`, offset: 0.45 },
    { translate: "0px 0px", scale: 1, rotate: "0deg" },
  ], { duration: time, delay, easing: EASE, fill: "backwards" });
}

/* Loose cards that belong to nobody once they land. */
function loose(from, to, n, { step = 45, time = 460, w = 46, fade = true, spin = 160 } = {}) {
  if (!from || !to) return;
  for (let i = 0; i < n; i++) {
    const el = document.createElement("i");
    el.className = "back loose";
    el.setAttribute("aria-hidden", "true");
    Object.assign(el.style, { width: `${w}px`, height: `${w * 1.4}px`, left: `${from.x - w / 2}px`, top: `${from.y - w * 0.7}px` });
    document.body.append(el);
    const j = (i - (n - 1) / 2) * 7;
    const run = el.animate([
      { transform: `translate(${j}px,${-Math.abs(j) / 2}px) rotate(${j}deg)`, opacity: 1 },
      { transform: `translate(${to.x - from.x}px,${to.y - from.y}px) rotate(${spin + j}deg) scale(.6)`, opacity: fade ? 0.2 : 1 },
    ], { duration: time, delay: i * step, easing: "cubic-bezier(.5,0,.6,1)", fill: "both" });
    run.onfinish = run.oncancel = () => el.remove();
  }
}

const nudge = (el, frames, duration = 260) => el?.animate?.(frames, { duration, easing: "ease-out" });
export const shake = (px = 7) => { if (!still()) nudge(one(".play"), [0, -px, px, -px / 2, px / 2, 0].map((d) => ({ translate: `${d}px ${Math.abs(d) / 3}px` })), 340); };

/* The hand clips cards that run past it, except while cards are in the air. */
let landing = 0;
function openHand(ms) {
  const el = one(".hand");
  if (!el) return;
  el.dataset.fly = "1";
  clearTimeout(landing);
  landing = setTimeout(() => { for (const x of all(".hand")) delete x.dataset.fly; }, ms);
}

/* Called when news arrives, before the screen changes: remember where the cards are. */
let plays = new Map();
let swept = null;
export function before(e, you) {
  if (still()) return;
  if (e.type === "play") {
    const picked = e.playerId === you ? all(".hand .card.on").map(box) : [];
    plays.set(e.playerId, picked.length ? picked : [e.playerId === you ? box(one(".hand")) : seatBox(e.playerId)]);
  } else if (e.type === "pass") {
    nudge(seatOf(e.playerId), [{ translate: "0 0" }, { translate: "0 7px" }, { translate: "0 -3px" }, { translate: "0 0" }]);
  } else if (e.type === "aside") {
    swept = all(".pile .back").map(box).filter(Boolean).slice(-10);
  }
}

/* Called right after the screen changed. Returns true if cards went down on the pile. */
export function after(lastPlay) {
  const t = table();
  if (swept && t) {
    swept.forEach((r, i) => loose(r, { x: innerWidth + 120, y: t.y - 60 + i * 12 }, 1, { w: Math.min(r.w, 80), time: 420 + i * 25, fade: false, spin: 240 }));
    swept = null;
  }
  const from = lastPlay && plays.get(lastPlay.playerId);
  plays = new Map();
  if (!from?.[0]) return false;
  const down = all(`.pile [data-play="${lastPlay.id}"]`);
  down.forEach((el, i) => fly(el, from[i % from.length], { delay: i * Math.min(60, 360 / down.length), spin: (i % 2 ? 1 : -1) * 150 }));
  return true;
}

export function deal(you) {
  const t = table();
  if (still() || !t) return 0;
  const mine = all(".hand .card");
  const step = Math.min(38, 1000 / Math.max(1, mine.length));
  openHand(mine.length * step + 520);
  mine.forEach((el, i) => fly(el, { ...t, w: 50 }, { delay: i * step, time: 440, spin: -120, lift: 30, size: 0.5 }));
  all("[data-seat]").filter((el) => el.dataset.seat !== you).forEach((el, k) => {
    for (let r = 0; r < 3; r++) setTimeout(() => loose(t, box(el), 2, { w: 40, time: 380 }), k * 70 + r * 230);
  });
  return Math.min(9, mine.length);
}

/* The pile goes to whoever takes it. */
export function give(takerId, you, n) {
  const t = table();
  if (still() || !t) return;
  if (takerId === you) {
    const got = all(".hand .card.got");
    const step = Math.min(70, 700 / Math.max(1, got.length));
    openHand(got.length * step + 560);
    got.forEach((el, i) => fly(el, { ...t, w: 60 }, { delay: i * step, time: 480, spin: i % 2 ? 90 : -90, size: 0.9 }));
  } else {
    loose(t, seatBox(takerId), Math.min(12, n), { w: 60 });
  }
}

/* The winner's cascade: cards tumble down the screen and leave a trail that fades. */
const SUIT = {
  S: "M12 1.8C16.4 7 22 10.2 22 14.6c0 2.7-2 4.5-4.3 4.5-1.9 0-3.500-1-4.600-2.700.2 2.700 1 4.500 2.700 5.800H8.200c1.700-1.300 2.500-3.100 2.700-5.800-1.100 1.700-2.700 2.700-4.600 2.700C4 19.100 2 17.300 2 14.600 2 10.200 7.600 7 12 1.800z",
  H: "M12 21.500C5.200 15.800 2 12 2 8.100 2 5 4.300 2.800 7 2.800c2.200 0 4 1.300 5 3.400 1-2.100 2.800-3.400 5-3.400 2.700 0 5 2.200 5 5.300 0 3.900-3.200 7.700-10 13.400z",
  D: "M12 1.500 20.500 12 12 22.500 3.500 12z",
};
export function cascade() {
  if (still()) return;
  one("canvas.win")?.remove();
  const el = document.createElement("canvas");
  el.className = "win";
  el.setAttribute("aria-hidden", "true");
  const k = Math.min(1.5, devicePixelRatio || 1);
  el.width = innerWidth * k; el.height = innerHeight * k;
  document.body.append(el);
  const c = el.getContext("2d");
  const w = Math.max(54, Math.min(92, innerWidth * 0.1)), tall = w * 1.4;
  const ranks = ["K", "Q", "J", "A"], suits = ["S", "H", "D"];
  const shape = Object.fromEntries(suits.map((s) => [s, new Path2D(SUIT[s])]));
  const list = Array.from({ length: 16 }, (_, i) => ({
    at: i * 150, r: ranks[i % 4], s: suits[i % 3], x: innerWidth * (0.12 + 0.76 * ((i * 0.618) % 1)), y: -tall,
    vx: (i % 2 ? 1 : -1) * (120 + (i * 53) % 190), vy: 60,
  }));
  const start = performance.now();
  let last = start;
  const stop = () => { el.remove(); removeEventListener("pointerdown", stop); };
  addEventListener("pointerdown", stop);
  const frame = (now) => {
    if (!el.isConnected) return;
    const dt = Math.min(0.033, (now - last) / 1000), age = now - start;
    last = now;
    c.setTransform(k, 0, 0, k, 0, 0);
    c.globalCompositeOperation = "destination-out";
    c.fillStyle = "rgba(0,0,0,.09)";
    c.fillRect(0, 0, innerWidth, innerHeight);
    c.globalCompositeOperation = "source-over";
    for (const p of list) {
      if (age < p.at || age > 4600) continue;
      p.vy += 1500 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.y > innerHeight - tall && p.vy > 0) { p.y = innerHeight - tall; p.vy *= -0.76; }
      const red = p.s !== "S";
      c.fillStyle = "#fff"; c.strokeStyle = "#14110F"; c.lineWidth = 1;
      c.fillRect(p.x, p.y, w, tall); c.strokeRect(p.x, p.y, w, tall);
      c.fillStyle = red ? "#C4161C" : "#14110F";
      c.font = `900 ${w * 0.34}px "Archivo Variable"`;
      c.fillText(p.r, p.x + w * 0.07, p.y + w * 0.34);
      c.save(); c.translate(p.x + w * 0.24, p.y + tall * 0.36); c.scale(w * 0.55 / 24, w * 0.55 / 24); c.fill(shape[p.s]); c.restore();
    }
    if (age > 5600) return stop();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  setTimeout(stop, 5700);
}
