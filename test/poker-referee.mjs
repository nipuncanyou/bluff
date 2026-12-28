// The referee: a second, independent set of the money rules, and random hands to compare.
//
//   node test/poker-referee.mjs                         the hand-worked examples only
//   node test/poker-referee.mjs ../src/poker.js         and 2,000 random tables through that engine
//   node test/poker-referee.mjs ENGINE --tables 500 --seed 7 --seconds 60      (it stops at either)
//   node test/poker-referee.mjs ENGINE --only 7:123     play one table again and tell its story
//
// It was written from SPEC-POKER.md and the usual casino rules (TDA), without reading the
// engine. It works the other way round on purpose: the engine keeps a running state, the
// referee keeps only the list of what happened and works everything out again from the start
// at every question. The hands are compared with the slow second ranking, not src/poker-hands.js.
//
// Differences are printed with the seed and the whole hand, so any of them can be played again.
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DECK, bestOf, compare, five, nameOf } from "./poker-hands-simple.mjs";

const UNIT = 5;

// ---------------------------------------------------------------- the rules

/**
 * hand = { players: [{ id, stack }], small, big, actions: [{ id, move, to? }] }
 * players start left of the button, so the last one has the button. Moves are fold, check,
 * call, raise (to = total in front on this street) and leave (folded out of turn unless all-in).
 * Leaving after the last decision of the hand folds nobody: whoever has nothing left to decide is
 * in the same place as an all-in player, and has already won if everybody else folded.
 * Returns where the hand stands: { seats, street, turn, legal, over, pots, ... }. Throws on a
 * move that is not allowed.
 */
export function follow(hand) {
  const seats = hand.players.map((p) => ({ id: p.id, left: p.stack, street: 0, before: 0, live: true, acted: false }));
  const n = seats.length;
  const seat = (id) => seats.find((s) => s.id === id);
  const put = (s, amount) => { const a = Math.min(amount, s.left); s.left -= a; s.street += a; };
  const alone = () => seats.filter((s) => s.live).length === 1;
  const smallSeat = n === 2 ? 1 : 0, bigSeat = n === 2 ? 0 : 1;
  put(seats[smallSeat], hand.small);
  put(seats[bigSeat], hand.big);

  let street = 0;              // 0 preflop, 1 flop, 2 turn, 3 river
  let level = hand.big;        // what everybody has to match, in full even when the blind was short
  let step = hand.big;         // the last full bet or raise
  let next = n === 2 ? 1 : 2 % n; // where to start looking for whose turn it is
  let lastRaiser = null;       // on this street

  const canStillBet = (s) => s.live && s.left > 0;
  const mustAct = (s) => {
    if (!canStillBet(s)) return false;
    // Against nobody but all-in players there is only one question: match what is really there or not.
    if (!seats.some((o) => o !== s && canStillBet(o))) return s.street < Math.max(...seats.filter((o) => o !== s).map((o) => o.street));
    return !s.acted || s.street < level;
  };
  const whose = () => {
    if (alone()) return -1;
    for (let k = 0; k < n; k++) if (mustAct(seats[(next + k) % n])) return (next + k) % n;
    return -1;
  };
  const settleStreets = () => {
    // Street after street until somebody has to act or the river is over.
    while (whose() < 0 && !alone() && street < 3) {
      for (const s of seats) { s.before += s.street; s.street = 0; s.acted = false; }
      street++; level = 0; step = hand.big; next = 0; lastRaiser = null;
    }
  };
  const legalFor = (s) => {
    const owe = level - s.street, max = s.street + s.left;
    // Somebody who has acted may raise again only when facing at least one full raise.
    const open = !s.acted || owe >= step;
    const canRaise = s.left > owe && open;
    return {
      check: owe === 0, call: owe > 0, callAmount: Math.min(Math.max(owe, 0), s.left), canRaise, min: Math.min(level + step, max), max,
      idle: !seats.some((o) => o !== s && canStillBet(o)), // a raise here could not be called by anybody
    };
  };

  settleStreets();
  for (const a of hand.actions) {
    const s = seat(a.id);
    if (a.move === "leave") { if (s.live && s.left > 0 && whose() >= 0) s.live = false; settleStreets(); continue; }
    const at = whose();
    if (at < 0 || seats[at] !== s) throw new Error(`${a.id} acts out of turn`);
    const can = legalFor(s);
    if (a.move === "fold") s.live = false;
    else if (a.move === "check") { if (!can.check) throw new Error(`${a.id} may not check`); }
    else if (a.move === "call") { if (!can.call) throw new Error(`${a.id} has nothing to call`); put(s, can.callAmount); }
    else if (a.move === "raise") {
      if (!can.canRaise || a.to < can.min || a.to > can.max || a.to % UNIT) throw new Error(`${a.id} may not raise to ${a.to}`);
      put(s, a.to - s.street);
      if (a.to - level >= step) step = a.to - level;
      level = a.to;
      lastRaiser = s.id;
    } else throw new Error(`no such move: ${a.move}`);
    s.acted = true;
    next = (at + 1) % n;
    settleStreets();
  }

  const at = whose();
  const over = at < 0;
  return {
    seats, street, level, over, lastRaiser: street === 3 ? lastRaiser : null,
    turn: over ? null : seats[at].id,
    legal: over ? null : legalFor(seats[at]),
    live: seats.filter((s) => s.live).map((s) => s.id),
    faceUp: over && !alone() && seats.filter(canStillBet).length <= 1,
    // Chips in the middle now. What somebody had in front when they left the table is moved there at once.
    gathered: potsOf(seats.map((s) => ({ id: s.id, live: s.live, total: s.before + (hand.gone?.has(s.id) && !s.live ? s.street : 0) }))),
  };
}

/** Pots from what each player has put in: one for every different total among the live players. */
function potsOf(ins) {
  const levels = [...new Set(ins.filter((p) => p.live && p.total > 0).map((p) => p.total))].sort((a, b) => a - b);
  const pots = levels.map((top, i) => {
    const under = i ? levels[i - 1] : 0, last = i === levels.length - 1;
    // A player who left after betting more than anybody still in: those chips stay in the last pot.
    const amount = ins.reduce((sum, p) => sum + Math.max(0, (last ? p.total : Math.min(p.total, top)) - under), 0);
    return { amount, ids: ins.filter((p) => p.live && p.total >= top).map((p) => p.id) };
  });
  const loose = ins.reduce((sum, p) => sum + p.total, 0);
  if (!pots.length && loose) return [{ amount: loose, ids: ins.filter((p) => p.live).map((p) => p.id) }];
  return pots;
}

/**
 * The end of a hand: hand as above plus cards { id: [a, b] } and board (five cards, needed only
 * for a showdown). Returns { returned, refunds, pots: [{ amount, ids, winners: [{ id, amount }] }], chips, shown }.
 */
export function settle(hand) {
  const f = follow(hand);
  if (!f.over) throw new Error(`the hand is not over: ${f.turn} has to act`);
  const ins = f.seats.map((s) => ({ id: s.id, live: s.live, total: s.before + s.street }));
  const chips = Object.fromEntries(f.seats.map((s) => [s.id, s.left]));

  // The part of a bet nobody matched goes back, unless its owner gave the hand up.
  let returned = null;
  const byTotal = [...ins].sort((a, b) => b.total - a.total);
  if (byTotal[0].live && byTotal[0].total > byTotal[1].total) {
    returned = { id: byTotal[0].id, amount: byTotal[0].total - byTotal[1].total };
    byTotal[0].total -= returned.amount;
    chips[returned.id] += returned.amount;
  }
  // Nobody wins more from a player than they put in themselves. When everybody still in is all-in and somebody who
  // left had bet more than any of them, that part belongs to no pot: it goes back to whoever bet it.
  const refunds = [];
  if (f.seats.every((s) => !s.live || s.left === 0)) {
    const top = Math.max(...ins.filter((p) => p.live).map((p) => p.total));
    for (const p of ins) if (!p.live && p.total > top) { refunds.push({ id: p.id, amount: p.total - top }); chips[p.id] += p.total - top; p.total = top; }
  }
  const value = {};
  const showdown = f.live.length > 1;
  if (showdown) for (const id of f.live) value[id] = bestOf([...hand.cards[id], ...hand.board]);
  const pots = potsOf(ins).map((pot) => {
    let best = null;
    if (showdown) for (const id of pot.ids) if (!best || compare(value[id], best) > 0) best = value[id];
    const win = pot.ids.filter((id) => !best || compare(value[id], best) === 0); // already left of the button first
    const units = pot.amount / UNIT, each = Math.floor(units / win.length), odd = units % win.length;
    const winners = win.map((id, i) => ({ id, amount: (each + (i < odd ? 1 : 0)) * UNIT }));
    for (const w of winners) chips[w.id] += w.amount;
    return { ...pot, winners };
  });

  // Who has to show: everybody when the betting ended all-in, otherwise in turn while still able to win something.
  let shown = [];
  if (showdown && f.faceUp) shown = [...f.live];
  else if (showdown) {
    const order = f.seats.map((s) => s.id);
    const from = f.live.includes(f.lastRaiser) ? order.indexOf(f.lastRaiser) : 0;
    for (const id of [...order.slice(from), ...order.slice(0, from)]) {
      if (!f.live.includes(id)) continue;
      if (pots.some((p) => p.ids.includes(id) && p.ids.every((o) => !shown.includes(o) || compare(value[id], value[o]) >= 0))) shown.push(id);
    }
  }
  return { returned, refunds, pots, chips, shown, value, showdown, faceUp: f.faceUp, live: f.live };
}

// ---------------------------------------------------------------- worked by hand

/** Moves in short: "a r100, b c, d f, e k" (k = check, x = leave). */
const moves = (text) => text.split(",").map((m) => m.trim()).filter(Boolean).map((m) => {
  const [id, what] = m.split(" ");
  return { id, move: { f: "fold", k: "check", c: "call", r: "raise", x: "leave" }[what[0]], ...(what[0] === "r" ? { to: Number(what.slice(1)) } : {}) };
});
const H = (stacks, blinds, text, board, cards) => ({
  players: Object.entries(stacks).map(([id, stack]) => ({ id, stack })), small: blinds, big: blinds * 2, actions: moves(text),
  board: board?.split(" "), cards: cards && Object.fromEntries(Object.entries(cards).map(([id, c]) => [id, c.split(" ")])),
});

/** Every number below was worked out with pen and paper, not with the code above. */
export function examples() {
  let n = 0;
  const same = (got, want, what) => { n++; if (!isDeepStrictEqual(got, want)) throw new Error(`worked example, ${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`); };
  const legal = (h) => { const f = follow(h), l = f.legal; return l && [f.turn, l.check ? "check" : `call ${l.callAmount}`, l.canRaise ? `raise ${l.min}-${l.max}` : "no raise"].join(", "); };
  const refused = (h, what) => { n++; try { follow(h); } catch { return; } throw new Error(`worked example, ${what}: should have been refused`); };
  const S = { a: 1000, b: 1000, c: 1000 }; // a small blind, b big blind, c button
  const dry = "2S 7D 9H JC 3S";

  // Order and first limits. 5 and 10 are in; the button is first with three, and the button is small with two.
  same(legal(H(S, 5, "")), "c, call 10, raise 20-1000", "three players, first to act");
  same(legal(H({ a: 1000, b: 1000 }, 5, "")), "b, call 5, raise 20-1000", "heads-up: the button is small and first");
  same(legal(H({ a: 1000, b: 1000 }, 5, "b c")), "a, check, raise 20-1000", "the big blind may still raise");
  same(legal(H({ a: 1000, b: 1000 }, 5, "b c, a k")), "a, check, raise 10-990", "heads-up: the button is last on the flop");
  same(legal(H(S, 5, "c r30, a r50")), "b, call 40, raise 70-1000", "a raise of 20 on top of 30");
  refused(H(S, 5, "c r15"), "a raise of 5 over a blind of 10");
  refused(H(S, 5, "c r30, a r45"), "a raise of 15 over a raise of 20");
  refused(H(S, 5, "c r33"), "a raise that is no multiple of 5");
  refused(H(S, 5, "c k"), "checking against the blind");
  refused(H(S, 5, "a c"), "out of turn");

  // A bet of 100, all-in to 150: the bettor may only call or fold. A second all-in to 220 makes it 120 more, a full raise.
  const four = { a: 1010, b: 1010, c: 160, d: 230 };
  same(legal(H(four, 5, "c c, d c, a c, b k, a r100, b f, c r150, d c")), "a, call 50, no raise", "a short all-in does not reopen");
  same(legal(H(four, 5, "c c, d c, a c, b k, a r100, b f, c r150, d r220")), "a, call 120, raise 320-1000", "two short all-ins together do");
  same(legal(H(four, 5, "c c, d c, a c, b k, a r100, b c, c r150, d r220, a c")), "b, call 120, raise 320-1000", "and for the caller as well");
  same(legal(H({ a: 1010, b: 1010, c: 1010, d: 160 }, 5, "c c, d c, a c, b k, a k, b r100, c c, d r150")), "a, call 150, raise 250-1000", "a checked, but 150 is more than a full bet");
  // An all-in bet of 5 into checkers with a blind of 10: less than a full bet.
  same(legal(H({ a: 1010, b: 1010, c: 15 }, 5, "c c, a c, b k, a k, b k, c r5")), "a, call 5, no raise", "a tiny all-in bet does not reopen for a player who checked");
  same(legal(H({ a: 1010, b: 15, c: 1010 }, 5, "c c, a c, b k, a k, b r5")), "c, call 5, raise 15-1000", "who has not acted may raise by a full blind");

  // Short blinds.
  same(legal(H({ a: 1000, b: 5, c: 1000 }, 5, "")), "c, call 10, raise 20-1000", "the big blind has 5: it is still 10 to call");
  same(legal(H({ a: 5, b: 1000 }, 5, "")), null, "heads-up, the big blind all-in for what the small blind already has in: nothing to decide");
  // Heads-up, the big blind has only 5, the button has 5 in: nothing to decide, 10 in the pot.
  same(settle(H({ a: 5, b: 1000 }, 5, "", dry, { a: "AS AD", b: "KS KD" })).chips, { a: 10, b: 995 }, "a big blind of 5 against the small blind");
  // Heads-up, the button has 5: small blind all-in, the big blind gets 5 back.
  const shortSmall = settle(H({ a: 1000, b: 5 }, 5, "", dry, { a: "AS AD", b: "KS KD" }));
  same([shortSmall.returned, shortSmall.chips], [{ id: "a", amount: 5 }, { a: 1005, b: 0 }], "a small blind all-in");
  // c calls 10, a folds: b had 5. Pot 5 + 5 + 5 = 15, 5 goes back to c.
  const shortBig = settle(H({ a: 1000, b: 5, c: 1000 }, 5, "c c, a f", dry, { b: "AS AD", c: "KS KD" }));
  same([shortBig.returned, shortBig.chips], [{ id: "c", amount: 5 }, { a: 995, b: 15, c: 995 }], "a call over a short big blind");

  // Everybody folds to the big blind: 5 back, a pot of 10.
  const walk = settle(H(S, 5, "c f, a f"));
  same([walk.returned, walk.pots, walk.chips, walk.shown], [{ id: "b", amount: 5 }, [{ amount: 10, ids: ["b"], winners: [{ id: "b", amount: 10 }] }], { a: 995, b: 1005, c: 1000 }, []], "a walk");

  // Side pots: 100, 300 and 500 against 1000. Main 4 x 100 = 400, side 3 x 200 = 600, side 2 x 200 = 400, 500 back.
  const three = H({ a: 100, b: 300, c: 500, d: 1000 }, 5, "c r500, d r1000, a c, b c", dry, { a: "AS AD", b: "KS KD", c: "QS QD", d: "4S 5D" });
  const t = settle(three);
  same([t.returned, t.pots.map((p) => [p.amount, p.ids.join("")]), t.chips], [{ id: "d", amount: 500 }, [[400, "abcd"], [600, "bcd"], [400, "cd"]], { a: 400, b: 600, c: 400, d: 500 }], "three all-in levels");
  same(t.shown.sort(), ["a", "b", "c", "d"], "all-in: everybody turns their cards up");
  // A folded player's chips stay in the pots they went into: c put 60 in and folds, a has 40.
  // b has 100 in after a bet of 40: c matched 60 of it, so 40 goes back.
  // Main 40 x 3 = 120 for a or b, side 20 + 20 = 40 for b alone.
  const folded = settle(H({ a: 40, b: 1000, c: 1000 }, 5, "c r60, a c, b c, b r40, c f", dry, { a: "AS AD", b: "KS KD" }));
  same([folded.returned, folded.pots.map((p) => [p.amount, p.ids.join("")]), folded.chips], [{ id: "b", amount: 40 }, [[120, "ab"], [40, "b"]], { a: 120, b: 980, c: 940 }], "folded chips in a side pot");

  // Odd units. Three times 25 = 75: the board plays for a and c... 75 is 15 units: 8 to the first left of the button, 7 to the other.
  const odd = settle(H(S, 5, "c r25, a c, b c, a k, b k, c k, a k, b k, c k, a k, b f, c k", "AS KS QS JS 10S", { a: "2D 3D", c: "4D 5D" }));
  same([odd.pots[0].winners, odd.chips], [[{ id: "a", amount: 40 }, { id: "c", amount: 35 }], { a: 1015, b: 975, c: 1010 }], "75 split in two");
  // 4 x 25 = 100 is 20 units for three winners: 7, 7, 6 units.
  const odd3 = settle(H({ a: 500, b: 500, c: 500, d: 500 }, 5, "c r25, d c, a c, b c, a k, b k, c k, d k, a k, b k, c k, d k, a k, b f, c k, d k", "AS KS QS JS 10S", { a: "2D 3D", c: "4D 5D", d: "6D 7D" }));
  same(odd3.pots[0].winners, [{ id: "a", amount: 35 }, { id: "c", amount: 35 }, { id: "d", amount: 30 }], "100 split in three");
  // 100 is 20 units: 10 each, so nobody is helped by the button.
  const even = settle(H({ a: 500, b: 500 }, 5, "b r50, a c, a k, b k, a k, b k, a k, b k", "AS KS QS JS 10S", { a: "2D 3D", b: "4D 5D" }));
  same(even.pots[0].winners, [{ id: "a", amount: 50 }, { id: "b", amount: 50 }], "an even split");

  // Who shows. b bets the river and is called by c and a: b shows Kings, c has Queens (mucked), a has Aces (shown).
  const river = "c c, a c, b k, a k, b k, c k, a k, b k, c k, a k, b r50, c c, a c";
  same(settle(H(S, 5, river, dry, { a: "AS AD", b: "KS KD", c: "QS QD" })).shown, ["b", "a"], "the bettor shows first, a beaten hand is mucked");
  same(settle(H(S, 5, "c c, a c, b k, a k, b k, c k, a k, b k, c k, a k, b k, c k", dry, { a: "QS QD", b: "KS KD", c: "AS AD" })).shown, ["a", "b", "c"], "no bet: from the left of the button, each better than the last");

  // The bettor is gone before the calls are in: no last bettor to show, so it starts left of the button. a Queens, c Aces.
  same(settle(H(S, 5, "c c, a c, b k, a k, b k, c k, a k, b k, c k, a k, b r50, b x, c c, a c", dry, { a: "QS QD", b: "KS KD", c: "AS AD" })).shown, ["a", "c"], "the river bettor left");

  // Leaving. a bets 100 on the flop and is gone: the bet stands, nobody gets it back, the pot goes to who stays.
  same(legal(H(S, 5, "c c, a c, b k, a r100, a x")), "b, call 100, raise 200-990", "a bet stands when its owner leaves");
  const gone = settle(H(S, 5, "c c, a c, b k, a r100, a x, b f"));
  same([gone.returned, gone.chips], [null, { a: 890, b: 990, c: 1120 }], "a bet left behind is won");
  // a is all-in for 100, c makes it 900 and is gone, b folds the 100: a can win 100 from each, c gets 800 back.
  const capped = settle(H({ a: 100, b: 1000, c: 1000 }, 5, "c c, a r100, b c, c r900, c x, b f"));
  same([capped.refunds, capped.pots.map((p) => p.amount), capped.chips], [[{ id: "c", amount: 800 }], [300], { a: 300, b: 900, c: 900 }], "an all-in player wins only what they matched");
  // An all-in player who leaves is still paid: a is in for 100 with Aces.
  same(settle(H({ a: 100, b: 1000 }, 5, "b r100, a c, a x", dry, { a: "AS AD", b: "KS KD" })).chips, { a: 200, b: 900 }, "all-in and gone");
  // Nothing left to decide: b covers a, who is all-in, and leaves. The hand plays on and b's Kings win.
  same(settle(H({ a: 100, b: 1000 }, 5, "b r100, a c, b x", dry, { a: "QS QD", b: "KS KD" })).chips, { a: 0, b: 1100 }, "leaving after the last decision");
  same(settle(H({ a: 100, b: 1000 }, 5, "b r100, a f, b x")).chips, { a: 90, b: 1010 }, "leaving with the pot already won");
  // c had only to be waited for: when c leaves, the others are square and the flop comes.
  same(legal(H(S, 5, "c x")), "a, call 5, raise 20-1000", "the button leaves before acting");
  return n;
}

// ---------------------------------------------------------------- random tables through the engine

/** Small seeded generator (mulberry32), so every table can be played again. */
function random(seed) {
  let a = createHash("sha256").update(String(seed)).digest().readUInt32LE(0);
  const next = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
  return { next, int: (n) => Math.floor(next() * n), chance: (p) => next() < p, of: (list) => list[Math.floor(next() * list.length)] };
}

class Difference extends Error { constructor(kind, text) { super(text); this.kind = kind; } }
const must = (ok, kind, text) => { if (!ok) throw new Difference(kind, typeof text === "function" ? text() : text); };
const J = (x) => JSON.stringify(x);

/** A seeded deck with real seals; now and then arranged so that hands tie. */
function makeDeck(r, players) {
  let cards = [...DECK];
  for (let i = 51; i > 0; i--) { const j = r.int(i + 1); [cards[i], cards[j]] = [cards[j], cards[i]]; }
  const kind = r.next(), n = 2 * players, toPlace = (list, places) => list.forEach((c, k) => { const i = cards.indexOf(c), p = places[k]; [cards[i], cards[p]] = [cards[p], cards[i]]; });
  if (kind < 0.12) toPlace(r.of([["AS", "KS", "QS", "JS", "10S"], ["AS", "KD", "QH", "JC", "10S"], ["9S", "9D", "9H", "9C", "AS"]]), [n + 1, n + 2, n + 3, n + 5, n + 7]);
  else if (kind < 0.3) { // the same two ranks for up to four players
    const k = Math.min(4, players), start = r.int(players), suits = ["S", "H", "D", "C"];
    toPlace([...suits.slice(0, k).map((s) => "A" + s), ...suits.slice(0, k).map((_, i) => "K" + suits[(i + 1) % 4])], [...Array(k).keys()].flatMap((i) => [(start + i) % players]).concat([...Array(k).keys()].map((i) => ((start + i) % players) + players)));
  }
  const salts = cards.map(() => Array.from({ length: 4 }, () => Math.floor(r.next() * 2 ** 32).toString(16).padStart(8, "0")).join(""));
  const place = new Map(cards.map((c, i) => [c, i])), secret = new Map(salts.map((x, i) => [x, i]));
  const seals = cards.map((c, i) => createHash("sha256").update(`${i}|${c}|${salts[i]}`).digest("hex"));
  return { cards, proof: { salts, seals, root: createHash("sha256").update(seals.join("")).digest("hex") }, place, salts: secret };
}

/** Calls fn with every string anywhere inside a value that could be a card or a secret (seals are longer). */
function strings(x, fn) {
  if (typeof x === "string") { if (x.length < 64) fn(x); return; }
  if (!x || typeof x !== "object") return;
  if (Array.isArray(x)) for (const v of x) strings(v, fn);
  else for (const k in x) { fn(k); strings(x[k], fn); }
}
const boardPlaces = (n) => [2 * n + 1, 2 * n + 2, 2 * n + 3, 2 * n + 5, 2 * n + 7];
const STREETS = [0, 3, 4, 5];

/** Plays one table. Returns what it saw; throws a Difference with .story when engine and referee disagree. */
export function playTable(E, seed, { hands = 25, log = null } = {}) {
  const r = random(seed);
  const roster = new Map(); // id -> { spot, chips, sit, slow }: the referee's own books
  const seen = { hands: 0, actions: 0, showdowns: 0, sidePots: 0, splits: 0, odd: 0, leaves: 0, timeouts: 0, refused: 0, reopened: 0, blocked: 0, shortBlinds: 0, buttonSkips: 0, waited: 0, reached: 0, returns: 0, refunds: 0 };
  let now = 1_000_000, names = 0, hand = null, deckNow = null, lastButton = null, buttonSpot = null, lastBig = null, dealt = null;
  const story = [];
  const say = (line) => { story.push(line); log?.(line); };
  const deck = () => { deckNow = dealt = makeDeck(r, lineUp(dealtIn()).players.length); return { cards: [...deckNow.cards], proof: deckNow.proof }; };
  const ctx = () => ({ now, deck });
  const dealtIn = () => [...roster].filter(([, p]) => p.chips > 0 && !p.sit).sort((a, b) => a[1].spot - b[1].spot).map(([id, p]) => ({ id, ...p }));
  /**
   * Who plays the next hand and in which role, walking round the eight chairs. `missed` marks a player who was sitting
   * out or gone while a hand was dealt: they are let in only by the big blind, unless fewer than two others are ready.
   */
  const lineUp = (ready, forced = null) => {
    const regulars = ready.filter((p) => !p.missed).length;
    const free = (p) => regulars < 2 || !p.missed;
    const walk = (spot, ok) => { for (let k = 1; k <= 8; k++) { const p = ready.find((x) => x.spot === (spot + k) % 8); if (p && ok(p)) return p; } };
    const roles = (button) => {
      const small = walk(button.spot, free), big = walk(small.spot, () => true);
      const players = ready.filter((p) => free(p) || p === big);
      return players.length === 2 ? { players, button, small: button, big: players.find((p) => p !== button) } : { players, button, small, big };
    };
    let found = roles(ready.find((p) => p.id === forced) ?? walk(lastButton ?? 7, free));
    if (found.big.id === lastBig) { found = roles(walk(found.button.spot, free)); found.moved = true; }
    return found;
  };
  const gone = new Map(); // id -> did they miss a hand since they left

  let blinds = r.of([5, 10, 25, 50]), settings = { smallBlind: blinds, minBuy: blinds * 20, maxBuy: blinds * 400, turnTime: r.of([15, 30, 60, 0]) };
  let limit = settings.maxBuy; // new settings count from the next hand
  const t = E.createTable({ settings });
  const buy = () => { const s = settings; return Math.min(s.maxBuy, s.minBuy + UNIT * r.int(r.of([1, 8, 60, 200]))); };
  const join = () => {
    const free = [...Array(8).keys()].filter((s) => ![...roster.values()].some((p) => p.spot === s) && !E.viewFor(t, null).players.some((p) => p.spot === s));
    if (!free.length) return;
    const old = [...gone.keys()].filter((id) => !E.viewFor(t, null).players.some((p) => p.id === id)), back = old.length > 0 && r.chance(0.5);
    const id = back ? r.of(old) : `p${++names}`, spot = r.of(free), chips = buy();
    const out = E.addPlayer(t, id, spot, chips);
    must(out?.ok, "seating", () => `addPlayer(${id}, spot ${spot}, ${chips}) was refused: ${out?.error}`);
    roster.set(id, { spot, chips, sit: false, slow: 0, missed: gone.get(id) ?? false });
    gone.delete(id);
    if (back) seen.returns++;
    say(`${id} ${back ? "is back and " : ""}sits down in spot ${spot} with ${chips}`);
  };
  // Whoever left and came back during a hand is a stranger to it: a new stay with a new stack.
  const inHand = (id) => hand && !hand.closed && !hand.gone.has(id) && hand.players.some((p) => p.id === id);
  const liveNow = (id) => inHand(id) && follow(hand).live.includes(id);
  /** A player goes: folded at once unless all-in. */
  const goes = (id) => { if (liveNow(id)) { hand.actions.push({ id, move: "leave" }); seen.leaves++; } };

  const wanted = 2 + r.int(7);
  for (let i = 0; i < wanted; i++) join();

  /** Things that can happen at any moment, whoever's turn it is. At some tables people are restless. */
  const restless = r.of([1, 1, 3]);
  const disturb = () => {
    const ids = [...roster.keys()], phase = E.viewFor(t, null).phase;
    if (r.chance(0.02 * restless) && ids.length > 2) {
      const id = r.of(ids);
      say(`${id} leaves the table`);
      goes(id);
      if (inHand(id)) hand.gone.add(id);
      const out = E.removePlayer(t, id, ctx());
      must(out == null || out.ok !== false, "leaving", () => `removePlayer(${id}) was refused: ${out?.error}`);
      gone.set(id, roster.get(id).missed);
      roster.delete(id);
    } else if (r.chance(0.02 * restless)) {
      const id = r.of(ids), p = roster.get(id), on = !p.sit;
      say(`${id} ${on ? "sits out" : "comes back"}`);
      if (on) goes(id);
      const out = E.sitOut(t, id, on, ctx());
      must(out == null || out.ok !== false, "sitting out", () => `sitOut(${id}, ${on}) was refused: ${out?.error}`);
      p.sit = on; p.slow = 0;
    } else if (r.chance(0.02)) join();
    else if (r.chance(0.03)) {
      const id = r.of(ids), p = roster.get(id), amount = settings.minBuy, live = liveNow(id);
      const has = inHand(id) ? standing().f.seats.find((x) => x.id === id).left + (hand.extra.get(id) ?? 0) : p.chips;
      const before = structuredClone(t), out = E.rebuy(t, id, amount);
      if (live) must(!out.ok, "rebuy in a hand", () => `${id} could add chips in the middle of a hand`);
      if (out.ok) {
        must(has + amount <= Math.max(limit, settings.maxBuy), "rebuy over the limit", () => `${id} had ${has}, added ${amount}, limit ${limit}`);
        if (inHand(id) && !hand.closed) hand.extra.set(id, (hand.extra.get(id) ?? 0) + amount); else p.chips += amount;
        say(`${id} adds ${amount}`);
      } else must(isDeepStrictEqual(t, before), "a refused action changed the table", () => `rebuy(${id}, ${amount})`);
    } else if (r.chance(0.02)) {
      // Blinds jump up or down: that is how short blinds and short all-ins come about.
      const small = r.of([5, 10, 25, 50, 100, 250, 500]);
      const patch = { smallBlind: small, minBuy: small * 20, maxBuy: small * 400 };
      const out = E.setSettings(t, patch);
      must(out?.ok, "settings", () => `setSettings(${J(patch)}) was refused: ${out?.error}`);
      settings = { ...settings, ...patch };
      say(`the blinds will be ${small}/${small * 2} from the next hand`);
    } else if (phase === "pay" && r.chance(0.2)) {
      const id = r.of(ids), out = E.show?.(t, id);
      if (out?.ok) { hand.chose.add(id); say(`${id} chooses to show`); }
    }
  };

  /** Where the hand stands, worked out again only when something was done. */
  const standing = () => {
    if (hand.known?.after !== hand.actions.length) { const f = follow(hand); hand.known = { after: hand.actions.length, f, end: f.over ? settle(withCards()) : null }; }
    return hand.known;
  };

  /** Nobody may be sent a card or a salt they are not entitled to. */
  const leaks = (v, viewer) => {
    if (!dealt || !hand) return;
    const n = hand.players.length, { place, salts } = dealt;
    const may = new Set(boardPlaces(n).slice(0, v.board.length));
    const { f, end } = standing();
    hand.players.forEach((p, seat) => { if ((p.id === viewer && !hand.gone.has(p.id)) || end?.shown.includes(p.id) || hand.open.has(p.id) || hand.chose.has(p.id)) { may.add(seat); may.add(seat + n); } });
    for (const id of end?.shown ?? []) hand.open.add(id); // what was face up once may stay face up
    strings(v, (s) => {
      if (place.has(s)) must(may.has(place.get(s)), "a card was leaked", () => `${viewer ?? "a watcher"} was sent ${s} (place ${place.get(s)}) in phase ${v.phase}`);
      const at = salts.get(s);
      if (at !== undefined) must(may.has(at), "a secret was leaked", () => `${viewer ?? "a watcher"} was sent the salt of place ${at} in phase ${v.phase}`);
    });
    const up = v.players.filter((p) => p.shown).map((p) => p.id);
    // Somebody leaving between two streets can end the betting early; the hands then turn up with the next street.
    if (end?.faceUp && v.phase === "street" && hand.actions.at(-1)?.move !== "leave") for (const p of v.players) if (end.shown.includes(p.id)) must(p.shown && p.cards?.every(Boolean), "all-in hands stay hidden", () => `${p.id} is not turned up in phase ${v.phase}`);
    // Otherwise one after the other, in the right order.
    if (end?.showdown && !end.faceUp && v.phase === "showdown") must(sameSet(up, end.shown.slice(0, up.length)), "order of showing", () => `engine ${J(up)}, referee ${J(end.shown)}`);
    const len = f.over ? 5 : STREETS[f.street];
    must(v.board.length <= len, "the board is ahead", () => `${v.board.length} board cards on street ${f.street}`);
    v.board.forEach((c, i) => must(c === dealt.cards[boardPlaces(n)[i]], "wrong board card", () => `board card ${i + 1} is ${c}, the deck says ${dealt.cards[boardPlaces(n)[i]]}`));
    const me = v.players.find((p) => p.id === viewer), seat = hand.players.findIndex((p) => p.id === viewer);
    if (me && seat >= 0 && !hand.closed && me.cards) must(sameSet(me.cards, [dealt.cards[seat], dealt.cards[seat + n]]), "wrong cards", () => `${viewer} sees ${J(me.cards)}, the deck says ${dealt.cards[seat]} ${dealt.cards[seat + n]}`);
  };
  const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
  const withCards = () => {
    const n = hand.players.length;
    return { ...hand, board: boardPlaces(n).map((i) => dealt.cards[i]), cards: Object.fromEntries(hand.players.map((p, i) => [p.id, [dealt.cards[i], dealt.cards[i + n]]])) };
  };

  /** A new hand: who is in it, the button and the blinds, from the referee's own books. */
  const open = (before, v) => {
    seen.hands++;
    // The button moves to the next player who is not waiting. One further when that would make somebody pay the big
    // blind twice running (TDA does the same when a table gets down to two; the engine does it for newcomers as well).
    const line = lineUp(before.players, lastButton == null ? v.button : null), order = line.players;
    const spots = order.map((p) => p.spot);
    if (line.moved) seen.buttonSkips++;
    const said = typeof v.button === "number" ? v.button : v.players.find((p) => p.id === v.button)?.spot;
    buttonSpot = line.button.spot;
    for (const p of before.players) {
      const inside = order.includes(p), got = v.players.find((x) => x.id === p.id);
      must(["in", "allin"].includes(got.state) === inside, "who is dealt in", () => `${p.id} is ${got.state}, the referee says ${inside ? "dealt in" : "waiting for the big blind"} (${J(before.players)}, last button ${lastButton})`);
      must((got.waiting === "bigBlind") === !inside, "told to wait", () => `${p.id}: ${got.waiting}`);
      if (!inside) seen.waited++; else if (p.missed && order.length > 2 && p === line.big) seen.reached++;
    }
    for (const [id, p] of roster) p.missed = !order.some((x) => x.id === id) && (p.missed || p.sit);
    for (const id of gone.keys()) gone.set(id, true);
    must(said === buttonSpot, "button", () => `the button is at spot ${said}, it should have moved from ${lastButton} to ${buttonSpot} (dealt in: ${spots})`);
    lastButton = buttonSpot;
    const at = spots.indexOf(buttonSpot);
    must(at >= 0, "button", () => `the button is at spot ${buttonSpot} but nobody there is dealt in`);
    const round = [...order.slice(at + 1), ...order.slice(0, at + 1)];
    hand = { players: round.map((p) => ({ id: p.id, stack: p.chips })), small: before.small, big: before.small * 2, actions: [], chose: new Set(), gone: new Set(), open: new Set(), extra: new Map(), closed: false, no: v.hand, results: null, returned: null };
    for (const p of round) if (p.chips < hand.big) seen.shortBlinds += [round.length === 2 ? 1 : 0, round.length === 2 ? 0 : 1].includes(round.indexOf(p)) ? 1 : 0;
    const small = round[round.length === 2 ? 1 : 0].id, big = round[round.length === 2 ? 0 : 1].id;
    must(v.blinds?.small === small && v.blinds?.big === big, "blinds", () => `blinds ${J(v.blinds)}, should be ${small} and ${big}`);
    must(small === line.small.id && big === line.big.id, "blinds", () => `the referee finds ${line.small.id} and ${line.big.id} by walking, ${small} and ${big} by order`);
    must(big !== lastBig, "big blind twice running", () => big);
    lastBig = big;
    limit = settings.maxBuy;
    say(`-- hand ${v.hand}, blinds ${hand.small}/${hand.big}, left of the button first: ${round.map((p) => `${p.id} ${p.chips}`).join(", ")}`);
    say(`   deck ${dealt.cards.slice(0, 2 * round.length + 8).join(" ")}`);
  };

  const compareBet = (v) => {
    const f = follow(hand);
    must(!f.over, "the betting is over", () => `the engine still asks ${v.turn?.id} to act`);
    must(v.turn.id === f.turn, "whose turn", () => `engine: ${v.turn.id}, referee: ${f.turn}`);
    must(v.board.length === STREETS[f.street], "street", () => `${v.board.length} board cards, the referee is on street ${f.street}`);
    for (const s of f.seats) {
      const p = v.players.find((x) => x.id === s.id);
      if (!p || (hand.gone.has(s.id) && !p.left)) continue;
      must(p.bet === s.street && p.chips === s.left + (hand.extra.get(s.id) ?? 0), "chips during the hand", () => `${s.id}: engine ${p.chips} behind and ${p.bet} in front, referee ${s.left} and ${s.street}`);
      const state = !s.live ? "folded" : s.left === 0 ? "allin" : "in";
      must(p.state === state || (!s.live && ["out", "waiting"].includes(p.state)), "player state", () => `${s.id}: engine ${p.state}, referee ${state}`);
    }
    const clean = (pots) => pots.filter((p) => p.amount).map((p) => ({ amount: p.amount, ids: [...p.ids].sort() }));
    must(isDeepStrictEqual(clean(v.pots), clean(f.gathered)), "pots during the hand", () => `engine ${J(clean(v.pots))}, referee ${J(clean(f.gathered))}`);
    const c = E.choices(t, f.turn), l = f.legal;
    must(c, "choices", () => `no choices for ${f.turn}`);
    must(c.check === l.check && c.call === l.call && (!l.call || c.callAmount === l.callAmount), "check or call", () => `${f.turn}: engine ${J(c)}, referee ${J(l)}`);
    if (!l.idle) must(c.canRaise === l.canRaise, "right to raise", () => `${f.turn}: engine ${J(c)}, referee ${J(l)}`);
    if (c.canRaise && l.canRaise) must(c.min === l.min && c.max === l.max, "size of a raise", () => `${f.turn}: engine ${c.min} to ${c.max}, referee ${l.min} to ${l.max}`);
    for (const id of roster.keys()) if (id !== f.turn) must(E.choices(t, id) == null, "choices out of turn", () => `${id} was offered ${J(E.choices(t, id))}`);
    const me = E.viewFor(t, f.turn);
    must(isDeepStrictEqual(me.can, c), "view and choices", () => `view.can ${J(me.can)}, choices ${J(c)}`);
    if (v.board.length >= 3) { const seat = hand.players.findIndex((p) => p.id === f.turn), n = hand.players.length, want = nameOf(bestOf([dealt.cards[seat], dealt.cards[seat + n], ...v.board])), got = me.players.find((p) => p.id === f.turn).handName; must(got === want, "hand name", () => `${f.turn}: engine "${got}", referee "${want}"`); }
    if (!l.canRaise && l.call && hand.actions.length && !l.idle && l.callAmount < f.seats.find((s) => s.id === f.turn).left) seen.blocked++;
    const mine = f.seats.find((s) => s.id === f.turn);
    if (mine.acted && l.canRaise && l.callAmount) seen.reopened++;
    return { f, can: { ...l, canRaise: c.canRaise && l.canRaise } };
  };

  /** Moves that must be refused, and must change nothing. */
  const probe = (f, can) => {
    const id = f.turn, other = r.of(hand.players.map((p) => p.id).filter((x) => x !== id)), bad = [
      [id, { move: "raise", to: can.max + UNIT }], [id, { move: "raise", to: f.level }], [id, { move: "raise", to: 0 }], [id, { move: "raise", to: -UNIT }], [id, { move: "raise", to: can.max - 1 }],
      [id, { move: "raise", to: NaN }], [id, { move: "raise", to: Infinity }], [id, { move: "raise", to: String(can.max) }], [id, { move: "raise" }], [id, { move: "raise", to: null }], [id, { move: "bet", to: can.max }], [id, {}], [id, { move: "constructor" }],
      [id, can.check ? { move: "call" } : { move: "check" }], [other, { move: "fold" }], [other, { move: "call" }], [other, { move: "check" }], [other, { move: "raise", to: can.max }], ["nobody", { move: "fold" }], [null, { move: "fold" }],
    ];
    if (can.min < can.max && can.min - UNIT > f.level) bad.push([id, { move: "raise", to: can.min - UNIT }]);
    if (!can.canRaise && !can.idle) bad.push([id, { move: "raise", to: can.max }], [id, { move: "raise", to: can.min }]);
    const [who, what] = r.of(bad), before = structuredClone(t);
    const out = E.act(t, who, what, ctx());
    must(out && out.ok === false && typeof out.error === "string" && out.error, "a move that is not allowed", () => `act(${who}, ${J(what)}) while ${id} is to act gave ${J(out)}`);
    must(isDeepStrictEqual(t, before), "a refused action changed the table", () => `act(${who}, ${J(what)})`);
    seen.refused++;
  };

  const choose = (f, can) => {
    const x = r.next(), id = f.turn;
    if (can.canRaise && x < 0.33) {
      const steps = (can.max - can.min) / UNIT, y = r.next();
      const to = y < 0.4 ? can.min : y < 0.62 ? can.max : y < 0.9 ? can.min + UNIT * r.int(Math.min(steps, 1 + Math.floor((3 * hand.big) / UNIT)) + 1) : can.min + UNIT * r.int(steps + 1);
      return { id, move: "raise", to };
    }
    if (can.check) return { id, move: r.chance(0.03) ? "fold" : "check" };
    return { id, move: x > 0.86 ? "fold" : "call" };
  };

  const act = (v) => {
    const { f, can } = compareBet(v);
    if (r.chance(0.35)) probe(f, can);
    const p = roster.get(f.turn);
    if (settings.turnTime && v.turn.deadline != null && r.chance(0.03 * restless)) {
      // The clock runs out: check if possible, otherwise fold.
      now = E.nextDeadline(t);
      must(now === v.turn.deadline, "clock", () => `nextDeadline ${now}, the turn ends at ${v.turn.deadline}`);
      E.tick(t, ctx());
      seen.timeouts++;
      const move = can.check ? "check" : "fold";
      hand.actions.push({ id: f.turn, move });
      say(`${f.turn} runs out of time: ${move}`);
      if (++p.slow >= 2) { p.sit = true; p.slow = 0; say(`${f.turn} is sat out`); goes(f.turn); }
      must(E.viewFor(t, null).players.find((x) => x.id === f.turn)?.sittingOut === p.sit, "sat out after two timeouts", () => `${f.turn}: referee says ${p.sit}`);
      return;
    }
    const a = choose(f, can);
    now += 1 + r.int(2000);
    if (v.turn.deadline != null && now >= v.turn.deadline) now = v.turn.deadline - 1;
    say(`${a.id} ${a.move}${a.to ? ` to ${a.to}` : ""}`);
    const out = E.act(t, a.id, a.move === "raise" ? { move: a.move, to: a.to } : { move: a.move }, ctx());
    must(out?.ok === true, "a legal move was refused", () => `${J(a)}: ${out?.error}`);
    hand.actions.push(a);
    if (p) p.slow = 0;
    seen.actions++;
  };

  /** After the last pot is paid: every chip, every pot, every shown card. */
  const close = (v) => {
    const end = settle(withCards());
    const clean = (pots) => pots.map((p) => ({ amount: p.amount, winners: p.winners.map((w) => ({ id: w.id, amount: w.amount })).sort((a, b) => (a.id < b.id ? -1 : 1)) }));
    must(hand.results, "results", "the hand ended without results");
    must(isDeepStrictEqual(clean(hand.results), clean(end.pots)), "pots and winners", () => `engine ${J(clean(hand.results))}, referee ${J(clean(end.pots))}`);
    if (end.refunds.length) seen.refunds++;
    else must(isDeepStrictEqual(hand.returned && { id: hand.returned.id, amount: hand.returned.amount }, end.returned), "uncalled bet", () => `engine ${J(hand.returned)}, referee ${J(end.returned)}`);
    for (const pot of hand.results) for (const w of pot.winners) if (end.showdown) {
      const all = [...withCards().cards[w.id], ...withCards().board];
      must(w.name === nameOf(end.value[w.id]), "winning hand name", () => `${w.id}: engine "${w.name}", referee "${nameOf(end.value[w.id])}"`);
      must(w.best?.length === 5 && new Set(w.best).size === 5 && w.best.every((c) => all.includes(c)) && compare(five(w.best), end.value[w.id]) === 0, "winning five", () => `${w.id}: ${J(w.best)}`);
    }
    for (const p of hand.players) {
      const want = end.chips[p.id] + (hand.extra.get(p.id) ?? 0), got = v.players.find((x) => x.id === p.id), mine = roster.get(p.id);
      if (!mine || hand.gone.has(p.id)) continue;
      must(got?.chips === want, "chips at the end", () => `${p.id}: engine ${got?.chips}, referee ${want}`);
      must(!!got.shown === (end.shown.includes(p.id) || hand.chose.has(p.id)), "who shows", () => `${p.id}: engine ${got.shown ? "shown" : "not shown"}, referee must show ${J(end.shown)}, chose to ${J([...hand.chose])}${end.faceUp ? ", betting ended all-in" : ""}`);
      mine.chips = want;
    }
    const sum = (list) => list.reduce((a, b) => a + b, 0);
    must(sum(Object.values(end.chips)) === sum(hand.players.map((p) => p.stack)), "the referee's own books", "chips were made or lost");
    if (end.showdown) seen.showdowns++;
    if (end.pots.length > 1) seen.sidePots++;
    if (end.pots.some((p) => p.winners.length > 1)) seen.splits++;
    if (end.pots.some((p) => new Set(p.winners.map((w) => w.amount)).size > 1)) seen.odd++;
    hand.closed = true;
  };

  try {
    let guard = 0;
    while (seen.hands < hands || (hand && !hand.closed)) {
      if (++guard > hands * 400) throw new Difference("the table is stuck", `no end after ${guard} steps, phase ${E.viewFor(t, null).phase}`);
      let v = E.viewFor(t, null);
      const look = () => {
        if (v.results && hand) { hand.results = structuredClone(v.results); hand.returned = v.returned; }
        if (hand && !hand.closed && v.phase === "pay") close(v);
      };
      look();
      if (hand?.closed && seen.hands >= hands) break;
      if (seen.hands < hands) { disturb(); v = E.viewFor(t, null); look(); }
      if (hand && v.hand === hand.no) {
        leaks(v, null);
        for (const id of roster.keys()) leaks(E.viewFor(t, id), id);
      }
      if (v.phase === "bet" && v.turn) { act(v); continue; }
      // Anybody without chips buys in again or goes; at least two must be able to play.
      if (!hand || hand.closed) {
        for (const [id, p] of roster) if (p.chips === 0) {
          const amount = buy(), out = E.rebuy(t, id, amount);
          must(out?.ok, "rebuy", () => `${id} has nothing and may not buy ${amount}: ${out?.error}`);
          p.chips = amount; say(`${id} buys in again for ${amount}`);
        }
        while (dealtIn().length < 2) { const s = [...roster].find(([, p]) => p.sit); if (s) { E.sitOut(t, s[0], false, ctx()); s[1].sit = false; s[1].slow = 0; say(`${s[0]} comes back`); } else join(); }
      }
      const due = E.nextDeadline(t), before = { players: dealtIn(), small: settings.smallBlind };
      must(Number.isFinite(due), "the table is stuck", () => `phase ${v.phase}, nothing is due (${due}), ${before.players.length} players ready`);
      if (due > now && r.chance(0.05)) { const was = structuredClone(t); E.tick(t, { now: due - 1, deck }); must(isDeepStrictEqual(t, was), "a tick before its time changed the table", `phase ${v.phase}`); }
      now = Math.max(now, due) + (r.chance(0.1) ? r.int(400) : 0);
      deckNow = null;
      E.tick(t, ctx());
      if (deckNow) open(before, E.viewFor(t, null));
    }
    return seen;
  } catch (e) {
    if (!(e instanceof Difference)) { e = Object.assign(new Difference("an error was thrown", e.stack ?? String(e))); }
    const start = Math.max(0, story.findLastIndex((l) => l.startsWith("-- hand")));
    e.story = story.slice(start);
    e.hand = hand && { players: hand.players, small: hand.small, big: hand.big, actions: hand.actions };
    e.seen = seen;
    throw e;
  }
}

// ---------------------------------------------------------------- from the command line

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`${examples()} worked examples agree with the referee`);
  const args = process.argv.slice(2), opt = (name, or) => { const i = args.indexOf(`--${name}`); return i < 0 ? or : args[i + 1]; };
  const path = args[0]?.startsWith("--") ? null : args[0];
  if (path) {
    const E = await import(pathToFileURL(resolve(path)).href);
    const only = opt("only", null), seed = opt("seed", String(Date.now() % 1e6)), tables = only ? 1 : Number(opt("tables", 2000));
    const total = {}, kinds = new Map(), t0 = Date.now(), limit = Number(opt("seconds", 60)) * 1000;
    let played = 0;
    for (let i = 0; i < tables && Date.now() - t0 < limit; i++, played++) {
      const s = only ?? `${seed}:${i}`;
      let seen;
      try { seen = playTable(E, s, { log: only ? console.log : null }); } catch (e) {
        if (!(e instanceof Difference)) throw e;
        seen = e.seen;
        const k = kinds.get(e.kind);
        if (k) k.count++; else kinds.set(e.kind, { count: 1, seed: s, e });
      }
      for (const [k, x] of Object.entries(seen)) total[k] = (total[k] ?? 0) + x;
    }
    for (const [kind, { count, seed: s, e }] of kinds) console.log(`\nDIFFERENCE: ${kind} (${count} tables), play again with --only ${s}\n  ${e.message}\n${e.story.map((l) => "  | " + l).join("\n")}\n  ${J(e.hand)}`);
    console.log(`\nseed ${seed}, ${played} tables in ${((Date.now() - t0) / 1000).toFixed(1)} s: ${Object.entries(total).map(([k, x]) => `${x} ${k}`).join(", ")}`);
    console.log(kinds.size ? `${[...kinds.values()].reduce((a, k) => a + k.count, 0)} tables with a difference, ${kinds.size} kinds` : "no difference");
    process.exitCode = kinds.size ? 1 : 0;
  }
}
