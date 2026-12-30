import test from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { newDeck } from "../src/poker-fair.js";
import { follow } from "../public/poker/laid.js";
import { checkHand } from "../public/poker/fair.js";
import { makeShoe, sealShoe } from "../src/fair.js";
import { verify } from "../public/seal.js";

const book = () => { const m = new Map(); return { load: (k) => m.get(k), save: (k, v) => m.set(k, v) }; };
const open = (d, at) => at.map((place) => ({ place, card: d.cards[place], salt: d.proof.salts[place] }));

/** A hand the way src/poker.js deals it: `spots` are the seats, the button may lie on an empty one. */
function hand(d, { n, holes, count, twice }) {
  const spots = Array.from({ length: n }, (_, i) => i * 1), button = randomInt(n), order = [...spots.filter((s) => s > button), ...spots.filter((s) => s <= button)];
  const at = (s) => Array.from({ length: holes }, (_, k) => order.indexOf(s) + k * n), me = randomInt(n), street = [1, 2, 3, 5, 7].map((x) => x + n * holes);
  const second = twice == null ? [] : street.slice(twice).map((x) => x + 8), base = { button, holes, board2: null, twice: null };
  const players = (shown) => spots.map((s) => ({ id: "p" + s, spot: s, cards: s === me || shown ? at(s).map((i) => d.cards[i]) : at(s).map(() => null) }));
  return {
    start: { ...base, dealing: true, players: players(false), board: [] },
    end: { ...base, dealing: false, twice, players: players(true), board: street.slice(0, count).map((i) => d.cards[i]), board2: twice == null ? null : [...street.slice(0, twice), ...second].map((i) => d.cards[i]) },
    seen: open(d, [...spots.flatMap(at), ...street.slice(0, count), ...second]),
  };
}

test("honest hands pass: two and four cards, one board and two, any button", async () => {
  for (let i = 0; i < 300; i++) {
    const d = newDeck(), holes = i % 2 ? 4 : 2, twice = i % 3 ? null : [0, 3, 4][randomInt(3)], n = 2 + randomInt(holes === 4 ? 5 : 7);
    const v = hand(d, { n, holes, count: 5, twice }), f = follow(book());
    f.note(1, v.start); f.note(1, v.end);
    const out = await checkHand(d.proof.seals, d.proof.root, v.seen, { slots: f.plan(1) });
    assert.equal(out.ok, true, out.reason);
  }
});

test("cards taken from the wrong place are caught, also when their seals fit", async () => {
  for (let i = 0; i < 200; i++) {
    const d = newDeck(), v = hand(d, { n: 2 + randomInt(6), holes: 2, count: 5, twice: null }), f = follow(book());
    const from = 40 + randomInt(10), k = randomInt(5), was = v.end.board[k];
    v.end.board[k] = d.cards[from];
    v.seen = [...v.seen.filter((x) => x.card !== was), ...open(d, [from])];
    f.note(1, v.start); f.note(1, v.end);
    assert.equal((await checkHand(d.proof.seals, d.proof.root, v.seen)).ok, true); // the seals alone do not see it
    assert.match((await checkHand(d.proof.seals, d.proof.root, v.seen, { slots: f.plan(1) })).reason, /did not come from its place/);
  }
});

test("a page that came after the deal has no plan; one opened again still has", () => {
  const d = newDeck(), v = hand(d, { n: 3, holes: 2, count: 3, twice: null }), b = book(), late = follow(book()), f = follow(b);
  late.note(1, v.end); assert.equal(late.plan(1), null);
  f.note(1, v.start);
  const again = follow(b); again.note(1, v.end); assert.ok(again.plan(1)); assert.equal(again.plan(2), null);
});

test("Bluff: an honest deal passes and every trick is caught", async () => {
  for (let i = 0; i < 60; i++) {
    const decks = 1 + (i % 3), players = 2 + randomInt(9), seat = randomInt(players), cards = makeShoe(decks), s = sealShoe(cards);
    const mine = { no: 1, seal: s.seal, early: true, start: { hand: cards.filter((_, k) => k % players === seat), seat, players } };
    assert.equal((await verify({ ...s, cards }, mine, decks)).ok, true);
    const other = makeShoe(decks), o = sealShoe(other);
    assert.equal((await verify({ ...o, cards: other }, mine, decks)).ok, false);
    const swapped = [...cards]; [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
    assert.equal((await verify({ ...s, cards: swapped }, mine, decks)).ok, false);
    assert.match((await verify({ ...s, cards }, { ...mine, start: { ...mine.start, seat: (seat + 1) % players } }, decks)).reason, /not the one/);
  }
});
