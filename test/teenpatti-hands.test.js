import assert from "node:assert/strict";
import { test } from "node:test";
import { CARDS, beats, rankHand, strength } from "../src/teenpatti-hands.js";

const hand = (s, v, j) => rankHand(s.split(" "), v, j);
const R = "23456789TJQKA";
// A second, separately written ranking to compare with: names each hand by a list that sorts the same way.
const SEQ = ["AKQ", "32A", ..."KQJ QJT JT9 T98 987 876 765 654 543 432".split(" ")];
function other(cards) {
  const r = cards.map((c) => R.indexOf(c.slice(0, -1).replace("10", "T"))).sort((a, b) => b - a), t = r.map((x) => R[x]).join("");
  const flush = new Set(cards.map((c) => c.at(-1))).size === 1, seq = SEQ.findIndex((s) => [...s].sort().join() === [...t].sort().join());
  if (r[0] === r[2]) return [5, r[0], 0, 0];
  if (seq >= 0) return [flush ? 4 : 3, -seq, 0, 0];
  if (flush) return [2, ...r];
  if (r[0] === r[1]) return [1, r[0], r[2], 0];
  if (r[1] === r[2]) return [1, r[1], r[0], 0];
  return [0, ...r];
}
const cmp = (a, b) => { for (let i = 0; i < 4; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };
const every = [];
for (let i = 0; i < 52; i++) for (let j = i + 1; j < 52; j++) for (let k = j + 1; k < 52; k++) every.push([CARDS[i], CARDS[j], CARDS[k]]);

test("the order of the hands", () => {
  const order = ["AS AH AD", "2S 2H 2D", "AS KS QS", "AH 2H 3H", "KS QS JS", "4S 3S 2S", "AS KH QS", "AH 2S 3H", "KS QH JS", "4S 3H 2S", "AS KS JS", "5S 3S 2S", "AS AH KD", "AS AH 2D", "2S 2H 3D", "AS KH JS", "5S 3H 2S"];
  for (let i = 1; i < order.length; i++) assert.ok(beats(hand(order[i - 1]), hand(order[i]), "classic") > 0, `${order[i - 1]} beats ${order[i]}`);
  assert.equal(beats(hand("AS KH JS"), hand("AD KC JH"), "classic"), 0, "suits never break a tie");
});

test("all 22,100 hands: the known counts, and the same order as a second ranking", () => {
  const n = {}, ranked = every.map((c) => [rankHand(c), other(c)]);
  for (const [h] of ranked) n[h.kind] = (n[h.kind] ?? 0) + 1;
  assert.deepEqual(n, { 1: 16440, 2: 3744, 3: 1096, 4: 720, 5: 48, 6: 52 });
  ranked.sort((a, b) => a[0].score - b[0].score);
  for (let i = 1; i < ranked.length; i++) assert.equal(Math.sign(ranked[i][0].score - ranked[i - 1][0].score), Math.sign(cmp(ranked[i][1], ranked[i - 1][1])));
});

test("wild cards: the best of every substitution, checked against a plain search", () => {
  let seed = 11;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const cases = [];
  for (let i = 0; i < 700; i++) cases.push([every[rnd(every.length)], i % 2 ? "ak47" : "joker", CARDS[rnd(52)]]);
  for (const [cards, v, joker] of cases) {
    const wild = cards.map((c) => (v === "ak47" ? /^[AK47]/.test(c) : c.slice(0, -1) === joker.slice(0, -1))), h = rankHand(cards, v, joker);
    assert.deepEqual(h.wild, wild);
    let best = null;
    const go = (i, made) => {
      if (i === 3) { if (new Set(made).size === 3) { const o = other(made); if (!best || cmp(o, best) > 0) best = o; } return; }
      for (const c of wild[i] ? CARDS : [cards[i]]) go(i + 1, [...made, c]);
    };
    if (wild.every(Boolean)) best = [5, 12, 0, 0]; else go(0, []);
    assert.deepEqual(other(h.as), best, `${cards} ${v} ${joker}`);
    assert.equal(rankHand(h.as).score, h.score);
    cards.forEach((c, i) => { if (!wild[i]) assert.equal(h.as[i], c, "a fixed card stays"); });
  }
});

test("wild card examples, and a wild hand ties with the same hand without", () => {
  assert.equal(hand("AS 4H 7D", "ak47").name, "Trail of Aces");
  assert.equal(hand("QS QH 7D", "ak47").name, "Trail of Queens");
  assert.equal(hand("QS JS KD", "ak47").detail, "Pure sequence K Q J");
  assert.equal(hand("2S 9H 4D", "ak47").detail, "Pair of 9s with a 2");
  assert.equal(hand("KS 9H 5D", "joker", "5C").detail, "Pair of Kings with a 9");
  assert.equal(hand("KS 9H 5D", "joker", "6C").detail, "High card K 9 5");
  assert.equal(beats(hand("QS QH 7D", "ak47"), hand("QD QC QS", "ak47"), "ak47"), 0);
});

test("Muflis turns it round: 5-3-2 of mixed suits is the best hand, trail of aces the worst", () => {
  assert.ok(beats(hand("5S 3H 2S"), hand("AS AH AD"), "muflis") > 0);
  assert.ok(beats(hand("5S 3H 2S"), hand("6S 3H 2S"), "muflis") > 0);
  assert.ok(every.every((c) => beats(rankHand(["5S", "3H", "2S"]), rankHand(c), "muflis") >= 0));
  assert.ok(strength(["5S", "3H", "2S"], "muflis") > 0.99 && strength(["5S", "3H", "2S"], "classic") < 0.01);
});
