// Tournaments: same chips for all, blinds by the clock, out when broke, prizes that add up.
import test from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { act, addPlayer, choices, choose, createTable, endTour, nextDeadline, rebuy, removePlayer, setSettings, sitOut, start, tick, viewFor } from "../src/poker.js";
import { ENTRY } from "../src/poker-tour.js";
import { newDeck } from "../src/poker-fair.js";

const pick = (l) => l[randomInt(l.length)];
function table(n, settings = {}) {
  const t = createTable({ settings: { tour: true, stack: 500, levelTime: 1, ...settings } });
  for (let i = 0; i < n; i++) assert.ok(addPlayer(t, "p" + i, i).ok);
  return t;
}
const deck = (game) => newDeck(game);
const sum = (t) => t.players.reduce((n, p) => n + p.chips + (["pay", "wait"].includes(t.phase) ? 0 : p.total), 0) + (["pay", "wait"].includes(t.phase) ? 0 : t.dead.reduce((n, d) => n + d.total, 0));
/** Plays until the tournament is over; `each` may interfere after every step. */
function run(t, each = () => {}) {
  let now = 1000;
  assert.ok(start(t, { now, deck }).ok);
  for (let i = 0; i < 60000; i++) {
    if (t.tour.over && t.phase === "wait") return now;
    if (t.phase === "bet") {
      const id = t.turn.id, c = choices(t, id), r = randomInt(10);
      const move = c.canRaise && r > 7 ? { move: "raise", to: pick([c.min, c.max]) } : c.check ? { move: "check" } : r > 2 ? { move: "call" } : { move: "fold" };
      now += 3000;
      assert.ok(act(t, id, move, { now, deck }).ok);
    } else {
      const due = nextDeadline(t);
      assert.notEqual(due, null, "a running tournament never stops by itself: " + t.phase);
      now = Math.max(now, due);
      tick(t, { now, deck });
    }
    each(t, now);
    assert.equal(sum(t), t.bank.in - t.bank.out);
    for (const p of [null, ...t.players.map((p) => p.id)]) viewFor(t, p, now);
  }
  assert.fail("it never ended");
}
function check(t, entries) {
  const o = t.tour.over;
  assert.equal(o.reduce((n, x) => n + x.points, 0), entries * ENTRY, "every point is handed out");
  assert.deepEqual(o.map((x) => x.place), o.map((_, i) => i + 1));
  assert.equal(new Set(o.map((x) => x.id)).size, o.length);
}

test("a whole tournament ends with one winner who holds every chip", () => {
  for (let k = 0; k < 12; k++) {
    const n = 2 + k % 7, t = table(n, { bounty: pick([0, 25, 50, 100]), paid: pick([1, 2, 3]) });
    run(t);
    assert.equal(t.tour.over.length, n);
    check(t, n);
    assert.equal(t.players.find((p) => p.id === t.tour.over[0].id).chips, n * 500);
    assert.equal(t.scores[t.tour.over[0].id].wins, 1);
    assert.ok(start(t, { now: 9e9, deck }).ok, "another one can follow");
    assert.ok(t.players.every((p) => p.chips + p.total === 500));
  }
});
test("blinds go up with the clock, from the next hand on", () => {
  const t = table(3);
  start(t, { now: 0, deck });
  assert.equal(viewFor(t, null, 0).settings.bigBlind, 10);
  const v = viewFor(t, null, 61_000);
  assert.deepEqual([v.tour.level, v.tour.blinds.bigBlind, v.tour.next.bigBlind, v.settings.bigBlind], [2, 20, 30, 10], "this hand keeps its blinds");
  assert.equal(v.nextSettings, null);
});
test("rebuys, late players, leaving and sitting out", () => {
  for (let k = 0; k < 25; k++) {
    const t = table(3 + k % 3, { rebuys: 2, late: 4, bounty: 50, game: pick(["holdem", "choice", "mix", "triple", "pirate"]) });
    let entries = t.players.length, late = false, gone = false;
    run(t, (t, now) => {
      if (t.phase === "pay") for (const p of t.players) if (viewFor(t, p.id, now).tour.rebuy && randomInt(2)) { assert.ok(rebuy(t, p.id, 0, now).ok); entries++; }
      if (t.choosing && !t.choosing.game && randomInt(3) === 0) choose(t, t.choosing.id, "holdem", { now });
      if (!late && t.hand === 3) { late = true; const open = viewFor(t, null, now).tour.open, spot = [...Array(8).keys()].find((s) => !t.players.some((p) => p.spot === s)); assert.ok(addPlayer(t, "late", spot, undefined, now).ok); if (open && t.tour.in.includes("late")) entries++; }
      if (!gone && t.hand === 6 && t.tour.in.length > 2) { gone = true; removePlayer(t, t.tour.in[0], { now, deck }); }
      if (randomInt(40) === 0) sitOut(t, pick(t.players).id, !!randomInt(2), { now, deck });
    });
    check(t, entries);
  }
});
test("buying in again has only its own limit: joining late has nothing to do with it", () => {
  for (const late of [0, 1]) for (const rebuys of [0, 1, 3]) {
    const t = table(3, { rebuys, late, stack: 500, levelTime: 1 }), used = {}; let last = 0;
    run(t, (t, now) => { if (t.phase === "pay") for (const p of t.players) if (!p.chips && t.tour?.in.includes(p.id)) {
      const n = used[p.id] ?? 0, was = t.deadline, ok = rebuy(t, p.id, 0, now).ok; assert.equal(ok, n < rebuys, `${n} of ${rebuys} used`);
      if (ok) { used[p.id] = n + 1; last = now; assert.equal(p.chips, 500); assert.ok(t.deadline <= was); }
    } });
    assert.equal(Object.values(used).every((n) => n <= rebuys), true); if (!rebuys) assert.equal(last, 0);
  }
  const t = table(2, { rebuys: 1, late: 1 });
  let used = 0;
  run(t, (t, now) => { for (const p of t.players) { const may = viewFor(t, p.id, now).tour.rebuy, ok = rebuy(t, p.id, 500, now).ok; assert.equal(ok, may); if (ok) used++; } });
  assert.ok(used <= 2);
  assert.equal(rebuy(t, "p0", 500, 1).ok, false);
});
test("its settings hold while it is on; the host can end it, and turning it off gives normal stacks", () => {
  const t = table(4);
  start(t, { now: 0, deck });
  assert.equal(setSettings(t, { levelTime: 5 }).ok, false);
  assert.equal(setSettings(t, { tour: false }).ok, false);
  assert.ok(endTour(t).ok);
  assert.equal(t.tour.over, null, "the hand is played to its end first");
  let now = 0; while (!t.tour.over) { now = nextDeadline(t); tick(t, { now, deck }); }
  check(t, 4);
  assert.equal(t.phase, "wait"); assert.equal(nextDeadline(t), null);
  assert.ok(setSettings(t, { tour: false }).ok);
  assert.ok(t.players.every((p) => p.chips === 1000));
  assert.equal(sum(t), t.bank.in - t.bank.out);
});
test("when all but one leave between two hands it is over", () => {
  const t = table(2, { game: "choice" });
  start(t, { now: 0, deck });
  assert.ok(t.choosing);
  removePlayer(t, "p0", { now: 1, deck });
  assert.equal(t.tour.over[0].id, "p1"); check(t, 2);
});
// ---- at a real table, with a clock that jumps ----
import { PokerRoom } from "../src/poker-room.js";
import { randomBytes } from "node:crypto";
function clockwork() {
  let now = 1e12; const jobs = new Set();
  return { now: () => now, after: (ms, fn) => { const j = { at: now + ms, fn, unref() {}, [Symbol.toPrimitive]: () => 0 }; jobs.add(j); return j; },
    next(room) { const j = room.timer; if (!j) return false; now = Math.max(now, j.at); j.fn(); return true; } };
}
test("a table with bots plays tournaments to the end by itself: joining late, being away, coming back, saving", { timeout: 100_000 }, () => {
  for (const game of ["holdem", "choice", "triple"]) {
    const clock = clockwork(), manager = { clock, save() {}, remove() {}, delete() {} }, room = new PokerRoom(manager, "abcdefgh", { tour: true, stack: 500, levelTime: 1, rebuys: 1, late: 3, bounty: 25, game });
    const said = [], add = room.addLog.bind(room); room.addLog = (x) => { said.push(x); add(x); }; const join = () => { const m = { send: (x) => { const d = JSON.parse(x); if (d.t === "state") m.last = d.room; } }; room.join(m, randomBytes(24).toString("base64url")); return m; };
    const a = join(), b = join();
    assert.equal(room.handle(a, { t: "sit", name: "Nia" }) ?? null, null);
    for (let i = 0; i < 4; i++) assert.equal(room.handle(a, { t: "addBot" }) ?? null, null);
    assert.equal(room.handle(a, { t: "start" }) ?? null, null);
    let steps = 0, sat = false;
    while (!(room.game.tour.over && room.game.phase === "wait")) {
      assert.ok(clock.next(room), "the clock keeps running"); assert.ok(++steps < 20000);
      const v = room.gameView(a.id);
      for (const t of v.players) assert.ok(t.chips >= 0);
      if (!sat && room.game.hand >= 2) { sat = true; assert.equal(room.handle(b, { t: "sit", name: "Riya" }) ?? null, null); assert.ok(room.game.tour.in.includes(b.id)); }
      if (steps % 97 === 0) JSON.parse(JSON.stringify(room.toJSON()));
    }
    const over = room.gameView(a.id).tour.over, names = room.gameView(a.id).tour.names, log = said.join("\n");
    assert.equal(over.length, 6); assert.ok(over.every((x) => names[x.id])); assert.match(log, /wins the tournament/); assert.match(log, /Blinds go up/); assert.doesNotMatch(log, /undefined|hit a problem/);
    assert.equal(over.reduce((n, x) => n + x.points, 0), Object.values(room.game.tour.entries).reduce((x, y) => x + y, 0) * ENTRY);
    assert.equal(room.handle(a, { t: "start" }) ?? null, null, "and another one"); assert.ok(room.game.hand && !room.game.tour.over);
  }
});

// ---- people who go at the wrong moment ----
/** Steps until `stop`, with everybody calling whatever comes, or going all in. */
function until(t, now, stop, wild = true) {
  for (let i = 0; i < 5000 && !stop(t); i++) {
    if (t.phase === "bet") { const c = choices(t, t.turn.id); now += 1000; assert.ok(act(t, t.turn.id, wild && c.canRaise ? { move: "raise", to: c.max } : c.check ? { move: "check" } : { move: "call" }, { now, deck }).ok); continue; }
    const due = nextDeadline(t); if (due === null) return null;
    now = Math.max(now, due); tick(t, { now, deck });
  }
  return stop(t) ? now : null;
}
test("whoever wins it all and gets up at once has still won", () => {
  for (let n = 0; n < 20; n++) {
    const t = table(2, { bounty: 50, paid: 1 }); start(t, { now: 0, deck });
    const now = until(t, 0, (x) => x.phase === "pay" && x.players.some((p) => !p.chips)); if (now === null) continue;
    const { id } = t.players.find((p) => p.chips); assert.ok(removePlayer(t, id, { now, deck }).ok);
    until(t, now, (x) => x.phase === "wait"); assert.equal(t.tour.over[0].id, id); assert.equal(t.tour.over[0].points, 200); return;
  }
  assert.fail("nobody won in twenty tries");
});
test("a tournament that ends while the dealer picks deals nothing more, and turning one on stops the pick", () => {
  const t = createTable({ settings: { game: "choice" } }); for (let i = 0; i < 3; i++) addPlayer(t, "p" + i, i);
  until(t, 0, (x) => x.choosing); assert.ok(setSettings(t, { tour: true, stack: 500 }).ok); assert.equal(t.choosing, null); assert.equal(nextDeadline(t), null);
  assert.ok(start(t, { now: 0, deck }).ok); assert.ok(t.tour && t.choosing);
  removePlayer(t, "p0", { now: 1, deck }); removePlayer(t, "p1", { now: 1, deck });
  assert.ok(t.tour.over); assert.equal(t.choosing, null); assert.equal(nextDeadline(t), null); assert.equal(t.hand, 0);
});
test("once the host has ended it nobody comes in, and tournament chips never reach a normal table", () => {
  const t = table(3, { late: 4, rebuys: 1, rebuy: false }); start(t, { now: 0, deck }); endTour(t);
  assert.ok(addPlayer(t, "z", 6, undefined, 10).ok); assert.equal(t.players.find((p) => p.id === "z").chips, 0);
  const now = until(t, 10, (x) => x.phase === "wait"); const { id } = t.tour.over[0]; removePlayer(t, id, { now, deck });
  assert.ok(setSettings(t, { tour: false }).ok); assert.ok(addPlayer(t, id, 7).ok); assert.equal(t.players.find((p) => p.id === id).chips, 1000);
});
test("the nit game never pays somebody who is out, and the places go by the chips before the hand", () => {
  for (let n = 0; n < 60; n++) run(table(4, { nit: 1, seven: 2, levelTime: 15 }), (t) => { for (const p of t.players) if (p.chips) assert.ok(t.tour.over || t.tour.in.includes(p.id), "chips without being in"); });
});
test("whoever was away at the start can come back while one can still join, once", () => {
  const t = table(3, { late: 1 }); sitOut(t, "p2", true, { now: 0 }); start(t, { now: 0, deck }); assert.ok(!t.tour.in.includes("p2"));
  assert.ok(sitOut(t, "p2", false, { now: 5000 }).ok); assert.ok(t.tour.in.includes("p2")); assert.equal(t.players.find((p) => p.id === "p2").chips, 500);
  const late = table(3, { late: 1 }); sitOut(late, "p2", true, { now: 0 }); start(late, { now: 0, deck }); sitOut(late, "p2", false, { now: 61000 }); assert.ok(!late.tour.in.includes("p2"));
});

// ---- every game, one by one ----
import { KINDS, everyOf, fits } from "../public/poker/games.js";
test("every game once, one each hand; after the last one the most chips win", () => {
  assert.equal(new Set(everyOf).size, 30); assert.deepEqual([...everyOf].sort(), Object.keys(KINDS).sort());
  for (const n of [2, 5, 8]) {
    const t = table(n, { game: "every", stack: 10000, levelTime: 15 }), played = []; let now = 0; start(t, { now, deck });
    while (!t.tour.over) {
      if (t.phase !== "wait" && played.length < t.hand) { played.push(t.live.game); assert.deepEqual(viewFor(t, "p0", now).every, { i: t.hand, of: everyOf.filter((g) => fits(g, n)).length }); }
      if (t.phase === "bet") { const c = choices(t, t.turn.id); now += 100; act(t, t.turn.id, { move: c.check ? "check" : "call" }, { now, deck }); } else { now = Math.max(now, nextDeadline(t)); tick(t, { now, deck }); }
    }
    if (n < 8 || played.length > 20) assert.deepEqual(played, everyOf.filter((g) => fits(g, n))); 
    assert.equal(t.tour.over.length, n); const chips = (id) => t.players.find((p) => p.id === id).chips;
    for (const p of t.players) assert.ok(p.chips <= chips(t.tour.over[0].id));
  }
});
test("in a cash game every game comes round again, also for bots", () => {
  const t = createTable({ settings: { game: "every" } }); addPlayer(t, "a", 0); addPlayer(t, "b", 1); let now = 0; const seen = [];
  while (seen.length < everyOf.length + 2) { if (t.hand > seen.length) seen.push(t.live.game); if (t.phase === "bet") { now += 10; act(t, t.turn.id, { move: "fold" }, { now, deck }); } else { now = Math.max(now, nextDeadline(t)); tick(t, { now, deck }); } }
  assert.deepEqual(seen, [...everyOf, ...everyOf.slice(0, 2)]);
});
