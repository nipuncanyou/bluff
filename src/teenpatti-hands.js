// What a Teen Patti hand is worth. Three cards, no suits order: trail, pure sequence, sequence, colour, pair, high card.
// A-K-Q is the highest sequence, A-2-3 the second highest, then K-Q-J down to 4-3-2.
//
// Wild cards: every wild card is tried as every card of the pack, and the best result counts. A wild card may stand for
// a card somebody else holds, but the three cards of one hand are always three different cards. A hand made with wild
// cards is worth exactly as much as the same hand without them, so it can tie; ties are settled in teenpatti.js.
const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const WORDS = { J: "Jack", Q: "Queen", K: "King", A: "Ace" };
export const CARDS = [..."SHDC"].flatMap((s) => RANKS.map((r) => r + s));
export const VARIATIONS = Object.freeze(["classic", "muflis", "ak47", "joker"]);
export const KINDS = Object.freeze(["", "High card", "Pair", "Colour", "Sequence", "Pure sequence", "Trail"]);

export const rankOf = (card) => card.slice(0, -1);
const high = (card) => RANKS.indexOf(rankOf(card)) + 2;
const face = (n) => RANKS[n - 2];
const word = (n) => WORDS[face(n)] ?? face(n);
const words = (n) => word(n) + (n === 6 ? "es" : "s");

/** A plain hand: {score, kind, tops}. A higher score is a better hand; equal scores are a tie. */
function plain(cards) {
  const [a, b, c] = cards.map(high).sort((x, y) => y - x), suited = cards.every((x) => x.at(-1) === cards[0].at(-1));
  const low = a === 14 && b === 3 && c === 2, run = low || (a === b + 1 && b === c + 1);
  let kind = 1, tops = [a, b, c];
  if (a === c) kind = 6;
  else if (run) { kind = suited ? 5 : 4; tops = low ? [13.5, 0, 0] : [a, 0, 0]; }
  else if (suited) kind = 3;
  else if (a === b || b === c) { kind = 2; tops = [b, a === b ? c : a, 0]; }
  return { score: kind * 1e6 + tops[0] * 1e4 + tops[1] * 100 + tops[2], kind, high: [a, b, c], pair: b, side: a === b ? c : a, low };
}

function named({ score, kind, high: [a, b, c], pair, side, low }, cards) {
  const run = low ? "A 2 3" : [a, b, c].map(face).join(" ");
  const name = kind === 6 ? `Trail of ${words(a)}` : kind === 2 ? `Pair of ${words(pair)}` : kind === 1 ? `${word(a)} high` : KINDS[kind];
  const detail = kind === 6 ? name : kind === 2 ? `${name} with ${side === 14 || side === 8 ? "an" : "a"} ${word(side)}` : kind === 1 ? `High card ${run}` : `${KINDS[kind]} ${run}`;
  return { score, kind, name, detail, as: cards };
}

/** Is this card wild? `joker` is the card that was drawn, in the Joker variation. */
export function isWild(card, variation, joker = null) {
  if (variation === "ak47") return ["A", "K", "4", "7"].includes(rankOf(card));
  return variation === "joker" && !!joker && rankOf(card) === rankOf(joker);
}

const known = new Map(); // the cards that stay as they are -> the best hand they can make
/** The best hand from these fixed cards with every other place filled by any card. Every filling is tried. */
function best(fixed) {
  const key = fixed.join();
  if (known.has(key)) return known.get(key);
  let top = null, with3 = null;
  const fill = (cards, from) => {
    if (cards.length === 3) { const p = plain(cards); if (!top || p.score > top.score) { top = p; with3 = cards; } return; }
    for (let i = from; i < 52; i++) if (!cards.includes(CARDS[i])) fill([...cards, CARDS[i]], i + 1);
  };
  fill(fixed, 0);
  const out = named(top, with3);
  known.set(key, out);
  return out;
}

/**
 * {score, kind, name, detail, as, wild}. `as` says what each of the three cards counts as, in the same order as the
 * cards; `wild` which of them are wild. In Muflis the score is the same and the lowest one wins (see `beats`).
 */
export function rankHand(cards, variation = "classic", joker = null) {
  if (!Array.isArray(cards) || cards.length !== 3 || new Set(cards).size !== 3 || !cards.every((c) => CARDS.includes(c))) throw new TypeError("A hand is three different cards.");
  const wild = cards.map((c) => isWild(c, variation, joker));
  if (!wild.includes(true)) return { ...named(plain(cards), [...cards]), wild };
  const fixed = cards.filter((_, i) => !wild[i]).sort(), hand = best(fixed), rest = hand.as.filter((c) => !fixed.includes(c));
  // A wild card that is needed as itself stays itself.
  const as = cards.map((c, i) => (!wild[i] ? c : rest.includes(c) ? rest.splice(rest.indexOf(c), 1)[0] : null));
  return { ...hand, as: as.map((c) => c ?? rest.shift()), wild };
}

/** Above zero when a wins against b, zero when they tie. */
export const beats = (a, b, variation) => (variation === "muflis" ? b.score - a.score : a.score - b.score);

const scales = new Map();
/** How many of all hands this one beats, 0 to 1, ties counting half. For the bots, who may only pass their own seen cards. */
export function strength(cards, variation = "classic", joker = null) {
  const key = variation + (joker ? rankOf(joker) : "");
  let all = scales.get(key);
  if (!all) {
    all = [];
    for (let i = 0; i < 52; i++) for (let j = i + 1; j < 52; j++) for (let k = j + 1; k < 52; k++) all.push(rankHand([CARDS[i], CARDS[j], CARDS[k]], variation, joker).score);
    scales.set(key, all = Float64Array.from(all).sort());
  }
  const { score } = rankHand(cards, variation, joker);
  const under = (n) => { let lo = 0, hi = all.length; while (lo < hi) { const m = (lo + hi) >> 1; if (all[m] < n) lo = m + 1; else hi = m; } return lo; };
  const share = (under(score) + under(score + 0.5)) / 2 / all.length;
  return variation === "muflis" ? 1 - share : share;
}
