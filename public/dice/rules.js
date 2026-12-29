// The rules of Liar's Dice that the table and the page must agree on: what counts, which bids are higher,
// how long each part of a reveal takes. Pure, no browser and no server in here, so both sides import it.
//
// Ones: when they are wild, a 1 counts as every face. Ones can also be bid like any other face, the lowest
// one, and then only real ones count. So one raising rule covers every bid.

/** Does this die count for a bid on this face? */
export const matches = (die, face, ones) => die === face || (ones === true && die === 1);

/** Is this bid higher than the one before it? More dice of any face, or as many of a higher face. */
export const higher = (bid, prev) => !prev || bid.count > prev.count || (bid.count === prev.count && bid.face > prev.face);

/** The fewest dice of this face that beat the bid before it. */
export const least = (prev, face) => (!prev ? 1 : face > prev.face ? prev.count : prev.count + 1);

/** A bid that may be made: whole numbers, a real face, no more dice than there are on the table, and higher. */
export const legal = (bid, prev, total) => Number.isInteger(bid?.count) && Number.isInteger(bid?.face) && bid.face >= 1 && bid.face <= 6
  && bid.count >= 1 && bid.count <= total && higher(bid, prev);

export const canRaise = (prev, total) => !prev || prev.count < total || prev.face < 6;

const NUMBERS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
const spell = (n) => NUMBERS[n] ?? (n % 10 ? `${spell(n - (n % 10))}-${NUMBERS[n % 10]}` : ["", "", "", "thirty", "forty"][n / 10] ?? String(n));
/** "four 5s", "one 6", "twelve" is written 12. */
export const bidText = ({ count, face }) => `${spell(count)} ${face}${count === 1 ? "" : "s"}`;

/** The chance that at least `need` of `dice` unseen dice count for this face. */
export function chance(need, dice, face, ones) {
  if (need <= 0) return 1;
  if (need > dice) return 0;
  const p = ones && face !== 1 ? 1 / 3 : 1 / 6;
  let one = (1 - p) ** dice, below = 0; // exactly k of them, k going up
  for (let k = 0; k < need; k++) { below += one; one *= ((dice - k) / (k + 1)) * (p / (1 - p)); }
  return Math.min(1, Math.max(0, 1 - below));
}

/** A sensible bid to start from: among the lowest bids allowed, the one your own dice make likeliest. */
export function suggest(hand, prev, total, ones) {
  const others = total - hand.length;
  const mine = (face) => hand.filter((d) => matches(d, face, ones)).length;
  let best = null;
  for (let face = 1; face <= 6; face++) {
    const held = mine(face), p = ones && face !== 1 ? 1 / 3 : 1 / 6;
    const count = prev ? least(prev, face) : Math.max(1, held + Math.floor(others * p * 0.5));
    if (count > total) continue;
    const odds = chance(count - held, others, face, ones) + (prev ? 0 : held);
    if (!best || odds > best.odds + 1e-9) best = { count, face, odds };
  }
  return best && { count: best.count, face: best.face };
}

/** How long everything takes, in milliseconds. The page moves the cups and dice by the same numbers. */
export const TIMES = {
  roll: 3700, // cups over the dice, shaken, slammed, and the look under your own
  slam: 1950, // of that: when the cups hit the table
  call: 1900, // "Liar" is said and stands there
  lift: 1300, // all cups lift
  settle: 500, // a look at the open dice before the first is counted
  verdict: 1200, // after the last die that counts
  hold: 4000, // the result can be read, and the lost die goes
};

/** When each matching die is counted, in ms after the call, and when the result is said. */
export function schedule(found, bid) {
  const gap = Math.min(850, Math.max(400, 8000 / Math.max(1, found)));
  let t = TIMES.call + TIMES.lift + TIMES.settle;
  const counted = [];
  for (let k = 1; k <= found; k++) {
    if (k > 1) t += gap;
    if (k === bid) t += 550; // the die that decides it takes longest
    counted.push(Math.round(t));
  }
  const verdict = Math.round(t + TIMES.verdict + (found < bid ? 500 : 0));
  return { counted, verdict, end: verdict + TIMES.hold };
}
