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
  if (four) return 7 * 67108864 + four * 8192 + TOP[1][all ^ four];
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

/** Ranks and suits of a hand's cards and of a board's, for Omaha: the best of 6 pairs with 10 threes. */
let FIVE = null; // for every two ranks with every three ranks: the score without a flush. 91 x 455
const TWO = new Uint8Array(169), THREE = new Uint16Array(2197);
function table() {
  const twos = [], threes = [];
  for (let a = 0; a < 13; a++) for (let b = a; b < 13; b++) { TWO[a * 13 + b] = TWO[b * 13 + a] = twos.length; twos.push([a, b]); }
  for (let a = 0; a < 13; a++) for (let b = a; b < 13; b++) for (let c = b; c < 13; c++) { for (const [x, y, z] of [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]]) THREE[x * 169 + y * 13 + z] = threes.length; threes.push([a, b, c]); }
  FIVE = new Int32Array(91 * 455);
  twos.forEach((p, i) => threes.forEach((t, j) => {
    const suits = [0, 0, 0, 0], five = [...p, ...t];
    if (five.every((r) => r === five[0])) return; // there are only four of a rank
    five.forEach((r, k) => { let s = k === 4 ? 1 : 0; while (suits[s] >> r & 1) s = (s + 1) % 4; suits[s] |= 1 << r; }); // never five of a suit
    FIVE[i * 455 + j] = score(...suits);
  }));
}
function omahaCount(own, base, deck, win, tie) {
  if (!FIVE) table();
  const n = own.length, pairs = new Int32Array(n * 6), suited = [], got = new Int32Array(n), b = [...base, 0, 0, 0, 0, 0].slice(0, 5), r = new Int32Array(5), at = new Int32Array(10), held = new Int32Array(4);
  own.forEach((h, i) => {
    let k = i * 6;
    const flush = [[], [], [], []];
    for (let x = 0; x < 3; x++) for (let y = x + 1; y < 4; y++) { pairs[k++] = TWO[h[x] % 13 * 13 + h[y] % 13] * 455; if ((h[x] / 13 | 0) === (h[y] / 13 | 0)) flush[h[x] / 13 | 0].push(1 << h[x] % 13 | 1 << h[y] % 13); }
    suited.push(flush);
  });
  let boards = 0;
  const count = () => {
    held.fill(0);
    for (let i = 0; i < 5; i++) { r[i] = b[i] % 13; held[b[i] / 13 | 0] |= 1 << r[i]; }
    for (let i = 0, k = 0; i < 3; i++) for (let j = i + 1; j < 4; j++) for (let l = j + 1; l < 5; l++) at[k++] = THREE[r[i] * 169 + r[j] * 13 + r[l]];
    let suit = -1, best = -1, many = 0;
    for (let s = 0; s < 4; s++) if (COUNT[held[s]] > 2) suit = s;
    for (let i = 0; i < n; i++) {
      let top = 0;
      for (let p = i * 6, end = p + 6; p < end; p++) for (let k = 0, from = pairs[p]; k < 10; k++) { const v = FIVE[from + at[k]]; if (v > top) top = v; }
      if (suit >= 0) for (const two of suited[i][suit]) {
        const m = held[suit];
        for (let x = m; x; x &= x - 1) for (let y = x & x - 1; y; y &= y - 1) for (let z = y & y - 1; z; z &= z - 1) { const f = two | x & -x | y & -y | z & -z, v = RUN[f] ? 8 * 67108864 + RUN[f] : 5 * 67108864 + TOP[5][f]; if (v > top) top = v; }
      }
      got[i] = top;
      if (top > best) { best = top; many = 1; } else if (top === best) many++;
    }
    for (let i = 0; i < n; i++) if (got[i] === best) (many === 1 ? win : tie)[i]++;
    boards++;
  };
  const go = (from, place) => { if (place === 5) return count(); for (let k = from; k <= deck.length - (5 - place); k++) { b[place] = deck[k]; go(k + 1, place + 1); } };
  go(0, base.length);
  return boards;
}
function holdemCount(own, base, deck, win, tie, short) {
  // Two cards are played as they are; of three, every two are tried.
  const n = own.length, ways = own[0].length === 3 ? 3 : 1, value = short ? scoreShort : score, mask = new Int32Array(n * ways * 4), got = new Float64Array(n);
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
  const go = (from, need) => {
    if (!need) return count();
    for (let k = from; k <= deck.length - need; k++) { const c = deck[k], s = c / 13 | 0, b = 1 << c % 13; suits[s] |= b; go(k + 1, need - 1); suits[s] ^= b; }
  };
  go(0, 5 - base.length);
  return boards;
}

export function odds(hands, board = [], { omaha = hands[0]?.length === 4, board2 = null, short = false } = {}) {
  const own = hands.map((h) => h.map(code)), all = own.flat(), boards = (board2 ? [board, board2] : [board]).map((b) => b.map(code)), known = new Set(boards.flat());
  if (new Set(all).size !== all.length || all.some((c) => known.has(c)) || boards.some((b) => new Set(b).size !== b.length)) throw new RangeError("the same card twice");
  if (own.some((h) => h.length !== own[0].length || (omaha ? h.length !== 4 : h.length !== 2 && h.length !== 3))) throw new RangeError(`every hand needs ${omaha ? "four" : "two or three"} cards`);
  const used = new Set([...all, ...known]), deck = []; for (let c = 0; c < 52; c++) if (!used.has(c) && !(short && c % 13 < 4)) deck.push(c);
  const each = boards.map((base) => {
    const win = new Float64Array(own.length), tie = new Float64Array(own.length), n = (omaha ? omahaCount : holdemCount)(own, base, deck, win, tie, short);
    return hands.map((_, i) => ({ win: win[i] / n, tie: tie[i] / n }));
  });
  return each.length < 2 ? each[0] : each[0].map((a, i) => ({ win: (a.win + each[1][i].win) / 2, tie: (a.tie + each[1][i].tie) / 2 }));
}

/** A share as people read it. Never 0% or 100% while it is not certain. */
export const percent = (x) => (x <= 0 ? "0%" : x >= 1 ? "100%" : x < 0.01 ? "<1%" : x > 0.99 ? ">99%" : Math.round(x * 100) + "%");
