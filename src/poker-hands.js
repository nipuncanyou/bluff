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
    if (top) return done(STRAIGHT_FLUSH, run(flush, top, short), [top], top === 14 ? "Royal flush" : short && top === 9 ? "Straight flush A-6-7-8-9, as in Short deck" : `Straight flush, ${one(top)} high`);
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
  if (top) return done(STRAIGHT, run(cards, top, short), [top], short && top === 9 ? "Straight A-6-7-8-9, as in Short deck" : `Straight, ${one(top)} high`); // this one surprises people, so it is spelled out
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

/** The same with every 2 standing for any card, also for one that is there already. Five of a kind beats everything (9). */
export function rankWild(ids) {
  const wild = ids.filter((c) => c.startsWith("2")), k = wild.length;
  if (!k) return rank(ids);
  if (ids.length < 5 || ids.length > 7 || new Set(ids).size !== ids.length || ids.some((c) => !CARDS.has(c))) throw new RangeError("rank needs five to seven different cards");
  const cards = ids.filter((c) => !c.startsWith("2")).map((c) => CARDS.get(c)).sort((a, b) => b.key - a.key), values = [...new Set(cards.map((c) => c.value))];
  const jokers = (n) => wild.slice(0, n).map((id) => CARDS.get(id)), many2 = (v) => cards.filter((c) => c.value === v);
  /** The highest rank that comes to n of a kind, with that many of its own cards. */
  const kind = (n) => { const v = values.find((x) => many2(x).length + k >= n); if (!v) return null; const own = many2(v).slice(0, n); return { v, five: [...own, ...jokers(n - own.length)] }; };
  const others = (n, ...not) => cards.filter((c) => !not.includes(c.value)).slice(0, n);
  /** The highest five in a row out of these, the gaps filled with 2s. */
  const inRow = (list) => { for (let t = 14; t >= 5; t--) {
    const five = Array.from({ length: 5 }, (_, i) => list.find((c) => c.value === (t - i === 1 ? 14 : t - i))), gaps = five.filter((c) => !c).length;
    if (gaps <= k) { const fill = jokers(gaps); return { t, five: five.map((c) => c ?? fill.shift()) }; }
  } return null; };
  const suited = [0, 1, 2, 3].map((s) => cards.filter((c) => c.suit === s)).filter((l) => l.length + k >= 5);
  const five = kind(5);
  if (five) return done(9, five.five, [five.v], `Five of a kind, ${many(five.v)}`);
  const runs = suited.map(inRow).filter(Boolean).sort((a, b) => b.t - a.t)[0];
  if (runs) return done(STRAIGHT_FLUSH, runs.five, [runs.t], runs.t === 14 ? "Royal flush" : `Straight flush, ${one(runs.t)} high`);
  const four = kind(4);
  if (four) { const side = others(1, four.v); return done(QUADS, [...four.five, ...side], [four.v, side[0].value], `Four of a kind, ${many(four.v)}`); }
  const pairs = values.filter((v) => many2(v).length === 2);
  if (pairs.length > 1) return done(FULL, [...many2(pairs[0]), ...jokers(1), ...many2(pairs[1])], pairs.slice(0, 2), `Full house, ${many(pairs[0])} full of ${many(pairs[1])}`);
  const flushes = suited.map((l) => {
    const own = l.slice(0, 5 - Math.min(k, 5)), take = own.map((c) => c.value);
    for (let v = 14; take.length < 5; v--) if (!take.includes(v)) take.push(v);
    return { own, take: take.sort((a, b) => b - a) };
  }).sort((a, b) => { const i = a.take.findIndex((v, j) => v !== b.take[j]); return i < 0 ? 0 : b.take[i] - a.take[i]; });
  if (flushes.length) return done(FLUSH, [...flushes[0].own, ...jokers(5 - flushes[0].own.length)], flushes[0].take, `Flush, ${one(flushes[0].take[0])} high`);
  const row = inRow(cards);
  if (row) return done(STRAIGHT, row.five, [row.t], `Straight, ${one(row.t)} high`);
  const n = kind(3) ? 3 : 2, group = kind(n), side = others(5 - n, group.v);
  return done(n === 3 ? TRIPS : PAIR, [...group.five, ...side], [group.v, ...side.map((c) => c.value)], n === 3 ? `Three of a kind, ${many(group.v)}` : `Pair of ${many(group.v)}`);
}

/** Every way to take n of a list. */
function* take(list, n, from = 0) {
  if (!n) { yield []; return; }
  for (let i = from; i <= list.length - n; i++) for (const rest of take(list, n - 1, i + 1)) yield [list[i], ...rest];
}
/** Lowball: an ace is always high, so Ace to 5 is no straight. The lower the score, the better the hand. */
function rankLow(five) {
  const r = rank(five);
  if (r.score !== done(STRAIGHT, [], [5]).score && r.score !== done(STRAIGHT_FLUSH, [], [5]).score) return r;
  const ties = [14, 5, 4, 3, 2], best = [r.best[4], ...r.best.slice(0, 4)];
  return { ...done(r.score === done(STRAIGHT, [], [5]).score ? HIGH_CARD : FLUSH, [], ties), best, name: r.score === done(STRAIGHT, [], [5]).score ? "Ace high" : "Flush, Ace high" };
}

/** The best hand by the rules of a game (see public/poker/games.js), from these own cards and three to five shared ones. */
export function bestHand(kind, own, board) {
  const [least, most] = kind.use;
  if (kind.wild) return (most < own.length ? [...take(own, most)] : [own]).map((two) => rankWild([...two, ...board])).reduce((a, b) => (b.score > a.score ? b : a));
  if (kind.low !== "only" && least === 0 && most === own.length && own.length + board.length <= 7) return rank([...own, ...board], !!kind.flush);
  let top = null;
  for (let n = Math.max(least, 5 - board.length); n <= most; n++) for (const mine of take(own, n)) for (const shared of take(board, 5 - n)) {
    const five = [...mine, ...shared], h = kind.low === "only" ? rankLow(five) : rank(five, !!kind.flush);
    if (!top || (kind.low === "only" ? h.score < top.score : h.score > top.score)) top = h;
  }
  return kind.low === "only" ? { ...top, score: 2 ** 24 - top.score } : top; // higher is always better outside
}

/** Hi-Lo: the best low hand of exactly two own cards and three shared ones, or null. Five different ranks from Ace (1) to 8. */
export function lowHand(own, board) {
  let top = null;
  const low = (c) => { const v = CARDS.get(c).value; return v === 14 ? 1 : v; };
  for (const mine of take(own, 2)) for (const shared of take(board, 3)) {
    const five = [...mine, ...shared].sort((a, b) => low(b) - low(a)), v = five.map(low);
    if (v[0] > 8 || new Set(v).size < 5) continue;
    const score = 2 ** 24 - v.reduce((n, x) => n * 16 + x, 0);
    if (!top || score > top.score) top = { score, name: `${v.map((x) => (x === 1 ? "A" : x)).join("-")} low`, best: five };
  }
  return top;
}

function done(kind, five, ties, name) {
  let score = kind;
  for (let i = 0; i < 5; i++) score = score * 16 + (ties[i] ?? 0);
  return { score, name, best: five.map((c) => c.id) };
}
