// Measures the house edge of the real rules engine under the table's own "plain good play"
// (the bots' strategy), with flat bets. Also checks that no seat does better than another and
// that nothing a player is sent ever holds a card that is still hidden.
//   node test/fair-edge.mjs [rounds with one seat] [rounds with six seats]
import { randomInt } from "node:crypto";
import { act, addPlayer, botMove, createTable, placeBet, planBets, tick, viewFor } from "../src/blackjack.js";

const rng = () => randomInt(2 ** 47) / 2 ** 47; // the same source the table uses
const BET = 100;

function run(seats, rounds, { leakCheck = 0 } = {}) {
  const g = createTable({ rng });
  const ids = Array.from({ length: seats }, (_, i) => "p" + i);
  ids.forEach((id, i) => addPlayer(g, id, i));
  const here = new Set(ids);
  const seat = ids.map(() => ({ net: 0, sq: 0, staked: 0 }));
  const kinds = { blackjack: 0, win: 0, push: 0, lose: 0, bust: 0 };
  let now = 0, tableNet = 0, tableSq = 0, hands = 0, leaks = 0, looked = 0;
  for (let r = 0; r < rounds; r++) {
    for (const p of g.players) { p.chips = 1e9; placeBet(g, p.id, BET); }
    planBets(g, { now, here });
    while (g.phase !== "pay") {
      if (g.phase === "play") {
        const id = g.turn.id;
        act(g, id, botMove(viewFor(g, id), id), { now });
      } else { now = g.deadline; tick(g, { now, rng }); }
      if (r < leakCheck && ["deal", "play", "wait"].includes(g.phase)) {
        // Every card id is unique, so a hidden card showing up anywhere in the text is a leak.
        const text = JSON.stringify(viewFor(g, ids[0]));
        looked++;
        if (text.includes(`"${g.dealer[1]}"`)) leaks++;
        for (let i = g.shoe.length - 1; i > g.shoe.length - 30 && i >= 0; i--) if (text.includes(`"${g.shoe[i]}"`)) leaks++;
      }
    }
    let round = 0;
    g.players.forEach((p, i) => {
      let net = 0;
      for (const h of p.hands) { net += h.paid - h.bet; seat[i].staked += h.bet; kinds[h.result]++; hands++; if ((h.paid * 2) % 20) throw new Error("a payout is not a multiple of 10"); }
      seat[i].net += net; seat[i].sq += net * net; round += net;
    });
    tableNet += round; tableSq += round * round;
    now = g.deadline; tick(g, { now, rng });
  }
  return { seats, rounds, seat, kinds, hands, tableNet, tableSq, leaks, looked };
}

const pct = (x) => (100 * x).toFixed(3) + "%";
function report(o) {
  console.log(`\n${o.seats} seat(s), ${o.rounds.toLocaleString("en")} rounds, flat bet ${BET}`);
  o.seat.forEach((s, i) => {
    const mean = s.net / o.rounds, sd = Math.sqrt(s.sq / o.rounds - mean * mean), se = sd / Math.sqrt(o.rounds);
    console.log(`  seat ${i}: house edge ${pct(-mean / BET)} of the first bet, 95% margin +-${pct(1.96 * se / BET)}; per chip put down ${pct(-s.net / s.staked)}; one-hand swing ${(sd / BET).toFixed(3)} bets`);
  });
  const mean = o.tableNet / o.rounds, sd = Math.sqrt(o.tableSq / o.rounds - mean * mean);
  console.log(`  bank per round: ${(-mean).toFixed(2)} chips on average, swing (one sd) ${sd.toFixed(0)} chips`);
  console.log(`  results per hand: ${Object.entries(o.kinds).map(([k, n]) => `${k} ${pct(n / o.hands)}`).join(", ")}`);
  if (o.looked) console.log(`  hidden cards found in what a player is sent: ${o.leaks} in ${o.looked.toLocaleString("en")} looks`);
}

const one = Number(process.argv[2] ?? 8_000_000), six = Number(process.argv[3] ?? 1_500_000);
let t = Date.now();
report(run(1, one, { leakCheck: 20_000 }));
console.log(`  (${((Date.now() - t) / 1000).toFixed(0)} s)`);
t = Date.now();
if (six) { report(run(6, six, { leakCheck: 5_000 })); console.log(`  (${((Date.now() - t) / 1000).toFixed(0)} s)`); }
