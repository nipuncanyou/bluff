import { load, save } from "./store.js";

let ctx = null;
export let muted = load("muted") === "1";

export function setMuted(on) {
  muted = on;
  save("muted", on ? "1" : "0");
  if (!on) play("turn");
}

// Browsers only allow audio after the first tap or key.
export function unlock() {
  if (!ctx) {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    ctx = new Audio();
  }
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
}

function tone(freq, at, len, type = "triangle", vol = 0.12) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const t = ctx.currentTime + at;
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(vol, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + len);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + len);
}

function slap(at, len, vol) {
  const size = Math.floor(ctx.sampleRate * len);
  const buf = ctx.createBuffer(1, size, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < size; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / size) ** 3;
  const src = ctx.createBufferSource();
  const low = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  low.type = "lowpass";
  low.frequency.value = 1800;
  gain.gain.value = vol;
  src.buffer = buf;
  src.connect(low).connect(gain).connect(ctx.destination);
  src.start(ctx.currentTime + at);
}

// ---- the Blackjack table: clay, cloth and paper ----
// Everything here is made of filtered noise and short low knocks, and leaves through one soft, dull
// limiter of its own, so a table full of chips never gets loud or sharp. The sounds above are untouched.
let bus = null, hissBuf = null, lastClick = 0, lastHiss = 0;
function soft() {
  if (bus) return bus;
  const dull = ctx.createBiquadFilter(), squash = ctx.createDynamicsCompressor();
  bus = ctx.createGain();
  bus.gain.value = 0.9;
  dull.type = "lowpass"; dull.frequency.value = 5200; dull.Q.value = 0.3;
  squash.threshold.value = -22; squash.knee.value = 12; squash.ratio.value = 5; squash.attack.value = 0.002; squash.release.value = 0.18;
  bus.connect(dull).connect(squash).connect(ctx.destination);
  return bus;
}
/** A stretch of hiss through a filter. freq may be [from, to] to sweep; the loudness rises for `up` seconds, then dies away. */
function hiss(at, len, vol, freq, { q = 0.8, type = "bandpass", up = 0.002, hold = 0 } = {}) {
  if (!hissBuf) {
    hissBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = hissBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = ctx.createBufferSource(), band = ctx.createBiquadFilter(), gain = ctx.createGain(), t = ctx.currentTime + at;
  const [f0, f1] = Array.isArray(freq) ? freq : [freq, freq];
  band.type = type; band.Q.value = q;
  band.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) band.frequency.exponentialRampToValueAtTime(f1, t + len);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.linearRampToValueAtTime(vol, t + up);
  gain.gain.setValueAtTime(vol, t + up + hold);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + len);
  src.buffer = hissBuf;
  src.connect(band).connect(gain).connect(soft());
  src.start(t, Math.random() * (2 - len - 0.01), len + 0.02);
}
/** A short low knock: the body of a chip or a card meeting the table. */
function knock(freq, at, len, vol) {
  const osc = ctx.createOscillator(), gain = ctx.createGain(), t = ctx.currentTime + at;
  osc.frequency.setValueAtTime(freq, t);
  osc.frequency.exponentialRampToValueAtTime(freq * 0.72, t + len);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.linearRampToValueAtTime(vol, t + 0.0015);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + len);
  osc.connect(gain).connect(soft());
  osc.start(t);
  osc.stop(t + len + 0.01);
}
/** One clay chip meeting another: a dry tick with a little body. No two are the same. */
function click(at = 0, vol = 1) {
  const f = 1250 + Math.random() * 900, v = vol * (0.75 + Math.random() * 0.4);
  hiss(at, 0.016 + Math.random() * 0.01, 0.12 * v, f * 1.7, { q: 1.4 });
  knock(f, at, 0.022, 0.04 * v);
  knock(f * (0.42 + Math.random() * 0.08), at, 0.04, 0.045 * v);
}
/** No more than one click every few ms however many chips land, and one push sound at a time. */
const clicks = (run) => { const now = ctx.currentTime; if (now - lastClick < 0.022) return; lastClick = now; run(); };
const TABLE = {
  clay: () => clicks(() => click()),
  // A pile settling: a quick run of ticks, dying away.
  stack: () => clicks(() => { for (let i = 0, n = 3 + (Math.random() * 3 | 0); i < n; i++) click(i * 0.026 + Math.random() * 0.012, 0.85 - i * 0.12); }),
  // Chips sliding off a pile and coming to rest on each other.
  spill: () => clicks(() => { for (let i = 0; i < 5; i++) click(i * 0.07 + Math.random() * 0.03, 0.9 - i * 0.1); hiss(0, 0.4, 0.04, [1500, 700], { q: 0.5, up: 0.05 }); }),
  // Chips pushed over cloth for `secs`: a low hiss that swells and fades, and the pile rattling a little.
  slide: (secs = 0.8) => {
    const now = ctx.currentTime, len = Math.min(1.9, Math.max(0.3, secs));
    if (now - lastHiss < 0.16) return;
    lastHiss = now;
    hiss(0, len, 0.034 + len * 0.008, [1200, 600], { q: 0.6, up: len * 0.24, hold: len * 0.2 });
    hiss(0, len * 0.9, 0.012, 2600, { q: 0.8, up: len * 0.22, hold: len * 0.1 });
    for (let i = 0, n = 2 + Math.round(len * 2); i < n; i++) click(len * (0.12 + 0.55 * Math.random()), 0.22);
  },
  // A card drawn from the shoe: paper over the lip, falling in pitch.
  cardSlide: () => hiss(0, 0.11, 0.075, [2900, 1300], { q: 1.1, up: 0.012 }),
  // A card landing: a soft pat on the cloth with the small snap of its edge.
  cardDown: () => { hiss(0, 0.05, 0.11, 1100, { q: 0.5, type: "lowpass" }); hiss(0.004, 0.014, 0.05, 2800, { q: 1.2 }); knock(170, 0, 0.045, 0.07); },
  // A card turned over: the lift, then the face slapping down.
  cardTurn: () => { hiss(0, 0.09, 0.05, [1400, 3000], { q: 0.9, up: 0.03 }); hiss(0.1, 0.05, 0.12, 1300, { q: 0.5, type: "lowpass" }); hiss(0.102, 0.012, 0.06, 2600, { q: 1.3 }); knock(190, 0.1, 0.04, 0.06); },
  // Cards gathered up across the cloth.
  cardSweep: () => { hiss(0, 0.26, 0.06, [2000, 1000], { q: 0.8, up: 0.07 }); hiss(0.05, 0.16, 0.025, 2700, { q: 1, up: 0.04 }); },
};
// ---- the dice table: bone in a leather cup ----
const bone = (at = 0, vol = 1) => { const f = 1700 + Math.random() * 1100; hiss(at, 0.012, 0.1 * vol, f * 1.5, { q: 1.6 }); knock(f, at, 0.018, 0.05 * vol); knock(f * 0.36, at, 0.035, 0.05 * vol); };
Object.assign(TABLE, {
  diceShake: (secs = 0.95) => { for (let t = 0; t < secs; t += 0.045 + Math.random() * 0.03) { bone(t, 0.5 + Math.random() * 0.4); } hiss(0, secs, 0.02, [500, 800], { q: 0.6, up: 0.1, hold: secs * 0.6 }); },
  cupSlam: () => { hiss(0, 0.13, 0.5, 700, { q: 0.4, type: "lowpass" }); knock(118, 0, 0.2, 0.62); knock(64, 0, 0.28, 0.5); for (let i = 0; i < 4; i++) bone(0.03 + i * 0.035 + Math.random() * 0.02, 0.5 - i * 0.1); },
  cupKnock: () => { hiss(0, 0.05, 0.16, 800, { q: 0.5, type: "lowpass" }); knock(170, 0, 0.08, 0.22); },
  // Two cards tapped on the cloth: a check.
  tap: () => { hiss(0, 0.035, 0.09, 900, { q: 0.5, type: "lowpass" }); knock(150, 0, 0.05, 0.1); },
  cupLift: () => hiss(0, 0.5, 0.05, [500, 1500], { q: 0.6, up: 0.16 }),
  diceRoll: () => { for (let i = 0; i < 9; i++) bone(i * 0.07 + Math.random() * 0.04, 0.75 - i * 0.06); },
  // One more die that counts: a little higher each time, up to the bid.
  dieCount: (k = 0) => { bone(0, 0.8); tone(330 * 2 ** (Math.min(12, k) / 12), 0.01, 0.16, "sine", 0.1); },
});
const FELT = { card: "cardDown", deal: "cardSlide", flip: "cardTurn", swish: "cardSweep", chip: "clay" };

const SOUNDS = {
  ...TABLE,
  chip: () => { const f = 2300 + Math.random() * 900; tone(f, 0, 0.05, "triangle", 0.09); tone(f * 1.52, 0.012, 0.04, "sine", 0.06); slap(0, 0.02, 0.18); },
  win: () => [523, 659, 784].forEach((f, i) => tone(f, i * 0.08, 0.2)),
  jackpot: () => { slap(0, 0.2, 0.8); [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.05 + i * 0.075, 0.28)); },
  lose: () => { tone(262, 0, 0.16, "sine", 0.14); tone(196, 0.14, 0.26, "sine", 0.14); },
  swish: () => slap(0, 0.13, 0.12),
  deal: () => slap(0, 0.045, 0.22),
  last: () => { slap(0, 0.12, 0.5); tone(440, 0, 0.12, "square", 0.05); tone(440, 0.16, 0.12, "square", 0.05); tone(660, 0.32, 0.3, "square", 0.05); },
  streak: () => { slap(0, 0.14, 0.6); [392, 494, 587, 784].forEach((f, i) => tone(f, i * 0.07, 0.16)); },
  bought: () => { tone(330, 0, 0.1, "sine", 0.12); tone(494, 0.1, 0.18, "sine", 0.12); },
  pop: () => tone(620, 0, 0.07, "triangle", 0.1),
  flip: () => slap(0, 0.05, 0.3),
  slam: () => { slap(0, 0.2, 0.9); tone(74, 0, 0.3, "sine", 0.4); },
  card: () => slap(0, 0.07, 0.35),
  pass: () => tone(190, 0, 0.09, "sine", 0.14),
  turn: () => { tone(523, 0, 0.14); tone(784, 0.11, 0.22); },
  call: () => { slap(0, 0.12, 0.6); tone(330, 0, 0.12, "square", 0.05); },
  bluff: () => { tone(294, 0.12, 0.2, "sawtooth", 0.07); tone(208, 0.3, 0.4, "sawtooth", 0.07); },
  truth: () => { tone(392, 0.12, 0.16); tone(587, 0.26, 0.3); },
  over: () => { tone(392, 0, 0.16); tone(523, 0.15, 0.16); tone(659, 0.3, 0.4); },
};

export function play(name, how) {
  if (muted || !ctx || ctx.state !== "running") return;
  SOUNDS[name]?.(how);
}

/** The same call for the Blackjack table: its cards and chips get the softer table sounds, every other name plays as ever. */
export const felt = (name, how) => play(FELT[name] ?? name, how);
