// The move that wins the most chips on average against the dealer's open card, worked out from the odds of every card
// that can come. Each rank counts as equally likely, as in a full shoe. It knows only what lies open on the table.
const CARDS = [[1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, 1], [7, 1], [8, 1], [9, 1], [10, 4]]; // points, how many of 13
const add = (sum, ace, v) => [sum + v, ace || v === 1];
const best = (sum, ace) => (ace && sum <= 11 ? sum + 10 : sum);

/** How the dealer ends with this open card: the chance of each total from 17 to 21, and of going over. A blackjack has been ruled out before anybody plays. */
const ends = new Map();
function dealer(up) {
  if (ends.has(up)) return ends.get(up);
  const out = { 17: 0, 18: 0, 19: 0, 20: 0, 21: 0, over: 0 };
  const draw = (sum, ace, p, second) => {
    const t = best(sum, ace);
    if (t >= 17) { out[t > 21 ? "over" : t] += p; return; }
    const ruled = second ? (up === 1 ? 10 : up === 10 ? 1 : 0) : 0, ways = 13 - (ruled ? CARDS[ruled - 1][1] : 0);
    for (const [v, n] of CARDS) if (v !== ruled) draw(...add(sum, ace, v), p * n / ways, false);
  };
  draw(up, up === 1, 1, true);
  ends.set(up, out);
  return out;
}
const stand = (sum, ace, up) => {
  const t = best(sum, ace), d = dealer(up);
  if (t > 21) return -1;
  let v = d.over;
  for (let x = 17; x <= 21; x++) v += d[x] * Math.sign(t - x);
  return v;
};
const next = (sum, ace, f) => CARDS.reduce((m, [v, n]) => m + n / 13 * f(...add(sum, ace, v)), 0);
const memo = new Map();
/** What a hand is worth when it is played on well with hit and stand. */
function play(sum, ace, up) {
  if (sum > 21) return -1;
  const key = sum * 100 + up * 2 + (ace ? 1 : 0);
  if (!memo.has(key)) memo.set(key, best(sum, ace) === 21 ? stand(sum, ace, up) : Math.max(stand(sum, ace, up), hit(sum, ace, up)));
  return memo.get(key);
}
const hit = (sum, ace, up) => next(sum, ace, (s, a) => play(s, a, up));
const double = (sum, ace, up) => 2 * next(sum, ace, (s, a) => stand(s, a, up));
/** Two hands from a pair: aces get one card each, the others play on and may double. */
const split = (v, up) => 2 * next(v, v === 1, (s, a) => (v === 1 ? stand(s, a, up) : Math.max(play(s, a, up), double(s, a, up))));

const points = (card) => { const r = card.slice(0, -2); return r === "A" ? 1 : Math.min(10, Number(r) || 10); };
/** What each possible move is worth, in bets. */
export function worth(cards, open, can) {
  const list = cards.map(points), sum = list.reduce((a, b) => a + b, 0), ace = list.includes(1), up = points(open);
  return { stand: stand(sum, ace, up), hit: hit(sum, ace, up), ...(can.double && { double: double(sum, ace, up) }), ...(can.split && { split: split(list[0], up) }) };
}
export const bestMove = (cards, open, can) => Object.entries(worth(cards, open, can)).reduce((a, b) => (b[1] > a[1] ? b : a))[0];
