// Poker bots. A bot sees only the view its own seat is sent and never looks at anybody else's cards.
// Pure: the same view and the same rng give the same move.

const UNIT = 5;
const RANKS = "23456789TJQKA";
const SUITS = "CDHS";
const WORK = 1600; // hands scored for one estimate, at most (about a millisecond)

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// ---- Cards as numbers, and a fast score for seven of them ----

const toInt = (id) => RANKS.indexOf(id.startsWith("10") ? "T" : id[0]) * 4 + SUITS.indexOf(id.at(-1));
const top = (mask) => 31 - Math.clz32(mask);

/** The highest k ranks in a set of ranks. */
function keep(mask, k) {
  let out = 0;
  for (; k > 0 && mask; k--) { const bit = 1 << top(mask); out |= bit; mask ^= bit; }
  return out;
}

/** Top rank of the best straight, or 0. The ace also counts below the 2. */
function straight(mask) {
  const m = (mask << 1) | (mask >> 12);
  const run = m & (m >> 1) & (m >> 2) & (m >> 3) & (m >> 4);
  return run ? top(run) + 4 : 0;
}

/** Bigger is better, equal is a tie. `cards` are numbers 0 to 51, five to seven of them. */
export function strength(cards) {
  const suits = [0, 0, 0, 0];
  let held = 0; // how many of each suit, four bits apiece
  let one = 0, two = 0, three = 0, four = 0;
  for (const c of cards) {
    const bit = 1 << (c >> 2);
    four |= three & bit; three |= two & bit; two |= one & bit; one |= bit;
    suits[c & 3] |= bit; held += 1 << ((c & 3) * 4);
  }
  const hand = (kind, main, rest = 0) => kind * 2 ** 26 + main * 2 ** 13 + rest;
  const five = (held + 0x3333) & 0x8888; // 3 + 5 = 8: lights the top bit of a suit held five times
  const flush = five ? suits[top(five) >> 2] : 0;
  const run = straight(one);
  if (flush && run && straight(flush)) return hand(8, straight(flush));
  if (four) return hand(7, four, keep(one & ~four, 1));
  const trips = keep(three, 1);
  if (trips && two & ~trips) return hand(6, trips, keep(two & ~trips, 1));
  if (flush) return hand(5, keep(flush, 5));
  if (run) return hand(4, run);
  if (trips) return hand(3, trips, keep(one & ~trips, 2));
  const pairs = keep(two, 2);
  if (!pairs) return hand(0, keep(one, 5));
  return pairs & (pairs - 1) ? hand(2, pairs, keep(one & ~pairs, 1)) : hand(1, pairs, keep(one & ~pairs, 3));
}

/** Small fast generator for the estimate, started from one number of the caller's rng. */
function quick(seed) {
  let a = Math.floor(seed * 2 ** 32);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Share of the pot these two cards win on average against `rivals` random hands. */
export function chance(mine, board, rivals, rng) {
  if (mine.length === 4) return chance4(mine, board, rivals, rng);
  const known = [...mine, ...board].map(toInt);
  const deck = Array.from({ length: 52 }, (_, i) => i).filter((c) => !known.includes(c));
  const next = quick(rng());
  const missing = 5 - board.length;
  const seven = [...known, ...Array(missing).fill(0)]; // two own cards, then the board
  const rounds = Math.floor(WORK / (rivals + 1));
  let won = 0;
  for (let r = 0; r < rounds; r++) {
    const draw = missing + rivals * 2;
    for (let i = 0; i < draw; i++) {
      const j = i + Math.floor(next() * (deck.length - i));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    for (let i = 0; i < missing; i++) seven[6 - i] = deck[i];
    seven[0] = known[0]; seven[1] = known[1];
    const me = strength(seven);
    let ties = 1;
    for (let k = missing; k < draw && ties; k += 2) {
      seven[0] = deck[k]; seven[1] = deck[k + 1];
      const other = strength(seven);
      if (other > me) ties = 0; else if (other === me) ties++;
    }
    if (ties) won += 1 / ties;
  }
  return won / rounds;
}

/** Omaha: the best of two own cards with three of the board. */
function strength4(own, board) {
  let best = 0;
  for (let a = 0; a < 3; a++) for (let b = a + 1; b < 4; b++)
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 4; j++) for (let k = j + 1; k < 5; k++) best = Math.max(best, strength([own[a], own[b], board[i], board[j], board[k]]));
  return best;
}
function chance4(mine, board, rivals, rng) {
  const own = mine.map(toInt), shared = board.map(toInt), next = quick(rng()), missing = 5 - shared.length, draw = missing + rivals * 4;
  const deck = Array.from({ length: 52 }, (_, i) => i).filter((c) => !own.includes(c) && !shared.includes(c));
  const rounds = Math.max(12, Math.floor(160 / (rivals + 1)));
  let won = 0;
  for (let r = 0; r < rounds; r++) {
    for (let i = 0; i < draw; i++) { const j = i + Math.floor(next() * (deck.length - i)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    const all = [...shared, ...deck.slice(0, missing)], me = strength4(own, all);
    let ties = 1;
    for (let k = missing; k < draw && ties; k += 4) { const other = strength4(deck.slice(k, k + 4), all); if (other > me) ties = 0; else if (other === me) ties++; }
    if (ties) won += 1 / ties;
  }
  return won / rounds;
}

// ---- Starting hands ----

/** Points for two cards: high cards, pairs, same suit, close together (Chen's count, unrounded). */
function points(a, b) {
  const [hi, lo] = [Math.max(a >> 2, b >> 2), Math.min(a >> 2, b >> 2)];
  const high = [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 7, 8, 10][hi];
  if (hi === lo) return Math.max(5, high * 2);
  const gap = hi - lo - 1;
  return high + lo / 20 + ((a & 3) === (b & 3) ? 2 : 0) - [0, 1, 2, 4][Math.min(gap, 3)] - (gap > 3 ? 1 : 0) + (gap < 2 && hi < 10 ? 1 : 0);
}
const ALL_POINTS = [];
for (let a = 0; a < 52; a++) for (let b = 0; b < a; b++) ALL_POINTS.push(points(a, b));

/** Four cards are worth their three best pairs of cards. */
const points4 = (c) => { const all = []; for (let a = 0; a < 3; a++) for (let b = a + 1; b < 4; b++) all.push(points(c[a], c[b])); return all.sort((x, y) => y - x).slice(0, 3).reduce((n, x) => n + x, 0); };
const SOME_4 = [];
{ const next = quick(0.37); while (SOME_4.length < 1500) { const c = [0, 0, 0, 0].map(() => Math.floor(next() * 52)); if (new Set(c).size === 4) SOME_4.push(points4(c)); } }

/** 0.005 for a pair of aces, 1 for the worst hand: the share of all hands at least this good. */
export function place(cards) {
  if (cards.length === 4) { const p = points4(cards.map(toInt)); return Math.max(1, SOME_4.filter((x) => x >= p).length) / SOME_4.length; }
  const p = points(...cards.map(toInt));
  return ALL_POINTS.filter((x) => x >= p).length / ALL_POINTS.length;
}

// ---- Personality: worked out from the name, so it never changes ----

export function personality(name) {
  let h = 2166136261;
  for (const c of String(name)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  const roll = quick((h >>> 0) / 2 ** 32);
  return {
    loose: 0.85 + roll() * 0.35, // how many hands it plays
    bold: 0.6 + roll() * 0.3, // how often it bets a good hand
    bluff: 0.6 + roll() * 0.7, // how often it bets a poor one
    sly: 0.08 + roll() * 0.17, // how often it hides a great one
  };
}

// ---- Reading the table: everything here is public except `cards` ----

function read(view, id) {
  const me = view.players.find((p) => p.id === id);
  const can = view.can;
  const rivals = view.players.filter((p) => p.id !== id && (p.state === "in" || p.state === "allin"));
  const price = can.call ? can.callAmount : 0;
  // Only what this bot can win: the part of a bet above its own stack goes back.
  const pot = view.pots.reduce((sum, p) => sum + p.amount, 0)
    + view.players.reduce((sum, p) => sum + Math.min(p.bet, me.bet + price), 0);
  const big = view.settings.bigBlind;
  const after = rivals.filter((p) => p.state === "in").map((p) => (p.spot - me.spot + 8) % 8);
  const bigSeat = view.players.find((p) => p.id === view.blinds?.big);
  const toBig = bigSeat ? (bigSeat.spot - me.spot + 8) % 8 : 0;
  return {
    me, can, rivals, price, pot, big,
    bet: Math.max(...view.players.map((p) => p.bet)),
    behind: after.filter((d) => d <= toBig).length, // still to act before the flop
    raisable: can.canRaise && rivals.some((p) => p.state === "in" && p.chips > 0),
  };
}

// ---- Choosing ----

/** Turn a wish into a move that `can` allows. */
function legal(can, wish, to) {
  if (wish === "raise" && can.canRaise) {
    const rounded = Math.round(to / UNIT) * UNIT;
    return { move: "raise", to: clamp(rounded, can.min, can.max) };
  }
  if (can.check) return { move: "check" };
  return { move: wish !== "fold" && can.call ? "call" : "fold" };
}

/** The total to raise to, as a person would say it. The hand's strength plays no part in it. */
function size(t, share) {
  let to = t.bet + share * (t.pot + t.price);
  const step = to < 100 ? 5 : to < 400 ? 10 : to < 1000 ? 25 : 100;
  to = Math.round(to / step) * step;
  const reach = Math.max(...t.rivals.filter((p) => p.state === "in").map((p) => p.bet + p.chips));
  to = Math.max(Math.min(to, reach), t.can.min);
  return to - t.me.bet > t.me.chips * 0.45 ? Math.min(t.can.max, Math.max(reach, t.can.min)) : to;
}

function beforeFlop(t, who, roll) {
  const { me, can, big, price, pot, rivals, behind } = t;
  const rank = place(me.cards) * (0.92 + roll() * 0.16) / who.loose;
  const duel = rivals.length === 1;
  const luck = roll();
  const stretch = roll();
  if (t.bet <= big) {
    const open = duel ? 0.68 : [0.2, 0.5, 0.42, 0.29, 0.23, 0.19, 0.16, 0.14][behind];
    const callers = rivals.filter((p) => p.bet >= big).length;
    if (rank < open / (1 + callers * 0.25) && luck > who.sly / 2) return ["raise", size(t, 0.7 + stretch * 0.5)];
    if (rank < open * (price < big || callers ? 1.6 : 1.1)) return ["call"];
    return ["fold"];
  }
  // Facing a raise: the dearer it is, the fewer hands go on; a cheap price brings more in.
  const odds = price / (pot + price);
  const last = behind === 0 || me.bet >= big; // has chips in already, or nobody left to worry about
  const [wide, most] = duel ? [1.7, 0.6] : last ? [1, 0.45] : [0.5, 0.25];
  const go = Math.min(most, wide / (price / big) ** 0.62) * clamp((0.33 / odds) ** 1.5, 1, 5);
  if (rank < go * 0.28 ? luck > who.sly : rank > go && rank < go * 1.3 && price < 6 * big && luck < 0.12 * who.bluff) return ["raise", size(t, 0.8 + stretch * 0.4)];
  return [rank < go ? "call" : "fold"];
}

function afterFlop(t, view, who, roll) {
  const { me, can, price, pot, rivals } = t;
  const river = view.board.length === 5;
  const wins = chance(me.cards, view.board, rivals.length, roll);
  const good = wins ** (1 / rivals.length) + (roll() - 0.5) * 0.08; // as if against one player
  const luck = roll();
  const share = [0.35, 0.5, 0.66, 0.75, 1][Math.floor(roll() * 5)];
  const crowd = [1, 0.4, 0.12][rivals.length - 1] ?? 0.04; // bluffs need few people to fool
  if (!price) {
    if (good > 0.9 && luck < who.sly) return ["check"];
    if (good > 0.66) return [luck < who.bold + (river ? 0.1 : 0) ? "raise" : "check", size(t, share)];
    return [good < (river ? 0.3 : 0.5) && luck < 0.33 * who.bluff * crowd ? "raise" : "check", size(t, share)];
  }
  // Facing a bet: between "is the price right" and "often enough that bluffing us does not pay".
  const odds = price / (pot + price);
  const need = 0.3 * odds + 0.7 * (price / pot) + 0.04;
  const again = me.bet > 0; // already bet here and got raised
  if (good > (again ? 0.94 : 0.86) && good > need) return [luck < who.sly ? "call" : "raise", size(t, share)];
  if (!again && good < need && luck < 0.07 * who.bluff * crowd) return ["raise", size(t, share)];
  return [good > need && wins > odds ? "call" : "fold"];
}

/** What the bot does now: {move, to?}, always allowed by view.can. */
export function botMove(view, id, rng) {
  const me = view.players.find((p) => p.id === id);
  if (!view.can || !me) return { move: "fold" };
  const t = read(view, id);
  if (!me.cards?.[0] || !t.rivals.length) return legal(t.can, "check");
  const who = personality(me.name || id);
  const [wish, to] = view.board.length ? afterFlop(t, view, who, rng) : beforeFlop(t, who, rng);
  return legal(t.can, wish === "raise" && !t.raisable ? "call" : wish, to);
}

/** How long it thinks, in ms. Uses only what everybody can see, so the time says nothing about its cards. */
export function botDelay(view, id, rng) {
  const luck = rng();
  const me = view.players.find((p) => p.id === id);
  if (!view.can || !me) return 1900 + Math.round(luck * 700);
  const t = read(view, id);
  const hard = t.price ? 0.2 + 0.4 * Math.min(1, t.price / t.pot) + 0.4 * Math.min(1, t.price / Math.max(1, me.chips)) : 0;
  return Math.round(1900 + hard * 1300 + luck * (600 + hard * 700)); // the move before has to be seen first
}
