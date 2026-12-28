// The shoe, and the proof that it was not touched after the first bet.
//
// A shoe is a list of card ids in the order they are dealt: cards[0] is the first card out.
// An id is rank + suit + deck digit: "KS0" is the king of spades from deck 0, "10H3" the ten
// of hearts from deck 3. Every id appears once, so a missing or repeated card always shows.
//
// Before the first bet the table shows the seal: sha256(salt + "|" + cards.join(",")).
// The salt is 32 random bytes, so nobody can guess the order from the seal. When the shoe is
// finished the salt and the whole order are published and anybody can work the hash out again.
import { createHash, randomBytes, randomInt } from "node:crypto";

export const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
export const SUITS = ["S", "H", "D", "C"];
const CARD = /^(A|[2-9]|10|J|Q|K)[SHDC][0-7]$/;
const HEX64 = /^[0-9a-f]{64}$/;

/** Every card of that many decks, in factory order. */
export function freshCards(decks) {
  if (!Number.isInteger(decks) || decks < 1 || decks > 8) throw new RangeError("decks must be a whole number from 1 to 8");
  const cards = [];
  for (let d = 0; d < decks; d++) for (const s of SUITS) for (const r of RANKS) cards.push(r + s + d);
  return cards;
}

/**
 * A shuffled shoe. Fisher-Yates, one whole number per swap, straight from the system's
 * random source: every order is exactly as likely as every other.
 * `pick(n)` must give a whole number from 0 to n - 1; it is only ever replaced in tests.
 */
export function makeShoe(decks, pick = randomInt) {
  const cards = freshCards(decks);
  for (let i = cards.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    const t = cards[i];
    cards[i] = cards[j];
    cards[j] = t;
  }
  return cards;
}

const hash = (salt, cards) => createHash("sha256").update(`${salt}|${cards.join(",")}`).digest("hex");

/** Seals a shoe. The seal may be shown at once; the salt stays secret until the shoe is over. */
export function sealShoe(cards) {
  const salt = randomBytes(32).toString("hex");
  return { seal: hash(salt, cards), salt };
}

/** True when the list is exactly 1 to 8 whole decks: nothing missing, nothing twice, nothing odd. */
export function wholeDecks(cards) {
  if (!Array.isArray(cards) || !cards.length || cards.length % 52 || cards.length > 416) return false;
  const decks = cards.length / 52;
  const seen = new Set();
  for (const c of cards) {
    if (typeof c !== "string" || !CARD.test(c) || Number(c.at(-1)) >= decks) return false;
    seen.add(c);
  }
  return seen.size === cards.length;
}

/** True only if the seal fits this salt and this order, and the shoe holds the right cards. */
export function checkShoe(shoe) {
  const { seal, salt, cards } = shoe ?? {};
  if (typeof seal !== "string" || !HEX64.test(seal) || typeof salt !== "string" || !HEX64.test(salt)) return false;
  return wholeDecks(cards) && hash(salt, cards) === seal;
}
