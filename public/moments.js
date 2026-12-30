// Short callouts over the pile: last card, streaks, places. They never take taps and
// never cover the claim. Everything comes from public counts and your own hand.
import { rankOf, place } from "./words.js";
import { still, verdictAt } from "./motion.js";
import * as sound from "./sound.js";

const HOLD = 1150;
const READ = 1900; // time to read a verdict before anything follows it
let queue = [];
let showing = null;
let waits = [];
let streak = {};
let game = 0;
let fib = null; // your own play, if it was a lie
let out = [];

const buzz = (p) => { if (!sound.muted && navigator.userActivation?.hasBeenActive) try { navigator.vibrate?.(p); } catch { /* not allowed */ } };

export function clear() {
  waits.forEach(clearTimeout);
  waits = [];
  queue = [];
  showing?.remove();
  showing = null;
}

function next() {
  const m = queue.shift();
  const table = document.querySelector(".table");
  if (!m || !table || document.hidden) { queue = []; return; }
  const t = table.getBoundingClientRect();
  const panel = document.querySelector(".reveal");
  const pile = (panel || document.querySelector(".heap") || table).getBoundingClientRect();
  const el = document.createElement("div");
  el.className = "moment" + (m.kind ? " " + m.kind : "") + (panel ? " full" : "") + (panel?.classList.contains("lie") ? " flip" : "");
  el.setAttribute("aria-hidden", "true");
  const small = document.createElement("span");
  const big = document.createElement("strong");
  small.textContent = m.small;
  big.textContent = m.big;
  el.append(small, big);
  const size = Math.min((t.width * 0.88) / (m.big.length * 0.8), m.kind === "own" ? 34 : panel ? 120 : 84, Math.max(30, t.height * (panel ? 0.42 : 0.24)));
  Object.assign(el.style, { left: `${t.left}px`, width: `${t.width}px`, top: `${pile.top + pile.height / 2}px`, fontSize: `${size}px` });
  if (panel) el.style.height = `${pile.height}px`;
  document.body.append(el);
  // Keep to the side of the claim the pile is on: callers still need to read it.
  const claim = document.querySelector(".claim")?.getBoundingClientRect();
  const under = claim && claim.top < pile.top;
  const half = el.offsetHeight / 2;
  const lo = (under ? claim.bottom : t.top) + half;
  const hi = (claim && !under ? claim.top : t.bottom) - half;
  el.style.top = `${Math.max(lo, Math.min(hi, pile.top + pile.height / 2))}px`;
  showing = el;
  sound.play(m.sound);
  if (m.buzz) buzz(m.buzz);
  if (!still()) {
    el.animate([{ transform: "translateY(-50%) scaleY(0)" }, { transform: `translateY(-50%) scaleY(${panel ? 1 : 1.12})`, offset: 0.7 }, { transform: "translateY(-50%)" }], { duration: 200, easing: "ease-out" });
    big.animate([{ transform: "translateX(-60%)", opacity: 0 }, { transform: "translateX(2%)", opacity: 1, offset: 0.75 }, { transform: "none" }], { duration: 300, delay: 60, easing: "cubic-bezier(.2,.8,.3,1)", fill: "backwards" });
    small.animate([{ transform: "translateX(60%)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 260, delay: 60, easing: "cubic-bezier(.2,.8,.3,1)", fill: "backwards" });
  }
  waits.push(setTimeout(() => {
    const gone = () => { if (showing !== el) return; el.remove(); showing = null; next(); };
    if (still()) return gone();
    el.animate([{ transform: "translateY(-50%)" }, { transform: "translateY(-50%) scaleY(0)" }], { duration: 140, easing: "ease-in", fill: "forwards" });
    waits.push(setTimeout(gone, 140));
  }, HOLD));
}

function show(m, wait = 0) {
  waits.push(setTimeout(() => {
    if (queue.length > 1) return;
    queue.push(m);
    if (!showing) next();
  }, wait));
}

export function event(e, you, nameOf) {
  if (e.type === "call") {
    fib = null;
    const n = streak[e.callerId] = e.bluff ? (streak[e.callerId] || 0) + 1 : 0;
    if (n > 1) show({ small: e.callerId === you ? "You caught" : `${nameOf(e.callerId)} caught`, big: `${n} in a row`, kind: "hot", sound: "streak" }, verdictAt(e.cards.length) + READ);
  }
  if (e.type === "aside") { show(fib ? { ...BOUGHT, small: "Everyone passed" } : { small: "Everyone passed", big: "Pile is gone", kind: "own", sound: "pass" }, 350); fib = null; }
  if (e.type === "out") out.push(e);
  if (e.type === "over") { clear(); out = []; }
}

const BOUGHT = { small: "Only you know", big: "They bought it", kind: "own", sound: "bought" };

export function state(before, room, you, nameOf) {
  const g = room.game;
  if (!g || room.gameNo !== game) { game = room.gameNo; streak = {}; fib = null; out = []; clear(); }
  if (!g || !before || g.phase === "over" || before.phase === "over") { out = []; return; }
  if (before.phase === "reveal" && g.phase === "turn") clear();

  // A call can put a player out, so that has to wait for the verdict like everybody else.
  const wait = g.phase === "reveal" ? verdictAt(g.reveal.cards.length) + READ : 350;
  for (const e of out) show({ small: e.playerId === you ? "You finish" : `${nameOf(e.playerId)} finishes`, big: place(e.place), kind: "hot", sound: "streak", buzz: e.playerId === you ? [40, 40, 40, 40, 120] : 0 }, wait);
  if (out.length && g.players.length > 2 && g.players.filter((p) => p.status === "in" || p.status === "pending").length === 2) show({ small: "One of them loses", big: "Final two", sound: "last" }, wait + 60);
  const quiet = !out.length;
  out = [];
  if (g.phase !== "turn") return;

  const last = g.lastPlay;
  if (last && last.id !== before.lastPlay?.id) {
    if (fib && fib !== last.id && last.playerId !== you) { fib = null; if (quiet) show(BOUGHT, 450); }
    if (last.playerId === you && before.hand && g.hand) {
      const left = new Set(g.hand);
      fib = before.hand.some((c) => !left.has(c) && rankOf(c) !== last.rank) ? last.id : null;
    }
    const p = g.players.find((x) => x.id === last.playerId);
    if (p?.count === 1 && p.status === "in") {
      queue = [];
      show({ small: p.id === you ? "You have" : `${p.name} has`, big: "1 card left", sound: "last", buzz: p.id === you ? 0 : [30, 50, 30] }, 420);
    }
  }
}
