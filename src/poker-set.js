// Games with several boards where no card is used twice: how a hand of six (or four) cards can be laid out in pairs, one
// pair a board, and the layout the house takes for somebody who runs out of time or has left. Bots use it as well.
//
// An order is a list of card numbers, [a, b, c, d, e, f]: a and b play the first board, c and d the second, e and f the third.
import { strength } from "./poker-bots.js";

const toInt = (id) => "23456789TJQKA".indexOf(id.startsWith("10") ? "T" : id[0]) * 4 + "CDHS".indexOf(id.at(-1));
const cache = new Map();
/** Every way to give each board two of n cards. Which of a pair comes first makes no difference. */
export function layouts(n) {
  if (cache.has(n)) return cache.get(n);
  const all = [], go = (left, got) => {
    if (!left.length) return all.push(got);
    for (let a = 0; a < left.length - 1; a++) for (let b = a + 1; b < left.length; b++) go(left.filter((_, i) => i !== a && i !== b), [...got, left[a], left[b]]);
  };
  go(Array.from({ length: n }, (_, i) => i), []);
  cache.set(n, all);
  return all;
}
export const isOrder = (order, n) => Array.isArray(order) && order.length === n && new Set(order).size === n && order.every((k) => Number.isInteger(k) && k >= 0 && k < n);

/** How likely a player with these chances on each board is to come out ahead: two boards of three, or as many as possible. */
const worth = (p, majority) => (majority ? p[0] * p[1] + p[0] * p[2] + p[1] * p[2] - 2 * p[0] * p[1] * p[2] : p.reduce((a, b) => a + b, 0) / p.length);

/** The house way: against every pair somebody else could hold on each finished board, the layout that does best. */
export function houseWay(cards, boards, majority) {
  const own = cards.map(toInt), shared = boards.map((b) => b.map(toInt)), gone = new Set([...own, ...shared.flat()]), rest = Array.from({ length: 52 }, (_, i) => i).filter((c) => !gone.has(c)), share = new Map();
  shared.forEach((board, k) => {
    const others = [];
    for (let a = 0; a < rest.length - 1; a++) for (let b = a + 1; b < rest.length; b++) others.push(strength([rest[a], rest[b], ...board]));
    for (let a = 0; a < own.length - 1; a++) for (let b = a + 1; b < own.length; b++) { const s = strength([own[a], own[b], ...board]); let n = 0; for (const o of others) n += o < s ? 1 : o === s ? 0.5 : 0; share.set(k * 100 + a * 10 + b, n / others.length); }
  });
  let best = null, top = -1;
  for (const o of layouts(own.length)) { const v = worth(shared.map((_, k) => share.get(k * 100 + o[2 * k] * 10 + o[2 * k + 1])), majority && shared.length === 3); if (v > top) { top = v; best = o; } }
  return [...best];
}
