// Plays the poker bots against simple opponents and prints how much they win, with margins.
//   node test/poker-bots-league.mjs [hands per match, default 6000] [part of a match name, or "styles"]
// The table here is a small stand-in so the bots can be measured quickly; the real one is src/poker.js.
import { pathToFileURL } from "node:url";
import { botMove, strength } from "../src/poker-bots.js";

export const CARDS = [..."CDHS"].flatMap((s) => [2, 3, 4, 5, 6, 7, 8, 9, 10, "J", "Q", "K", "A"].map((r) => r + s));
const toInt = (id) => CARDS.findIndex((c) => c === id) % 13 * 4 + "CDHS".indexOf(id.at(-1));

/** Repeatable random numbers, so every run can be checked again. */
export function seeded(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/**
 * One hand. players: [{id, name, chips, move(view, id, rng)}] in seat order, the first has the button.
 * Returns what each won or lost. `watch(view, id, move)` sees every decision.
 */
export function playHand(players, rng, { big = 10, watch = () => {} } = {}) {
  const deck = [...CARDS];
  for (let i = 0; i < deck.length; i++) { const j = i + Math.floor(rng() * (deck.length - i)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  const n = players.length;
  const seats = players.map((p, spot) => ({ id: p.id, name: p.name, spot, chips: p.chips, bet: 0, total: 0, state: "in", cards: [deck.pop(), deck.pop()], acted: -1 }));
  const board = [];
  const put = (s, amount) => { const a = Math.min(amount, s.chips); s.chips -= a; s.bet += a; s.total += a; if (!s.chips) s.state = "allin"; };
  const small = seats[n === 2 ? 0 : 1], bb = seats[n === 2 ? 1 : 2];
  put(small, big / 2); put(bb, big);
  let level = big, lastRaise = big, full = 0; // full: how many full raises there have been
  const live = () => seats.filter((s) => s.state !== "folded");

  const choices = (s) => {
    const owed = Math.min(level - s.bet, s.chips), most = s.bet + s.chips;
    const canRaise = most > level && s.acted < full;
    return { check: owed === 0, call: owed > 0, callAmount: owed, min: canRaise ? Math.min(level + lastRaise, most) : 0, max: canRaise ? most : 0, canRaise };
  };
  const viewOf = (s) => ({
    hand: 1, phase: "bet", street: ["preflop", "", "", "flop", "turn", "river"][board.length], settings: { smallBlind: big / 2, bigBlind: big },
    button: seats[0].id, blinds: { small: small.id, big: bb.id }, board: [...board], toCall: Math.max(0, level - s.bet),
    pots: board.length ? [{ amount: seats.reduce((a, p) => a + p.total - p.bet, 0), ids: live().map((p) => p.id) }] : [],
    players: seats.map((p) => ({ id: p.id, name: p.name, spot: p.spot, chips: p.chips, bet: p.bet, total: p.total, state: p.state, cards: p === s ? [...p.cards] : p.state === "folded" ? null : [null, null] })),
    can: choices(s),
  });

  function street(first) {
    for (let i = first, idle = 0; idle < n; i++, idle++) {
      const s = seats[i % n];
      if (live().length === 1) return;
      const others = seats.some((p) => p !== s && p.state === "in");
      if (s.state !== "in" || (s.bet >= level && (s.acted >= 0 || !others))) continue;
      const view = viewOf(s), can = view.can;
      const pick = players[s.spot].move(view, s.id, rng);
      watch(view, s.id, pick);
      if (pick.move === "raise") {
        if (!can.canRaise || pick.to < can.min || pick.to > can.max || pick.to % 5) throw new Error(`Illegal raise ${JSON.stringify({ pick, can })}`);
        put(s, pick.to - s.bet);
        if (s.bet - level >= lastRaise) { lastRaise = s.bet - level; full++; }
        level = Math.max(level, s.bet);
        idle = -1;
      } else if (pick.move === "call" && can.call) put(s, can.callAmount);
      else if (pick.move === "fold") s.state = "folded";
      else if (pick.move !== "check" || !can.check) throw new Error(`Illegal move ${JSON.stringify({ pick, can })}`);
      s.acted = full;
    }
  }

  street(n === 2 ? 0 : 3 % n);
  for (const count of [3, 1, 1]) {
    if (live().length === 1) break;
    for (let i = 0; i < count; i++) board.push(deck.pop());
    for (const s of seats) { s.bet = 0; s.acted = -1; }
    level = 0; lastRaise = big; full = 0;
    street(1);
  }

  // Pay every level of money to the best live hand in it.
  const won = seats.map((s) => -s.total);
  const score = seats.map((s) => (s.state === "folded" ? -1 : live().length === 1 ? 0 : strength([...s.cards, ...board].map(toInt))));
  const left = seats.map((s) => s.total);
  while (left.some((x) => x > 0)) {
    const step = Math.min(...left.filter((x) => x > 0));
    const inIt = left.flatMap((x, i) => (x > 0 ? [i] : []));
    const able = inIt.filter((i) => score[i] >= 0);
    const best = Math.max(...able.map((i) => score[i]));
    const winners = able.length ? able.filter((i) => score[i] === best) : inIt;
    for (const i of inIt) left[i] -= step;
    for (const i of winners) won[i] += (step * inIt.length) / winners.length;
  }
  return won;
}

// ---- Opponents ----
const orCall = (v) => ({ move: v.can.check ? "check" : v.can.call ? "call" : "fold" });
const raiseTo = (v, to) => (v.can.canRaise ? { move: "raise", to: Math.min(v.can.max, Math.max(v.can.min, Math.round(to / 5) * 5)) } : orCall(v));
const potOf = (v) => v.pots.reduce((a, p) => a + p.amount, 0) + v.players.reduce((a, p) => a + p.bet, 0);
const orFold = (v) => ({ move: v.can.check ? "check" : "fold" });
const mine = (v, id) => v.players.find((p) => p.id === id);
const highOf = (v, id) => mine(v, id).cards.map((c) => toInt(c) >> 2);

export const RIVALS = {
  "always raises, smallest": (v) => raiseTo(v, v.can.min),
  "always raises, pot": (v, id) => raiseTo(v, mine(v, id).bet + v.toCall * 2 + potOf(v)),
  "all-in every hand": (v) => raiseTo(v, Infinity),
  "always calls": orCall,
  "always folds": orFold,
  // People who try to milk a bot.
  "bets whenever checked to": (v) => (v.can.check ? raiseTo(v, potOf(v) * 0.6) : orFold(v)),
  "raises every bet, else checks": (v, id) => (v.can.check ? orFold(v) : raiseTo(v, mine(v, id).bet + v.toCall * 2 + potOf(v))),
  "calls the flop, then bets big": (v) => (v.board.length > 3 && v.can.check ? raiseTo(v, potOf(v)) : v.board.length > 3 ? orFold(v) : orCall(v)),
  "all-in with only the best": (v, id) => {
    const h = highOf(v, id);
    if (!v.board.length) return h[0] === h[1] && h[0] >= 9 ? raiseTo(v, Infinity) : orFold(v);
    return strength([...mine(v, id).cards, ...v.board].map(toInt)) >= 3 * 2 ** 26 ? raiseTo(v, Infinity) : orFold(v);
  },
  "steals before the flop, then stops": (v) => (v.board.length ? orFold(v) : v.players.every((p) => p.bet <= v.settings.bigBlind) ? raiseTo(v, 2.5 * v.settings.bigBlind) : orFold(v)),
  "all-in before the flop with a fair hand": (v, id) => {
    const h = highOf(v, id).sort((a, b) => b - a);
    return !v.board.length && (h[0] === h[1] || h[0] === 12 || h[0] + h[1] >= 19) ? raiseTo(v, Infinity) : orFold(v);
  },
};

export const NAMES = ["Bot Asha", "Bot Dev", "Bot Mira", "Bot Kabir", "Bot Tara", "Bot Rohan", "Bot Leela", "Bot Arjun"];

/** Big blinds per 100 hands won by the bots together (their rival is one seat), with a 95% margin. */
export function match(rival, hands, { bots = 1, stack = 1000, seed = 1, watch } = {}) {
  const rng = seeded(seed);
  let sum = 0, squares = 0;
  for (let h = 0; h < hands; h++) {
    const seats = Array.from({ length: bots }, (_, i) => { const k = (h + i) % NAMES.length; return { id: `b${k}`, name: NAMES[k], chips: stack, move: botMove }; });
    seats.splice(h % (bots + 1), 0, { id: "x", name: "Friend", chips: stack, move: rival });
    const x = -playHand(seats, rng, { watch })[seats.findIndex((s) => s.id === "x")] / 10;
    sum += x; squares += x * x;
  }
  const mean = sum / hands;
  return { rate: mean * 100, margin: 196 * Math.sqrt((squares / hands - mean * mean) / hands) };
}

/** How each bot plays among six bots: hands it puts money in, raises before the flop, bets or raises after it, and wins. */
function styles(hands) {
  const rng = seeded(7), by = Object.fromEntries(NAMES.map((n) => [n, { dealt: 0, played: 0, raised: 0, after: 0, bets: 0, won: 0, squares: 0 }]));
  for (let h = 0; h < hands; h++) {
    const seats = Array.from({ length: 6 }, (_, i) => NAMES[(h * 5 + i) % 8]).map((name) => ({ id: name, name, chips: 1000, move: botMove }));
    const played = new Set(), raised = new Set();
    const won = playHand(seats, rng, { watch: (v, id, m) => {
      if (v.board.length) { by[id].after++; if (m.move === "raise") by[id].bets++; return; }
      if (m.move === "raise") raised.add(id);
      if (m.move === "raise" || m.move === "call") played.add(id);
    } });
    seats.forEach(({ id }, i) => { const b = by[id]; b.dealt++; b.played += played.has(id); b.raised += raised.has(id); b.won += won[i] / 10; b.squares += (won[i] / 10) ** 2; });
  }
  const share = (a, b) => `${Math.round((100 * a) / b)}%`.padStart(9);
  console.log("name".padEnd(12) + "   played   raised  bets after     bb per 100");
  for (const [n, b] of Object.entries(by)) console.log(n.padEnd(12) + share(b.played, b.dealt) + share(b.raised, b.dealt) + share(b.bets, b.after) + `${((100 * b.won) / b.dealt).toFixed(0)} +/- ${(196 * Math.sqrt(b.squares) / b.dealt).toFixed(0)}`.padStart(18));
}

function main() {
  const hands = Number(process.argv[2]) || 6000, only = process.argv[3] ?? "";
  console.log(`${hands} hands a match. What the bots win from the friend, in big blinds per 100 hands (95% margin).\n`);
  if (only === "styles") return void styles(hands);
  const shapes = [["one bot, 100 bb", { bots: 1 }], ["one bot, 20 bb", { bots: 1, stack: 200 }], ["five bots, 100 bb", { bots: 5 }]];
  console.log("friend".padEnd(42) + shapes.map(([s]) => s.padStart(22)).join(""));
  for (const [name, move] of Object.entries(RIVALS)) {
    if (!name.includes(only)) continue;
    const cells = shapes.map(([, o]) => { const { rate, margin } = match(move, o.bots > 1 ? hands / 2 : hands, o); return `${rate.toFixed(0)} +/- ${margin.toFixed(0)}`.padStart(22); });
    console.log(name.padEnd(42) + cells.join(""));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
