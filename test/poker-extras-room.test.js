// The extras through a real room with bots only deciding from their own view: Omaha, two boards, bomb pots, 7-2 and nit.
import test from "node:test";
import assert from "node:assert/strict";
import { addPlayer, act, choices, createTable, nextDeadline, tick, viewFor } from "../src/poker.js";
import { newDeck } from "../src/poker-fair.js";
import { botMove } from "../src/poker-bots.js";

// Time this process really worked, in ms: a busy computer does not make it longer.
const cpu = () => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };
for (const game of ["holdem", "omaha"]) test(`bots play 150 hands of ${game} with every extra on: legal moves, no lost chips`, () => {
  const t = createTable({ settings: { game, twice: true, bomb: 3, seven: 2, nit: 2 } }), ctx = { now: 0, deck: newDeck }, seen = { twice: 0, bomb: 0, seven: 0, nit: 0 };
  for (let i = 0; i < 5; i++) assert.ok(addPlayer(t, "b" + i, i, 1000).ok);
  let slow = 0, paid = 0;
  for (let n = 0; t.hand < 150 && n < 60000; n++) {
    if (t.phase === "bet") {
      const id = t.turn.id, v = viewFor(t, id); for (const p of v.players) p.name = "Bot " + p.id;
      const t0 = cpu(), m = botMove(v, id, Math.random); slow = Math.max(slow, cpu() - t0);
      const out = act(t, id, m, ctx); assert.ok(out.ok, `${JSON.stringify(m)}: ${out.error} ${JSON.stringify(choices(t, id))}`);
    } else {
      if (nextDeadline(t) == null) break;
      ctx.now = Math.max(ctx.now, nextDeadline(t)); tick(t, ctx);
    }
    if (t.phase === "pay" && paid !== t.hand) { paid = t.hand; if (t.twice != null) seen.twice++; if (t.bomb) seen.bomb++; for (const b of t.bonus ?? []) seen[b.kind]++; for (const p of t.players) if (!p.chips) { p.chips += 1000; t.bank.in += 1000; } }
    const inHand = ["wait", "pay"].includes(t.phase) ? 0 : t.players.reduce((s, p) => s + p.total, 0);
    assert.equal(t.players.reduce((s, p) => s + p.chips, 0) + inHand, t.bank.in - t.bank.out);
  }
  assert.ok(t.hand >= 150); assert.ok(seen.bomb >= 45 && seen.nit > 5, JSON.stringify(seen)); assert.ok(slow < 250, `a bot thought for ${slow} ms`);
  console.log(game, JSON.stringify(seen), Math.round(slow) + " ms at most");
});
