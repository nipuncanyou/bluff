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

const SOUNDS = {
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

export function play(name) {
  if (muted || !ctx || ctx.state !== "running") return;
  SOUNDS[name]?.();
}
