// Game motion. Real cards on the table are moved from where they came from to where they now are,
// so nothing here changes the game: skip every animation and the screen is already right.
const calm = matchMedia("(prefers-reduced-motion: reduce)");
export const still = () => calm.matches || document.hidden;

/* The reveal: cards turn one by one, the last one takes its time, then the verdict lands, then the
   pile moves. Milliseconds. The slow turn itself is in style.css. */
const gap = (n) => Math.min(170, 900 / n);
export const turnAt = (i, n) => 380 + i * gap(n) + (i === n - 1 ? 120 : 0);
export const flipAt = (i, n) => turnAt(i, n) + (i === n - 1 ? 420 : 120);
export const verdictAt = (n) => turnAt(n - 1, n) + 820;
export const pileAt = (n) => verdictAt(n) + 800;

/* Fetched ahead, so the first deal has its pictures. */
addEventListener("load", () => {
  for (const name of ["back", ...["J", "Q", "K"].flatMap((r) => [..."SHDC"].map((s) => r + s))]) new Image().src = `/cards/${name}.svg`;
});

const one = (q) => document.querySelector(q);
const all = (q) => [...document.querySelectorAll(q)];
const box = (el) => { const r = el?.getBoundingClientRect(); return r?.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2, w: el.offsetWidth || r.width, h: el.offsetHeight || r.height } : null; };
const seatOf = (id) => one(`[data-seat="${id}"]`);
const seatBox = (id) => box(seatOf(id)?.querySelector(".held")) || box(seatOf(id));
const table = () => box(one(".pile")) || box(one(".table"));

/* Where a card rests, and how far its own transform puts its middle from the point it turns around. */
function rest(el) {
  const to = box(el);
  if (!to) return null;
  const css = getComputedStyle(el);
  const m = new DOMMatrix(css.transform === "none" ? "" : css.transform);
  const [ox, oy] = css.transformOrigin.split(" ").map(parseFloat);
  const x = to.w / 2 - ox, y = to.h / 2 - oy;
  return { ...to, vx: m.a * x + m.c * y + m.e, vy: m.b * x + m.d * y + m.f };
}

/* One toss: leaves fast, arcs, turns, and slaps down at HIT of its time with a small give.
   flip: the card also turns over on the way, and shows its other side from FLIP on. */
const HIT = 0.8, FLIP = 0.36, STEPS = 14;
function path(from, to, { spin, lift, flip }) {
  const out = [];
  for (let i = 0; i <= STEPS; i++) {
    const t = i / STEPS, u = Math.min(1, t / HIT);
    const p = u * (1.7 - 0.7 * u), up = Math.sin(Math.PI * u);
    const give = t > HIT ? 0.06 * Math.sin(Math.PI * (t - HIT) / (1 - HIT)) : 0;
    const s = (from.w / to.w * (1 - p) + p) * (1 + 0.14 * up) - give;
    const sx = flip ? s * Math.max(0.03, Math.abs(Math.cos(Math.PI * Math.min(1, t / FLIP / 2)))) : s;
    const a = spin * (1 - p) * Math.PI / 180;
    const x = to.vx * sx, y = to.vy * s;
    out.push({
      translate: `${((from.x - to.x) * (1 - p) + to.vx - x * Math.cos(a) + y * Math.sin(a)).toFixed(2)}px ${((from.y - to.y) * (1 - p) - lift * up + to.vy - x * Math.sin(a) - y * Math.cos(a)).toFixed(2)}px`,
      rotate: `${(spin * (1 - p)).toFixed(2)}deg`,
      scale: `${sx.toFixed(4)} ${s.toFixed(4)}`,
    });
  }
  return out;
}

/* list: [{ el, from, delay, skin }]. Everything is measured before anything starts to move.
   skin is laid over the card for the first half of the flip, then taken away. */
function toss(list, { time = 380, spin = 0, lift = 26, hide = false } = {}) {
  const go = list.map((c) => ({ ...c, to: rest(c.el) })).filter((c) => c.to && c.from && c.el.animate);
  go.forEach(({ el, from, to, delay = 0, skin }, i) => {
    const turn = typeof spin === "function" ? spin(i) : spin;
    el.animate(path(from, to, { spin: turn, lift, flip: !!skin }), { duration: time, delay, fill: "backwards" });
    if (hide && delay) el.animate([{ opacity: 0 }, { opacity: 0 }], { duration: delay });
    if (!skin) return;
    el.append(skin);
    const run = skin.animate([{ opacity: 1 }, { opacity: 1, offset: FLIP }, { opacity: 0, offset: FLIP }, { opacity: 0 }], { duration: time, delay, fill: "both" });
    run.onfinish = run.oncancel = () => skin.remove();
  });
}

const backSkin = () => { const el = document.createElement("i"); el.className = "back skin"; return el; };
function faceSkin(card, w) {
  const el = document.createElement("span");
  el.className = "card skin" + (card.classList.contains("red") ? " red" : "");
  el.style.setProperty("--cw", `${w}px`);
  el.append(...card.cloneNode(true).childNodes);
  return el;
}

/* Loose cards that belong to nobody once they land. */
function looseCard(at, w) {
  const el = document.createElement("i");
  el.className = "back loose";
  el.setAttribute("aria-hidden", "true");
  Object.assign(el.style, { width: `${w}px`, height: `${w * 1.4}px`, left: `${at.x - w / 2}px`, top: `${at.y - w * 0.7}px` });
  document.body.append(el);
  return el;
}
function toSeat(froms, to, n, { step = 45, time = 400, w = 34 } = {}) {
  if (!to) return;
  const list = Array.from({ length: n }, (_, i) => ({ el: looseCard(to, w), from: froms[i % froms.length], delay: i * step }));
  toss(list, { time, spin: (i) => 150 + i * 9, lift: 30, hide: true });
  for (const { el, delay } of list) {
    const run = el.animate([{ opacity: 1 }, { opacity: 0 }], { delay: delay + time * HIT, duration: time * (1 - HIT), fill: "forwards" });
    run.onfinish = run.oncancel = () => el.remove();
  }
}
function sweep(from, to, time) {
  const el = looseCard(from, Math.min(from.w, 90));
  const run = el.animate([
    { transform: "none" },
    { transform: "translate(-14px,0) rotate(-6deg)", offset: 0.22, easing: "cubic-bezier(.5,0,.8,.6)" },
    { transform: `translate(${to.x - from.x}px,${to.y - from.y}px) rotate(200deg)` },
  ], { duration: time, easing: "ease-out", fill: "both" });
  run.onfinish = run.oncancel = () => el.remove();
}

const nudge = (el, frames, duration = 260, delay = 0) => el?.animate?.(frames, { duration, delay, easing: "ease-out" });
export const shake = (px = 7) => { if (!still()) nudge(one(".play"), [0, -px, px, -px / 2, px / 2, 0].map((d) => ({ translate: `${d}px ${Math.abs(d) / 3}px` })), 340); };

/* The turn is a frame that travels from seat to seat, or to and from your own status bar. */
function hop(from, to, mine) {
  if (!from || !to) return;
  const { w, h } = mine ? from : to;
  const el = document.createElement("i");
  el.className = "hop";
  el.setAttribute("aria-hidden", "true");
  Object.assign(el.style, { width: `${w}px`, height: `${h}px`, left: `${to.x - w / 2}px`, top: `${to.y - h / 2}px` });
  document.body.append(el);
  const run = el.animate([
    { translate: `${from.x - to.x}px ${from.y - to.y}px`, opacity: 1 },
    { translate: "0px 0px", opacity: 1, offset: 0.8 },
    { translate: "0px 0px", opacity: 0 },
  ], { duration: 300, easing: "cubic-bezier(.4,0,.2,1)", fill: "both" });
  run.onfinish = run.oncancel = () => el.remove();
}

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
let called = null;
let turned = null;
export function before(e, you) {
  if (still()) return;
  const mine = e.playerId === you;
  if (e.type === "play" || e.type === "pass") turned = { mine, at: box(mine ? one(".status") : seatOf(e.playerId)) };
  if (e.type === "play") {
    const picked = mine ? all(".hand .card.on") : [];
    // Cards the clock played for you are not the ones you had picked.
    plays.set(e.playerId, picked.length === e.count ? picked.map((el) => ({ at: box(el), el })) : [{ at: mine ? { ...box(one(".hand")), w: 60 } : seatBox(e.playerId) }]);
  } else if (e.type === "pass") {
    nudge(seatOf(e.playerId), [{ translate: "0 0" }, { translate: "0 7px" }, { translate: "0 -3px" }, { translate: "0 0" }]);
  } else if (e.type === "aside") {
    swept = all(".pile .back").map(box).filter(Boolean).slice(-10);
  } else if (e.type === "call") {
    const cards = all(".pile .back");
    const id = cards.at(-1)?.dataset.play;
    called = cards.filter((el) => el.dataset.play === id).map(box).filter(Boolean);
  }
}

/* Called right after the screen changed. Returns true if cards went down on the pile. */
export function after(lastPlay) {
  const from = lastPlay && plays.get(lastPlay.playerId);
  const was = { swept, called, turned };
  plays = new Map();
  swept = called = turned = null;
  const shown = one(".reveal");
  if (!shown) for (const el of all("[data-takes]")) delete el.dataset.takes;
  if (still()) return false;
  const t = table();
  if (was.swept && t) was.swept.forEach((r, i) => sweep(r, { x: innerWidth + 140, y: t.y - 50 + i * 12 }, 460 + i * 22));
  // The called cards slide from the pile to where they will be turned over.
  if (shown && was.called?.length) toss(all(".shown .turn").map((el, i) => ({ el, from: was.called[i % was.called.length] })), { time: 330, lift: 10 });
  if (was.turned?.at && !shown) {
    const el = one(".seat.turn") || one(".status.mine");
    const mine = !!el?.matches(".status");
    if (el && !(mine && was.turned.mine)) hop(was.turned.at, box(el), mine);
  }
  if (!from?.[0]?.at) return false;
  const down = all(`.pile [data-play="${lastPlay.id}"]`);
  if (!down.length) return false;
  const step = Math.min(50, 260 / down.length), time = 390;
  const own = !!from[0].el;
  toss(down.map((el, i) => {
    const f = from[i % from.length];
    return { el, from: f.at, delay: i * step, skin: f.el && faceSkin(f.el, el.offsetWidth) };
  }), { spin: own ? (i) => (i - (down.length - 1) / 2) * 24 : (i) => 100 + i * 12, lift: own ? 34 : 14, time });
  // The heap gives when the last card hits it, more for a bigger play.
  const hard = Math.min(4, down.length);
  const land = (down.length - 1) * step + time * HIT;
  nudge(one(".pile"), [{ translate: "0 0", scale: 1 }, { translate: `0 ${2 + hard}px`, scale: 0.98 - hard * 0.01 }, { translate: "0 0", scale: 1 }], 180, land);
  if (down.length > 3) setTimeout(shake, land, 4);
  return true;
}

export function deal(you) {
  const t = table();
  if (still() || !t) return 0;
  const deck = { ...t, w: Math.min(76, t.h * 0.62) };
  const mine = all(".hand .card");
  const span = 780, time = 400;
  openHand(span + time + 60);
  const list = mine.map((el, i) => ({ el, from: deck, delay: i * span / mine.length, skin: backSkin() }));
  all("[data-seat]").filter((el) => el.dataset.seat !== you).forEach((seat, k) => {
    const held = [...seat.querySelectorAll(".held .back")];
    if (held[0]?.offsetWidth) held.forEach((el, i) => list.push({ el, from: deck, delay: i * span / held.length + k * 22 }));
    else toSeat([deck], box(seat), 5, { step: span / 5, w: 26 });
  });
  toss(list, { time, spin: 180, lift: 16 });
  return Math.min(9, mine.length);
}

/* The pile goes to whoever takes it, starting from the cards that were turned over. */
export function give(takerId, you, n) {
  const t = table();
  if (still() || !t) return;
  const cards = all(".shown .turn").map(box).filter(Boolean);
  const froms = cards.length ? cards : [{ ...t, w: 60 }];
  if (takerId === you) {
    const got = all(".hand .card.got");
    const step = Math.min(70, 700 / Math.max(1, got.length));
    openHand(got.length * step + 480);
    toss(got.map((el, i) => ({ el, from: froms[i % froms.length], delay: i * step, skin: backSkin() })), { time: 420, spin: (i) => (i % 2 ? 40 : -40), lift: 24, hide: true });
  } else {
    const seat = seatOf(takerId);
    const count = Math.min(12, n);
    if (!seat) return;
    seat.dataset.takes = "1"; // lifts the seat over the reveal, where there is room for it
    toSeat(froms, box(seat), count);
    nudge(seat, [{ scale: 0.6, opacity: 0 }, { scale: 1, opacity: 1 }], 180);
    nudge(seat.querySelector(".count"), [{ scale: 1.7 }, { scale: 1 }], 260, (count - 1) * 45 + 400 * HIT);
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
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  // Old trails never fade out completely by themselves.
  el.animate([{ opacity: 1 }, { opacity: 0 }], { delay: 4300, duration: 500, fill: "forwards" });
  setTimeout(stop, 4800);
}
