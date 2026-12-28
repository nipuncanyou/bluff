// The complete count: every one of the 2,598,960 five-card hands, by both rankings.
//   node test/poker-hands-all.mjs          five cards (seconds)
//   node test/poker-hands-all.mjs seven    also all 133,784,560 seven-card hands (minutes)
import { rank } from "../src/poker-hands.js";
import { DECK, FIVE, KINDS, SEVEN, compare, five, kindOf, nameOf } from "./poker-hands-simple.mjs";

let wrong = 0;
const fail = (text) => { if (wrong++ < 10) console.log("WRONG " + text); };
const table = (seen, exact) => { for (let k = 8; k >= 0; k--) { console.log(`${KINDS[k].padEnd(16)} ${String(seen[k]).padStart(11)}  exact ${exact[k]}`); if (seen[k] !== exact[k]) fail(KINDS[k]); } };

const seen = new Array(9).fill(0), classes = new Map();
let n = 0;
const d = DECK;
for (let a = 0; a < 48; a++) for (let b = a + 1; b < 49; b++) for (let c = b + 1; c < 50; c++) for (let e = c + 1; e < 51; e++) for (let f = e + 1; f < 52; f++) {
  const cards = [d[a], d[b], d[c], d[e], d[f]];
  const r = rank(cards), v = five(cards), key = v.join();
  n++;
  seen[kindOf(r.score)]++;
  if (kindOf(r.score) !== v[0] || r.name !== nameOf(v)) fail(cards + " " + r.name);
  if (new Set(r.best).size !== 5 || !cards.every((x) => r.best.includes(x))) fail(cards + " shows " + r.best);
  const known = classes.get(key);
  if (!known) classes.set(key, { score: r.score, v }); else if (known.score !== r.score) fail(cards + " scored differently from an equal hand");
}
console.log(`${n} five-card hands`);
table(seen, FIVE);
// The two rankings must put all the different hand values in one and the same strict order.
const order = [...classes.values()].sort((x, y) => compare(x.v, y.v));
for (let i = 1; i < order.length; i++) if (!(order[i].score > order[i - 1].score)) fail(`order at ${order[i].v}`);
console.log(`${order.length} different values (exact 7462), same order in both rankings`);
if (order.length !== 7462 || n !== 2_598_960) fail("count");

if (process.argv[2] === "seven") {
  const all = new Array(9).fill(0);
  let m = 0;
  for (let a = 0; a < 46; a++) for (let b = a + 1; b < 47; b++) for (let c = b + 1; c < 48; c++) for (let e = c + 1; e < 49; e++) for (let f = e + 1; f < 50; f++) for (let g = f + 1; g < 51; g++) for (let h = g + 1; h < 52; h++) {
    all[kindOf(rank([d[a], d[b], d[c], d[e], d[f], d[g], d[h]]).score)]++;
    m++;
  }
  console.log(`${m} seven-card hands`);
  table(all, SEVEN);
}
console.log(wrong ? `${wrong} WRONG` : "all right");
process.exit(wrong ? 1 : 0);
