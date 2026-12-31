// How often each open hand wins, once everybody is all in. Every board that can still come is counted, so nothing is guessed.
//   odds([["AS","AH"],["KD","KC"]], ["2S","7D","9C"]) -> [{win, tie}, ...] as shares of 1
// Only the open hands and the board are taken out of the deck, so everybody at the table is told the same.
//
//   odds(hands, board, { omaha, board2 })
//   omaha   four cards in each hand, of which exactly two count, with exactly three of the board. Known by itself from four
//           cards. Also before the flop every board is counted, no sample is taken: about a million, from a table.
//   short   a deck without 2 to 5, where a flush beats a full house.  Three cards in each hand: two of them count at most.
//   board2  the second board when it is run twice, with the cards both boards share at its beginning. Then win is the
//           average of the chance to win the first board alone and the chance to win the second one alone, tie the average
//           of the two chances to share. So win is also the part of the pot a player can expect to win outright: 0.5 for
//           somebody who has won one of two finished boards. It is not the chance to win both. The known cards of each board
//           cannot come on the other. The boards take their missing cards from one deck, but each alone is still any set of
//           cards left in it, equally likely, so the two can be counted one at a time and the average is exact.
//   game    the other games, by their name in games.js. Where counting every board would take too long, 120,000 boards are
//           drawn evenly instead, the same ones on every screen: that is right to about a third of a percent.
import { KINDS } from "./games.js";
const RANKS = "23456789TJQKA", SUITS = "SHDC";
const code = (id) => { const r = RANKS.indexOf(id.slice(0, -1) === "10" ? "T" : id.slice(0, -1)), s = SUITS.indexOf(id.at(-1)); if (r < 0 || s < 0) throw new RangeError("not a card: " + id); return s * 13 + r; };

// For every set of ranks (13 bits): how many, the highest ones alone, and the top of its best straight.
const COUNT = new Uint8Array(8192), RUN_SHORT = new Uint8Array(8192), TOP = [0, 1, 2, 3, 4, 5].map(() => new Uint16Array(8192)), RUN = new Uint8Array(8192);
for (let m = 1; m < 8192; m++) {
  COUNT[m] = COUNT[m >> 1] + (m & 1);
  for (let k = 1, left = m, got = 0; k <= 5; k++) { if (left) { const b = 1 << (31 - Math.clz32(left)); got |= b; left ^= b; } TOP[k][m] = got; }
  const low = (m << 1) | (m >> 12); // the ace is also a one
  for (let t = 9; t >= 0; t--) if (((low >> t) & 31) === 31) { RUN[m] = t + 1; break; }
  const under = low | (m >> 12 ? 16 : 0); // short deck: the ace also stands below the 6
  for (let t = 9; t >= 0; t--) if (((under >> t) & 31) === 31) { RUN_SHORT[m] = t + 1; break; }
}
/** Seven cards as four sets of ranks, one a suit. A bigger number is a better hand, an equal one a tie. */
function score(a, b, c, d) {
  const all = a | b | c | d, f = COUNT[a] > 4 ? a : COUNT[b] > 4 ? b : COUNT[c] > 4 ? c : COUNT[d] > 4 ? d : 0;
  if (f && RUN[f]) return 8 * 67108864 + RUN[f];
  const ab = a & b, cd = c & d, two = ab | cd | ((a | b) & (c | d)), three = (ab & (c | d)) | (cd & (a | b)), four = ab & cd;
  if (four) { const q = TOP[1][four]; return 7 * 67108864 + q * 8192 + TOP[1][all ^ q]; } // eight cards can hold two fours
  if (three) { const t = TOP[1][three], p = TOP[1][two & ~t]; if (p) return 6 * 67108864 + t * 8192 + p; }
  if (f) return 5 * 67108864 + TOP[5][f];
  if (RUN[all]) return 4 * 67108864 + RUN[all];
  if (three) return 3 * 67108864 + three * 8192 + TOP[2][all ^ three];
  if (COUNT[two] > 1) { const p = TOP[2][two]; return 2 * 67108864 + p * 8192 + TOP[1][all & ~p]; }
  if (two) return 67108864 + two * 8192 + TOP[3][all ^ two];
  return TOP[5][all];
}

/** The same for short deck, where a flush beats a full house. */
function scoreShort(a, b, c, d) {
  const all = a | b | c | d, f = COUNT[a] > 4 ? a : COUNT[b] > 4 ? b : COUNT[c] > 4 ? c : COUNT[d] > 4 ? d : 0;
  if (f && RUN_SHORT[f]) return 8 * 67108864 + RUN_SHORT[f];
  const ab = a & b, cd = c & d, two = ab | cd | ((a | b) & (c | d)), three = (ab & (c | d)) | (cd & (a | b)), four = ab & cd;
  if (four) return 7 * 67108864 + four * 8192 + TOP[1][all ^ four];
  if (three) { const t = TOP[1][three], p = TOP[1][two & ~t]; if (p) return 5 * 67108864 + t * 8192 + p; }
  if (f) return 6 * 67108864 + TOP[5][f];
  if (RUN_SHORT[all]) return 4 * 67108864 + RUN_SHORT[all];
  if (three) return 3 * 67108864 + three * 8192 + TOP[2][all ^ three];
  if (COUNT[two] > 1) { const p = TOP[2][two]; return 2 * 67108864 + p * 8192 + TOP[1][all & ~p]; }
  if (two) return 67108864 + two * 8192 + TOP[3][all ^ two];
  return TOP[5][all];
}

/** The best straight with k gaps filled, as RUN counts it. */
const RUN_WITH = [RUN, ...[1, 2, 3, 4].map((k) => { const list = new Uint8Array(8192); for (let m = 0; m < 8192; m++) { const low = (m << 1) | (m >> 12); for (let t = 9; t >= 0; t--) if (COUNT[(low >> t) & 31] + k >= 5) { list[m] = t + 1; break; } } return list; })];
/** Deuces wild: every 2 is any card. Five of a kind beats everything. */
export function scoreWild(a, b, c, d) {
  const k = (a & 1) + (b & 1) + (c & 1) + (d & 1);
  if (!k) return score(a, b, c, d);
  a &= 8190; b &= 8190; c &= 8190; d &= 8190;
  const all = a | b | c | d, ab = a & b, cd = c & d, two = ab | cd | ((a | b) & (c | d)), three = (ab & (c | d)) | (cd & (a | b)), of = [0, all, two, three, ab & cd];
  if (of[5 - k]) return 9 * 67108864 + TOP[1][of[5 - k]] * 8192;
  let run = 0, flush = 0;
  for (const s of [a, b, c, d]) if (COUNT[s] + k > 4) {
    run = Math.max(run, RUN_WITH[k][s]);
    let m = TOP[5 - k][s]; for (let bit = 4096; COUNT[m] < 5; bit >>= 1) m |= bit;
    flush = Math.max(flush, m);
  }
  if (run) return 8 * 67108864 + run;
  if (of[4 - k]) { const q = TOP[1][of[4 - k]]; return 7 * 67108864 + q * 8192 + TOP[1][all ^ q]; }
  if (COUNT[two] > 1) { const t = TOP[1][two]; return 6 * 67108864 + t * 8192 + TOP[1][two ^ t]; }
  if (flush) return 5 * 67108864 + flush;
  if (RUN_WITH[k][all]) return 4 * 67108864 + RUN_WITH[k][all];
  if (of[3 - k]) { const t = TOP[1][of[3 - k]]; return 3 * 67108864 + t * 8192 + TOP[2][all ^ t]; }
  const p = TOP[1][all]; return 67108864 + p * 8192 + TOP[3][all ^ p];
}
/** Lowball: the lowest five of these cards, as a number that is higher for a lower hand. An ace is always high. */
export function scoreLow(a, b, c, d) {
  const all = a | b | c | d;
  if (COUNT[all] > 4 && COUNT[a] < 5 && COUNT[b] < 5 && COUNT[c] < 5 && COUNT[d] < 5) { // mostly the five lowest ranks will do
    let low = all; while (COUNT[low] > 5) low ^= 1 << (31 - Math.clz32(low));
    if (RUN[low] < 2) return 2 ** 30 - low;
  }
  const cards = []; [a, b, c, d].forEach((m, s) => { for (; m; m &= m - 1) cards.push([s, m & -m]); });
  let best = Infinity; const n = cards.length, five = [0, 0, 0, 0];
  const go = (from, need) => {
    if (!need) {
      let v = score(five[0], five[1], five[2], five[3]);
      if (v === 4 * 67108864 + 1) v = 4111; else if (v === 8 * 67108864 + 1) v = 5 * 67108864 + 4111; // Ace to 5 is no straight
      if (v < best) best = v;
      return;
    }
    for (let i = from; i <= n - need; i++) { const [s, bit] = cards[i]; five[s] |= bit; go(i + 1, need - 1); five[s] ^= bit; }
  };
  go(0, 5);
  return 2 ** 30 - best;
}
/** Hi-Lo: a rank as one bit, Ace 1 up to 8, and 0 for what is too high. Five different bits are a low hand, a smaller number the better one. */
export const lowBit = (r) => (r === 12 ? 1 : r < 7 ? 2 << r : 0);

/** Ranks and suits of a hand's cards and of a board's, for Omaha: the best of 6 pairs with 10 threes. */
const FIVES = [null, null]; let FIVE = null; // for every two ranks with every three ranks: the score without a flush. 91 x 455
const TWO = new Uint8Array(169), THREE = new Uint16Array(2197);
function table(value) {
  const twos = [], threes = [];
  for (let a = 0; a < 13; a++) for (let b = a; b < 13; b++) { TWO[a * 13 + b] = TWO[b * 13 + a] = twos.length; twos.push([a, b]); }
  for (let a = 0; a < 13; a++) for (let b = a; b < 13; b++) for (let c = b; c < 13; c++) { for (const [x, y, z] of [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]]) THREE[x * 169 + y * 13 + z] = threes.length; threes.push([a, b, c]); }
  FIVE = new Int32Array(91 * 455);
  twos.forEach((p, i) => threes.forEach((t, j) => {
    const suits = [0, 0, 0, 0], five = [...p, ...t];
    if (five.every((r) => r === five[0])) return; // there are only four of a rank
    five.forEach((r, k) => { let s = k === 4 ? 1 : 0; while (suits[s] >> r & 1) s = (s + 1) % 4; suits[s] |= 1 << r; }); // never five of a suit
    FIVE[i * 455 + j] = value(...suits);
  }));
  return FIVE;
}
function omahaCount(own, base, deck, win, tie, { flush = false, low = null } = {}, each = every) {
  FIVE = FIVES[+flush] ??= table(flush ? scoreShort : score);
  const half = low === "half", H = own[0].length, P = H * (H - 1) / 2, lows = new Int32Array(own.length * P), shared = new Int32Array(10), under = new Int32Array(own.length), suitedAt = (flush ? 6 : 5) * 67108864, runs = flush ? RUN_SHORT : RUN;
  const n = own.length, pairs = new Int32Array(n * P), suited = [], got = new Int32Array(n), b = [...base, 0, 0, 0, 0, 0].slice(0, 5), r = new Int32Array(5), at = new Int32Array(10), held = new Int32Array(4);
  own.forEach((h, i) => {
    let k = i * P;
    const flush = [[], [], [], []];
    for (let x = 0; x < H - 1; x++) for (let y = x + 1; y < H; y++) { const lx = lowBit(h[x] % 13), ly = lowBit(h[y] % 13); lows[k] = lx && ly && lx !== ly ? lx | ly : 0; pairs[k++] = TWO[h[x] % 13 * 13 + h[y] % 13] * 455; if ((h[x] / 13 | 0) === (h[y] / 13 | 0)) flush[h[x] / 13 | 0].push(1 << h[x] % 13 | 1 << h[y] % 13); }
    suited.push(flush);
  });
  let boards = 0;
  const count = () => {
    held.fill(0);
    for (let i = 0; i < 5; i++) { r[i] = b[i] % 13; held[b[i] / 13 | 0] |= 1 << r[i]; }
    for (let i = 0, k = 0; i < 3; i++) for (let j = i + 1; j < 4; j++) for (let l = j + 1; l < 5; l++) { if (half) { const x = lowBit(r[i]), y = lowBit(r[j]), z = lowBit(r[l]); shared[k] = x && y && z && x !== y && y !== z && x !== z ? x | y | z : 0; } at[k++] = THREE[r[i] * 169 + r[j] * 13 + r[l]]; }
    let suit = -1, best = -1, many = 0;
    for (let s = 0; s < 4; s++) if (COUNT[held[s]] > 2) suit = s;
    for (let i = 0; i < n; i++) {
      let top = 0;
      for (let p = i * P, end = p + P; p < end; p++) for (let k = 0, from = pairs[p]; k < 10; k++) { const v = FIVE[from + at[k]]; if (v > top) top = v; }
      if (suit >= 0) for (const two of suited[i][suit]) {
        const m = held[suit];
        for (let x = m; x; x &= x - 1) for (let y = x & x - 1; y; y &= y - 1) for (let z = y & y - 1; z; z &= z - 1) { const f = two | x & -x | y & -y | z & -z, v = runs[f] ? 8 * 67108864 + runs[f] : suitedAt + TOP[5][f]; if (v > top) top = v; }
      }
      if (half) { let m = 999; for (let p = i * P, end = p + P; p < end; p++) if (lows[p]) for (let k = 0; k < 10; k++) { const v = lows[p] | shared[k]; if (shared[k] && COUNT[v] === 5 && v < m) m = v; } under[i] = m; }
      got[i] = top;
      if (top > best) { best = top; many = 1; } else if (top === best) many++;
    }
    const least = half ? Math.min(...under) : 999, part = least < 999 ? 0.5 : 1; // no low hand: the best hand takes it all
    for (let i = 0; i < n; i++) if (got[i] === best) (many === 1 ? win : tie)[i] += part;
    if (part < 1) { let share = 0; for (let i = 0; i < n; i++) if (under[i] === least) share++; for (let i = 0; i < n; i++) if (under[i] === least) (share === 1 ? win : tie)[i] += 0.5; }
    boards++;
  };
  each(deck, 5 - base.length, (more) => { for (let i = 0; i < more.length; i++) b[base.length + i] = more[i]; count(); });
  return boards;
}
/** Every set of `need` cards of the deck, once. */
function every(deck, need, tell) {
  const got = new Array(need), go = (from, place) => { if (place === need) return tell(got); for (let k = from; k <= deck.length - (need - place); k++) { got[place] = deck[k]; go(k + 1, place + 1); } };
  go(0, 0);
}
/** An even draw of so many sets, started from the cards themselves, so every page draws the same ones. */
const drawn = (times, start) => (deck, need, tell) => {
  const all = [...deck], got = new Array(need); let a = start | 0;
  const next = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (let r = 0; r < times; r++) { for (let i = 0; i < need; i++) { const j = i + Math.floor(next() * (all.length - i)), c = all[j]; all[j] = all[i]; all[i] = got[i] = c; } tell(got); }
};
function holdemCount(own, base, deck, win, tie, { flush = false, use = [0, 2], wild = false, low = null } = {}, each = every) {
  // Two cards are played as they are; of three, every two are tried.
  const n = own.length, ways = own[0].length === 3 && use[1] === 2 ? 3 : 1, value = wild ? scoreWild : low ? scoreLow : flush ? scoreShort : score, mask = new Int32Array(n * ways * 4), got = new Float64Array(n);
  own.forEach((h, i) => { for (let w = 0; w < ways; w++) h.forEach((c, k) => { if (ways === 1 || k !== w) mask[(i * ways + w) * 4 + (c / 13 | 0)] |= 1 << c % 13; }); });
  const suits = new Int32Array(4); for (const c of base) suits[c / 13 | 0] |= 1 << c % 13;
  let boards = 0;
  const count = () => {
    let best = -1, many = 0;
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let k = i * ways * 4, end = k + ways * 4; k < end; k += 4) { const v = value(mask[k] | suits[0], mask[k + 1] | suits[1], mask[k + 2] | suits[2], mask[k + 3] | suits[3]); if (v > s) s = v; }
      got[i] = s;
      if (s > best) { best = s; many = 1; } else if (s === best) many++;
    }
    for (let i = 0; i < n; i++) if (got[i] === best) (many === 1 ? win : tie)[i]++;
    boards++;
  };
  if (each !== every) { each(deck, 5 - base.length, (more) => { for (const c of more) suits[c / 13 | 0] |= 1 << c % 13; count(); for (const c of more) suits[c / 13 | 0] ^= 1 << c % 13; }); return boards; }
  const go = (from, need) => {
    if (!need) return count();
    for (let k = from; k <= deck.length - need; k++) { const c = deck[k], s = c / 13 | 0, b = 1 << c % 13; suits[s] |= b; go(k + 1, need - 1); suits[s] ^= b; }
  };
  go(0, 5 - base.length);
  return boards;
}

export function odds(hands, board = [], { omaha = hands[0]?.length === 4, board2 = null, short = false, game = short ? "short" : omaha ? "omaha" : hands[0]?.length === 3 ? "pineapple" : "holdem" } = {}) {
  const kind = KINDS[game] ?? KINDS.holdem, pairs = kind.use[0] === 2;
  const own = hands.map((h) => h.map(code)), all = own.flat(), boards = (board2 ? [board, board2] : [board]).map((b) => b.map(code)), known = new Set(boards.flat());
  if (new Set(all).size !== all.length || all.some((c) => known.has(c)) || boards.some((b) => new Set(b).size !== b.length)) throw new RangeError("the same card twice");
  if (own.some((h) => h.length !== own[0].length || h.length !== kind.cards)) throw new RangeError(`every hand needs ${kind.cards} cards`);
  const used = new Set([...all, ...known]), deck = []; for (let c = 0; c < 52; c++) if (!used.has(c) && c % 13 + 2 >= (kind.from ?? 2)) deck.push(c);
  const each = boards.map((base) => {
    const win = new Float64Array(own.length), tie = new Float64Array(own.length), need = 5 - base.length;
    let sets = 1; for (let i = 0; i < need; i++) sets = sets * (deck.length - i) / (i + 1);
    const work = sets * own.length * (pairs ? 5 * kind.cards * (kind.cards - 1) * (kind.low ? 1.5 : 1) : kind.wild || kind.low ? 20 : 1), some = kind.more && work > 5e7;
    const n = (pairs ? omahaCount : holdemCount)(own, base, deck, win, tie, kind, some ? drawn(120000, [...all, ...base].reduce((x, c) => Math.imul(x, 53) + c + 1 | 0, 7)) : every);
    const sure = (x) => (some ? Math.min(0.9999, Math.max(0.0001, x)) : x); // a draw never proves that something cannot happen
    return hands.map((_, i) => ({ win: sure(win[i] / n), tie: tie[i] / n }));
  });
  return each.length < 2 ? each[0] : each[0].map((a, i) => ({ win: (a.win + each[1][i].win) / 2, tie: (a.tie + each[1][i].tie) / 2 }));
}

/** A share as people read it. Never 0% or 100% while it is not certain. */
export const percent = (x) => (x <= 0 ? "0%" : x >= 1 ? "100%" : x < 0.01 ? "<1%" : x > 0.99 ? ">99%" : Math.round(x * 100) + "%");
