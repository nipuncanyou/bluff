// The poker table: rules by hand-written cases, then random play with every rule checked after every step.
// Replay a failure: POKER_SEED=123 node --test test/poker.test.js
// The long run, for any change to the engine: POKER_HANDS=20000 node --test test/poker.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as poker from "../src/poker.js";
import { bestHand, lowHand, rank } from "../src/poker-hands.js";
import { KINDS, boardsIn, cardsIn, moreOf } from "../public/poker/games.js";
import { newDeck, openCard } from "../src/poker-fair.js";

const { DEFAULTS, SPOTS, TIME, UNIT, act, addPlayer, choices, cleanSettings, createTable, nextDeadline, payTime, rebuy, removePlayer, setSettings, show, sitOut, start, tick, viewFor } = poker;

// ---- helpers

const CARDS = [..."SHDC"].flatMap((s) => ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"].map((r) => r + s));
/** hands: one "AS KS" per player, in dealing order (left of the button first). board: up to five cards. */
function deck(hands, board = "") {
  const h = hands.map((x) => x.split(" "));
  const b = board ? board.split(" ") : [];
  const used = new Set([...h.flat(), ...b]);
  assert.equal(used.size, h.flat().length + b.length, "a card is listed twice");
  const rest = CARDS.filter((c) => !used.has(c));
  const next = () => rest.shift();
  const B = [0, 1, 2, 3, 4].map((i) => b[i] ?? next());
  const cards = [...h.map((x) => x[0]), ...h.map((x) => x[1]), next(), B[0], B[1], B[2], next(), B[3], next(), B[4]];
  return () => ({ cards: [...cards, ...rest], proof: { salts: CARDS.map((_, i) => `salt${i}.`), seals: CARDS.map((_, i) => `seal${i}.`), root: "root" } });
}
const plain = () => ({ cards: [...CARDS], proof: null });

/** Players p0, p1... in spots 0, 1... The first button is p0. Stacks are set by hand so any size can be tried. */
function table(stacks, { settings = {}, cards = plain } = {}) {
  const t = createTable({ settings });
  stacks.forEach((chips, i) => {
    assert.ok(addPlayer(t, "p" + i, i).ok);
    const p = t.players.find((x) => x.id === "p" + i);
    t.bank.in += chips - p.chips;
    p.chips = p.bought = chips;
  });
  const g = { t, now: 1000, deck: cards };
  return g;
}
const ctx = (g) => ({ now: g.now, deck: g.deck });
const P = (g, id) => g.t.players.find((p) => p.id === id);
const total = (t) => t.players.reduce((n, p) => n + p.chips + (["wait", "pay"].includes(t.phase) ? 0 : p.total), 0)
  + (["wait", "pay"].includes(t.phase) ? 0 : t.dead.reduce((n, d) => n + d.total, 0));
const conserved = (g) => assert.equal(total(g.t), g.t.bank.in - g.t.bank.out, "chips are conserved");
function step(g) {
  const due = nextDeadline(g.t);
  assert.notEqual(due, null, `nothing is due in ${g.t.phase}`);
  g.now = Math.max(g.now, due);
  assert.equal(tick(g.t, ctx(g)), true);
  conserved(g);
}
/** Runs the clock until it is somebody's turn, or the phase is reached. */
function until(g, phase = "bet") {
  for (let i = 0; i < 60; i++) {
    if (g.t.phase === phase) return g;
    assert.notEqual(g.t.phase === "bet" && phase !== "bet", true, `waiting for ${g.t.turn?.id}, wanted ${phase}`);
    step(g);
  }
  assert.fail(`never reached ${phase}`);
}
const begin = (stacks, o) => until(table(stacks, o), o?.to ?? "bet");
/** "p0 raise 40", "p1 call" ... in order, checking the turn each time and running the clock between streets. */
function moves(g, ...list) {
  for (const line of list) {
    const [id, move, to] = line.split(" ");
    if (g.t.phase !== "bet") until(g);
    assert.equal(g.t.turn.id, id, `turn before "${line}"`);
    const out = act(g.t, id, { move, to: to && Number(to) }, ctx(g));
    assert.ok(out.ok, `${line}: ${out.error}`);
    conserved(g);
  }
  return g;
}
const refuse = (g, fn, pattern = /\.$/) => {
  const before = JSON.stringify(g.t);
  const out = fn(g.t);
  assert.equal(out.ok, false);
  assert.match(out.error, pattern);
  assert.match(out.error, /^[A-Z].*\.$/, "a plain sentence");
  assert.equal(JSON.stringify(g.t), before, "a refusal changes nothing");
};
const refuseAct = (g, id, action, pattern) => refuse(g, (t) => act(t, id, action, ctx(g)), pattern);
const chips = (g) => Object.fromEntries(g.t.players.map((p) => [p.id, p.chips]));
const won = (g) => g.t.results.map((r) => [r.amount, r.winners.map((w) => [w.id, w.amount])]);
const see = (g, id = null) => viewFor(g.t, id);
const seeP = (g, who, id = null) => see(g, id).players.find((p) => p.id === who);
const roles = (g) => [g.t.button.id, g.t.small.id, g.t.big.id];
/** Everybody folds or checks until the hand is over, then the next one is dealt. */
function nextHand(g) {
  const hand = g.t.hand;
  for (let i = 0; i < 200 && g.t.hand === hand; i++) {
    if (g.t.phase === "bet") act(g.t, g.t.turn.id, { move: "fold" }, ctx(g)); else step(g);
  }
  assert.equal(g.t.hand, hand + 1);
  return g;
}

// ---- settings

test("settings: good ones are kept, bad ones refused whole with a sentence", () => {
  const ok = (patch, cur) => { const r = cleanSettings(patch, cur); assert.ok(r.ok, r.error); return r.settings; };
  assert.deepEqual(ok({}), DEFAULTS);
  assert.equal(ok({ smallBlind: 25 }).bigBlind, 50);
  assert.equal(ok({ smallBlind: 25 }).minBuy, 500, "limits nobody mentioned follow the blinds");
  assert.deepEqual([ok({ smallBlind: 500 }).minBuy, ok({ smallBlind: 500 }).maxBuy], [10000, 10000]);
  assert.equal(ok({ smallBlind: 5 }, ok({ smallBlind: 500, maxBuy: 1000000 })).maxBuy, 10000);
  assert.equal(ok({ maxBuy: 150 }).minBuy, 150, "a lower top brings the bottom down with it");
  assert.equal(ok({ smallBlind: 5, bigBlind: 10 }).bigBlind, 10);
  assert.equal(ok({ minBuy: 100, maxBuy: 10000, turnTime: 0, rebuy: false, autoStart: false }).turnTime, 0);
  for (const bad of [
    null, undefined, 5, "x", [], { nope: 1 }, { smallBlind: 7 }, { smallBlind: "5" }, { smallBlind: NaN }, { bigBlind: 20 }, { smallBlind: 5, bigBlind: 15 },
    { minBuy: 95 }, { minBuy: 202 }, { minBuy: "200" }, { minBuy: 3000, maxBuy: 2000 }, { maxBuy: 10005 }, { maxBuy: 50 }, { maxBuy: Infinity }, { maxBuy: 1e300 },
    { minBuy: -200 }, { minBuy: 0 }, { rebuy: 1 }, { rebuy: null }, { autoStart: "yes" }, { turnTime: 20 }, { turnTime: "30" }, { turnTime: null }, { smallBlind: undefined },
    { rebuy: false, turnTime: 3 }, { smallBlind: 500, minBuy: 200 }, JSON.parse('{"__proto__":{"rebuy":false}}'),
  ]) {
    const r = patch(bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.match(r.error, /^[A-Z].*\.$/);
    assert.equal(r.settings, undefined);
  }
  function patch(p) { return cleanSettings(p, DEFAULTS); }
  assert.throws(() => createTable({ settings: { smallBlind: 7 } }), /small blind/);
  assert.deepEqual(createTable().settings, DEFAULTS);
});

test("settings changed during a hand wait for the next one", () => {
  const g = begin([1000, 1000, 1000]);
  refuse(g, (t) => setSettings(t, { smallBlind: 25, turnTime: 1 }));
  assert.ok(setSettings(g.t, { smallBlind: 25, turnTime: 0 }).ok);
  assert.equal(see(g).settings.bigBlind, 10);
  assert.equal(see(g).nextSettings.bigBlind, 50);
  assert.equal(choices(g.t, "p0").min, 20);
  moves(g, "p0 call");
  assert.equal(g.t.deadline, g.now + 30_000, "this hand keeps its clock");
  nextHand(g);
  assert.equal(see(g).nextSettings, null);
  assert.equal(see(g).settings.bigBlind, 50);
  assert.deepEqual([P(g, "p2").bet, P(g, "p0").bet], [25, 50]);
  until(g);
  assert.equal(nextDeadline(g.t), null, "no limit on time");
  assert.equal(tick(g.t, { now: 1e15, deck: plain }), false);
  assert.ok(setSettings(g.t, { autoStart: false }).ok);
  moves(g, "p1 fold", "p2 fold");
  step(g);
  assert.equal(g.t.phase, "wait");
  assert.equal(nextDeadline(g.t), null);
  assert.equal(see(g).canStart, true);
  assert.ok(start(g.t, ctx(g)).ok);
  assert.equal(g.t.phase, "deal");
  refuse(g, (t) => start(t, ctx(g)));
  refuse(table([1000]), (t) => start(t, ctx(g)), /Two players/);
});

// ---- sitting down, buying

test("sitting down: only real seats and real amounts", () => {
  const g = table([1000]);
  for (const [id, spot, buy] of [
    ["p0", 3, 1000], ["x", 0, 1000], ["x", 8, 1000], ["x", -1, 1000], ["x", 1.5, 1000], ["x", "1", 1000], ["x", NaN, 1000], ["x", undefined, 1000],
    ["", 1, 1000], [null, 1, 1000], [7, 1, 1000], ["x", 1, 195], ["x", 1, 2005], ["x", 1, 1001], ["x", 1, "1000"], ["x", 1, NaN], ["x", 1, -1000], ["x", 1, 1000.5], ["x", 1, null], ["x", 1, 1e30],
  ]) refuse(g, (t) => addPlayer(t, id, spot, buy));
  assert.ok(addPlayer(g.t, "x", 7, 200).ok);
  assert.ok(addPlayer(g.t, "y", 3).ok);
  assert.deepEqual(g.t.players.map((p) => [p.id, p.chips]), [["p0", 1000], ["y", 1000], ["x", 200]]);
  const rich = createTable({ settings: { smallBlind: 100, minBuy: 5000, maxBuy: 9000 } });
  addPlayer(rich, "a", 0);
  assert.equal(rich.players[0].chips, 5000, "the usual buy-in is brought inside the limits");
});

test("buying more chips: between hands or when out of the hand, inside the limits", () => {
  const g = begin([1000, 1000, 1000]);
  refuse(g, (t) => rebuy(t, "p0", 100), /when this hand is over/);
  refuse(g, (t) => rebuy(t, "nobody", 100));
  assert.equal(see(g, "p0").canRebuy, false);
  moves(g, "p0 fold");
  assert.equal(see(g, "p0").canRebuy, true);
  for (const bad of [0, -5, 7, 5.5, NaN, Infinity, "100", null, undefined, 1005, 1e30]) refuse(g, (t) => rebuy(t, "p0", bad));
  assert.ok(rebuy(g.t, "p0", 1000).ok);
  assert.deepEqual([P(g, "p0").chips, P(g, "p0").bought], [2000, 2000]);
  assert.equal(see(g, "p0").canRebuy, false);
  refuse(g, (t) => rebuy(t, "p0", 5), /the most/);
  conserved(g);
  setSettings(g.t, { rebuy: false });
  refuse(g, (t) => rebuy(t, "p0", 5), /does not allow/);
  assert.equal(see(g, "p1").canRebuy, false);
});

test("a player who is out of chips waits, and is dealt in after buying", () => {
  const g = begin([100, 100, 1000], { cards: deck(["2S 7H", "AS AH", "3S 8H"], "KD QD 9C 4C 5H") });
  moves(g, "p0 raise 100", "p1 fold", "p2 call");
  until(g, "pay");
  assert.equal(P(g, "p0").chips, 0);
  refuse(g, (t) => rebuy(t, "p0", 100), /at least 200/);
  nextHand(g);
  assert.equal(seeP(g, "p0").state, "out");
  assert.equal(seeP(g, "p0").cards, null);
  assert.ok(rebuy(g.t, "p0", 500).ok);
  assert.equal(seeP(g, "p0").state, "waiting");
  nextHand(g);
  assert.equal(seeP(g, "p0").state, "in");
});

// ---- starting, button, blinds

test("the table waits for two players, pauses, then deals by itself", () => {
  const g = table([1000]);
  assert.equal(nextDeadline(g.t), null);
  assert.equal(see(g, "p0").players[0].state, "waiting");
  addPlayer(g.t, "x", 4, 500);
  assert.equal(nextDeadline(g.t), 0);
  assert.equal(see(g).deadline, null);
  assert.ok(tick(g.t, ctx(g)));
  assert.equal(nextDeadline(g.t), g.now + TIME.between);
  removePlayer(g.t, "x", ctx(g));
  assert.equal(nextDeadline(g.t), null, "one player again");
  addPlayer(g.t, "x", 4, 500);
  g.now += 1e6;
  assert.ok(tick(g.t, ctx(g)));
  assert.equal(g.t.phase, "wait", "an old countdown does not start a hand at once");
  step(g);
  assert.equal(g.t.phase, "deal");
  assert.equal(nextDeadline(g.t), g.now + 4 * TIME.card + TIME.land);
  assert.equal(tick(g.t, ctx(g)), false, "too early");
});

for (let n = 2; n <= 8; n++) test(`${n} players: button, blinds, who acts first, and one full orbit`, () => {
  const g = begin(Array(n).fill(1000));
  const id = (i) => "p" + (((i % n) + n) % n);
  for (let h = 0; h < n; h++) {
    const [b, s, l] = n === 2 ? [h, h, h + 1] : [h, h + 1, h + 2];
    assert.deepEqual(roles(g), [id(b), id(s), id(l)]);
    const v = see(g);
    assert.deepEqual([v.button, v.buttonSpot, v.blinds], [id(b), b % n, { small: id(s), big: id(l) }]);
    assert.deepEqual([P(g, id(s)).bet, P(g, id(l)).bet], [5, 10]);
    until(g);
    for (let i = 1; i <= n; i++) moves(g, `${id(l + i)} ${i === n ? "check" : "call"}`); // the big blind closes
    for (const street of ["flop", "turn", "river"]) {
      until(g);
      assert.equal(g.t.street, street);
      for (let i = 1; i <= n; i++) moves(g, `${id(b + i)} check`); // left of the button first, button last
    }
    until(g, "pay");
    step(g);
  }
});

test("cards go round one at a time from the left of the button, with a burn before each street", () => {
  const g = begin([1000, 1000, 1000]);
  assert.deepEqual(["p1", "p2", "p0"].map((id) => seeP(g, id, id).cards), [["AS", "4S"], ["2S", "5S"], ["3S", "6S"]]);
  moves(g, "p0 call", "p1 call", "p2 check");
  until(g);
  assert.deepEqual(see(g).board, ["8S", "9S", "10S"]);
  moves(g, "p1 check", "p2 check", "p0 check");
  until(g);
  assert.deepEqual(see(g).board, ["8S", "9S", "10S", "QS"]);
  moves(g, "p1 check", "p2 check", "p0 check");
  until(g);
  assert.deepEqual(see(g).board, ["8S", "9S", "10S", "QS", "AH"]);
});

test("coming and going: the button moves on, and nobody pays the big blind twice running", () => {
  // Three become two, whoever goes.
  for (const [gone, want] of [["p0", ["p2", "p2", "p1"]], ["p1", ["p2", "p2", "p0"]], ["p2", ["p1", "p1", "p0"]]]) {
    const g = begin([1000, 1000, 1000]);
    removePlayer(g.t, gone, ctx(g));
    nextHand(g);
    assert.deepEqual(roles(g), want, `${gone} leaves`);
    until(g);
    assert.equal(g.t.turn.id, want[0], "the button acts first before the flop");
    moves(g, `${want[0]} call`, `${want[2]} check`);
    until(g);
    assert.equal(g.t.turn.id, want[2], "and last after it");
  }
  // Two become three: the new player is dealt in at once.
  let g = begin([1000, 1000]);
  assert.ok(addPlayer(g.t, "x", 5).ok);
  assert.equal(seeP(g, "x").state, "waiting");
  assert.equal(P(g, "x").total, 0);
  nextHand(g);
  assert.deepEqual(roles(g), ["p1", "x", "p0"]);
  // Someone sits between the button and the small blind: the last big blind would pay again, so the button goes one further.
  g = table([1000]);
  addPlayer(g.t, "b", 4); addPlayer(g.t, "c", 6);
  until(g);
  assert.deepEqual(roles(g), ["p0", "b", "c"]);
  addPlayer(g.t, "x", 2);
  nextHand(g);
  assert.deepEqual(roles(g), ["b", "c", "p0"]);
  assert.equal(P(g, "x").state, "in");
  // Sitting out: skipped, and back in at the next deal.
  g = begin([1000, 1000, 1000, 1000]);
  assert.ok(sitOut(g.t, "p1", true, ctx(g)).ok);
  assert.equal(P(g, "p1").state, "folded");
  nextHand(g);
  assert.deepEqual(roles(g), ["p2", "p3", "p0"]);
  assert.equal(P(g, "p1").places, null);
  assert.equal(seeP(g, "p1").state, "out");
  assert.ok(sitOut(g.t, "p1", false, ctx(g)).ok);
  assert.equal(seeP(g, "p1").state, "waiting");
  nextHand(g);
  assert.deepEqual(roles(g), ["p3", "p0", "p1"]);
});

// ---- betting

test("everybody calls and the big blind still has a choice", () => {
  const g = begin([1000, 1000, 1000]);
  moves(g, "p0 call", "p1 call");
  assert.equal(g.t.turn.id, "p2");
  assert.deepEqual(choices(g.t, "p2"), { check: true, call: false, callAmount: 0, min: 20, max: 1000, canRaise: true });
  moves(g, "p2 raise 30", "p0 call", "p1 call");
  assert.equal(g.t.phase, "street");
  assert.deepEqual(see(g).pots, [{ amount: 90, ids: ["p0", "p1", "p2"] }]);
  until(g);
  assert.equal(g.t.street, "flop");
});

test("minimum bets and raises", () => {
  const g = begin([1000, 1000, 1000]);
  assert.deepEqual([see(g).toCall, see(g).minTo], [10, 20]);
  refuseAct(g, "p0", { move: "raise", to: 15 }, /smallest raise is to 20/);
  refuseAct(g, "p0", { move: "check" }, /cannot check/);
  moves(g, "p0 raise 35"); // a raise of 25
  assert.equal(choices(g.t, "p1").min, 60);
  assert.equal(choices(g.t, "p1").callAmount, 30);
  moves(g, "p1 raise 60");
  assert.equal(choices(g.t, "p2").min, 85);
  moves(g, "p2 raise 200", "p0 fold");
  assert.equal(choices(g.t, "p1").min, 340);
  moves(g, "p1 call");
  until(g);
  assert.deepEqual(choices(g.t, "p1"), { check: true, call: false, callAmount: 0, min: 10, max: 800, canRaise: true });
  refuseAct(g, "p1", { move: "call" }, /nothing to call/);
  refuseAct(g, "p1", { move: "raise", to: 5 }, /smallest bet is 10/);
  moves(g, "p1 raise 10");
  assert.deepEqual(g.t.lastAct, { id: "p1", move: "bet", amount: 10, allIn: false });
  assert.equal(P(g, "p1").last, "bet");
  assert.equal(choices(g.t, "p2").min, 20);
  moves(g, "p2 raise 20");
  assert.deepEqual(g.t.lastAct, { id: "p2", move: "raise", amount: 20, allIn: false });
  moves(g, "p1 call");
  assert.deepEqual(g.t.lastAct, { id: "p1", move: "call", amount: 10, allIn: false });
});

test("a short all-in does not reopen raising, a full one does", () => {
  // p3 raises to 100, p0 calls, p1 all in for 150 (less than the 90 more that a full raise takes).
  let g = begin([1000, 150, 1000, 1000]);
  moves(g, "p3 raise 100", "p0 call", "p1 raise 150");
  assert.deepEqual(choices(g.t, "p2"), { check: false, call: true, callAmount: 140, min: 240, max: 1000, canRaise: true }, "not acted yet: may raise");
  moves(g, "p2 call");
  assert.deepEqual(choices(g.t, "p3"), { check: false, call: true, callAmount: 50, min: null, max: null, canRaise: false });
  refuseAct(g, "p3", { move: "raise", to: 1000 }, /cannot raise/);
  moves(g, "p3 call", "p0 call");
  assert.equal(g.t.phase, "street");
  // Exactly a full raise.
  g = begin([1000, 190, 1000, 1000]);
  moves(g, "p3 raise 100", "p0 call", "p1 raise 190", "p2 fold");
  assert.equal(choices(g.t, "p3").canRaise, true);
  assert.equal(choices(g.t, "p3").min, 280);
});

test("several short all-ins that add up to a full raise reopen it", () => {
  const go = (last) => {
    const g = begin([125, last, 1000, 1000, 1000]);
    moves(g, "p3 raise 60", "p4 call", "p0 raise 125"); // +65, a full raise over 60: 50 is needed
    return g;
  };
  assert.equal(go(1000).t.raiseBy, 65);
  // After the flop.
  const g = begin([1000, 160, 1000, 210, 1000]);
  moves(g, "p3 call", "p4 call", "p0 call", "p1 call", "p2 check");
  moves(g, "p1 check", "p2 raise 100", "p3 raise 200", "p4 call", "p0 call", "p1 call");
  assert.equal(P(g, "p1").state, "allin");
  assert.equal(choices(g.t, "p2").canRaise, true, "faces 100, a full raise");
  const h = begin([1000, 1000, 1000, 135, 185]);
  moves(h, "p3 call", "p4 call", "p0 call", "p1 call", "p2 check");
  moves(h, "p1 raise 100", "p2 call", "p3 raise 125", "p4 raise 175", "p0 call");
  assert.equal(choices(h.t, "p1").canRaise, false, "25 and 50 make 75, still less than 100");
  assert.equal(choices(h.t, "p1").callAmount, 75);
  const k = begin([1000, 1000, 1000, 160, 210]);
  moves(k, "p3 call", "p4 call", "p0 call", "p1 call", "p2 check");
  moves(k, "p1 raise 100", "p2 call", "p3 raise 150", "p4 raise 200", "p0 call");
  assert.deepEqual([choices(k.t, "p1").canRaise, choices(k.t, "p1").min], [true, 300], "50 and 50 make 100");
  moves(k, "p1 call");
  assert.equal(choices(k.t, "p2").canRaise, true);
  // Called between the two short ones: only 50 to face.
  const m = begin([210, 1000, 1000, 160, 1000]);
  moves(m, "p3 call", "p4 call", "p0 call", "p1 call", "p2 check");
  moves(m, "p1 raise 100", "p2 call", "p3 raise 150", "p4 call", "p0 raise 200", "p1 call", "p2 call");
  assert.equal(choices(m.t, "p4").canRaise, false);
});

test("an all-in bet smaller than the big blind", () => {
  const g = begin([1000, 15, 1000]);
  moves(g, "p0 call", "p1 call", "p2 check");
  assert.deepEqual(choices(until(g).t, "p1"), { check: true, call: false, callAmount: 0, min: 5, max: 5, canRaise: true });
  refuseAct(g, "p1", { move: "raise", to: 10 }, /that many chips/);
  moves(g, "p1 raise 5");
  assert.equal(choices(g.t, "p2").min, 15);
  assert.equal(choices(g.t, "p2").callAmount, 5);
  // Someone who already checked may only call it.
  const h = begin([15, 1000, 1000]);
  moves(h, "p0 call", "p1 call", "p2 check", "p1 check", "p2 check", "p0 raise 5");
  assert.equal(choices(h.t, "p1").canRaise, false);
});

test("short blinds go all in and the price stays the full big blind", () => {
  let g = begin([1000, 1000, 5]);
  assert.equal(P(g, "p2").state, "allin");
  assert.deepEqual(choices(g.t, "p0"), { check: false, call: true, callAmount: 10, min: 20, max: 1000, canRaise: true });
  moves(g, "p0 call");
  assert.equal(choices(g.t, "p1").callAmount, 5);
  moves(g, "p1 call");
  assert.deepEqual(see(g).pots, [{ amount: 15, ids: ["p0", "p1", "p2"] }, { amount: 10, ids: ["p0", "p1"] }]);
  // Everybody folds to a small blind who already covers the short big blind: nothing to decide.
  g = begin([1000, 1000, 5]);
  moves(g, "p0 fold");
  assert.equal(g.t.phase, "street");
  assert.equal(g.t.faceUp, true);
  // Heads-up, a short small blind: the big blind gets the rest back and the board runs out.
  g = begin([5, 1000], { to: "street" });
  assert.deepEqual(g.t.returned, { id: "p1", amount: 5 });
  assert.equal(P(g, "p1").chips, 995);
  until(g, "pay");
  assert.equal(g.t.results[0].amount, 10);
  // Short small blind with others behind.
  g = begin([1000, 5, 1000], { settings: { smallBlind: 10, minBuy: 200 } });
  assert.equal(P(g, "p1").state, "allin");
  moves(g, "p0 call", "p2 check");
  assert.deepEqual(see(g).pots, [{ amount: 15, ids: ["p0", "p1", "p2"] }, { amount: 30, ids: ["p0", "p2"] }]);
});

test("nobody can bet against players who are all in", () => {
  const g = begin([1000, 100, 100]);
  moves(g, "p0 raise 50", "p1 raise 100", "p2 call");
  assert.deepEqual(choices(g.t, "p0"), { check: false, call: true, callAmount: 50, min: null, max: null, canRaise: false });
  refuseAct(g, "p0", { move: "raise", to: 200 });
  moves(g, "p0 call");
  assert.equal(g.t.faceUp, true);
});

test("amounts and moves that make no sense are refused and change nothing", () => {
  const g = begin([1000, 1000, 1000]);
  for (const to of [undefined, null, NaN, Infinity, -Infinity, -20, 0, 20.5, 21, "20", "", [20], {}, true, 1005, 1e21, Number.MAX_SAFE_INTEGER, -5]) refuseAct(g, "p0", { move: "raise", to });
  for (const a of [undefined, null, {}, "fold", { move: "bet", to: 20 }, { move: "FOLD" }, { move: "allin" }, { move: ["fold"] }, { move: "__proto__" }, 5]) refuseAct(g, "p0", a, /not valid/);
  refuseAct(g, "p1", { move: "fold" }, /not your turn/);
  refuseAct(g, "p1", { move: "raise", to: 100 }, /not your turn/);
  refuseAct(g, "ghost", { move: "fold" }, /Sit down/);
  refuseAct(g, null, { move: "fold" });
  refuse(g, (t) => show(t, "p0"));
  refuse(g, (t) => sitOut(t, "p0", "yes", ctx(g)));
  refuse(g, (t) => sitOut(t, "ghost", true, ctx(g)));
  refuse(g, (t) => removePlayer(t, "ghost", ctx(g)));
  for (const bad of [undefined, {}, { now: NaN }, { now: "5" }]) {
    const before = JSON.stringify(g.t);
    assert.throws(() => act(g.t, "p0", { move: "fold" }, bad), TypeError);
    assert.throws(() => sitOut(g.t, "p0", true, bad), TypeError);
    assert.throws(() => removePlayer(g.t, "p0", bad), TypeError);
    assert.throws(() => tick(g.t, bad), TypeError);
    assert.equal(JSON.stringify(g.t), before);
  }
  // Wrong phases.
  moves(g, "p0 call", "p1 call", "p2 check");
  for (const phase of ["street", "bet", "street"]) {
    if (g.t.phase !== phase) step(g);
    if (phase === "street") for (const id of ["p0", "p1", "p2"]) for (const move of ["fold", "check", "call"]) refuseAct(g, id, { move }, /not your turn/);
  }
  const d = until(table([1000, 1000]), "deal");
  for (const id of ["p0", "p1"]) refuseAct(d, id, { move: "call" }, /not your turn/);
  assert.equal(choices(d.t, "p0"), null);
  const w = table([1000, 1000]);
  refuseAct(w, "p0", { move: "check" }, /not your turn/);
});

test("a broken deck is refused loudly and nothing changes", () => {
  const g = table([1000, 1000]);
  tick(g.t, ctx(g));
  g.now = nextDeadline(g.t);
  const before = JSON.stringify(g.t);
  const sealed = newDeck();
  const bad = [undefined, () => ({}), () => ({ cards: CARDS.slice(1) }), () => ({ cards: [...CARDS.slice(1), "2S"] }), () => ({ cards: [...CARDS.slice(1), "1S"] }), () => ({ cards: CARDS, proof: { ...sealed.proof, salts: [] } })];
  for (const d of bad) {
    assert.throws(() => tick(g.t, { now: g.now, deck: d }), TypeError);
    assert.equal(JSON.stringify(g.t), before);
  }
  // The same between two hands, with someone still to be cashed out.
  const h = begin([100, 1000, 1000]);
  moves(h, "p0 raise 100");
  removePlayer(h.t, "p0", ctx(h));
  moves(h, "p1 call", "p2 fold");
  until(h, "pay");
  const then = JSON.stringify(h.t);
  for (const d of bad) {
    assert.throws(() => tick(h.t, { now: nextDeadline(h.t), deck: d }), TypeError);
    assert.equal(JSON.stringify(h.t), then);
  }
});

// ---- the end of a hand

test("everybody folds: the winner takes it without showing, the unmatched part goes back", () => {
  let g = begin([1000, 1000, 1000]);
  moves(g, "p0 fold", "p1 fold");
  assert.deepEqual(g.t.returned, { id: "p2", amount: 5 });
  assert.deepEqual(won(g), [[10, [["p2", 10]]]]);
  assert.deepEqual(chips(g), { p0: 1000, p1: 995, p2: 1005 });
  g = begin([1000, 1000, 1000]);
  moves(g, "p0 raise 500", "p1 fold", "p2 fold");
  assert.deepEqual(g.t.returned, { id: "p0", amount: 490 });
  assert.deepEqual(won(g), [[25, [["p0", 25]]]]);
  assert.equal(g.t.results[0].winners[0].name, null);
  assert.deepEqual(seeP(g, "p0", "p1").cards, [null, null]);
  assert.equal(seeP(g, "p1", "p0").cards, null);
  assert.equal(see(g, "p0").canShow, true);
  assert.ok(show(g.t, "p0").ok);
  assert.deepEqual(seeP(g, "p0", "p1").cards, ["3S", "6S"]);
  assert.equal(seeP(g, "p0", "p1").handName, "6 high");
  refuse(g, (t) => show(t, "p0"), /already/);
  assert.equal(see(g, "p0").canShow, false);
  assert.equal(nextDeadline(g.t), g.now + TIME.gather + TIME.unseen + TIME.between);
});

test("side pots: every all-in level, folded chips stay where they were put", () => {
  // p1 100 (best), p2 300 (second), p3 700 (third), p0 1000 folds after putting 500 in.
  const g = begin([1000, 100, 300, 700], { cards: deck(["AS AH", "KS KH", "QS QH", "2S 7H"], "3D 4D 9C 10C JH") });
  moves(g, "p3 raise 20", "p0 raise 60", "p1 raise 100", "p2 raise 300", "p3 raise 540", "p0 call");
  until(g);
  assert.deepEqual(see(g).pots, [
    { amount: 400, ids: ["p0", "p1", "p2", "p3"] }, { amount: 600, ids: ["p0", "p2", "p3"] }, { amount: 480, ids: ["p0", "p3"] },
  ]);
  moves(g, "p3 raise 160", "p0 fold");
  assert.deepEqual(g.t.returned, { id: "p3", amount: 160 });
  until(g, "pay");
  assert.deepEqual(won(g), [[400, [["p1", 400]]], [600, [["p2", 600]]], [480, [["p3", 480]]]]);
  assert.deepEqual(chips(g), { p0: 460, p1: 400, p2: 600, p3: 640 });
  assert.equal(g.t.results[0].winners[0].name, "Pair of Aces");
  assert.equal(nextDeadline(g.t), g.now + 3 * TIME.pay + TIME.between);
  assert.equal(payTime(7), payTime(3));
});

test("split pots: units of 5, spare ones from the left of the button", () => {
  // Three players tie on the board for 3 x 15 + 5 folded... each way round the button.
  const board = "10S JS QS KS AS";
  const g = begin([1000, 1000, 1000, 1000], { cards: deck(["2H 3H", "4H 5H", "2D 3D", "4D 5D"], board) });
  moves(g, "p3 call", "p0 call", "p1 fold", "p2 check"); // pot 35 for p2, p3, p0
  for (let i = 0; i < 3; i++) moves(g, "p2 check", "p3 check", "p0 check");
  until(g, "pay");
  assert.deepEqual(won(g), [[35, [["p2", 15], ["p3", 10], ["p0", 10]]]]);
  assert.deepEqual(g.t.players.map((p) => p.shown), [true, false, true, true], "every tied hand is shown");
  const h = begin([1000, 1000, 1000, 1000, 1000], { cards: deck(["2H 3H", "4H 5H", "2D 3D", "4D 5D", "6D 7D"], board) });
  moves(h, "p3 fold", "p4 call", "p0 call", "p1 fold", "p2 check");
  until(h);
  moves(h, "p2 raise 10", "p4 raise 30", "p0 fold", "p2 call"); // 5 + 30 + 60 = 95 for two
  for (let i = 0; i < 2; i++) moves(h, "p2 check", "p4 check");
  until(h, "pay");
  assert.deepEqual(won(h), [[95, [["p2", 50], ["p4", 45]]]]);
});

test("everyone all in: cards face up, board runs out street by street", () => {
  const g = begin([1000, 600], { cards: deck(["AS AH", "KS KH"], "2D 7D 9C 10C 3H") });
  moves(g, "p0 raise 1000", "p1 call");
  assert.deepEqual(g.t.returned, { id: "p0", amount: 400 });
  assert.deepEqual([g.t.phase, see(g).board.length], ["street", 0]);
  assert.deepEqual(seeP(g, "p1").cards, ["AS", "AH"]);
  assert.equal(seeP(g, "p1").handName, "Pair of Aces");
  assert.deepEqual(seeP(g, "p0").cards, ["KS", "KH"]);
  const from = g.now;
  const at = [];
  let n = 0;
  while (g.t.phase === "street") { if (see(g).board.length !== n) { n = see(g).board.length; at.push([n, g.t.street, g.now - from]); } step(g); }
  const flop = TIME.gather + TIME.runout;
  assert.deepEqual(at, [[3, "flop", flop], [4, "turn", flop + TIME.flop + TIME.runout], [5, "river", flop + TIME.flop + TIME.turn + 2 * TIME.runout]]);
  until(g, "pay");
  assert.deepEqual(chips(g), { p0: 400, p1: 1200 });
  // One player still has chips behind: same thing, and no more questions.
  const h = begin([1000, 1000, 100]);
  moves(h, "p0 fold", "p1 raise 300", "p2 call");
  assert.equal(h.t.faceUp, true);
  until(h, "pay");
});

const checkDown = (g, ...ids) => { for (let i = 0; i < 3; i++) moves(g, ...ids.map((x) => x + " check")); };

test("showdown: order, mucking, and choosing to show", () => {
  const cards = deck(["KS KH", "QS QH", "AS AH"], "2D 7D 9C 10C 3H"); // p1, p2, p0
  // Checked down: left of the button first. p1 kings, p2 queens cannot win, p0 aces.
  let g = begin([1000, 1000, 1000], { cards });
  moves(g, "p0 call", "p1 call", "p2 check");
  checkDown(g, "p1", "p2", "p0");
  assert.equal(g.t.phase, "showdown");
  assert.ok(g.t.players.every((p) => !p.shown));
  g.now += 1;
  assert.equal(tick(g.t, ctx(g)), false);
  step(g);
  assert.deepEqual(g.t.players.filter((p) => p.shown).map((p) => p.id), ["p1"]);
  step(g);
  assert.deepEqual(g.t.players.filter((p) => p.shown).map((p) => p.id), ["p0", "p1"]);
  assert.equal(seeP(g, "p2", "p0").cards, null, "mucked, not shown");
  assert.deepEqual(seeP(g, "p2", "p2").cards, ["QS", "QH"]);
  refuse(g, (t) => show(t, "p2"));
  step(g);
  assert.equal(g.t.phase, "pay");
  assert.deepEqual([see(g, "p2").canShow, see(g, "p0").canShow, see(g).canShow], [true, false, false]);
  assert.ok(show(g.t, "p2").ok);
  assert.deepEqual(seeP(g, "p2", "p0").cards, ["QS", "QH"]);
  assert.deepEqual(see(g).results, [{ pot: 0, run: null, half: null, step: null, takes: false, amount: 30, winners: [{ id: "p0", amount: 30, name: "Pair of Aces", best: rank(["AS", "AH", "2D", "7D", "9C", "10C", "3H"]).best }] }]);
  step(g);
  assert.ok(see(g).players.every((p) => !p.shown));
  // p2 bets the river and is called by p0: p2 shows first, and p0 next.
  g = begin([1000, 1000, 1000], { cards });
  moves(g, "p0 call", "p1 call", "p2 check");
  for (let i = 0; i < 2; i++) moves(g, "p1 check", "p2 check", "p0 check");
  moves(g, "p1 check", "p2 raise 50", "p0 call", "p1 call");
  assert.deepEqual(g.t.queue, ["p2", "p0", "p1"]);
  step(g); step(g);
  assert.deepEqual(g.t.players.filter((p) => p.shown).map((p) => p.id), ["p0", "p2"]);
  step(g);
  assert.equal(g.t.phase, "pay");
  assert.equal(P(g, "p1").mucked, true);
  // A folded player may show afterwards too, but nobody sees it before.
  g = begin([1000, 1000, 1000], { cards });
  moves(g, "p0 fold", "p1 fold");
  assert.equal(seeP(g, "p0", "p1").cards, null);
  assert.ok(show(g.t, "p0").ok);
  assert.deepEqual(seeP(g, "p0", "p1").cards, ["AS", "AH"]);
});

test("a hand that can only win a side pot is shown", () => {
  // p1 all in with the best hand; p2 beats p0 for the side pot.
  const g = begin([1000, 50, 1000], { cards: deck(["AS AH", "KS KH", "QS QH"], "2D 7D 9C 10C 3H") });
  moves(g, "p0 raise 100", "p1 call", "p2 call");
  checkDown(g, "p2", "p0");
  until(g, "pay");
  assert.deepEqual(won(g), [[150, [["p1", 150]]], [100, [["p2", 100]]]]);
  assert.deepEqual(g.t.players.map((p) => p.shown), [false, true, true]);
});

// ---- time, sitting out, leaving

test("time runs out: check or fold, and twice running sits the player out", () => {
  const g = begin([1000, 1000, 1000]);
  assert.equal(nextDeadline(g.t), g.now + 30_000);
  step(g); // p0 has to call: fold
  assert.equal(P(g, "p0").state, "folded");
  assert.equal(P(g, "p0").sittingOut, false);
  moves(g, "p1 call");
  step(g); // p2 may check
  assert.equal(P(g, "p2").last, null);
  assert.equal(g.t.lastAct.move, "check");
  assert.equal(P(g, "p2").state, "in");
  moves(g, "p1 check");
  step(g); // p2 again
  assert.equal(P(g, "p2").sittingOut, true);
  assert.equal(P(g, "p2").state, "folded");
  assert.equal(g.t.phase, "pay");
  nextHand(g);
  assert.equal(P(g, "p2").places, null);
  // A move in between starts the count again.
  const h = begin([1000, 1000]);
  moves(h, "p0 call");
  step(h);
  moves(h, "p1 check", "p0 check");
  until(h);
  step(h);
  assert.equal(P(h, "p1").sittingOut, false);
  // Coming back clears it as well.
  P(h, "p0").timeouts = 1;
  sitOut(h.t, "p0", false, ctx(h));
  assert.equal(P(h, "p0").timeouts, 0);
});

test("actionSeq moves with every decision and never repeats", () => {
  const g = begin([1000, 1000, 1000]);
  const seen = new Set();
  for (let i = 0; i < 60; i++) {
    if (g.t.phase !== "bet") { step(g); continue; }
    assert.ok(!seen.has(g.t.actionSeq));
    seen.add(g.t.actionSeq);
    const c = choices(g.t, g.t.turn.id);
    act(g.t, g.t.turn.id, { move: c.check ? "check" : "call" }, ctx(g));
  }
  const at = begin([1000, 1000, 1000, 1000]);
  const { actionSeq } = at.t;
  const due = at.t.deadline;
  at.now += 5000;
  removePlayer(at.t, "p1", ctx(at));
  assert.deepEqual([at.t.actionSeq, at.t.deadline, at.t.turn.id], [actionSeq, due, "p3"], "somebody else leaving does not touch the turn");
});

test("leaving or sitting out in every phase", () => {
  for (const go of [(g, id) => removePlayer(g.t, id, ctx(g)), (g, id) => sitOut(g.t, id, true, ctx(g))]) {
    // Dealing.
    let g = begin([1000, 1000, 1000], { to: "deal" });
    assert.ok(go(g, "p1").ok);
    conserved(g);
    assert.equal(g.t.phase, "deal");
    assert.ok(go(g, "p2").ok);
    assert.deepEqual(won(g), [[15, [["p0", 15]]]]);
    conserved(g);
    // On the turn: play goes on with the next player.
    g = begin([1000, 1000, 1000]);
    go(g, "p0");
    assert.equal(g.t.turn.id, "p1");
    conserved(g);
    // Out of turn, when that settles the street.
    g = begin([1000, 1000, 1000]);
    moves(g, "p0 call", "p1 call", "p2 raise 50", "p0 call");
    go(g, "p1");
    assert.equal(g.t.phase, "street");
    conserved(g);
    // Between streets.
    go(g, "p0");
    assert.equal(g.t.phase, "pay");
    assert.deepEqual(won(g), [[110, [["p2", 110]]]]);
    conserved(g);
    // The bigger bet walks away: the others still play for it.
    g = begin([1000, 1000, 1000]);
    moves(g, "p0 raise 200");
    go(g, "p0");
    conserved(g);
    assert.equal(choices(g.t, "p1").callAmount, 195);
    moves(g, "p1 call", "p2 fold");
    assert.deepEqual(won(g), [[410, [["p1", 410]]]]);
    conserved(g);
    // Folded already.
    g = begin([1000, 1000, 1000]);
    moves(g, "p0 raise 50", "p1 call", "p2 fold");
    go(g, "p2");
    until(g);
    assert.deepEqual(see(g).pots, [{ amount: 110, ids: ["p0", "p1"] }]);
    // While paying: the chips are already theirs.
    g = begin([1000, 1000, 1000]);
    moves(g, "p0 fold", "p1 fold");
    go(g, "p2");
    conserved(g);
    nextHand(g);
    // All in: the hand plays on and is paid.
    g = begin([100, 1000, 1000], { cards: deck(["KS KH", "QS QH", "AS AH"], "2D 7D 9C 10C 3H") });
    moves(g, "p0 raise 100", "p1 call");
    assert.ok(go(g, "p0").ok);
    assert.equal(P(g, "p0").state, "allin");
    assert.equal(see(g, "p0").can, null);
    moves(g, "p2 fold");
    until(g, "pay");
    assert.deepEqual(won(g), [[210, [["p0", 210]]]]);
    conserved(g);
    step(g);
    conserved(g);
    // Nothing left to decide at showdown: the hand still counts.
    g = begin([1000, 1000], { cards: deck(["KS KH", "AS AH"], "2D 7D 9C 10C 3H") });
    moves(g, "p0 call", "p1 check");
    checkDown(g, "p1", "p0");
    assert.equal(g.t.phase, "showdown");
    go(g, "p0");
    until(g, "pay");
    assert.deepEqual(won(g), [[20, [["p0", 20]]]]);
    step(g);
    conserved(g);
    assert.equal(g.t.phase, "wait");
  }
});

test("someone who left all in keeps the seat until the hand ends, then is cashed out", () => {
  const g = begin([100, 1000, 1000], { cards: deck(["KS KH", "QS QH", "AS AH"], "2D 7D 9C 10C 3H") });
  moves(g, "p0 raise 100");
  removePlayer(g.t, "p0", ctx(g));
  assert.equal(seeP(g, "p0").left, true);
  refuse(g, (t) => addPlayer(t, "p0", 5, 500), /still being played/);
  refuse(g, (t) => addPlayer(t, "z", 0, 500), /taken/);
  for (const f of [(t) => removePlayer(t, "p0", ctx(g)), (t) => rebuy(t, "p0", 500), (t) => sitOut(t, "p0", false, ctx(g)), (t) => act(t, "p0", { move: "fold" }, ctx(g))]) refuse(g, f);
  assert.ok(!JSON.stringify(see(g, "p0")).includes('"AS"'), "someone who left is a stranger");
  moves(g, "p1 fold", "p2 call");
  until(g, "pay");
  refuse(g, (t) => show(t, "p0"));
  const out = g.t.bank.out;
  step(g);
  assert.equal(g.t.bank.out, out + 205);
  assert.equal(P(g, "p0"), undefined);
  assert.ok(addPlayer(g.t, "p0", 0, 500).ok);
  conserved(g);
});

test("the raiser walks away: the last player with chips may still call for the side money", () => {
  const g = begin([1000, 10, 1000], { cards: deck(["AS AH", "KS KH", "QS QH"], "2D 7D 9C 10C 3H") });
  moves(g, "p0 raise 100", "p1 call");
  removePlayer(g.t, "p0", ctx(g));
  assert.deepEqual(choices(g.t, "p2"), { check: false, call: true, callAmount: 90, min: null, max: null, canRaise: false });
  moves(g, "p2 call");
  assert.equal(g.t.faceUp, true);
  until(g, "pay");
  assert.deepEqual(won(g), [[30, [["p1", 30]]], [180, [["p2", 180]]]]);
  conserved(g);
});

test("a seat freed in the middle of a hand can be taken, and the newcomer waits", () => {
  const g = begin([1000, 1000, 1000]);
  removePlayer(g.t, "p2", ctx(g)); // the big blind
  assert.equal(see(g).blinds.big, null);
  assert.deepEqual(see(g).pots, [{ amount: 10, ids: ["p0", "p1"] }]);
  assert.ok(addPlayer(g.t, "x", 2, 500).ok);
  assert.equal(see(g).blinds.big, null);
  moves(g, "p0 call", "p1 call");
  until(g);
  assert.equal(g.t.turn.id, "p1");
  assert.equal(P(g, "x").places, null);
  nextHand(g);
  assert.equal(P(g, "x").state, "in");
});

// ---- what is sent

/** Every card and every salt this viewer may not have. Worked out here, apart from the engine's own code. */
function leaks(t, viewer, open = new Set()) {
  if (!t.deck) return [];
  const n = t.dealt, open4 = t.live.game, many = boardsIn(open4), first = n * cardsIn(open4);
  // Several boards: the flops one after another, then a turn for each, then a river for each, and no burned cards.
  const allowed = new Set(many > 1 ? Array.from({ length: many }, (_, b) => [3 * b, 3 * b + 1, 3 * b + 2, 3 * many + b, 4 * many + b].slice(0, t.board).map((i) => first + i)).flat() : [1, 2, 3, 5, 7].slice(0, t.board).map((i) => first + i));
  // Pirate: the cards dealt last lie face up, until they are thrown away.
  const up = KINDS[open4].up ?? 0;
  if (up) for (const p of t.players) if (p.places && !p.mucked && (p.state === "in" || p.state === "allin")) p.places.slice(-up).forEach((i) => allowed.add(i));
  // Blind: only people dealt into the hand see the last cards of the others, and never their own before the end.
  const blind = KINDS[open4].blind ?? 0;
  if (blind && t.players.some((p) => p.id === viewer && p.places)) for (const p of t.players) if (p.id !== viewer && p.places && !p.mucked && (p.state === "in" || p.state === "allin")) p.places.slice(-blind).forEach((i) => allowed.add(i));
  if (t.twice != null) [1, 2, 3, 5, 7].slice(0, t.board).forEach((i, k) => { if (k >= t.twice) allowed.add(n * (cardsIn(t.live.game)) + i + 8); });
  for (const p of t.players) if (p.places && (p.shown || (p.id === viewer && !p.left))) p.places.forEach((i, k) => { if (p.shown || t.phase === "pay" || k < p.places.length - blind) allowed.add(i); });
  const fine = new Set(open);
  for (const i of allowed) fine.add(t.deck[i]).add(t.proof?.salts[i]);
  const view = viewFor(t, viewer);
  if (t.proof) assert.deepEqual(view.proof.seals.splice(0), t.proof.seals); // the seals are for everybody
  return (JSON.stringify(view).match(/"(?:(?:\d+|[JQKA])[SHDC]|s(?:alt)?\d+\.?)"/g) ?? []).map((x) => x.slice(1, -1)).filter((x) => !fine.has(x));
}
const VIEW = ["hand", "phase", "street", "actionSeq", "settings", "nextSettings", "button", "buttonSpot", "blinds", "mode", "choosing", "every", "heat", "bomb", "boards", "twice", "board2", "board3", "setting", "bonus", "nit", "board", "pots", "toCall", "minTo", "turn", "lastAct", "players", "can", "canShow", "tour", "canRebuy", "canStart", "results", "returned", "proof", "deadline"];
const PLAYER = ["id", "spot", "chips", "bet", "total", "state", "sittingOut", "left", "bought", "cards", "order", "ready", "shown", "handName", "handName2", "last", "waiting"];

test("a view has exactly the agreed fields, is a copy, and opens the seals it should", () => {
  const g = begin([1000, 1000, 1000], { cards: newDeck });
  moves(g, "p0 fold", "p1 call", "p2 check");
  until(g);
  const v = see(g, "p1");
  assert.deepEqual(Object.keys(v), VIEW);
  for (const p of v.players) assert.deepEqual(Object.keys(p), PLAYER);
  assert.deepEqual(Object.keys(v.proof), ["root", "seals", "seen"]);
  assert.deepEqual(v.proof.seen.map((x) => x.card), [...v.players[1].cards, ...v.board]);
  for (const { place, card, salt } of v.proof.seen) {
    assert.equal(g.t.deck[place], card);
    assert.equal(salt, openCard(g.t.proof, place).salt);
  }
  assert.deepEqual(seeP(g, "p0", "p0").cards.length, 2, "your own folded cards stay yours");
  assert.equal(seeP(g, "p0", "p0").handName, null);
  const before = JSON.stringify(g.t);
  (function wreck(o) { for (const k of Object.keys(o)) if (o[k] && typeof o[k] === "object") wreck(o[k]); else o[k] = "x"; })(v);
  assert.equal(JSON.stringify(g.t), before, "changing a view does not touch the table");
});

test("the engine uses no clock and no dice of its own", () => {
  const code = readFileSync(new URL("../src/poker.js", import.meta.url), "utf8").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(code, /Date|Math\.random|crypto|setTimeout|process|rooms/);
});

// ---- extras the host can turn on

test("omaha: four cards, and exactly two of them count", () => {
  const four = ["AS KS QS JS", "2H 2D 9C 8C"], cards = [0, 1, 2, 3].flatMap((k) => four.map((h) => h.split(" ")[k])), board = "3S 4S 5D 9H 10D".split(" ");
  const rest = CARDS.filter((c) => !cards.includes(c) && !board.includes(c)), x = () => rest.shift();
  const order = [...cards, x(), board[0], board[1], board[2], x(), board[3], x(), board[4]];
  const g = begin([1000, 1000], { settings: { game: "omaha" }, cards: () => ({ cards: [...order, ...rest], proof: null }) });
  assert.equal(seeP(g, "p0", "p0").cards.length, 4);
  assert.deepEqual(seeP(g, "p1", "p0").cards, [null, null, null, null]);
  while (g.t.phase !== "pay") { if (g.t.phase === "bet") { const id = g.t.turn.id; act(g.t, id, { move: choices(g.t, id).check ? "check" : "call" }, ctx(g)); } else step(g); }
  const name = Object.fromEntries(g.t.players.map((p) => [p.id, see(g, p.id).players.find((q) => q.id === p.id).handName]));
  const spades = g.t.players.find((p) => p.places.some((i) => g.t.deck[i] === "AS")).id, other = spades === "p0" ? "p1" : "p0";
  // Four spades in the hand and two on the board: only two of the four count, so it is no flush.
  assert.match(name[spades], /high$/i); assert.match(name[other], /^Pair of 9s|^Two pair/);
  assert.equal(g.t.results[0].winners[0].id, other);
});

test("a bomb pot: everybody pays the same, no blinds, the flop comes at once, and nobody skips a blind", () => {
  const g = begin([1000, 1000, 1000, 1000], { settings: { bomb: 3 } });
  const normal = [roles(g)]; nextHand(g); normal.push(roles(g)); nextHand(g);
  assert.equal(g.t.hand, 3); assert.equal(see(g).bomb, true); assert.deepEqual(see(g).blinds, { small: null, big: null });
  assert.deepEqual(g.t.players.map((p) => p.total), [20, 20, 20, 20]);
  const bombed = roles(g); until(g);
  assert.equal(g.t.street, "flop"); assert.equal(see(g).pots[0].amount, 80); assert.equal(see(g).toCall, 0);
  nextHand(g); assert.equal(see(g).bomb, false); assert.deepEqual(roles(g), bombed, "the blinds this hand would have asked for come now");
  nextHand(g); assert.notDeepEqual(roles(g), bombed);
});

test("a bomb pot that puts everybody all in runs to the end", () => {
  const g = begin([10, 15, 20], { settings: { bomb: 3 } }); g.t.hand = 2;
  g.t.phase = "wait"; for (const p of g.t.players) { p.chips += p.total; Object.assign(p, { state: null, places: null, bet: 0, total: 0 }); } g.t.deck = null; g.t.deadline = null;
  until(g, "pay"); assert.ok(g.t.bomb); conserved(g);
});

test("run it twice: two boards that share what lay there, and half of the pot on each", () => {
  const g = begin([1000, 1000], { settings: { twice: true }, cards: deck(["AS AH", "KD KC"], "2S 7D 9C 3H 4D") });
  moves(g, "p0 call", "p1 check"); until(g);
  moves(g, `${g.t.turn.id} raise ${1000 - 10}`, `${g.t.turn.id === "p0" ? "p1" : "p0"} call`);
  until(g, "pay");
  const v = see(g); assert.equal(v.twice, 3); assert.deepEqual(v.board2.slice(0, 3), v.board.slice(0, 3));
  assert.equal(new Set([...v.board, ...v.board2]).size, 7, "the two boards share only the flop");
  assert.deepEqual(v.results.map((r) => [r.pot, r.run, r.amount]), [[0, 0, 1000], [0, 1, 1000]]);
  for (const [i, b] of [v.board, v.board2].entries()) for (const w of v.results[i].winners) assert.ok(w.best.every((c) => [...b, ...seeP(g, w.id).cards].includes(c)));
  assert.equal(v.proof.seen.length, 11);
});

test("run it twice does nothing on the river or without an all in", () => {
  const g = begin([1000, 1000], { settings: { twice: true } });
  while (g.t.phase !== "pay") { if (g.t.phase === "bet") { const id = g.t.turn.id, c = choices(g.t, id); act(g.t, id, g.t.street === "river" && c.canRaise ? { move: "raise", to: c.max } : { move: c.check ? "check" : "call" }, ctx(g)); } else step(g); }
  assert.equal(see(g).board2, null); assert.equal(g.t.results.length, 1);
});

test("the 7-2 game: winning with it is paid by everybody dealt in, also when all fold, and the cards are shown", () => {
  const g = begin([1000, 1000, 15], { settings: { seven: 2 }, cards: deck(["KS KH", "QD QC", "7S 2D"]) });
  const bluffer = g.t.players.find((p) => p.places.some((i) => g.t.deck[i] === "7S"));
  for (let i = 0; i < 9 && g.t.phase === "bet"; i++) { const id = g.t.turn.id, c = choices(g.t, id); act(g.t, id, id === bluffer.id && c.canRaise ? { move: "raise", to: c.max } : { move: "fold" }, ctx(g)); }
  if (g.t.phase !== "pay") until(g, "pay");
  const v = see(g);
  assert.equal(v.results[0].winners[0].id, bluffer.id); assert.equal(v.bonus.length, 1); assert.equal(v.bonus[0].kind, "seven"); assert.equal(v.bonus[0].id, bluffer.id);
  for (const x of v.bonus[0].pays) assert.ok(x.to === bluffer.id && x.amount <= 20);
  assert.deepEqual(seeP(g, bluffer.id).cards.slice().sort(), ["2D", "7S"]); conserved(g);
  const plainG = begin([1000, 1000], { cards: deck(["7S 2D", "KS KH"]) }); act(plainG.t, plainG.t.turn.id, { move: "fold" }, ctx(plainG)); assert.equal(see(plainG).bonus, null, "off unless the host turns it on");
});

for (const need of [1, 2, 3]) test(`the nit game to ${need}: the last one without enough wins pays the others`, () => {
  const g = begin([1000, 1000, 1000], { settings: { nit: need } });
  const win = (id) => { const hand = g.t.hand; while (g.t.phase !== "pay") { if (g.t.phase !== "bet") { step(g); continue; } const who = g.t.turn.id, c = choices(g.t, who); act(g.t, who, who === id ? (c.check ? { move: "check" } : { move: "call" }) : { move: "fold" }, ctx(g)); } assert.equal(g.t.results[0].winners[0].id, id); assert.equal(g.t.hand, hand); };
  const next = () => { while (g.t.phase === "pay") step(g); until(g); };
  for (let i = 0; i < need; i++) { win("p0"); assert.equal(see(g).bonus, null); assert.equal(see(g).nit.wins.p0, i + 1); next(); }
  for (let i = 0; i < need - 1; i++) { win("p1"); assert.equal(see(g).bonus, null); next(); }
  win("p1");
  assert.deepEqual(see(g).bonus, [{ kind: "nit", id: "p2", pays: [{ from: "p2", to: "p0", amount: 50 }, { from: "p2", to: "p1", amount: 50 }] }]);
  conserved(g); next(); assert.deepEqual(see(g).nit.wins, { p0: 0, p1: 0, p2: 0 }, "a new round begins");
});

test("the nit game: who comes late waits for the next round, and who leaves is out of it", () => {
  const g = begin([1000, 1000, 1000], { settings: { nit: 1 } });
  g.t.nit.need = 9; g.t.nit.wins.p0 = 1; addPlayer(g.t, "late", 5); nextHand(g); nextHand(g); nextHand(g);
  assert.ok(g.t.players.find((p) => p.id === "late").places && !Object.hasOwn(g.t.nit.wins, "late"));
  assert.ok(removePlayer(g.t, g.t.players.at(-1).id, ctx(g)).ok); conserved(g); nextHand(g);
});

test("the extras are checked, and a table saved before they existed still loads", () => {
  for (const p of [{ game: "razz" }, { twice: 1 }, { bomb: 4 }, { seven: 7 }, { seven: "2" }, { nit: 4 }]) assert.equal(cleanSettings(p).ok, false);
  const { game, twice, bomb, seven, nit, ...old } = DEFAULTS; assert.deepEqual(cleanSettings({}, old).settings, { ...DEFAULTS });
});

// ---- random play

const mulberry = (a) => () => { a = (a + 0x6d2b79f5) | 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };

/** What each player should get back, layer by layer, written without the engine's pots. */
function fairShares(t) {
  if (t.twice != null) { // half of everything on each board
    const [a, b] = [false, true].map((second) => fairOn(t, second));
    return new Map([...a].map(([id, n]) => [id, (n + b.get(id)) / 2]));
  }
  return fairOn(t, false);
}
/** Every way to use exactly `n` of these. */
const pickN = (list, n) => (n ? list.flatMap((x, i) => pickN(list.slice(i + 1), n - 1).map((rest) => [x, ...rest])) : [[]]);
const topScore = (own, board, short) => (own.length === 2 ? rank([...own, ...board], short).score : own.length === 3 ? Math.max(...pickN([...own, ...board], 5).filter((five) => own.filter((c) => five.includes(c)).length < 3).map((five) => rank(five).score)) : Math.max(...pickN(own, 2).flatMap((a) => pickN(board, 3).map((b) => rank([...a, ...b]).score))));
function fairOn(t, second) {
  if (KINDS[t.live?.game]?.low !== "half") return fairFor(t, second, null);
  const board = [1, 2, 3, 5, 7].slice(0, t.board).map((i) => t.deck[t.dealt * cardsIn(t.live.game) + i]), low = new Map(t.players.filter((p) => p.state === "in" || p.state === "allin").map((p) => [p.id, board.length < 5 ? 0 : lowHand(p.places.map((i) => t.deck[i]), board)?.score ?? 0]));
  return fairFor(t, second, low);
}
function fairFor(t, second, low) {
  const share = new Map(t.players.map((p) => [p.id, 0]));
  const live = t.players.filter((p) => p.state === "in" || p.state === "allin");
  // With everybody all-in, what a player who gave up had bet beyond them goes back and is in no pot.
  const top = live.every((p) => p.state === "allin") ? Math.max(...live.map((p) => p.total)) : Infinity;
  const put = [...t.players.map((p) => p.total), ...t.dead.map((d) => d.total)].map((n) => Math.min(n, top));
  const holes = cardsIn(t.live?.game);
  const board = t.deck ? [1, 2, 3, 5, 7].map((i, k) => (second && k >= t.twice ? i + 8 : i)).slice(0, t.board).map((i) => t.deck[t.dealt * holes + i]) : [];
  const score = new Map(live.length > 1 ? live.map((p) => [p.id, KINDS[t.live.game].more ? (board.length < 5 ? 1 : bestHand(KINDS[t.live.game], p.places.map((i) => t.deck[i]), board).score) : topScore(p.places.map((i) => t.deck[i]), board, t.live.game === "short")]) : live.map((p) => [p.id, 1]));
  let last = null, lows = [];
  let from = 0;
  for (const layer of [...new Set(put)].filter((n) => n > 0).sort((a, b) => a - b)) {
    const inIt = live.filter((p) => p.total >= layer);
    if (inIt.length) { const best = Math.max(...inIt.map((p) => score.get(p.id))); last = inIt.filter((p) => score.get(p.id) === best); lows = []; const least = low ? Math.max(...inIt.map((p) => low.get(p.id))) : 0; if (least && inIt.length > 1) lows = inIt.filter((p) => low.get(p.id) === least); }
    const paid = put.filter((n) => n >= layer).length * (layer - from);
    from = layer;
    for (const p of last) share.set(p.id, share.get(p.id) + paid / last.length / (lows.length ? 2 : 1));
    for (const p of lows) share.set(p.id, share.get(p.id) + paid / lows.length / 2);
  }
  return share;
}

test("random play: chips, cards, turns, secrets and saving hold after every step", { timeout: 600_000 }, () => {
  const seed = Number(process.env.POKER_SEED) || 20261229;
  const HANDS = Number(process.env.POKER_HANDS) || 2000;
  console.log(`poker random play: POKER_SEED=${seed} POKER_HANDS=${HANDS}`);
  const count = { steps: 0, refused: 0, showdown: 0, runout: 0, folded: 0, sidePots: 0, split: 0, twice: 0, bombs: 0, sevens: 0, nits: 0, omaha: 0, leftAllIn: 0, left: 0, shortReopen: 0, closed: 0, timeouts: 0 };
  let hands = 0;
  for (let game = 0; hands < HANDS; game++) {
    const rng = mulberry(seed + game * 7919);
    const int = (n) => Math.floor(rng() * n);
    const pick = (a) => a[int(a.length)];
    const units = (lo, hi) => (lo + int((hi - lo) / UNIT + 1) * UNIT);
    const randomSettings = () => {
      const smallBlind = pick([5, 5, 5, 10, 25, 100, 500]);
      const bb = smallBlind * 2;
      const minBuy = bb * 10;
      return { smallBlind, bigBlind: bb, minBuy, maxBuy: units(minBuy, bb * pick([10, 15, 40, 200])), rebuy: rng() < 0.8, turnTime: pick([0, 15, 30, 60]), autoStart: rng() < 0.9,
        game: pick(["holdem", "omaha", "short", "pineapple", "mix", "choice", ...moreOf]), twice: rng() < 0.5, bomb: pick([0, 0, 3, 5]), seven: pick([0, 2, 10]), nit: pick([0, 1, 2, 3]) };
    };
    let t = createTable({ settings: randomSettings() });
    let now = int(1e6);
    let names = 0;
    let handSteps = 0;
    let lastHand = 0;
    let fair = null;
    let shown = new Set(); // cards everybody has seen this hand, even if their owner has left since
    const deckOf = (game) => {
      let cards = [...CARDS];
      for (let i = 51; i > 0; i--) { const j = int(i + 1); [cards[i], cards[j]] = [cards[j], cards[i]]; }
      const from = KINDS[game]?.from ?? 2, under = (c) => Number(c.slice(0, -1)) < from; cards = [...cards.filter((c) => !under(c)), ...cards.filter(under)];
      return { cards, proof: { salts: cards.map((_, i) => `s${i}`), seals: cards.map((_, i) => `x${i}`), root: "r" } };
    };
    const c = () => ({ now, deck: deckOf });
    const sit = () => {
      const free = [...Array(SPOTS).keys()].filter((s) => !t.players.some((p) => p.spot === s));
      if (free.length) assert.ok(addPlayer(t, "n" + names++, pick(free), units(t.settings.minBuy, t.settings.maxBuy)).ok);
    };
    for (let i = 2 + int(7); i > 0; i--) sit();
    const style = { leave: pick([0, 0.01, 0.05]), wild: pick([0.1, 0.3, 0.6]) };

    const check = () => {
      count.steps++;
      const where = `POKER_SEED=${seed}, game ${game}, hand ${t.hand}, ${t.phase}`;
      assert.equal(total(t), t.bank.in - t.bank.out, `chips conserved: ${where}`);
      for (const p of t.players) {
        for (const n of [p.chips, p.bet, p.total]) assert.ok(Number.isSafeInteger(n) && n >= 0 && n % UNIT === 0, `${p.id} has ${n}: ${where}`);
        assert.ok(p.bet <= p.total);
        if (p.state === "allin" && t.phase !== "pay") assert.equal(p.chips, 0, where);
        if (p.state === "in" && t.phase !== "pay") assert.ok(p.chips > 0, where);
      }
      if (t.deck) {
        const places = [...t.players.flatMap((p) => p.places ?? []), ...(boardsIn(t.live.game) > 1 ? Array.from({ length: boardsIn(t.live.game) * 5 }, (_, i) => i) : [1, 2, 3, 5, 7, ...(t.twice != null ? [9, 10, 11, 13, 15] : [])]).map((i) => t.dealt * (cardsIn(t.live.game)) + i)];
        assert.ok(Math.max(...places) < 52, where);
        assert.equal(new Set(places.map((i) => t.deck[i])).size, places.length, `a card twice: ${where}`);
      }
      const saved = JSON.parse(JSON.stringify(t));
      assert.deepEqual(saved, t, `saving: ${where}`);
      t = saved;
      if (t.hand !== lastHand) shown = new Set();
      for (const p of t.players) if (p.shown) for (const i of p.places) shown.add(t.deck[i]);
      for (const viewer of [null, ...t.players.map((p) => p.id)]) assert.deepEqual(leaks(t, viewer, shown), [], `${viewer} sees too much: ${where}`);
      const v = viewFor(t, t.turn?.id ?? null);
      assert.equal(v.players.reduce((n, p) => n + p.chips + p.bet, 0) + v.pots.reduce((n, p) => n + p.amount, 0), t.bank.in - t.bank.out, `the view adds up: ${where}`);
      for (const pot of v.pots) assert.ok(pot.ids.length && pot.amount > 0, where);
      if (t.phase === "bet") {
        const can = v.can;
        const p = t.players.find((x) => x.id === t.turn.id);
        assert.ok(can && p.state === "in" && !p.left && !p.sittingOut, where);
        assert.notEqual(can.check, can.call, where);
        assert.ok(t.players.filter((x) => x.state === "in" || x.state === "allin").length > 1, where);
        if (can.canRaise) assert.ok(can.min <= can.max && can.min > t.level && can.max === p.bet + p.chips, where);
        else if (p.acted) count.closed++;
      } else assert.equal(v.can, null);
      if (t.phase !== "wait" && t.phase !== "bet") assert.ok(Number.isFinite(nextDeadline(t)), where);
      if (t.phase === "pay") {
        const paid = t.results.flatMap((r) => r.winners);
        for (const r of t.results) assert.equal(r.winners.reduce((n, w) => n + w.amount, 0), r.amount, where);
        if (fair && boardsIn(t.live.game) < 2) { // several boards are paid again, the slow way, in poker-boards.test.js
          for (const [id, want] of fair) {
            const got = paid.filter((w) => w.id === id).reduce((n, w) => n + w.amount, 0);
            assert.ok(Math.abs(got - want) < UNIT * t.results.length, `${id} got ${got}, fair is ${want}: ${where}`);
          }
          fair = null;
        }
        for (const r of t.results) for (const w of r.winners) if (w.name) assert.ok(t.players.find((p) => p.id === w.id)?.shown ?? true, where);
      }
      if (t.hand !== lastHand) { lastHand = t.hand; handSteps = 0; fair = null; }
      assert.ok(++handSteps < 400, `the hand does not end: ${where}`);
    };
    /** Does something, and works out beforehand what everyone should be paid if it ends the hand. */
    const doing = (fn) => {
      const paying = t.phase === "pay";
      const copy = t.phase === "showdown" ? fairShares(t) : null;
      const out = fn();
      if (!paying && t.phase === "pay") {
        if (copy) { fair = copy; count.showdown++; if (t.faceUp) count.runout++; } else count.folded++;
        if (t.twice != null) count.twice++; if (t.bomb) count.bombs++; if (t.live.game === "omaha") count.omaha++;
        for (const b of t.bonus ?? []) count[b.kind + "s"]++;
        if (t.results.length > 1) count.sidePots++;
        if (t.results.some((r) => r.winners.length > 1)) count.split++;
      }
      check();
      return out;
    };
    const junk = () => {
      const before = JSON.stringify(t);
      const id = pick([...t.players.map((p) => p.id), "ghost", null]);
      const can = choices(t, id);
      const bad = pick([-5, 0, 3, 7.5, NaN, "20", 1e18, undefined, (can?.max ?? 0) + 5, can?.min ? can.min - 5 : -10]);
      const out = pick([
        () => act(t, id, { move: "raise", to: bad }, c()),
        () => act(t, id, { move: can?.check ? "call" : "check" }, c()),
        () => (can ? act(t, id, { move: "nope" }, c()) : act(t, id, { move: "fold" }, c())),
        () => addPlayer(t, "new", pick([-1, 8, 0.5]), bad), () => rebuy(t, id, pick([-5, 0, 3, NaN, "20", undefined])), () => setSettings(t, { turnTime: String(bad) }), () => sitOut(t, id, bad, c()),
        () => (t.phase === "pay" ? fail() : show(t, id)),
      ])();
      function fail() { return { ok: false, error: "x" }; }
      assert.equal(out.ok, false, `accepted junk ${bad} for ${id} in ${t.phase}, POKER_SEED=${seed} game ${game}`);
      assert.equal(JSON.stringify(t), before);
      count.refused++;
    };

    const target = 5 + int(60);
    for (let n = 0; t.hand <= target && n < 20_000; n++) {
      if (rng() < 0.1) junk();
      const p = t.players.length ? pick(t.players) : null;
      const r = rng();
      if (p && !p.left && r < style.leave) { if (p.state === "allin" && t.phase !== "pay") count.leftAllIn++; count.left++; now += int(200); doing(() => assert.ok(removePlayer(t, p.id, c()).ok)); }
      else if (r < style.leave * 2) doing(sit);
      else if (p && !p.left && r < style.leave * 3) doing(() => assert.ok(sitOut(t, p.id, !p.sittingOut, c()).ok));
      else if (r < style.leave * 3 + 0.002) doing(() => assert.ok(setSettings(t, randomSettings()).ok));
      if (t.phase === "pay" && rng() < 0.2) { const s = t.players.find((x) => viewFor(t, x.id).canShow); if (s) doing(() => assert.ok(show(t, s.id).ok)); }
      const poor = t.players.find((x) => !x.left && !x.chips && viewFor(t, x.id).canRebuy);
      if (poor && rng() < 0.6) doing(() => assert.ok(rebuy(t, poor.id, units(t.settings.minBuy, t.settings.maxBuy)).ok));

      if (t.phase === "bet" && !(t.deadline !== null && rng() < 0.01)) {
        const { id } = t.turn;
        const can = choices(t, id);
        const q = t.players.find((x) => x.id === id);
        if (can.canRaise && q.acted) count.shortReopen++;
        let move = can.check ? "check" : rng() < 0.3 ? "fold" : "call";
        let to;
        if (can.canRaise && rng() < style.wild) { move = "raise"; to = pick([can.min, can.max, units(can.min, can.max), Math.min(can.max, can.min + units(0, 50))]); }
        now += int(5000);
        doing(() => { const out = act(t, id, { move, to }, c()); assert.ok(out.ok, `${out.error} ${move} ${to}`); });
        continue;
      }
      const due = nextDeadline(t);
      if (due === null) {
        assert.equal(t.phase, "wait");
        if (viewFor(t, null).canStart) { doing(() => assert.ok(start(t, c()).ok)); continue; }
        const s = t.players.find((x) => x.sittingOut);
        if (s) doing(() => sitOut(t, s.id, false, c()));
        else { const broke = t.players.find((x) => !x.chips); if (broke) doing(() => removePlayer(t, broke.id, c())); else doing(sit); }
        continue;
      }
      now = Math.max(now, due) + int(3);
      if (t.phase === "bet") count.timeouts++;
      doing(() => assert.ok(tick(t, c())));
    }
    hands += t.hand;
  }
  console.log(`${hands} hands`, count);
  for (const [k, v] of Object.entries(count)) assert.ok(v > 0, `random play never tried ${k}`);
});
