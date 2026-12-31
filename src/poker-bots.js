// Poker bots. A bot sees only the view its own seat is sent and never looks at anybody else's cards.
// Pure: the same view, the same memory and the same rng give the same move.
import { mindOf, personality } from "./poker-minds.js";
import { layouts } from "./poker-set.js";
import { KINDS, boardsIn, fits, moreOf } from "../public/poker/games.js";
import { lowBit, scoreLow, scoreWild } from "../public/poker/odds.js";
export { personality };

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
function straight(mask, short) {
  const m = (mask << 1) | (mask >> 12) | (short && mask >> 12 ? 16 : 0); // in short deck it stands below the 6
  const run = m & (m >> 1) & (m >> 2) & (m >> 3) & (m >> 4);
  return run ? top(run) + 4 : 0;
}

/** Bigger is better, equal is a tie. `cards` are numbers 0 to 51, five to seven of them. */
export function strength(cards, short = false) {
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
  const run = straight(one, short);
  if (flush && run && straight(flush, short)) return hand(8, straight(flush, short));
  if (four) { const q = keep(four, 1); return hand(7, q, keep(one & ~q, 1)); }
  const trips = keep(three, 1);
  if (trips && two & ~trips) return hand(short ? 5 : 6, trips, keep(two & ~trips, 1));
  if (flush) return hand(short ? 6 : 5, keep(flush, 5));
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

/** Which game is meant: its name, true for short deck, or nothing, and then the number of cards tells. */
const nameOf = (game, n) => (game === true ? "short" : game || { 3: "pineapple", 4: "omaha" }[n] || "holdem");

/** Share of the pot these two cards win on average against `rivals` random hands. */
export function chance(mine, board, rivals, rng, game, { boards = null, open = [] } = {}) {
  game = nameOf(game, mine.length);
  if (boardsIn(game) > 1) return chanceBoards(mine, boards ?? Array.from({ length: boardsIn(game) }, (_, i) => (i ? [] : board)), rivals, rng, game, open);
  if (KINDS[game].up || KINDS[game].blind) return chanceMore(mine, board, rivals, rng, game, open);
  if (game !== "holdem" && game !== "short") return chanceMore(mine, board, rivals, rng, game);
  const short = game === "short";
  const known = [...mine, ...board].map(toInt);
  const deck = Array.from({ length: 52 }, (_, i) => i).filter((c) => !known.includes(c) && !(short && c < 16));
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
    const me = strength(seven, short);
    let ties = 1;
    for (let k = missing; k < draw && ties; k += 2) {
      seven[0] = deck[k]; seven[1] = deck[k + 1];
      const other = strength(seven, short);
      if (other > me) ties = 0; else if (other === me) ties++;
    }
    if (ties) won += 1 / ties;
  }
  return won / rounds;
}

/** The best of exactly two own cards with three of the board. */
function pairsBest(own, board, flush) {
  let best = 0;
  for (let a = 0; a < own.length - 1; a++) for (let b = a + 1; b < own.length; b++)
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 4; j++) for (let k = j + 1; k < 5; k++) best = Math.max(best, strength([own[a], own[b], board[i], board[j], board[k]], flush));
  return best;
}
/** Hi-Lo: the low hand, higher for a better one, or 0. */
function lowBest(own, board) {
  let best = 0;
  const mine = own.map((c) => lowBit(c >> 2)), all = board.map((c) => lowBit(c >> 2));
  for (let a = 0; a < mine.length - 1; a++) for (let b = a + 1; b < mine.length; b++) if (mine[a] && mine[b] && mine[a] !== mine[b])
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 4; j++) for (let k = j + 1; k < 5; k++) if (all[i] && all[j] && all[k]) {
      const m = mine[a] | mine[b] | all[i] | all[j] | all[k]; let n = 0; for (let x = m; x; x &= x - 1) n++;
      if (n === 5 && 256 - m > best) best = 256 - m;
    }
  return best;
}
const masks = (cards) => { const s = [0, 0, 0, 0]; for (const c of cards) s[c & 3] |= 1 << (c >> 2); return s; };
/** How good a finished hand is by the rules of a game. Bigger is better. */
export function value(game, own, board) {
  const kind = KINDS[game] ?? KINDS.holdem;
  if (own.length === 3 && kind.use[1] === 2 && (kind.wild || kind.low === "only")) return Math.max(...[[0, 1], [0, 2], [1, 2]].map(([a, b]) => value(game, [own[a], own[b]], board)));
  if (kind.wild) return scoreWild(...masks([...own, ...board]));
  if (kind.low === "only") return scoreLow(...masks([...own, ...board]));
  if (kind.use[0] === 2) return pairsBest(own, board, !!kind.flush);
  if (own.length === 3 && kind.use[1] === 2) return Math.max(strength([own[0], own[1], ...board]), strength([own[0], own[2], ...board]), strength([own[1], own[2], ...board]));
  return strength([...own, ...board], !!kind.flush);
}
/** open: the cards of rivals that lie face up, a list for each of them who shows any. mine: null for a card of your own you may not see. */
function chanceMore(mine, board, rivals, rng, game, open = []) {
  const kind = KINDS[game], n = mine.length, own = mine.filter(Boolean).map(toInt), hidden = n - own.length, shared = board.map(toInt), up = open.map((l) => l.map(toInt)), seen = up.flat(), next = quick(rng()), missing = 5 - shared.length, draw = missing + rivals * n + hidden;
  const deck = Array.from({ length: 52 }, (_, i) => i).filter((c) => !own.includes(c) && !shared.includes(c) && !seen.includes(c) && (c >> 2) + 2 >= (kind.from ?? 2));
  const rounds = Math.max(12, Math.floor(({ 4: 160, 5: 110, 6: 80 }[n] ?? 600) / (rivals + 1)));
  const part = (me, others) => { const top = Math.max(...others); return me > top ? 1 : me < top ? 0 : 1 / (1 + others.filter((x) => x === me).length); };
  let won = 0;
  for (let r = 0; r < rounds; r++) {
    for (let i = 0; i < draw; i++) { const j = i + Math.floor(next() * (deck.length - i)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    const all = [...shared, ...deck.slice(0, missing)], hands = [], self = hidden ? [...own, ...deck.slice(draw - hidden, draw)] : own;
    for (let k = missing, i = 0; i < rivals; k += n, i++) hands.push([...(up[i] ?? []), ...deck.slice(k, k + n - (up[i]?.length ?? 0))]);
    const high = part(value(game, self, all), hands.map((h) => value(game, h, all)));
    if (kind.low !== "half") { won += high; continue; }
    const low = lowBest(own, all), lows = hands.map((h) => lowBest(h, all));
    won += low || lows.some(Boolean) ? (high + (low ? part(low, lows) : 0)) / 2 : high;
  }
  return won / rounds;
}

/** A finished hand as one number that can be added up over boards: its kind, and a little for how high it is. */
const level = (s) => s / 2 ** 26;
/** The best way to lay out these cards, judged quickly: what each board then comes to. */
function laid(own, boards) {
  const n = own.length, grid = boards.map((b) => { const g = []; for (let i = 0; i < n - 1; i++) for (let j = i + 1; j < n; j++) g[i * 8 + j] = strength([own[i], own[j], ...b]); return g; });
  let best = null, top = -1;
  for (const o of layouts(n)) { let sum = 0; for (let k = 0; k < boards.length; k++) sum += Math.min(5, level(grid[k][o[2 * k] * 8 + o[2 * k + 1]])); if (sum > top) { top = sum; best = o; } }
  return boards.map((_, k) => grid[k][best[2 * k] * 8 + best[2 * k + 1]]);
}
/** Share of the pot with several boards. */
function chanceBoards(mine, boards, rivals, rng, game, open = []) {
  const kind = KINDS[game], n = mine.length, own = mine.map(toInt), shared = boards.map((b) => b.map(toInt)), up = open.map((l) => l.map(toInt)), known = new Set([...own, ...shared.flat(), ...up.flat()]), next = quick(rng());
  const deck = Array.from({ length: 52 }, (_, i) => i).filter((c) => !known.has(c) && (c >> 2) + 2 >= (kind.from ?? 2)), need = shared.map((b) => 5 - b.length), missing = need.reduce((a, b) => a + b, 0), draw = missing + rivals * n;
  const rounds = Math.max(16, Math.floor((kind.set ? (n > 4 ? 90 : 260) : n > 2 ? 90 : 500) / (rivals + 1)));
  let won = 0;
  for (let r = 0; r < rounds; r++) {
    for (let i = 0; i < draw; i++) { const j = i + Math.floor(next() * (deck.length - i)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    let at = 0;
    const all = shared.map((b, k) => [...b, ...deck.slice(at, at += need[k])]), of = (h) => (kind.set ? laid(h, all) : all.map((b) => value(game, h, b)));
    const me = of(own), others = Array.from({ length: rivals }, (_, i) => of([...(up[i] ?? []), ...deck.slice(missing + i * n, missing + i * n + n - (up[i]?.length ?? 0))]));
    const part = all.map((_, k) => { const top = Math.max(...others.map((o) => o[k])); return me[k] > top ? 1 : me[k] < top ? 0 : 1 / (1 + others.filter((o) => o[k] === me[k]).length); });
    const alone = part.filter((x) => x === 1).length, even = part.reduce((a, b) => a + b, 0) / part.length;
    if (kind.win !== "majority") won += even;
    else if (alone > 1) won++;
    else if (!others.some((o, i) => all.filter((_, k) => o[k] > me[k] && others.every((x, j) => j === i || x[k] < o[k])).length > 1)) won += even;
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
const ALL_POINTS = [], SHORT_POINTS = [];
for (let a = 0; a < 52; a++) for (let b = 0; b < a; b++) { ALL_POINTS.push(points(a, b)); if (b > 15) SHORT_POINTS.push(points(a, b)); }

/** What a hand is worth before the flop: its best pairs of cards, and what the game itself asks for. */
function worth(game, c) {
  const kind = KINDS[game], all = [], ranks = c.map((x) => (x >> 2) + 2).sort((a, b) => b - a);
  if (kind.low === "only") { const [hi, lo] = ranks.slice(-2); return -(hi * 2 + lo) - (hi === lo ? 14 : 0); } // the two lowest
  if (kind.wild) { const wild = ranks.filter((r) => r === 2).length; if (wild) return wild > 1 ? 60 : 24 + ranks[0] / 2; }
  for (let a = 0; a < c.length - 1; a++) for (let b = a + 1; b < c.length; b++) all.push(points(c[a], c[b]));
  all.sort((x, y) => y - x);
  if (c.length < 3) return all[0];
  if (c.length === 3) return all[0] + 0.3 * all[1]; // the best two, and a little for what else they can become
  const small = [...new Set(ranks.map((r) => (r === 14 ? 1 : r)))].sort((a, b) => a - b);
  return all[0] + all[1] + all[2] + (kind.low ? (small[0] === 1 && small[1] === 2 ? 10 : small[0] === 1 && small[1] === 3 ? 7 : small[1] < 5 ? 5 : 0) + (small[2] < 6 ? 3 : 0) : 0);
}
const SOME = new Map([["holdem", ALL_POINTS], ["short", SHORT_POINTS]]);
/** The worth of 1,500 hands of a game, to compare with. */
function some(game) {
  if (!SOME.has(game)) {
    const kind = KINDS[game], next = quick(0.37), list = [], from = ((kind.from ?? 2) - 2) * 4;
    while (list.length < 1500) { const c = Array.from({ length: kind.cards }, () => from + Math.floor(next() * (52 - from))); if (new Set(c).size === c.length) list.push(worth(game, c)); }
    SOME.set(game, list);
  }
  return SOME.get(game);
}

/** 0.005 for a pair of aces, 1 for the worst hand: the share of all hands at least this good. */
export function place(cards, game) {
  game = nameOf(game, cards.length);
  const p = worth(game, cards.map(toInt)), all = some(game);
  return Math.max(1, all.filter((x) => x >= p).length) / all.length;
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
  const big = view.settings.bigBlind, game = view.settings.game;
  const after = rivals.filter((p) => p.state === "in").map((p) => (p.spot - me.spot + 8) % 8);
  const bigSeat = view.players.find((p) => p.id === view.blinds?.big);
  const toBig = bigSeat ? (bigSeat.spot - me.spot + 8) % 8 : 0;
  return {
    me, can, rivals, price, pot, big, game,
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

/** What the bot believes about the people still in, as numbers that are 1 for a player like any other. */
function lean(t, view, mind) {
  const all = t.rivals.map((p) => mind.reads(p.id)), bettor = t.rivals.filter((p) => p.bet === t.bet).sort((a, b) => b.total - a.total)[0];
  const b = bettor && mind.reads(bettor.id), sore = bettor ? mind.grudge(bettor.id) : 0;
  const next = t.rivals.length === 1 && t.rivals[0].last == null && t.rivals[0].state === "in" ? all[0].bet : 0;
  return {
    trap: clamp((next - 0.55) * 2.6, 0, 0.92), // one rival, still to act, who bets nearly every time
    yields: all.reduce((n, r) => n * r.gave / 0.42, 1), // how readily everybody left gives up when bet at
    calls: Math.max(...all.map((r) => (1 - r.gave) / 0.58)), // somebody who pays off
    shy: all.reduce((n, r) => n + (0.42 - r.played), 0) / all.length, // fold before the flop
    // How far a bet by this player can be believed: bets often, or was seen with nothing, and it means less.
    wild: b ? clamp((b.bet / 0.4) ** 0.7 * (b.air / 0.25) ** 0.25, 0.45, 2.1) : 1,
    raises: b ? clamp((b.raised / 0.17) ** 0.7, 0.5, 2.2) : 1,
    sore,
  };
}

function beforeFlop(t, who, roll, k) {
  const { me, can, big, price, pot, rivals, behind } = t;
  const rank = place(me.cards, t.game) * (0.92 + roll() * 0.16) / who.loose;
  const duel = rivals.length === 1;
  const luck = roll();
  const stretch = roll();
  if (t.bet <= big) {
    const open = (duel ? 0.68 : [0.2, 0.5, 0.42, 0.29, 0.23, 0.19, 0.16, 0.14][behind]) * clamp(1 + 1.3 * k.shy, 0.75, 1.45); // people who fold leave their blinds
    const callers = rivals.filter((p) => p.bet >= big).length;
    if (rank < open / (1 + callers * 0.25) && luck > who.sly / 2) return ["raise", size(t, 0.7 + stretch * 0.5)];
    if (rank < open * (price < big || callers ? 1.6 : 1.1)) return ["call"];
    return ["fold"];
  }
  // Facing a raise: the dearer it is, the fewer hands go on; a cheap price brings more in.
  const odds = price / (pot + price);
  const last = behind === 0 || me.bet >= big; // has chips in already, or nobody left to worry about
  const [wide, most] = duel ? [1.7, 0.6] : last ? [1, 0.45] : [0.5, 0.25];
  const go = Math.min(most * Math.min(1.35, k.raises), wide / (price / big) ** 0.62 * k.raises) * clamp((0.33 / odds) ** 1.5, 1, 5) * (1 + 0.3 * k.sore) * who.sticky;
  if (rank < go * 0.28 ? luck > who.sly : rank > go && rank < go * 1.3 && price < 6 * big && luck < 0.12 * who.bluff) return ["raise", size(t, 0.8 + stretch * 0.4)];
  return [rank < go ? "call" : "fold"];
}

function afterFlop(t, view, who, roll, k) {
  const { me, can, price, pot, rivals } = t;
  const river = view.board.length === 5;
  const wins = chance(me.cards, view.board, rivals.length, roll, t.game, { boards: view.boards > 1 ? [view.board, view.board2, view.board3].slice(0, view.boards) : null, open: KINDS[t.game]?.up || KINDS[t.game]?.blind ? rivals.map((p) => (p.cards ?? []).filter(Boolean)) : rivals.map(() => []) /* only cards that lie face up for everybody */ });
  const good = wins ** (1 / rivals.length) + (roll() - 0.5) * 0.08; // as if against one player
  const luck = roll();
  const share = [0.35, 0.5, 0.66, 0.75, 1][Math.floor(roll() * 5)];
  const crowd = [1, 0.4, 0.12][rivals.length - 1] ?? 0.04; // bluffs need few people to fool
  if (!price) {
    if (good > 0.9 && luck < who.sly) return ["check"];
    if (k.trap && luck < k.trap) return ["check"]; // they will bet by themselves
    // Somebody who pays off is bet at with less. Somebody who gives up is bluffed, and somebody who never does is not.
    if (good > clamp(0.66 - 0.16 * (k.calls - 1), 0.56, 0.74)) return [luck < who.bold + (river ? 0.1 : 0) ? "raise" : "check", size(t, share)];
    return [good < (river ? 0.3 : 0.5) * (k.yields > 1.3 ? 1.4 : 1) && luck < 0.33 * who.bluff * crowd * clamp(k.yields ** 2.2, 0.05, 3) ? "raise" : "check", size(t, share)];
  }
  // Facing a bet: between "is the price right" and "often enough that bluffing us does not pay".
  const odds = price / (pot + price);
  const need = (0.3 * odds + 0.7 * (price / pot) + 0.04) / (who.sticky * (1 + 0.12 * k.sore) * k.wild ** 1.1);
  const again = me.bet > 0; // already bet here and got raised
  const strong = clamp((again ? 0.94 : 0.86) - (k.wild > 1 ? (k.yields < 1 ? 0.2 : -0.08) : 0.2) * (k.wild - 1), 0.68, 0.96); // raise a wild player with less if they pay, but let one who gives up go on bluffing
  if (good > strong && good > need) return [luck < who.sly ? "call" : "raise", size(t, share)];
  if (!again && good < need && luck < 0.07 * who.bluff * crowd * clamp(k.yields ** 1.6, 0.05, 2.5)) return ["raise", size(t, share)];
  return [good > need && wins > odds * clamp(1.15 - 0.15 * k.wild, 0.9, 1.1) ? "call" : "fold"];
}

/** What the bot does now: {move, to?}, always allowed by view.can. mem is what it remembers, if anything. */
export function botMove(view, id, rng, mem = null) {
  const me = view.players.find((p) => p.id === id);
  if (!view.can || !me) return { move: "fold" };
  const t = read(view, id);
  const blind = KINDS[t.game]?.blind;
  if (!(blind ? me.cards : me.cards?.[0]) || !t.rivals.length) return legal(t.can, "check");
  const mind = mindOf(mem, id, me.name || id), k = lean(t, view, mind);
  const [wish, to] = view.board.length || blind /* what the others hold is all there is to go by */ ? afterFlop(t, view, mind.who, rng, k) : beforeFlop(t, mind.who, rng, k);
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

/** Dealer's choice: some like the wild games, some keep to what they know. */
export function botChoice(id, name, rng, players = 2) {
  const { loose } = personality(name || id), list = loose > 1.05 ? ["omaha", "pineapple", "short", "holdem", "omaha"] : ["holdem", "short", "holdem", "omaha", "pineapple"];
  const from = rng() < 0.45 * loose ? moreOf.filter((g) => fits(g, players)) : list;
  return from[Math.min(from.length - 1, Math.floor(rng() * from.length))];
}
