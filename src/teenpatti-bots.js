// The bots. They are given exactly what a person in their chair is sent (viewFor), so a bot that has not looked does not
// know its own cards either, and nobody's hidden cards can reach it.
import { strength } from "./teenpatti-hands.js";

const isLive = (p) => p.state === "in" || p.state === "allin";
const self = (view, id) => view.players.find((p) => p.id === id);

/** How likely this seen hand is the best of those left, going only by its own cards and by who has looked and stayed. */
function chance(view, me) {
  const s = strength(me.cards, view.settings.variation, view.joker);
  let win = 1;
  for (const p of view.players) if (p.id !== me.id && isLive(p)) {
    // Somebody who has looked and still pays has thrown away their worst hands.
    const thrown = p.seen ? Math.min(0.55, 0.3 + 0.05 * Math.log2(Math.max(1, view.stake / view.settings.boot))) : 0;
    win *= Math.max(0.02, (s - thrown) / (1 - thrown));
  }
  return { s, win };
}

/** Looks before its turn, or not: blind play is cheap, so bots stay blind for a while. */
export function botLooks(view, id, rng) {
  const me = self(view, id);
  if (!me || me.seen || me.state !== "in" || !["play", "side"].includes(view.phase)) return false;
  const steps = view.stake / view.settings.boot, paid = me.total / view.settings.boot;
  return rng() < Math.min(0.9, 0.16 + 0.12 * Math.log2(Math.max(1, steps)) + 0.05 * paid + (me.chips < view.stake * 6 ? 0.3 : 0));
}

/** One move for the bot whose turn it is: {move, amount}. */
export function botMove(view, id, rng) {
  const me = self(view, id), can = view.can;
  if (!me || !can) return { move: "pack" };
  if (can.answer) { // a side show costs nothing more, but the loser is out
    const { s } = chance(view, me);
    return { move: rng() < (s > 0.8 ? 0.9 : s > 0.55 ? 0.6 : 0.35) ? "accept" : "decline" };
  }
  const paid = me.total / view.settings.boot;
  if (!me.seen) { // no idea what it holds, and plays like it
    if (can.show && rng() < Math.min(0.5, paid * 0.03)) return { move: "show", amount: can.show };
    if (can.double && rng() < 0.16) return { move: "double", amount: can.double };
    if (can.bet && !can.allIn) return { move: "bet", amount: can.bet };
    return rng() < 0.6 ? (can.show ? { move: "show", amount: can.show } : { move: "bet", amount: can.bet }) : { move: "pack" };
  }
  const { s, win } = chance(view, me), cost = can.show ?? can.bet, price = cost / (view.pot + cost), nerve = 0.75 + rng() * 0.5;
  if (win * nerve < price * 0.9 || (s < 0.35 && rng() < 0.7)) return rng() < 0.05 && can.double ? { move: "double", amount: can.double } : { move: "pack" };
  if (can.show && (rng() < Math.min(0.85, 0.12 + paid * 0.012) || (s < 0.75 && rng() < 0.45) || !can.bet)) return { move: "show", amount: can.show };
  if (can.side && s > 0.45 && s < 0.93 && rng() < 0.4) return { move: "side", amount: can.side.cost };
  if (can.double && win > 0.55 && rng() < 0.2 + win * 0.35) return { move: "double", amount: can.double };
  if (can.bet) return { move: "bet", amount: can.bet };
  return { move: "show", amount: can.show };
}

/** Thinking time in milliseconds. Never says anything about the hand: only the size of the decision counts. */
export function botDelay(view, id, rng) {
  const me = self(view, id), big = view.stake / view.settings.boot;
  return 1900 + rng() * 1300 + (me?.seen ? 500 : 0) + Math.min(1200, big * 60);
}
