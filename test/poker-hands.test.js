// The hand ranking against a second one written another way on purpose: slow, simple, and
// sharing nothing with src/poker-hands.js. It tries every five cards and compares lists.
// The complete count of all 2,598,960 hands is in test/poker-hands-all.mjs (a few seconds).
import test from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { rank } from "../src/poker-hands.js";
import { DECK, KINDS, SEVEN, bestOf, compare, five, kindOf, nameOf } from "./poker-hands-simple.mjs";

function deal(n) {
  const deck = [...DECK];
  for (let i = 0; i < n; i++) { const j = i + randomInt(52 - i); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  return deck.slice(0, n);
}
const h = (text) => text.split(" ");

test("every kind of hand has its plain name, its five cards in reading order, and beats the one below", () => {
  const ladder = [
    ["7H 5D 4C 3S 2S", "7 high"],
    ["KS QD 9H 4C 2S", "King high", "KS QD 9H 4C 2S"],
    ["AS QD 9H 4C 2S", "Ace high"],
    ["2S 2D 5H 4C 3S", "Pair of 2s"],
    ["KD 3H KS 9C 2S", "Pair of Kings", "KS KD 9C 3H 2S"],
    ["AS AD 4H 3C 2S", "Pair of Aces"],
    ["3S 3D 2H 2C 4S", "Two pair, 3s and 2s"],
    ["7H KS 2C 7D KD", "Two pair, Kings and 7s", "KS KD 7H 7D 2C"],
    ["10S JD 10H 4S 10C", "Three of a kind, 10s", "10S 10H 10C JD 4S"],
    ["4C AS 3H 2D 5S", "Straight, 5 high", "5S 4C 3H 2D AS"],
    ["6S 2D 3H 4C 5S", "Straight, 6 high"],
    ["10S JD QH AC KS", "Straight, Ace high", "AC KS QH JD 10S"],
    ["7H 5H 4H 3H 2H", "Flush, 7 high"],
    ["2H 9H AH 4H 3H", "Flush, Ace high", "AH 9H 4H 3H 2H"],
    ["2S 2H 2D AS AH", "Full house, 2s full of Aces"],
    ["4S 10H 10D 4D 10C", "Full house, 10s full of 4s", "10H 10D 10C 4S 4D"],
    ["2S AH 2H 2D 2C", "Four of a kind, 2s", "2S 2H 2D 2C AH"],
    ["JS JH 3D JD JC", "Four of a kind, Jacks"],
    ["AD 2D 3D 4D 5D", "Straight flush, 5 high", "5D 4D 3D 2D AD"],
    ["9C KC QC JC 10C", "Straight flush, King high"],
    ["10D JD AD KD QD", "Royal flush", "AD KD QD JD 10D"],
  ];
  let last = -1;
  for (const [cards, name, best] of ladder) {
    const r = rank(h(cards));
    assert.equal(r.name, name);
    if (best) assert.equal(r.best.join(" "), best);
    assert.ok(Number.isInteger(r.score) && r.score > last, `${name} must beat the hand before it`);
    last = r.score;
  }
});

test("the hands people argue about", () => {
  const cases = [
    // seven cards, name, the five that count
    ["AS KS 2D 3H 4C 5S 9D", "Straight, 5 high", "5S 4C 3H 2D AS"],
    ["QS KD AH 2C 3S 7D 8H", "Ace high", "AH KD QS 8H 7D"], // no straight round the corner
    ["AS 2D 3H 4C 5S 6D KH", "Straight, 6 high", "6D 5S 4C 3H 2D"], // not the 5-high one
    ["KS KD 7H 7C 2S 2D AH", "Two pair, Kings and 7s", "KS KD 7H 7C AH"], // three pairs: the ace plays
    ["QS QD 3H 3C 9S 9D 10H", "Two pair, Queens and 9s", "QS QD 9S 9D 10H"],
    ["8S 8D 8H 5C 5S 5D AH", "Full house, 8s full of 5s", "8S 8H 8D 5S 5D"], // two threes
    ["5S 5D 5H KC KS 9D 9H", "Full house, 5s full of Kings", "5S 5H 5D KS KC"], // three and two pairs
    ["6S 6D 6H 6C KS KD KH", "Four of a kind, 6s", "6S 6H 6D 6C KS"],
    ["AH KH 9H 5H 2H 3H 4S", "Flush, Ace high", "AH KH 9H 5H 3H"], // six hearts
    ["9H 8H 7H 6H 5H AH KD", "Straight flush, 9 high", "9H 8H 7H 6H 5H"], // not the ace flush
    ["9S 8H 7H 6H 5H 2H KD", "Flush, 8 high", "8H 7H 6H 5H 2H"], // a straight and a flush that are not one hand
    ["AH 2H 3H 4H 5H 6S 7D", "Straight flush, 5 high", "5H 4H 3H 2H AH"], // beats the 7-high straight
    ["10S 10D 9H 8C 7S 6D 10H", "Straight, 10 high", "10S 9H 8C 7S 6D"],
  ];
  for (const [cards, name, best] of cases) {
    const r = rank(h(cards));
    assert.equal(r.name, name);
    assert.equal(r.best.join(" "), best);
  }
  const tie = (a, b) => assert.equal(rank(h(a)).score, rank(h(b)).score);
  const beats = (a, b) => assert.ok(rank(h(a)).score > rank(h(b)).score, `${a} should beat ${b}`);
  tie("AS KD QH JC 10S", "AH KC QD JS 10H");
  tie("AS KS 9S 5S 3S", "AH KH 9H 5H 3H"); // suits never break ties
  tie("2S 3D KS KD QH QC AS", "4S 5D KS KD QH QC AS"); // both play the board
  beats("KS KD QH QC AS", "KH KC QS QD JS");
  beats("2S 2D 2H 3C 3S", "AS KS QS JS 9S");
  beats("9S 9D AH 5C 4S", "9H 9C KH QC JS");
  beats("9S 9D AH 5C 4S", "9H 9C AD 5S 3S"); // the last side card decides
  beats("6S 5D 4H 3C 2S", "AS 2D 3H 4C 5S");
});

test("random hands of 5, 6 and 7 cards agree with the second ranking, name and cards included", (t) => {
  const N = 12_000;
  let last = null, ties = 0;
  for (let i = 0; i < N; i++) {
    const cards = deal(5 + (i % 3));
    const mine = rank(cards), other = bestOf(cards);
    const where = cards.join(" ");
    assert.equal(mine.best.length, 5, where);
    assert.equal(new Set(mine.best).size, 5, where);
    assert.ok(mine.best.every((c) => cards.includes(c)), where);
    assert.equal(compare(five(mine.best), other), 0, `the five shown are not the best five: ${where}`);
    assert.equal(rank(mine.best).score, mine.score, where); // the five alone are worth the same
    assert.equal(mine.name, nameOf(other), where);
    assert.equal(Math.floor(mine.score / 16 ** 5), other[0], where);
    if (last) {
      assert.equal(Math.sign(mine.score - last.score), compare(other, last.other), `${where} against ${last.where}`);
      if (mine.score === last.score) ties++;
    }
    last = { score: mine.score, other, where };
  }
  t.diagnostic(`${N} hands and ${N - 1} comparisons, ${ties} of them ties`);
});

test("players sharing a board are put in the same order by both rankings", () => {
  for (let i = 0; i < 1000; i++) {
    const c = deal(21), board = c.slice(16);
    const seats = Array.from({ length: 8 }, (_, p) => [c[p * 2], c[p * 2 + 1], ...board]);
    const mine = seats.map((s) => rank(s).score), other = seats.map(bestOf);
    for (let a = 0; a < 8; a++) for (let b = 0; b < a; b++) assert.equal(Math.sign(mine[a] - mine[b]), compare(other[a], other[b]), seats[a] + " / " + seats[b]);
  }
});

test("the order the cards come in changes nothing, and the list given is left alone", () => {
  for (let i = 0; i < 2000; i++) {
    const cards = deal(7), copy = [...cards], first = rank(cards);
    assert.deepEqual(cards, copy);
    for (let k = 6; k > 0; k--) { const j = randomInt(k + 1); [copy[k], copy[j]] = [copy[j], copy[k]]; }
    assert.deepEqual(rank(copy), first);
  }
});

test("seven random cards make each kind of hand as often as the exact count says", (t) => {
  // 133,784,560 possible sevens. Each limit is 5.5 standard deviations, both sides, so an
  // honest run goes past one of the nine less than once in two million runs. The rarest
  // kind is far too rare for that rule; it gets the Poisson limit with the same chance.
  const N = 300_000, seen = new Array(9).fill(0);
  for (let i = 0; i < N; i++) seen[kindOf(rank(deal(7)).score)]++;
  const total = SEVEN.reduce((a, b) => a + b);
  assert.equal(total, 133_784_560);
  for (let k = 0; k < 9; k++) {
    const p = SEVEN[k] / total, mean = N * p, z = (seen[k] - mean) / Math.sqrt(mean * (1 - p));
    t.diagnostic(`${KINDS[k]}: ${seen[k]}, exact ${mean.toFixed(1)}`);
    if (k === 8) assert.ok(seen[k] > 45 && seen[k] < 155, `${KINDS[k]}: ${seen[k]}`);
    else assert.ok(Math.abs(z) < 5.5, `${KINDS[k]}: ${z}`);
  }
});

test("anything that is not five to seven different cards is refused", () => {
  for (const bad of [undefined, null, "KS", [], h("AS KS QS JS"), h("AS KS QS JS 10S 9S 8S 7S"), h("AS KS QS JS JS"), h("AS KS QS JS JS 2D 3D"), h("AS KS QS JS 1S"), h("AS KS QS JS TS"), h("AS KS QS JS 10X"), ["AS", "KS", "QS", "JS", null], ["AS", "KS", "QS", "JS", "KS0"], ["AS", "KS", "QS", "JS", "constructor"]]) assert.throws(() => rank(bad), RangeError);
});
