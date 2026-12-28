// A second hand ranking, deliberately simple and slow, used only to check src/poker-hands.js.
// It writes every hand as a list, kind first, and compares lists. Nothing is shared.
const ORDER = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
export const DECK = ["S", "H", "D", "C"].flatMap((s) => ORDER.map((r) => r + s));
export const KINDS = ["high card", "pair", "two pair", "three of a kind", "straight", "flush", "full house", "four of a kind", "straight flush"];
// The well-known exact counts: all five-card hands, and all seven-card hands by their best five.
export const FIVE = [1_302_540, 1_098_240, 123_552, 54_912, 10_200, 5_108, 3_744, 624, 40];
export const SEVEN = [23_294_460, 58_627_800, 31_433_400, 6_461_620, 6_180_020, 4_047_644, 3_473_184, 224_848, 41_584];
export const kindOf = (score) => Math.floor(score / 2 ** 20);

/** Exactly five cards as [kind, rank, rank, ...], 0 for a two up to 12 for an ace. */
export function five(cards) {
  const nums = cards.map((c) => ORDER.indexOf(c.slice(0, -1)));
  const groups = [...new Set(nums)].map((n) => [nums.filter((x) => x === n).length, n]).sort((x, y) => y[0] - x[0] || y[1] - x[1]);
  const shape = groups.map((g) => g[0]).join("");
  const ranks = groups.map((g) => g[1]);
  const flush = cards.every((c) => c.slice(-1) === cards[0].slice(-1));
  const wheel = ranks.join() === "12,3,2,1,0";
  const straight = shape === "11111" && (wheel || ranks[0] - ranks[4] === 4);
  const top = wheel ? 3 : ranks[0];
  if (straight) return [flush ? 8 : 4, top];
  if (flush) return [5, ...ranks];
  return [{ 11111: 0, 2111: 1, 221: 2, 311: 3, 32: 6, 41: 7 }[shape], ...ranks];
}
export function compare(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  return 0;
}
function* fives(cards, from = 0, got = []) {
  if (got.length === 5) { yield got; return; }
  for (let i = from; i < cards.length; i++) yield* fives(cards, i + 1, [...got, cards[i]]);
}
/** The best of every five cards that can be picked. */
export function bestOf(cards) {
  let best = null;
  for (const pick of fives(cards)) { const v = five(pick); if (!best || compare(v, best) > 0) best = v; }
  return best;
}
const WORD = { A: "Ace", K: "King", Q: "Queen", J: "Jack" };
export function nameOf([kind, a, b]) {
  const w = (n) => WORD[ORDER[n]] ?? ORDER[n];
  return [
    `${w(a)} high`, `Pair of ${w(a)}s`, `Two pair, ${w(a)}s and ${w(b)}s`, `Three of a kind, ${w(a)}s`, `Straight, ${w(a)} high`,
    `Flush, ${w(a)} high`, `Full house, ${w(a)}s full of ${w(b)}s`, `Four of a kind, ${w(a)}s`, a === 12 ? "Royal flush" : `Straight flush, ${w(a)} high`,
  ][kind];
}
