// The poker deck, and the proof that no card was changed after the deal began.
//
// Showing the whole deck afterwards would tell everybody what the folded hands were, so the
// deck is not sealed as one thing: each card is sealed on its own, before anything is dealt.
//
//   seals[i] = sha256(i + "|" + card + "|" + salts[i])     i = 0 is the first card dealt
//   root     = sha256(seals.join(""))
//
// The seals and the root go to everybody with the deal. A salt goes out only together with a
// card its viewer may see, and lets that page work the seal out again. Every salt is 16 bytes
// of its own from the system's random source, so a seal cannot be guessed by trying the 52
// cards, and an opened salt says nothing about any other place. The place is inside the hash,
// so a card cannot be moved, and `places` says which place every seat and board card must
// come from, so the dealer cannot pick a later card that suits somebody better.
//
// proof.salts is a secret. It must never be put in a view: use openCard, one place at a time.
import { createHash, randomBytes, randomInt } from "node:crypto";
import { KINDS } from "../public/poker/games.js";

export const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
export const SUITS = ["S", "H", "D", "C"];

const sha = (text) => createHash("sha256").update(text).digest("hex");
const HEX32 = /^[0-9a-f]{32}$/;

/** The 52 cards in factory order. */
export const freshCards = () => SUITS.flatMap((s) => RANKS.map((r) => r + s));

/**
 * One shuffled deck. Fisher-Yates, one whole number per swap, straight from the system's
 * random source: every order is exactly as likely as every other.
 * `pick(n)` must give a whole number from 0 to n - 1; it is only ever replaced in tests.
 */
export function shuffled(pick = randomInt) {
  const cards = freshCards();
  for (let i = 51; i > 0; i--) {
    const j = pick(i + 1);
    const t = cards[i];
    cards[i] = cards[j];
    cards[j] = t;
  }
  return cards;
}

/** A new deck in dealing order with every place sealed. Cards a game does not use (the 2s to 5s in short deck) are shuffled like the rest and
 *  then laid under the others, in the order they came: they are sealed too, and never dealt. */
export function newDeck(pick = randomInt, game = "holdem") {
  if (typeof pick === "string") { game = pick; pick = randomInt; }
  const all = shuffled(pick), from = KINDS[game]?.from ?? 2, low = (c) => Number(c.slice(0, -1)) < from; // letters are never lower
  const cards = from > 2 ? [...all.filter((c) => !low(c)), ...all.filter(low)] : all;
  const salts = cards.map(() => randomBytes(16).toString("hex"));
  const seals = cards.map((card, i) => sha(`${i}|${card}|${salts[i]}`));
  return { cards, proof: { salts, seals, root: sha(seals.join("")) } };
}

/** What a viewer who may see the card at this place is given with it: { place, salt }. */
export function openCard(proof, i) {
  if (!Number.isInteger(i) || i < 0 || i > 51) throw new RangeError("a place is a whole number from 0 to 51");
  const salt = proof?.salts?.[i];
  if (typeof salt !== "string" || !HEX32.test(salt)) throw new TypeError("this deck was not sealed");
  return { place: i, salt };
}

/**
 * Where each card lies when this many players are dealt in. Seat 0 is the first player left
 * of the button. Two cards each, one at a time; burn, flop, burn, turn, burn, river.
 */
export function places(players) {
  if (!Number.isInteger(players) || players < 2 || players > 8) throw new RangeError("two to eight players");
  const n = 2 * players;
  return {
    hands: Array.from({ length: players }, (_, seat) => [seat, seat + players]),
    board: [n + 1, n + 2, n + 3, n + 5, n + 7],
    burned: [n, n + 4, n + 6],
  };
}
