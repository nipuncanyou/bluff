// How often each open hand wins, once everybody is all in. Every board that can still come is counted, so nothing is guessed.
//   odds([["AS","AH"],["KD","KC"]], ["2S","7D","9C"]) -> [{win, tie}, ...] as shares of 1
// Only the open hands and the board are taken out of the deck, so everybody at the table is told the same.
const RANKS = "23456789TJQKA", SUITS = "SHDC";
const code = (id) => { const r = RANKS.indexOf(id.slice(0, -1) === "10" ? "T" : id.slice(0, -1)), s = SUITS.indexOf(id.at(-1)); if (r < 0 || s < 0) throw new RangeError("not a card: " + id); return s * 13 + r; };

// For every set of ranks (13 bits): how many, the highest ones alone, and the top of its best straight.
const COUNT = new Uint8Array(8192), TOP = [0, 1, 2, 3, 4, 5].map(() => new Uint16Array(8192)), RUN = new Uint8Array(8192);
for (let m = 1; m < 8192; m++) {
  COUNT[m] = COUNT[m >> 1] + (m & 1);
  for (let k = 1, left = m, got = 0; k <= 5; k++) { if (left) { const b = 1 << (31 - Math.clz32(left)); got |= b; left ^= b; } TOP[k][m] = got; }
  const low = (m << 1) | (m >> 12); // the ace is also a one
  for (let t = 9; t >= 0; t--) if (((low >> t) & 31) === 31) { RUN[m] = t + 1; break; }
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

export function odds(hands, board = []) {
  const n = hands.length, own = hands.map((h) => h.map(code)), base = board.map(code), used = new Set([...own.flat(), ...base]);
  if (used.size !== n * 2 + base.length) throw new RangeError("the same card twice");
  const deck = []; for (let c = 0; c < 52; c++) if (!used.has(c)) deck.push(c);
  const mask = new Int32Array(n * 4), win = new Float64Array(n), tie = new Float64Array(n), got = new Float64Array(n);
  own.forEach((h, i) => { for (const c of h) mask[i * 4 + (c / 13 | 0)] |= 1 << c % 13; });
  const suits = new Int32Array(4); for (const c of base) suits[c / 13 | 0] |= 1 << c % 13;
  let boards = 0;
  const count = () => {
    let best = -1, many = 0;
    for (let i = 0; i < n; i++) {
      const s = got[i] = score(mask[i * 4] | suits[0], mask[i * 4 + 1] | suits[1], mask[i * 4 + 2] | suits[2], mask[i * 4 + 3] | suits[3]);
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
  return hands.map((_, i) => ({ win: win[i] / boards, tie: tie[i] / boards }));
}

/** A share as people read it. Never 0% or 100% while it is not certain. */
export const percent = (x) => (x <= 0 ? "0%" : x >= 1 ? "100%" : x < 0.01 ? "<1%" : x > 0.99 ? ">99%" : Math.round(x * 100) + "%");
