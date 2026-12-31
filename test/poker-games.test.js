// Short deck, Pineapple, the mix and dealer's choice.
import test from "node:test";
import assert from "node:assert/strict";
import { act, addPlayer, choose, createTable, nextDeadline, rebuy, setSettings, sitOut, tick, viewFor } from "../src/poker.js";
import { botMove, chance, strength } from "../src/poker-bots.js";
import { newDeck } from "../src/poker-fair.js";
import { rank } from "../src/poker-hands.js";
import { odds } from "../public/poker/odds.js";
import { checkHand } from "../public/poker/fair.js";
import { follow } from "../public/poker/laid.js";
import { cardsIn, kindsOf } from "../public/poker/games.js";
import { seeded } from "./poker-bots-league.mjs";

const h = (x) => x.split(" ");
const toInt = (id) => "23456789TJQKA".indexOf(id.startsWith("10") ? "T" : id[0]) * 4 + "CDHS".indexOf(id.at(-1));
function table(game, n = 3, more = {}) {
  const t = createTable({ settings: { game, ...more } }), ctx = { now: 0, deck: newDeck };
  for (let i = 0; i < n; i++) addPlayer(t, "p" + i, i, 1000);
  return { t, ctx, go: () => { ctx.now = nextDeadline(t); assert.ok(tick(t, ctx)); } };
}

test("short deck: a flush beats a full house, and Ace to 9 is a straight", () => {
  const s = (x) => rank(h(x), true);
  assert.ok(s("6D 8D 9D JD KD").score > s("QS QH QD 7S 7C").score && rank(h("6D 8D 9D JD KD")).score < rank(h("QS QH QD 7S 7C")).score);
  assert.equal(s("AS 6D 7C 8H 9S KD KC").name, "Straight A-6-7-8-9, as in Short deck"); assert.deepEqual(s("AS 6D 7C 8H 9S KD KC").best, h("9S 8H 7C 6D AS"));
  assert.equal(s("AS 6S 7S 8S 9S KD KC").name, "Straight flush A-6-7-8-9, as in Short deck");
  assert.ok(s("AS 6D 7C 8H 9S").score < s("6D 7C 8H 9S 10D").score);
});

test("bots and the chances on the page score short deck and Pineapple as the rules do", () => {
  const rng = seeded(3), low = (c) => /^[2-5].$/.test(c);
  for (let k = 0; k < 4000; k++) {
    const d = newDeck("short").cards, a = d.slice(0, 2), b = d.slice(2, 4), board = d.slice(4, 9), [x, y] = [a, b].map((c) => rank([...c, ...board], true).score);
    assert.ok(!d.slice(0, 36).some(low) && d.slice(36).every(low));
    assert.equal(Math.sign(strength([...a, ...board].map(toInt), true) - strength([...b, ...board].map(toInt), true)), Math.sign(x - y));
    const o = odds([a, b], board, { short: true }); assert.equal(Math.sign(o[0].win - o[1].win), Math.sign(x - y));
    const e = newDeck().cards, hands = [e.slice(0, 3), e.slice(3, 6)], mid = e.slice(6, 11), [p, q] = hands.map((c) => Math.max(...c.map((out) => rank([...c.filter((z) => z !== out), ...mid]).score))), w = odds(hands, mid);
    assert.equal(Math.sign(w[0].win - w[1].win), Math.sign(p - q));
  }
  // Turn to river, counted one by one.
  const d = newDeck("short").cards, hands = [d.slice(0, 2), d.slice(2, 4)], board = d.slice(4, 8), rest = d.slice(8, 36);
  const wins = rest.filter((c) => rank([...hands[0], ...board, c], true).score > rank([...hands[1], ...board, c], true).score).length;
  assert.ok(Math.abs(odds(hands, board, { short: true })[0].win - wins / rest.length) < 1e-9);
  assert.ok(Math.abs(chance(["AS", "AH"], [], 1, rng, true) - odds([["AS", "AH"], ["KD", "QC"]], [], { short: true })[0].win) < 0.2);
});

test("every game: bots play whole hands, the right number of cards, and the page's own deck check passes", async () => {
  const rng = seeded(8);
  for (const game of kindsOf) {
    const { t, ctx, go } = table(game, 4, { twice: true });
    const book = new Map(), laid = follow({ load: (k) => book.get(k), save: (k, v) => book.set(k, v) }), seen = new Map();
    for (let hands = 0, hand = 0; hands < 14;) {
      if (t.phase === "bet") { const id = t.turn.id, view = viewFor(t, id); view.players.forEach((p) => { p.name = p.id; }); const out = act(t, id, rng() < 0.12 && view.can.canRaise ? { move: "raise", to: view.can.max } : botMove(view, id, rng), ctx); assert.ok(out.ok, out.error); }
      else go();
      for (const p of t.players) if (!p.chips && t.phase === "pay") rebuy(t, p.id, 1000, ctx);
      const v = viewFor(t, "p0");
      if (v.hand !== hand) { hand = v.hand; seen.clear(); }
      for (const p of v.players) if (p.cards) assert.equal(p.cards.length, cardsIn(game));
      if (v.phase === "wait") continue;
      laid.note(v.hand, { dealing: v.phase === "deal", button: v.buttonSpot, holes: cardsIn(v.settings.game), players: v.players, board: v.board, ...(v.boards > 1 ? { boards: [v.board, v.board2, v.board3].filter(Boolean) } : { board2: v.board2, twice: v.twice }) });
      const cards = Object.values(v.proof).find((x) => Array.isArray(x) && x[0]?.card) ?? [];
      for (const x of cards) seen.set(x.place, x);
      if (v.phase === "pay") { hands++; assert.ok(seen.size >= cardsIn(game)); const out = await checkHand(v.proof.seals, v.proof.root, [...seen.values()], { slots: laid.plan(v.hand) }); assert.ok(out.ok, `${game}: ${out.reason}`); }
    }
  }
});

test("mix: all four games in turn, each for one round", () => {
  const { t, ctx, go } = table("mix", 3), games = [];
  while (games.length < 13) { const was = t.hand; if (t.phase === "bet") act(t, t.turn.id, { move: "fold" }, ctx); else go(); if (t.hand !== was) { games.push(t.live.game); assert.equal(viewFor(t, null).mode, "mix"); assert.equal(viewFor(t, null).nextSettings, null); } }
  assert.deepEqual(games, ["holdem", "omaha", "short", "pineapple"].flatMap((g) => [g, g, g]).concat("holdem"));
});

test("dealer's choice: only the next dealer picks, a slow one gets the last game, and a leaver holds nobody up", () => {
  const { t, ctx, go } = table("choice", 3);
  go(); go();
  const id = t.choosing.id, other = ["p0", "p1", "p2"].find((x) => x !== id);
  assert.ok(!choose(t, other, "omaha", ctx).ok && !choose(t, id, "mix", ctx).ok && !choose(t, id, "constructor", ctx).ok);
  assert.ok(choose(t, id, "pineapple", ctx).ok); assert.ok(!choose(t, id, "omaha", ctx).ok);
  go();
  assert.deepEqual([t.live.game, t.button.id, t.choosing], ["pineapple", id, null]);
  while (t.phase !== "wait") { if (t.phase === "bet") act(t, t.turn.id, { move: "fold" }, ctx); else go(); }
  assert.ok(t.choosing && t.choosing.id !== id);
  go();
  assert.equal(t.live.game, "pineapple");
  while (t.phase !== "wait") { if (t.phase === "bet") act(t, t.turn.id, { move: "fold" }, ctx); else go(); }
  sitOut(t, t.choosing.id, true, ctx);
  assert.equal(nextDeadline(t), 0);
  go(); assert.equal(t.phase, "deal");
  while (t.phase !== "wait") { if (t.phase === "bet") act(t, t.turn.id, { move: "fold" }, ctx); else go(); }
  assert.ok(setSettings(t, { game: "holdem" }).ok); assert.equal(t.choosing, null);
  go(); go(); assert.equal(t.live.game, "holdem");
});
