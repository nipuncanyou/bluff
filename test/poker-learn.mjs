// Does remembering help? Bots play the real table against people with one clear habit, once with their memory and once
// without, on the same decks: node test/poker-learn.mjs [hands] [part of a habit's name]
import { pathToFileURL } from "node:url";
import { act, addPlayer, createTable, nextDeadline, tick, viewFor } from "../src/poker.js";
import { botMove, chance } from "../src/poker-bots.js";
import { newMinds, watch } from "../src/poker-minds.js";
import { CARDS, NAMES, seeded } from "./poker-bots-league.mjs";

const pot = (v) => v.pots.reduce((n, p) => n + p.amount, 0) + v.players.reduce((n, p) => n + p.bet, 0);
const check = (v) => ({ move: v.can.check ? "check" : "fold" }), call = (v) => ({ move: v.can.check ? "check" : "call" });
const raise = (v, share) => (v.can.canRaise ? { move: "raise", to: Math.min(v.can.max, Math.max(v.can.min, Math.round((v.toCall + pot(v) * share) / 5) * 5)) } : call(v));
const good = (v, id, rng) => chance(v.players.find((p) => p.id === id).cards, v.board, 1, rng);
export const HABITS = {
  "folds to bets": (v, id, rng) => { const g = good(v, id, rng); if (!v.board.length) return g > 0.42 ? call(v) : check(v); return v.can.check ? (g > 0.85 ? raise(v, 0.6) : check(v)) : g > 0.78 ? call(v) : check(v); },
  "never folds": (v, id, rng) => (v.board.length && v.can.check && good(v, id, rng) > 0.8 ? raise(v, 0.5) : call(v)),
  "always bluffs": (v, id, rng) => { const g = good(v, id, rng); if (!v.board.length) return g > 0.4 ? call(v) : check(v); return v.can.check ? raise(v, 0.7) : g > 0.62 ? call(v) : check(v); },
  "bets only the best": (v, id, rng) => { const g = good(v, id, rng); if (!v.board.length) return g > 0.42 ? call(v) : check(v); return v.can.check ? (g > 0.88 ? raise(v, 0.8) : check(v)) : g > 0.6 ? call(v) : check(v); },
};

/** Big blinds per 100 hands the bots take from the friend, with a 95% margin. `session` hands with the same friend, then new ones. */
export function play(habit, hands, { memory = true, bots = 1, session = 150, seed = 1, move = HABITS[habit] } = {}) {
  const rng = seeded(seed), decks = seeded(seed + 1);
  let sum = 0, squares = 0, n = 0;
  while (n < hands) {
    const t = createTable(), names = Array.from({ length: bots }, (_, i) => NAMES[(n / session + i) % NAMES.length | 0]), who = new Map(names.map((x) => [x, x])), mem = newMinds();
    addPlayer(t, "friend", 0); names.forEach((x, i) => addPlayer(t, x, i + 1));
    const ctx = { now: 0, deck: () => { const d = [...CARDS]; for (let i = 51; i; i--) { const j = Math.floor(decks() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; } return { cards: d, proof: null }; } };
    let had = 0, view = viewFor(t, null);
    for (let h = 0; h < session;) {
      const turn = t.phase === "bet" && t.turn.id;
      if (turn) { const v = viewFor(t, turn); v.players.forEach((p) => { p.name = p.id; }); const m = turn === "friend" ? move(v, turn, rng) : botMove(v, turn, rng, memory ? mem : null), out = act(t, turn, m, ctx); if (!out.ok) throw new Error(out.error); }
      else {
        if (t.phase === "pay" || t.phase === "wait") { // every hand begins with the same stacks, so a hand is worth a hand
          if (t.phase === "pay") { const f = t.players.find((p) => p.id === "friend"), x = -(f.chips - 1000) / 10; sum += x; squares += x * x; n++; h++; had++; }
          for (const p of t.players) p.chips = 1000;
        }
        ctx.now = nextDeadline(t); tick(t, ctx);
      }
      const next = viewFor(t, null); watch(mem, view, next, !!turn, who); view = next;
    }
  }
  const mean = sum / n;
  return { rate: mean * 100, margin: 196 * Math.sqrt((squares / n - mean * mean) / n) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const hands = Number(process.argv[2]) || 6000, only = process.argv[3] ?? "", say = ({ rate, margin }) => `${rate.toFixed(0)} +/- ${margin.toFixed(0)}`.padStart(16);
  console.log(`${hands} hands each. Big blinds per 100 hands the bots win.\n${"friend".padEnd(22)}${"no memory".padStart(16)}${"with memory".padStart(16)}`);
  for (const k of Object.keys(HABITS)) if (k.startsWith(only)) console.log(k.padEnd(22) + say(play(k, hands, { memory: false })) + say(play(k, hands, {})));
}
