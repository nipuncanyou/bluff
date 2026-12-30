// The page's own check of a poker hand. It trusts nothing the table says: for every card this
// page was shown it works the seal out again and compares it with the seal it was given
// before the deal, and it looks at whether the card came from the place it had to come from.
//
//   checkHand(seals, root, seen, dealt) -> Promise<{ ok, reason, checked }>
//
// seals   the 52 seals and
// root    the hash of all of them, as this page got them when the hand began. Use the ones
//         kept from then (watchHand does), never a fresh copy sent along with the cards.
// seen    [{ place, card, salt }], one entry for every card this page was shown. Place 0 is
//         the first card dealt.
// dealt   optional, and worth giving: { players, hands: [{ seat, cards: [a, b] }], board }.
//         players is how many were dealt in, seat 0 is the first player left of the button,
//         cards not seen are null. With it every card must also come from its own place in
//         the dealing order, and a burned or never dealt card must not have been opened.
//
//         Or { slots: [{ cards, at }] } for any other deal (laid.js): each card must come from the
//         place named beside it, and nothing else may have been opened.
//
// What this proves: the cards shown were fixed before the deal and nobody's were swapped.
// What it cannot prove: anything about cards that stayed hidden. That is the price of never
// showing folded hands.
//
//   watchHand() -> { note(hand, proof, seen), check(dealt), hand }
//
// keeps the first seals of a hand and every card opened since, and remembers it if the
// table changed its story: other seals later, or seals that came only after a card.
//
// No inline code, no eval, nothing from other sites. Works without Web Crypto (plain http).
import { digest } from "../blackjack/fair.js";

const CARD = /^(A|[2-9]|10|J|Q|K)[SHDC]$/;
const HEX64 = /^[0-9a-f]{64}$/;
const HEX32 = /^[0-9a-f]{32}$/;
const RANK = { A: "ace", K: "king", Q: "queen", J: "jack" };
const SUIT = { S: "spades", H: "hearts", D: "diamonds", C: "clubs" };
const say = (card) => `The ${RANK[card.slice(0, -1)] ?? card.slice(0, -1)} of ${SUIT[card.at(-1)]}`;

/** Checks every card this page was shown. Never throws: anything odd is ok false with a reason. */
export async function checkHand(seals, root, seen, dealt = null, subtle = globalThis.crypto?.subtle) {
  let checked = 0;
  const bad = (reason) => ({ ok: false, reason, checked });
  try {
    if (!Array.isArray(seals) || seals.length !== 52) return bad("There are not 52 seals.");
    for (let i = 0; i < 52; i++) if (typeof seals[i] !== "string" || !HEX64.test(seals[i])) return bad(`Seal ${i + 1} is not complete.`);
    if (new Set(seals).size !== 52) return bad("Two cards carry the same seal.");
    if (typeof root !== "string" || !HEX64.test(root)) return bad("The seal of the whole deck is not complete.");
    if ((await digest(seals.join(""), subtle)) !== root) return bad("The 52 seals do not match the seal of the whole deck.");
    if (!Array.isArray(seen)) return bad("The list of cards this page saw could not be read.");

    const at = new Map(), taken = new Map(), salts = new Set();
    for (const entry of seen) {
      const { place, card, salt } = entry ?? {};
      if (typeof card !== "string" || !CARD.test(card)) return bad("You were shown something that is not a card.");
      if (!Number.isInteger(place) || place < 0 || place > 51) return bad(`${say(card)} has no place in the deck.`);
      if (at.has(card)) return bad(`${say(card)} was shown twice.`);
      if (taken.has(place)) return bad(`${say(card)} came from a place that was already used.`);
      if (typeof salt !== "string" || !HEX32.test(salt)) return bad(`${say(card)} came without its proof.`);
      if (salts.has(salt)) return bad("Two cards were sealed with the same secret.");
      if ((await digest(`${place}|${card}|${salt}`, subtle)) !== seals[place]) return bad(`${say(card)} does not match its seal. It was changed after the deal.`);
      at.set(card, place);
      taken.set(place, card);
      salts.add(salt);
      checked++;
    }

    if (Array.isArray(dealt?.slots)) {
      const used = new Set();
      for (const { cards, at: where } of dealt.slots) for (let i = 0; i < cards.length; i++) {
        const c = cards[i];
        if (c == null) continue;
        if (!at.has(c)) return bad(`${typeof c === "string" && CARD.test(c) ? say(c) : "A card"} came without its proof.`);
        if (used.has(c)) return bad(`${say(c)} was shown twice.`);
        if (at.get(c) !== where[i]) return bad(`${say(c)} did not come from its place in the deck.`);
        used.add(c);
      }
      for (const c of at.keys()) if (!used.has(c)) return bad(`${say(c)} was opened but is not on the table.`);
    } else if (dealt != null) {
      const { players, hands = [], board = [] } = dealt;
      if (!Number.isInteger(players) || players < 2 || players > 8 || !Array.isArray(hands) || !Array.isArray(board) || board.length > 5) return bad("The deal could not be read.");
      const n = 2 * players, boardAt = [n + 1, n + 2, n + 3, n + 5, n + 7], used = new Set();
      const from = (card, allowed) => {
        if (!at.has(card)) return `${typeof card === "string" && CARD.test(card) ? say(card) : "A card"} came without its proof.`;
        if (used.has(card)) return `${say(card)} was shown twice.`;
        used.add(card);
        return allowed.includes(at.get(card)) ? null : `${say(card)} did not come from its place in the deck.`;
      };
      const seats = new Set();
      for (const { seat, cards } of hands) {
        if (!Number.isInteger(seat) || seat < 0 || seat >= players || seats.has(seat) || !Array.isArray(cards) || cards.length !== 2) return bad("The deal could not be read.");
        seats.add(seat);
        for (const c of cards) if (c != null) { const why = from(c, [seat, seat + players]); if (why) return bad(why); }
      }
      for (let i = 0; i < board.length; i++) { const why = from(board[i], [boardAt[i]]); if (why) return bad(why); }
      for (const [card, place] of at) if (!used.has(card)) {
        if ([n, n + 4, n + 6].includes(place)) return bad(`${say(card)} was burned and should never have been shown.`);
        if (place > n + 7) return bad(`${say(card)} was never dealt and should never have been shown.`);
        return bad(`${say(card)} was opened but is not on the table.`);
      }
    }
    if (!checked) return { ok: true, reason: "The seals are in order. You have not seen a card yet.", checked };
    return { ok: true, reason: checked === 1 ? "The card you saw matches the seal made before the deal." : `All ${checked} cards you saw match the seals made before the deal.`, checked };
  } catch {
    return bad("The check could not be finished.");
  }
}

/** Follows one table from message to message. Feed it every view: note(hand number, { seals, root }, seen). */
export function watchHand() {
  let hand = null, seals = null, root = null, cards = new Map(), wrong = null, early = false;
  return {
    get hand() { return hand; },
    note(number, proof, seen) {
      if (number !== hand) { hand = number; seals = null; root = null; cards = new Map(); wrong = null; early = false; }
      const list = Array.isArray(seen) ? seen : [];
      if (Array.isArray(proof?.seals)) {
        if (!seals) {
          seals = [...proof.seals];
          root = proof.root;
          if (early) wrong ??= "The seals came only after the first cards.";
        } else if (proof.root !== root || proof.seals.length !== seals.length || proof.seals.some((s, i) => s !== seals[i])) wrong ??= "The seals were changed after the deal.";
      } else if (!seals && list.length) early = true;
      for (const e of list) {
        const old = cards.get(e?.place);
        if (old && (old.card !== e.card || old.salt !== e.salt)) wrong ??= "A card you had already seen was changed.";
        else cards.set(e?.place, { place: e?.place, card: e?.card, salt: e?.salt });
      }
    },
    async check(dealt = null, subtle = globalThis.crypto?.subtle) {
      const why = wrong ?? (seals ? null : "This page has no seals for this hand.");
      const out = await checkHand(seals, root, [...cards.values()], dealt, subtle);
      return why ? { ok: false, reason: why, checked: out.checked } : out;
    },
  };
}
