// Every table sound is played once in a real browser, and what comes out is measured: node test/bj-chips-sound.mjs
// It fails on an error, on a sound that is silent, or on one louder than the loudest Bluff sound.
import { setup, watch } from "./ui-kit.mjs";
const k = await setup(), page = await (await k.browser.newContext()).newPage(), bad = watch(page);
await page.goto(k.base + "/blackjack");
await page.mouse.click(5, 5);
const out = await page.evaluate(async () => {
  // Listen at the output: every context made from now on is tapped just before the speakers.
  const Real = window.AudioContext; let tap = null;
  window.AudioContext = class extends Real { constructor() { super(); tap = this.createAnalyser(); tap.fftSize = 2048; tap.smoothingTimeConstant = 0; const end = this.destination; Object.defineProperty(this, "destination", { get: () => tap }); tap.connect(end); } };
  const sound = await import("/sound.js?fresh=" + Date.now());
  sound.setMuted(false); sound.unlock();
  await new Promise((r) => setTimeout(r, 400));
  const hear = async (run, ms) => {
    const buf = new Float32Array(2048), bins = new Float32Array(1024), hz = tap.context.sampleRate / 2048; let peak = 0, sharp = 0, total = 0;
    await new Promise((r) => setTimeout(r, 250)); // let the one before die away
    run();
    for (const end = performance.now() + ms; performance.now() < end;) {
      tap.getFloatTimeDomainData(buf); for (const v of buf) peak = Math.max(peak, Math.abs(v));
      tap.getFloatFrequencyData(bins); bins.forEach((db, i) => { const p = 10 ** (db / 10); total += p; if (i * hz > 5000) sharp += p; });
      await new Promise((r) => setTimeout(r, 8));
    }
    return { peak: +peak.toFixed(3), sharp: +(sharp / (total || 1)).toFixed(2) };
  };
  const res = {};
  for (const n of ["clay", "stack", "spill", "slide", "cardSlide", "cardDown", "cardTurn", "cardSweep"]) res[n] = await hear(() => sound.play(n, n === "slide" ? 1.5 : undefined), n === "slide" ? 1700 : 600);
  for (const n of ["card", "deal", "flip", "swish", "chip", "turn"]) res["felt:" + n] = await hear(() => sound.felt(n), 500);
  for (const n of ["chip", "card", "slam", "jackpot"]) res["old:" + n] = await hear(() => sound.play(n), 700);
  res.busy = await hear(() => { for (let i = 0; i < 40; i++) setTimeout(() => { sound.play("clay"); sound.play("slide", 1); sound.play("stack"); }, i * 25); }, 1600);
  sound.setMuted(true);
  res.muted = await hear(() => { sound.play("clay"); sound.play("slide", 1); }, 400);
  sound.setMuted(false);
  return res;
});
const faults = [...bad];
for (const [n, v] of Object.entries(out)) {
  console.log(n.padEnd(14), "peak", v.peak, "share above 5 kHz", v.sharp);
  if (n === "muted" ? v.peak > 0.001 : v.peak < 0.004) faults.push(n + (n === "muted" ? " heard while muted" : " is silent"));
  if (!n.startsWith("old:") && n !== "felt:turn" && (v.peak > 0.45 || v.sharp > 0.25)) faults.push(n + " too loud or too sharp");
}
console.log(faults.length ? "FAULTS " + faults.join(" | ") : "Table sounds are soft and clean");
await k.done(); process.exit(faults.length ? 1 : 0);
