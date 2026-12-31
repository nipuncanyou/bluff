// Several boards, laying out pairs, and pirate poker: scored a second way, cards accounted for, chips never lost.
import test from "node:test";
import assert from "node:assert/strict";
import { act, addPlayer, createTable, layOut, nextDeadline, tick, unset, viewFor } from "../src/poker.js";
import { botMove, chance } from "../src/poker-bots.js";
import { newDeck } from "../src/poker-fair.js";
import { bestHand, rank } from "../src/poker-hands.js";
import { houseWay, layouts } from "../src/poker-set.js";
import { follow } from "../public/poker/laid.js";
import { odds } from "../public/poker/odds.js";
import { GROUPS, KINDS, canTwice, deckOf, kindsOf } from "../public/poker/games.js";

const NEW = ["triple", "triplesplit", "twoboards", "doubleholdem", "doubleomaha", "pirate", "tripleholdem", "doubleomaha5", "pirateomaha", "blindman", "halfblind", "doublepirate", "doubleshort", "doublewild"], BOARDS = NEW.filter((g) => KINDS[g].boards);
const boardsOf = (v) => [v.board, v.board2, v.board3].filter(Boolean).slice(0, v.boards);
const random = (a) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
/** The best hand by trying every five cards. */
const slow = (own, board, exact) => { const all = [...own, ...board]; let top = 0; for (let m = 0; m < 1 << all.length; m++) { const five = all.filter((_, i) => m >> i & 1); if (five.length === 5 && (!exact || five.filter((c) => own.includes(c)).length === 2)) top = Math.max(top, rank(five).score); } return top; };

test("every game is in one group, the deck is enough, and no board is run twice", () => {
  assert.deepEqual(GROUPS.flatMap((g) => g.games).sort(), [...kindsOf].sort());
  for (const g of BOARDS) { assert.ok((KINDS[g].most ?? 8) * KINDS[g].cards + 5 * KINDS[g].boards <= deckOf(g), g); assert.ok(!canTwice(g, 2)); }
  assert.equal(layouts(6).length, 90); assert.equal(layouts(4).length, 6);
});

test("the house way gives the strong pairs where they count", () => {
  const boards = [["AS", "7D", "2C", "9H", "4S"], ["KD", "8C", "3H", "5D", "JC"], ["QH", "6S", "10C", "2D", "3S"]];
  const order = houseWay(["QC", "AD", "KS", "AC", "KH", "QS"], boards, false), cards = ["QC", "AD", "KS", "AC", "KH", "QS"].map((_, i, l) => l[order[i]][0]).join("");
  assert.equal(cards, "AAKKQQ");
});

/** Plays hands of one game with bots and wild moves; checks everything at every step. */
function run(game, seed, hands, n) {
  const rng = random(seed), t = createTable({ settings: { game, maxBuy: 2000 } }); let now = 0;
  const ids = Array.from({ length: n }, (_, i) => "p" + i), ctx = () => ({ now, deck: (g) => newDeck(g) }), book = {}, seen = { set: 0, two: 0, none: 0, side: 0, wins: 0 };
  const checker = follow({ load: (k) => book[k] ?? null, save: (k, x) => { book[k] = x; } });
  ids.forEach((id, i) => assert.ok(addPlayer(t, id, i, 200 + Math.floor(rng() * 6) * 100).ok));
  const total = () => t.players.reduce((a, p) => a + p.chips + (t.phase === "pay" || t.phase === "wait" ? 0 : p.total), 0) + (t.bank.out);
  let last = 0, checked = 0;
  while (t.hand <= hands) {
    for (const p of t.players) if (!p.chips && (t.phase === "wait" || t.phase === "pay") && p.state !== "in") { p.chips += 500; p.bought += 500; t.bank.in += 500; }
    assert.equal(total(), t.bank.in);
    const v = viewFor(t, "p0"), stranger = viewFor(t, null);
    if (v.hand) checker.note(v.hand, { dealing: v.phase === "deal", button: v.buttonSpot, holes: KINDS[game].cards, players: v.players, board: v.board, board2: null, twice: null, boards: v.boards > 1 ? boardsOf(v) : null });
    if (t.phase !== "wait") { // nothing hidden may be seen
      const up = KINDS[game].up ?? 0;
      for (const p of stranger.players) if (p.cards && !p.shown) { assert.equal(p.cards.filter(Boolean).length, up); assert.equal(p.order, null); if (up) assert.ok(p.cards.at(-1)); }
      const blind = KINDS[game].blind ?? 0;
      if (blind) for (const me of v.players.filter((p) => p.cards && !p.shown)) {
        const own = viewFor(t, me.id), mine = own.players.find((p) => p.id === me.id), rest = own.players.filter((p) => p !== mine && p.cards && !p.shown);
        const over = t.phase === "pay"; if (!over) assert.ok(mine.cards.slice(-blind).every((c) => c === null) && mine.handName === null, "somebody saw their blind card");
        for (const p of rest) assert.equal(p.cards.filter(Boolean).length, blind);
        const secret = t.players.find((p) => p.id === me.id).places.slice(-blind); if (!over) for (const s of own.proof.seen) assert.ok(!secret.includes(s.place), "the seal gave a blind card away");
      }
      const allowed = new Set([...boardsOf(stranger).flat(), ...stranger.players.flatMap((p) => p.cards ?? [])]);
      for (const s of stranger.proof.seen) assert.ok(allowed.has(s.card), "a card was opened too early");
      assert.equal(new Set(boardsOf(v).flat()).size, boardsOf(v).flat().length);
      for (const { cards, at } of checker.plan(v.hand) ?? []) cards.forEach((c, i) => assert.equal(t.deck[at[i]], c, "a card came from the wrong place"));
    }
    if (t.phase === "bet") {
      const id = t.turn.id, me = viewFor(t, id), r = rng(), can = me.can;
      const m = r < 0.12 && can.canRaise ? { move: "raise", to: can.max } : r < 0.5 ? { move: can.check ? "check" : "call" } : botMove(me, id, rng);
      assert.ok(act(t, id, m, ctx()).ok);
    } else if (t.phase === "set" && rng() < 0.8) {
      const id = unset(t)[0], p = viewFor(t, id); seen.set++;
      assert.equal(Object.keys(p.setting.names).length, KINDS[game].cards * (KINDS[game].cards - 1) / 2);
      assert.ok(!layOut(t, id, [0, 0, 1, 2, 3, 4], ctx()).ok);
      const list = layouts(KINDS[game].cards), order = rng() < 0.5 ? list[Math.floor(rng() * list.length)] : houseWay(p.players.find((x) => x.id === id).cards, boardsOf(p), KINDS[game].win === "majority");
      assert.ok(layOut(t, id, order, ctx()).ok);
      if (t.phase === "set") assert.ok(!layOut(t, id, order, ctx()).ok);
    } else { now = Math.max(now, nextDeadline(t) ?? now); tick(t, ctx()); }
    if (t.phase === "pay" && t.hand !== last) {
      last = t.hand;
      const w = viewFor(t, null), live = w.players.filter((p) => p.shown && p.state !== "folded");
      const paid = w.results.reduce((a, r) => a + r.amount, 0); assert.equal(paid, w.results.flatMap((r) => r.winners).reduce((a, x) => a + x.amount, 0));
      if (w.results[0].winners[0].best.length && KINDS[game].boards ) { // scored again, the slow way
        const score = (p, run) => (KINDS[game].flush || KINDS[game].wild ? bestHand(KINDS[game], p.cards, boardsOf(w)[run]).score : KINDS[game].set ? slow(p.order.slice(run * 2, run * 2 + 2).map((k) => p.cards[k]), boardsOf(w)[run]) : slow(p.cards, boardsOf(w)[run], KINDS[game].use[0] === 2));
        const ofPot = (pot) => new Set(w.results.filter((r) => r.pot === pot).flatMap((r) => r.winners.map((x) => x.id)));
        for (const r of w.results) if (r.run != null && r.pot === 0) { const top = Math.max(...live.map((p) => score(p, r.run))); assert.deepEqual(r.winners.map((x) => x.id).sort(), live.filter((p) => score(p, r.run) === top).map((p) => p.id).sort()); }
        if (KINDS[game].win === "majority") {
          const alone = {}; for (let b = 0; b < 3; b++) { const top = Math.max(...live.map((p) => score(p, b))), ws = live.filter((p) => score(p, b) === top); if (ws.length === 1) alone[ws[0].id] = (alone[ws[0].id] ?? 0) + 1; }
          const boss = Object.keys(alone).find((id) => alone[id] > 1), main = w.results.filter((r) => r.pot === 0 && !r.takes);
          if (boss) { seen.two++; assert.equal(main.length, 1); assert.equal(main[0].winners[0].id, boss); assert.equal(ofPot(0).has(boss), true); } else { seen.none++; assert.equal(main.length, 3); assert.ok(Math.max(...main.map((r) => r.amount)) - Math.min(...main.map((r) => r.amount)) <= 5); }
        }
        if (w.results.some((r) => r.pot > 0)) seen.side++;
        checked++;
      }
    }
  }
  return { ...seen, checked };
}
for (const g of NEW) test(`${g}: random play, every card and chip accounted for`, () => {
  const all = {}; for (const [seed, n] of [[1, 2], [2, 4], [3, KINDS[g].most ?? 8]]) for (const [k, x] of Object.entries(run(g, seed, 30, n))) all[k] = (all[k] ?? 0) + x;
  if (KINDS[g].boards) assert.ok(all.checked > 15 && all.side > 3, JSON.stringify(all));
  if (KINDS[g].set) assert.ok(all.set > 30); else assert.equal(all.set, 0);
  if (g === "triple") assert.ok(all.two > 5 && all.none > 2, JSON.stringify(all));
});

test("whoever leaves or lets the time run out has their cards laid out by the house", () => {
  const t = createTable({ settings: { game: "triple" } }), ctx = { now: 0, deck: (g) => newDeck(g) };
  for (let i = 0; i < 3; i++) addPlayer(t, "p" + i, i);
  while (t.phase !== "set") { if (t.phase === "bet") act(t, t.turn.id, { move: viewFor(t, t.turn.id).can.check ? "check" : "call" }, ctx); else { ctx.now = nextDeadline(t); tick(t, ctx); } }
  assert.equal(unset(t).length, 3);
  layOut(t, "p0", [5, 4, 3, 2, 1, 0], ctx);
  assert.deepEqual(viewFor(t, "p0").players[0].order, [5, 4, 3, 2, 1, 0]); assert.equal(viewFor(t, "p1").players[0].order, null); assert.equal(viewFor(t, "p1").players[0].ready, true);
  ctx.now = nextDeadline(t); tick(t, ctx);
  assert.equal(t.phase, "showdown"); assert.ok(t.players.every((p) => p.order?.length === 6));
});

test("bots and the win chances know several boards and cards that lie face up", () => {
  const aces = chance(["AS", "AH"], [], 1, random(5), "doubleholdem"), low = chance(["7S", "2H"], [], 1, random(5), "doubleholdem");
  assert.ok(aces > 0.78 && low < 0.45, `${aces} ${low}`);
  assert.ok(chance(["AS", "AH", "KS", "KH", "QS", "QH"], [], 1, random(5), "triple") > 0.62);
  assert.ok(chance(["KS", "KH"], [], 1, random(5), "pirate", { open: [["AD"]] }) < chance(["KS", "KH"], [], 1, random(5), "pirate", { open: [["3D"]] }));
  const o = odds([["AS", "AH"], ["KS", "KH"]], ["2C", "7D", "9H"], { board2: ["KD", "3C", "4C"], game: "doubleholdem" });
  assert.ok(o[0].win > 0.45 && o[0].win < 0.55 && Math.abs(o.reduce((a, x) => a + x.win + x.tie, 0) - 1) < 0.02, JSON.stringify(o));
});
