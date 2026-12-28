// The callouts over the pile: right words, right time, private ones private, never in the way.
import { setup, room, openFixture } from "./ui-kit.mjs";
const k = await setup();
let bad = 0;
const check = (n, ok, more = "") => { if (!ok) bad++; console.log(ok ? "ok " : "BAD", n, more); };
const HAND = ["KS0", "KH0", "4C0", "7D0", "7S0", "9H0"];
const turn = (n, o = {}) => ({ phase: "turn", rank: "K", turnId: "p2", hand: 6, counts: [6, 9, 9, 9], can: { play: false, pass: false, call: true }, ...o });
const make = (n, o, gameNo = 1) => { const r = room(n, turn(n, o)); r.gameNo = gameNo; r.game.hand = o.mine || HAND; r.game.players[0].count = r.game.hand.length; for (const [i, x] of Object.entries(o.seats || {})) Object.assign(r.game.players[i], x); return r; };
const play = (id, playerId, count = 1) => ({ id, playerId, count, rank: "K" });
const sizes = [[375, 812], [375, 640], [320, 568], [812, 375], [1280, 640], [1440, 900]];
await Promise.all(sizes.map(async ([width, height]) => {
  const at = `${width}x${height}`;
  const p = await openFixture(k.browser, k.base, { width, height }, () => make(4, {}));
  const state = (r) => p.sock.send(JSON.stringify({ t: "state", now: Date.now(), room: r }));
  const event = (e) => p.sock.send(JSON.stringify({ t: "event", event: e }));
  const text = () => p.evaluate(() => document.querySelector(".moment")?.innerText.replace(/\n/g, " ") || "").then((t) => t.toLowerCase());
  const seen = async (want, ms = 1500) => { const end = Date.now() + ms; let got = ""; while (Date.now() < end) { got = await text(); if (got === want.toLowerCase()) return true; await p.waitForTimeout(30); } return false; };
  const fits = () => p.evaluate(() => { const m = document.querySelector(".moment"), t = document.querySelector(".table").getBoundingClientRect(), b = m.getBoundingClientRect(), s = m.querySelector("strong").getBoundingClientRect(); const c = document.querySelector(".claim")?.getBoundingClientRect(); return { in: b.top >= t.top - 1 && b.bottom <= t.bottom + 1 && s.left >= t.left && s.right <= t.right, claim: !c || b.top >= c.bottom - 2 || b.bottom <= c.top + 2, tap: getComputedStyle(m).pointerEvents === "none", px: Math.round(parseFloat(getComputedStyle(m).fontSize)), h: Math.round(b.height) }; });
  const gone = async () => { await p.waitForTimeout(1700); return !(await text()); };

  // Somebody is down to one card.
  event({ type: "play", playerId: "p1", count: 2, rank: "K", playId: 1 });
  state(make(4, { plays: [play(1, "p1", 2)], counts: [6, 1, 9, 9] }));
  check(`${at} last card`, await seen("Riya has 1 card left")); await p.waitForTimeout(420);
  await p.screenshot({ path: `test/shots/mo-last-${at}.png` });
  let f = await fits(); check(`${at} fits, claim and taps clear`, f.in && f.claim && f.tap, JSON.stringify(f));
  check(`${at} leaves by itself`, await gone());

  // An honest play says nothing. A lie that slips past is told to its owner only.
  const honest = HAND.filter((c) => c !== "KS0"), lied = honest.filter((c) => c !== "4C0");
  state(make(4, { mine: honest, plays: [play(1, "p1", 2), play(2, "p0")], counts: [6, 5, 9, 9] }));
  state(make(4, { mine: honest, plays: [play(1, "p1", 2), play(2, "p0"), play(3, "p1")], counts: [6, 4, 9, 9] }));
  await p.waitForTimeout(700); check(`${at} honest play is quiet`, !(await text()), await text());
  state(make(4, { mine: lied, plays: [play(3, "p1"), play(4, "p0")], counts: [6, 4, 9, 9] }));
  await p.waitForTimeout(650); check(`${at} nothing while it can still be called`, !(await text()));
  state(make(4, { mine: lied, plays: [play(4, "p0"), play(5, "p2")], counts: [6, 4, 8, 9] }));
  check(`${at} they bought it`, await seen("Only you know They bought it")); await p.waitForTimeout(400);
  await p.screenshot({ path: `test/shots/mo-bought-${at}.png` });
  f = await fits(); check(`${at} bought it fits`, f.in && f.claim, JSON.stringify(f)); await gone();

  // Two catches in a row, and only after the verdict.
  const reveal = (o = {}) => ({ phase: "reveal", can: {}, reveal: { callerId: "p3", playerId: "p1", rank: "K", cards: ["4H0"], bluff: true, takerId: "p1", taken: 5, endsAt: Date.now() + 5000, ...o } });
  const call = (o = {}) => ({ type: "call", callerId: "p3", playerId: "p1", rank: "K", cards: ["4H0"], bluff: true, takerId: "p1", taken: 5, ...o });
  event(call()); state(make(4, reveal())); await p.waitForTimeout(3300); check(`${at} one catch is quiet`, !(await text()));
  state(make(4, { plays: [play(7, "p2")] })); await p.waitForTimeout(60);
  event(call()); state(make(4, reveal())); await p.waitForTimeout(1200); check(`${at} streak waits for the verdict`, !(await text()));
  check(`${at} streak`, await seen("Ananya caught 2 in a row", 2600)); await p.waitForTimeout(400);
  await p.screenshot({ path: `test/shots/mo-streak-${at}.png` });
  f = await fits(); check(`${at} streak fits`, f.in, JSON.stringify(f)); await gone();
  state(make(4, { plays: [play(8, "p2")] })); await p.waitForTimeout(60);

  // Called on the last cards and it was true: the place must not give that away early.
  event(call({ bluff: false, takerId: "p3" })); event({ type: "out", playerId: "p1", place: 2 });
  state(make(4, { ...reveal({ bluff: false, takerId: "p3" }), seats: { 1: { status: "out", place: 2, count: 0 }, 2: { status: "out", place: 1, count: 0 } } }));
  await p.waitForTimeout(700); check(`${at} place waits for the verdict`, !(await text()));
  check(`${at} place`, await seen("Riya finishes 2nd", 3200)); await p.screenshot({ path: `test/shots/mo-place-${at}.png` });
  check(`${at} final two`, await seen("One of them loses Final two", 2200)); await p.waitForTimeout(400);
  await p.screenshot({ path: `test/shots/mo-final-${at}.png` });
  check(`${at} no page errors`, p.problems.length === 0, p.problems.join(" | "));
  await p.context().close();
}));
// Reduced motion: shown at once, still leaves.
const q = await openFixture(k.browser, k.base, { width: 375, height: 812 }, () => make(4, {}), { reducedMotion: "reduce" });
q.sock.send(JSON.stringify({ t: "state", now: Date.now(), room: make(4, { plays: [play(1, "p1")], counts: [6, 1, 9, 9] }) }));
await q.waitForTimeout(700); check("calm: shown", (await q.locator(".moment").count()) === 1); await q.waitForTimeout(1300); check("calm: gone", (await q.locator(".moment").count()) === 0);
await k.done();
process.exit(bad ? 1 : 0);
