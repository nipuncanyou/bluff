// The best five cards out of five, six or seven, for Hold'em.
//
//   rank(["KS", "KD", "7H", "7C", "2S", "AH", "3D"])
//     -> { score, name: "Two pair, Kings and 7s", best: ["KS", "KD", "7H", "7C", "AH"] }
//
// A higher score is a better hand and an equal score is a true tie. Suits never break ties.
// `best` is in reading order: what makes the hand first, then the side cards, high to low.
// The answer does not depend on the order the cards are given in.
//
// score = the kind of hand (0 high card ... 8 straight flush), then up to five ranks in the
// order that settles a tie, four bits each. It is a whole number below 2^24.

const SUITS = "SHDC";
const VALUE = { A: 14, K: 13, Q: 12, J: 11, 10: 10, 9: 9, 8: 8, 7: 7, 6: 6, 5: 5, 4: 4, 3: 3, 2: 2 };
const HIGH_CARD = 0, PAIR = 1, TWO_PAIR = 2, TRIPS = 3, STRAIGHT = 4, FLUSH = 5, FULL = 6, QUADS = 7, STRAIGHT_FLUSH = 8;

// Every card worked out once: its rank as a number, and a key that sorts high cards first.
const CARDS = new Map();
for (const [r, value] of Object.entries(VALUE)) for (let s = 0; s < 4; s++) CARDS.set(r + SUITS[s], { id: r + SUITS[s], value, suit: s, key: value * 4 + 3 - s });

const ONE = { 14: "Ace", 13: "King", 12: "Queen", 11: "Jack" };
const one = (v) => ONE[v] ?? String(v);
const many = (v) => `${one(v)}s`;

/** The top rank of the best straight among these ranks (bit 2 to 14), or 0. A-2-3-4-5 is 5. */
function straightTop(bits, short) {
  if (short && bits & (1 << 14)) bits |= 1 << 5; // without 2 to 5 the ace stands below the 6
  if (bits & (1 << 14)) bits |= 2; // the ace is also a one
  for (let top = 14; top >= 5; top--) if (((bits >> (top - 4)) & 31) === 31) return top;
  return 0;
}
/** One card of each rank from top down to top - 4, out of cards sorted high to low. */
function run(cards, top, short) {
  const five = [];
  for (let v = top; v > top - 5; v--) five.push(cards.find((c) => c.value === (v === 1 || (short && v === 5) ? 14 : v)));
  return five;
}

/** Ranks five to seven different cards. short: a deck without 2 to 5, where a flush beats a full house. Anything else is a mistake in the caller and throws. */
export function rank(ids, short = false) {
  if (!Array.isArray(ids) || ids.length < 5 || ids.length > 7) throw new RangeError("rank needs five to seven cards");
  const cards = [];
  const count = new Array(15).fill(0);
  const suits = [0, 0, 0, 0];
  let bits = 0;
  for (const id of ids) {
    const c = CARDS.get(id);
    if (!c) throw new RangeError(`not a card: ${String(id)}`);
    let i = cards.length;
    for (; i > 0 && cards[i - 1].key <= c.key; i--) {
      if (cards[i - 1] === c) throw new RangeError(`the same card twice: ${id}`);
      cards[i] = cards[i - 1];
    }
    cards[i] = c;
    count[c.value]++;
    suits[c.suit]++;
    bits |= 1 << c.value;
  }

  const suit = suits.findIndex((n) => n >= 5);
  let flush = null;
  if (suit >= 0) {
    flush = cards.filter((c) => c.suit === suit);
    const top = straightTop(flush.reduce((b, c) => b | (1 << c.value), 0), short);
    if (top) return done(STRAIGHT_FLUSH, run(flush, top, short), [top], top === 14 ? "Royal flush" : `Straight flush, ${one(top)} high`);
  }

  // The two biggest groups of one rank, the bigger group first, then the higher rank.
  let a = 0, b = 0;
  for (let v = 14; v >= 2; v--) {
    if (count[v] > count[a]) { b = a; a = v; } else if (count[v] > count[b]) b = v;
  }
  const of = (v, n) => cards.filter((c) => c.value === v).slice(0, n);
  /** The hand's own cards, then the highest others up to five. */
  const fill = (own, ...used) => own.concat(cards.filter((c) => !used.includes(c.value)).slice(0, 5 - own.length));

  if (count[a] === 4) {
    const five = fill(of(a, 4), a);
    return done(QUADS, five, [a, five[4].value], `Four of a kind, ${many(a)}`);
  }
  if (count[a] === 3 && count[b] >= 2) return done(short ? FLUSH : FULL, [...of(a, 3), ...of(b, 2)], [a, b], `Full house, ${many(a)} full of ${many(b)}`);
  if (flush) {
    const five = flush.slice(0, 5);
    return done(short ? FULL : FLUSH, five, five.map((c) => c.value), `Flush, ${one(five[0].value)} high`);
  }
  const top = straightTop(bits, short);
  if (top) return done(STRAIGHT, run(cards, top, short), [top], `Straight, ${one(top)} high`);
  if (count[a] === 3) {
    const five = fill(of(a, 3), a);
    return done(TRIPS, five, [a, five[3].value, five[4].value], `Three of a kind, ${many(a)}`);
  }
  if (count[b] === 2) {
    const five = fill([...of(a, 2), ...of(b, 2)], a, b);
    return done(TWO_PAIR, five, [a, b, five[4].value], `Two pair, ${many(a)} and ${many(b)}`);
  }
  if (count[a] === 2) {
    const five = fill(of(a, 2), a);
    return done(PAIR, five, [a, five[2].value, five[3].value, five[4].value], `Pair of ${many(a)}`);
  }
  const five = cards.slice(0, 5);
  return done(HIGH_CARD, five, five.map((c) => c.value), `${one(five[0].value)} high`);
}

function done(kind, five, ties, name) {
  let score = kind;
  for (let i = 0; i < 5; i++) score = score * 16 + (ties[i] ?? 0);
  return { score, name, best: five.map((c) => c.id) };
}
