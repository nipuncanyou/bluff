// The ten further games: how hands are scored, how pots are split, and that bots, server and page all agree.
import test from "node:test";
import assert from "node:assert/strict";
import { act, addPlayer, choose, createTable, nextDeadline, tick, viewFor } from "../src/poker.js";
import { place, value } from "../src/poker-bots.js";
import { newDeck } from "../src/poker-fair.js";
import { bestHand, lowHand, rank, rankWild } from "../src/poker-hands.js";
import { odds } from "../public/poker/odds.js";
import { boardsIn, KINDS, canTwice, deckOf, fits, moreOf } from "../public/poker/games.js";

const h = (x) => x.split(" "), DECK = newDeck().cards;
const toInt = (id) => "23456789TJQKA".indexOf(id.startsWith("10") ? "T" : id[0]) * 4 + "CDHS".indexOf(id.at(-1));
const deal = (game, n) => { const d = newDeck(game).cards, c = KINDS[game].cards; return { hands: Array.from({ length: n }, (_, i) => d.slice(i * c, i * c + c)), board: d.slice(n * c, n * c + 5), rest: d.slice(n * c + 5, deckOf(game)) }; };

test("every deck is big enough and holds only the cards of its game", () => {
  for (const g of moreOf) {
    const k = KINDS[g], d = newDeck(g).cards;
    assert.equal(new Set(d).size, 52);
    assert.ok((k.most ?? 8) * k.cards + 8 <= deckOf(g), g);
    assert.ok(d.slice(0, deckOf(g)).every((c) => !(Number(c.slice(0, -1)) < (k.from ?? 2))), g);
    for (let n = 2; n <= (k.most ?? 8); n++) if (canTwice(g, n)) assert.ok(n * k.cards + 16 <= deckOf(g));
  }
  assert.ok(!canTwice("hilo", 2) && !canTwice("royal", 3) && canTwice("royal", 2) && !fits("royal", 7) && fits("royal", 6));
});

test("wild 2s give the best hand that any cards in their place could give", () => {
  // The slow way: put every card there is in the place of every 2, five of a kind included.
  const V = { A: 14, K: 13, Q: 12, J: 11 }, val = (c) => V[c.slice(0, -1)] ?? Number(c.slice(0, -1));
  const plain = (five) => { // a score like the one in poker-hands.js, that takes the same card twice
    const v = five.map(val).sort((a, b) => b - a), n = {}; for (const x of v) n[x] = (n[x] ?? 0) + 1;
    const g = Object.entries(n).map(([x, k]) => [k, +x]).sort((a, b) => b[0] - a[0] || b[1] - a[1]), flush = five.every((c) => c.at(-1) === five[0].at(-1)), d = [...new Set(v)];
    const run = d.length < 5 ? 0 : d[0] - d[4] === 4 ? d[0] : d.join() === "14,5,4,3,2" ? 5 : 0, sig = g.map((x) => x[0]).join("");
    const kind = sig === "5" ? 9 : run && flush ? 8 : sig === "41" ? 7 : sig === "32" ? 6 : flush ? 5 : run ? 4 : sig === "311" ? 3 : sig === "221" ? 2 : sig === "2111" ? 1 : 0;
    return [kind, ...(run ? [run] : g.map((x) => x[1]))].concat([0, 0, 0, 0, 0]).slice(0, 6).reduce((n2, x) => n2 * 16 + x, 0);
  };
  const slow = (five) => { const i = five.findIndex((c) => c.startsWith("2")); if (i < 0) return plain(five); let top = 0; for (const c of DECK) { const s = slow(five.with(i, c.startsWith("2") ? "02" + c.at(-1) : c)); if (s > top) top = s; } return top; };
  let seen = 0;
  while (seen < 700) {
    const d = newDeck().cards.slice(0, 5), k = d.filter((c) => c.startsWith("2")).length;
    const five = k ? d : [...d.slice(0, 3 + seen % 2), ...["2S", "2H"]].slice(0, 5); if (five.filter((c) => c.startsWith("2")).length > 2) continue;
    const r = rankWild(five); seen++;
    assert.equal(r.score, slow(five), five.join(" ") + " " + r.name); assert.deepEqual([...r.best].sort(), [...five].sort());
  }
  assert.equal(rankWild(h("2S 2H 2D 2C 9S 4D KH")).name, "Five of a kind, Kings");
  assert.equal(rankWild(h("AS 2S KS QS 10S")).name, "Royal flush");
  assert.equal(rankWild(h("AS AD KS KD 2C 5H 7C")).name, "Full house, Aces full of Kings");
  // Of seven cards it is the best of all fives.
  for (let i = 0; i < 1500; i++) { const c = [...newDeck().cards.slice(0, 5), "2S", "2D"].slice(i % 3); if (new Set(c).size < c.length) continue; let top = 0; for (let m = 0; m < 1 << c.length; m++) { const f = c.filter((_, j) => m >> j & 1); if (f.length === 5) top = Math.max(top, rankWild(f).score); } const r = rankWild(c); assert.equal(r.score, top, c.join(" ")); assert.equal(rankWild(r.best).score, top); }
});

test("Lowball: 7 5 4 3 2 is the best, an ace is high, pairs and straights and flushes hurt", () => {
  const low = (own, board) => bestHand(KINDS.lowball, h(own), h(board));
  const order = ["2S 3D", "2S 4D", "AS KD"].map((x) => low(x, "4C 5H 7S KH QD"));
  assert.equal(low("2S 3D", "4C 5H 7S KH QD").name, "7 high");
  assert.ok(order[0].score > order[1].score && order[1].score > order[2].score);
  assert.equal(low("AS 2D", "3C 4H 5S 5D 5C").name, "Ace high");
  assert.deepEqual(low("2S 3S", "4S 5S 7S KS QS").name.startsWith("Flush"), true);
  assert.equal(low("2S 3D", "4C 5H 6S KH KD").name, "King high");
});

test("Greek, Super and Omaha hands take the right number of own cards; low hands are found", () => {
  assert.equal(bestHand(KINDS.greek, h("2S 3D"), h("AS AH AD KS KH")).name, "Three of a kind, Aces");
  assert.equal(bestHand(KINDS.superholdem, h("KS KH KD"), h("KC 3S 4D 8H 9C")).name, "Four of a kind, Kings");
  assert.equal(bestHand(KINDS.superholdem, h("4S 5H 9D"), h("QC QS QD QH KC")).name, "Four of a kind, Queens");
  for (const g of ["omaha5", "omaha6", "shortomaha", "bigo"]) for (let i = 0; i < 30; i++) { const { hands: [a], board } = deal(g, 1), r = bestHand(KINDS[g], a, board); assert.equal(r.best.filter((c) => a.includes(c)).length, 2, g); }
  assert.equal(lowHand(h("AS 2D KH KD"), h("3C 4H 8S QD QH")).name, "8-4-3-2-A low");
  assert.equal(lowHand(h("AS 2D KH KD"), h("3C 4H 9S QD QH")), null); assert.equal(lowHand(h("AS KD KH KC"), h("2C 3H 4S 5D 8H")), null);
  assert.ok(lowHand(h("AS 2D KH KD"), h("3C 4H 7S QD QH")).score > lowHand(h("AS 2D KH KD"), h("3C 4H 8S QD QH")).score);
});

test("bots and the chances on the page score every game as the rules do", () => {
  for (const g of moreOf.filter((g) => boardsIn(g) < 2)) for (let i = 0; i < 700; i++) {
    const { hands, board } = deal(g, 2), k = KINDS[g], [x, y] = hands.map((c) => bestHand(k, c, board).score), sign = Math.sign(x - y);
    assert.equal(Math.sign(value(g, hands[0].map(toInt), board.map(toInt)) - value(g, hands[1].map(toInt), board.map(toInt))), sign, `${g} ${hands.join(" | ")} ${board}`);
    const o = odds(hands, board, { game: g });
    if (k.low !== "half") { assert.equal(Math.sign(o[0].win - o[1].win), sign, `${g} ${hands.join(" | ")} ${board}`); continue; }
    const [p, q] = hands.map((c) => lowHand(c, board)?.score ?? 0), high = sign > 0 ? 1 : 0, want = p || q ? high / 2 + (p > q ? 0.5 : 0) : high;
    assert.equal(o[0].win, want, `${g} ${hands.join(" | ")} ${board}`);
  }
});

test("the chances are right with cards to come, counted or drawn, and quick", () => {
  for (const g of moreOf.filter((g) => boardsIn(g) < 2)) {
    const { hands, board, rest } = deal(g, 3), k = KINDS[g], turn = board.slice(0, 4), left = [board[4], ...rest], got = odds(hands, turn, { game: g });
    const want = [0, 0, 0];
    for (const c of left) { const all = [...turn, c], s = hands.map((x) => bestHand(k, x, all).score), lows = hands.map((x) => (k.low === "half" ? lowHand(x, all)?.score ?? 0 : 0)), split = lows.some(Boolean); for (const [list, part] of split ? [[s, 0.5], [lows, 0.5]] : [[s, 1]]) { const top = Math.max(...list); if (list.filter((x) => x === top).length === 1) want[list.indexOf(top)] += part; } }
    got.forEach((x, i) => assert.ok(Math.abs(x.win - want[i] / left.length) < 1e-9, g));
    const t0 = performance.now(), before = odds(hands, [], { game: g }), ms = performance.now() - t0;
    assert.ok(before.every((x) => x.win >= 0 && x.win <= 1) && ms < 6000, `${g}: ${ms}`); console.log(`# ${g}: ${Math.round(ms)} ms before the flop`);
  }
});

test("Hi-Lo: half to the best hand, half to the best low, all of it without a low, and not a chip lost", () => {
  for (const [board, low] of [["3C 4H 8S QD JH", true], ["3C 4H 9S QD JH", false]]) for (const chips of [1000, 1005]) {
    const hands = [h("AS 2D KH 9D"), h("QS QH 10D 7C"), h("KS KD 6C 7D")], used = new Set([...hands.flat(), ...h(board)]), rest = DECK.filter((c) => !used.has(c)), b = h(board);
    const cards = [0, 1, 2, 3].flatMap((i) => hands.map((x) => x[i])).concat(rest[0], b.slice(0, 3), rest[1], b[3], rest[2], b[4]); cards.push(...DECK.filter((c) => !cards.includes(c)));
    const t = createTable({ settings: { game: "hilo", twice: true } }), ctx = { now: 0, deck: () => ({ cards }) };
    for (let i = 0; i < 3; i++) addPlayer(t, "p" + i, i, chips);
    while (t.phase !== "pay") { if (t.phase === "bet") { const v = viewFor(t, t.turn.id).can; act(t, t.turn.id, v.canRaise ? { move: "raise", to: v.max } : { move: "call" }, ctx); } else { ctx.now = nextDeadline(t); tick(t, ctx); } }
    const v = viewFor(t, null); assert.equal(v.twice, null); assert.ok(v.players.every((p) => p.shown));
    assert.equal(v.results.length, low ? 2 : 1); assert.equal(t.players.reduce((n, p) => n + p.chips, 0), 3 * chips);
    if (low) { assert.deepEqual(v.results.map((r) => r.half), ["high", "low"]); assert.equal(v.results[1].winners[0].name, "8-4-3-2-A low"); assert.ok(v.results[0].amount - v.results[1].amount >= 0 && v.results[0].amount - v.results[1].amount <= 5); }
    assert.match(v.results[0].winners[0].name, /Queens/);
  }
});

test("a game that needs more cards than there are is not dealt", () => {
  const t = createTable({ settings: { game: "choice" } }), ctx = { now: 0, deck: newDeck }; for (let i = 0; i < 7; i++) addPlayer(t, "p" + i, i, 1000);
  ctx.now = nextDeadline(t); tick(t, ctx); if (!t.choosing) { ctx.now = nextDeadline(t); tick(t, ctx); }
  assert.match(choose(t, t.choosing.id, "royal", ctx).error, /up to 6/); assert.ok(choose(t, t.choosing.id, "omaha6", ctx).ok);
  const r = createTable({ settings: { game: "royal" } }); for (let i = 0; i < 7; i++) addPlayer(r, "p" + i, i, 1000);
  while (r.phase === "wait") { ctx.now = nextDeadline(r); tick(r, ctx); } assert.equal(r.live.game, "holdem");
});

test("starting hands are judged by the game that is played", () => {
  assert.ok(place(h("2S 3D"), "lowball") < 0.05 && place(h("AS AD"), "lowball") > 0.95);
  assert.ok(place(h("2S 9D"), "wild") < place(h("KS QD"), "wild"));
  assert.ok(place(h("AS 2S 3D KH"), "hilo") < place(h("9S 9D 8H KC"), "hilo"));
});
