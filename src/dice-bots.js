// Liar's Dice bots. A bot is given the view its own seat is sent and nothing else: its own dice, how many dice the
// others hold, and the bids everybody heard. Pure: the same view and the same rng give the same move.
import { chance, least, matches } from "../public/dice/rules.js";

/** Its habits, worked out from the id so they stay the same all evening. */
function habits(id) {
  let h = 2166136261;
  for (const c of String(id)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  const part = (n) => ((h >>> n) & 255) / 255;
  return { bluff: 0.06 + part(0) * 0.14, doubt: 0.92 + part(8) * 0.22 };
}

/** How likely a bid is, from this seat. People mostly bid what they hold, so a face somebody bid is a little likelier under their cup. */
function belief(view, id, bid) {
  const ones = view.settings.ones, me = view.players.find((p) => p.id === id);
  const own = me.hand.filter((d) => matches(d, bid.face, ones)).length, others = view.total - me.hand.length;
  const said = new Set(view.bids.filter((b) => b.id !== id && b.face === bid.face).map((b) => b.id)).size;
  const hint = Math.min(0.9, said * 0.55); // as if that many more of them were known, for certain or not at all
  const need = bid.count - own;
  return { true: chance(need, others, bid.face, ones) * (1 - hint) + chance(need - 1, others, bid.face, ones) * hint, own };
}

export function botMove(view, id, rng) {
  const { can, total, settings } = view, last = view.bids.at(-1) ?? null, me = view.players.find((p) => p.id === id), how = habits(id);
  const others = total - me.hand.length, list = [];
  if (can.bid) for (let face = 1; face <= 6; face++) {
    const p = settings.ones && face !== 1 ? 1 / 3 : 1 / 6, low = least(last, face);
    // The first bid may start higher than one die: about what the table should hold.
    const usual = Math.max(low, Math.floor(total * p * (0.55 + rng() * 0.35)));
    for (const count of new Set(last ? [low, low + 1] : [low, usual, usual + 1])) {
      if (count > total) continue;
      const bid = { count, face }, sure = belief(view, id, bid);
      const plain = chance(count - Math.round(me.hand.length * p), others, face, settings.ones); // how it looks to somebody who has not seen these dice
      const doubted = Math.min(1, Math.max(0.04, 1.05 - plain));
      const show = sure.own === 0 ? (rng() < how.bluff ? 0.02 : -0.12) : sure.own * 0.012; // a bid on a face it does not hold is a bluff
      const room = last ? 0 : 0.05 * Math.min(1, count / Math.max(1, total * p)); // opening with one die gives everybody an easy raise
      list.push({ move: "bid", count, face, worth: 1 - doubted * (1 - sure.true) + show + room + (rng() - 0.5) * 0.05 });
    }
  }
  list.sort((a, b) => b.worth - a.worth);
  const best = list[0];
  if (last) {
    const good = belief(view, id, last).true, liar = (1 - good) * how.doubt + (rng() - 0.5) * 0.06;
    if (can.exact) {
      const need = last.count - me.hand.filter((d) => matches(d, last.face, settings.ones)).length;
      const just = need < 0 ? 0 : chance(need, others, last.face, settings.ones) - chance(need + 1, others, last.face, settings.ones);
      if (just > 0.36 && just * 1.35 > Math.max(liar, (best?.worth ?? 0) - 0.35)) return { move: "exact" };
    }
    if (!best || liar > best.worth) return { move: "liar" };
  }
  return { move: "bid", count: best.count, face: best.face };
}

/** How long it thinks: longer when the bid is a close call. */
export function botDelay(view, id, rng) {
  const last = view.bids.at(-1);
  const close = last ? 1 - Math.abs(belief(view, id, last).true - 0.5) * 2 : 0.3;
  return 1700 + close * 1500 + rng() * 1100;
}
