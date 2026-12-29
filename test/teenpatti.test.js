import assert from "node:assert/strict";
import { test } from "node:test";
import { newDeck } from "../src/poker-fair.js";
import { BOOTS, POT_LIMITS, TIME, act, addPlayer, choices, cleanSettings, createTable, look, nextDeadline, rebuy, removePlayer, setSettings, show, sitOut, tick, viewFor } from "../src/teenpatti.js";
import { CARDS, beats, rankHand } from "../src/teenpatti-hands.js";
import { botDelay, botLooks, botMove } from "../src/teenpatti-bots.js";

/** A table whose hands are known: hands[i] goes to spot i. The first dealer is spot 0, so spot 1 gets the first card. */
function table(hands, { chips = [], joker = null, ...settings } = {}) {
  const t = createTable({ settings });
  hands.forEach((_, i) => { assert.ok(addPlayer(t, `p${i}`, i).ok); if (chips[i]) { t.bank.in += chips[i] - t.players[i].chips; t.players[i].chips = t.players[i].bought = chips[i]; } });
  const n = hands.length, cards = Array(n * 3);
  hands.forEach((h, i) => h.split(" ").forEach((c, r) => (cards[r * n + ((i - 1 + n) % n)] = c)));
  if (joker) cards.push(joker);
  cards.push(...CARDS.filter((c) => !cards.includes(c)));
  const ctx = { now: 0, deck: () => ({ cards, proof: null }) };
  const go = () => { ctx.now = nextDeadline(t); return tick(t, ctx); };
  go(); go(); go(); // the wait begins, the deal, the first turn
  assert.equal(t.phase, "play");
  const x = {
    t, ctx, go,
    do: (id, move, amount) => { const can = choices(t, id); return act(t, id, { move, amount: amount ?? (move === "side" ? can?.side?.cost : can?.[move]) }, ctx); },
    ok(id, move) { const r = this.do(id, move); assert.ok(r.ok, `${id} ${move}: ${r.error}`); this.sum(); },
    look(id) { assert.ok(look(t, id, ctx).ok); },
    end() { while (t.phase !== "pay") { assert.notEqual(t.phase, "play"); go(); this.sum(); } },
    p: (id) => t.players.find((q) => q.id === id),
    sum: () => assert.equal(onTable(t), t.bank.in - t.bank.out),
  };
  return x;
}
const onTable = (t) => t.players.reduce((n, p) => n + p.chips + (t.phase === "pay" ? 0 : p.total), 0) + (t.phase === "pay" ? 0 : t.dead.reduce((n, d) => n + d.total, 0));
const WEAK = "2S 5H 9D", PAIR = "8S 8H 3D", TRAIL = "AS AH AD", RUN = "4C 5C 6D";

test("boot from everybody, three cards each, and the player after the dealer begins", () => {
  const x = table([WEAK, PAIR, RUN], { boot: 25, buyIn: 1000 });
  assert.deepEqual(x.t.players.map((p) => [p.chips, p.total]), [[975, 25], [975, 25], [975, 25]]);
  assert.equal(x.t.turn.id, "p1");
  assert.deepEqual([x.t.stake, viewFor(x.t, null).pot], [25, 75]);
});

test("blind pays 1 or 2 times the stake, seen 2 or 4 times, and the higher bet doubles the stake", () => {
  const x = table([WEAK, PAIR, RUN]);
  let c = choices(x.t, "p1");
  assert.deepEqual([c.bet, c.double, c.show, c.side], [10, 20, null, null]);
  assert.equal(x.do("p2", "bet", 10).error, "It is not your turn.");
  assert.match(x.do("p1", "bet", 15).error, /costs 10/);
  x.ok("p1", "double"); // 20 blind, so the stake is 20
  x.look("p2");
  c = choices(x.t, "p2");
  assert.deepEqual([c.bet, c.double], [40, 80]);
  x.ok("p2", "bet"); // the stake stays 20
  assert.deepEqual([choices(x.t, "p0").bet, choices(x.t, "p0").double], [20, 40]);
  x.ok("p0", "bet");
  x.ok("p1", "bet");
  x.ok("p2", "double");
  assert.equal(x.t.stake, 40);
});

test("blind means blind: not even the holder is sent the cards until they look", () => {
  const x = table([WEAK, PAIR, RUN]);
  for (const id of ["p0", "p1", "p2", null]) assert.ok(viewFor(x.t, id).players.every((p) => p.cards.every((c) => c === null) && !p.seen && !p.hand));
  x.look("p2"); // out of turn
  assert.deepEqual(viewFor(x.t, "p2").players[2].cards, RUN.split(" "));
  assert.equal(viewFor(x.t, "p2").players[2].hand.name, "Sequence");
  for (const id of ["p0", "p1", null]) { const p = viewFor(x.t, id).players[2]; assert.ok(p.seen && !p.hand && p.cards.every((c) => c === null)); }
  assert.equal(look(x.t, "p2", x.ctx).ok, false);
});

test("looking on your own turn doubles the price, gives time to think and voids the old buttons", () => {
  const x = table([WEAK, PAIR], { turnTime: 15 }), seq = x.t.actionSeq;
  x.ctx.now = x.t.deadline - 2000;
  x.look("p1");
  assert.equal(choices(x.t, "p1").bet, 20);
  assert.equal(x.t.actionSeq, seq + 1);
  assert.equal(x.t.deadline, x.ctx.now + TIME.look);
});

test("everybody else packs: the last one wins the pot and no card is shown", () => {
  const x = table([WEAK, PAIR, RUN]);
  x.ok("p1", "pack"); x.ok("p2", "pack");
  assert.equal(x.t.phase, "pay");
  assert.deepEqual(x.t.results[0].winners, [{ id: "p0", name: null, detail: null, amount: 30 }]);
  assert.equal(x.p("p0").chips, 1020);
  assert.ok(viewFor(x.t, "p1").players[0].cards.every((c) => c === null));
  assert.ok(show(x.t, "p0").ok);
  assert.deepEqual(viewFor(x.t, "p1").players[0].cards, WEAK.split(" "));
});

test("side show: seen asks seen, declined goes on, accepted compares for the two only and the lower packs", () => {
  const x = table([WEAK, PAIR, RUN]);
  x.look("p1"); x.ok("p1", "bet");
  assert.equal(choices(x.t, "p2").side, null, "a blind player cannot ask");
  x.look("p2");
  assert.deepEqual(choices(x.t, "p2").side, { id: "p1", cost: 20 });
  x.ok("p2", "side");
  assert.equal(x.t.phase, "side");
  assert.equal(act(x.t, "p0", { move: "accept" }, x.ctx).ok, false);
  assert.deepEqual(choices(x.t, "p1"), { answer: "p2" });
  assert.ok(act(x.t, "p1", { move: "decline" }, x.ctx).ok);
  assert.equal(x.t.turn.id, "p0");
  assert.equal(choices(x.t, "p0").side, null, "p0 is blind");
  x.ok("p0", "bet"); x.ok("p1", "bet"); x.ok("p2", "side");
  assert.ok(act(x.t, "p1", { move: "accept" }, x.ctx).ok);
  for (const id of ["p1", "p2"]) { const v = viewFor(x.t, id); assert.ok(v.players[1].cards[0] && v.players[2].cards[0]); assert.equal(v.side.loser, "p1"); }
  for (const id of ["p0", null]) { const v = viewFor(x.t, id); assert.ok(!v.players[1].cards[0] && !v.players[2].cards[0]); assert.equal(v.side.loser, null); }
  x.go();
  assert.equal(x.p("p1").state, "packed");
  assert.equal(x.t.turn.id, "p0");
  assert.ok(!viewFor(x.t, "p2").players[1].cards, "the packed hand is hidden again");
});

test("side show: a tie packs the asker, a blind player cannot be asked, no answer means no", () => {
  const x = table(["KS 9H 5D", "KD 9C 5S", "2D 3D 7S"], { turnTime: 15 });
  x.ok("p1", "bet");
  x.look("p2");
  assert.equal(choices(x.t, "p2").side, null, "p1 is blind");
  x.ok("p2", "bet"); x.look("p0"); x.ok("p0", "bet"); x.look("p1");
  assert.equal(choices(x.t, "p1").side.id, "p0");
  x.ok("p1", "side"); x.go(); // the clock runs out
  assert.equal(x.t.lastAct.move, "decline");
  x.ok("p2", "bet"); x.ok("p0", "bet"); x.ok("p1", "side");
  assert.ok(act(x.t, "p0", { move: "accept" }, x.ctx).ok);
  x.go();
  assert.equal(x.p("p1").state, "packed", "the asker loses a tie");
});

test("show: only with two left, at the normal price, and what beat what is told", () => {
  const x = table([WEAK, PAIR, RUN]);
  assert.equal(choices(x.t, "p1").show, null);
  assert.match(x.do("p1", "show", 10).error, /two players/);
  x.ok("p1", "bet"); x.ok("p2", "pack"); x.look("p0");
  assert.equal(choices(x.t, "p0").show, 20);
  x.ok("p0", "show");
  x.end();
  assert.deepEqual(x.t.results[0].winners.map((w) => [w.id, w.detail, w.amount]), [["p1", "Pair of 8s with a 3", 60]]);
  assert.deepEqual(x.t.results[0].beat, { id: "p0", name: "9 high", detail: "High card 9 5 2" });
});

test("show: if the hands tie, whoever paid for the show loses", () => {
  for (const payer of ["p1", "p0"]) {
    const x = table(["KS 9H 5D", "KD 9C 5S"]);
    if (payer === "p0") x.ok("p1", "bet");
    x.ok(payer, "show"); x.end();
    assert.deepEqual([x.t.results[0].winners.length, x.t.results[0].winners[0].id, x.t.results[0].tie], [1, payer === "p0" ? "p1" : "p0", "payer"]);
  }
});

test("pot limit: the bet that reaches it opens every hand, and a tie there shares the pot", () => {
  const x = table(["KS 9H 5D", "KD 9C 5S", "2D 3D 7S"], { potLimit: 50, boot: 5 });
  assert.equal(viewFor(x.t, null).limit, 250);
  while (x.t.phase === "play") x.ok(x.t.turn.id, "double");
  assert.equal(x.t.reason, "limit");
  x.end();
  const [r] = x.t.results;
  assert.deepEqual([r.tie, r.winners.map((w) => w.id).sort()], ["split", ["p0", "p1"]]);
  assert.ok(r.amount >= 250);
  assert.equal(r.winners[0].amount + r.winners[1].amount, r.amount);
});

test("too few chips: all in, and at most as much from each player as they put in themselves", () => {
  const x = table([TRAIL, PAIR, RUN], { chips: [30] }); // the best hand has 30
  x.ok("p1", "double"); x.ok("p2", "double"); // 20, then 40
  assert.deepEqual([choices(x.t, "p0").bet, choices(x.t, "p0").allIn, choices(x.t, "p0").double], [20, true, null]);
  x.ok("p0", "bet");
  assert.equal(x.p("p0").state, "allin");
  assert.equal(x.t.turn.id, "p1");
  x.ok("p1", "bet"); // 30 and 50 in, plus 40 now
  assert.equal(choices(x.t, "p2").side, null, "nobody can be asked for a side show against an all-in neighbour, and p1 is blind");
  x.ok("p2", "show"); // two can still bet, so a show is possible; it opens all three hands
  x.end();
  assert.deepEqual(x.t.results.map((r) => [r.amount, r.winners[0].id]), [[90, "p0"], [100, "p2"]]);
  assert.equal(x.p("p0").chips, 90);
});

test("all in: a blind player who paid less than the others can still win everything", () => {
  const x = table([TRAIL, PAIR]);
  x.look("p1"); x.ok("p1", "bet"); // 20 seen
  x.ok("p0", "show"); // 10 blind
  x.end();
  assert.equal(x.p("p0").chips, 1000 + 30);
});

test("all in: the last one who can bet must still answer, and unmatched chips go back", () => {
  const x = table([TRAIL, PAIR], { chips: [1000, 40] });
  x.look("p1"); // 30 left, 20 to bet
  x.ok("p1", "bet"); x.ok("p0", "double");
  assert.deepEqual([choices(x.t, "p1").bet, choices(x.t, "p1").allIn], [10, true]);
  x.ok("p1", "bet"); // 10 of the 40: all in for less, so p0 has nothing to answer
  assert.equal(x.t.reason, "allin");
  x.end();
  assert.deepEqual([x.p("p0").chips, x.p("p1").chips], [1040, 0]);

  const y = table([PAIR, TRAIL], { chips: [1000, 30] });
  y.ok("p1", "double"); // exactly all in, a full bet
  const c = choices(y.t, "p0");
  assert.deepEqual([c.bet, c.double, c.show], [null, null, 20], "pack or see it");
  y.ok("p0", "show"); y.end();
  assert.deepEqual([y.p("p0").chips, y.p("p1").chips], [970, 60]);
});

test("not enough for the boot: still dealt in, all in", () => {
  const x = table([TRAIL, PAIR, RUN], { chips: [5] });
  assert.equal(x.p("p0").state, "allin");
  x.ok("p1", "bet"); x.ok("p2", "show"); x.end();
  assert.deepEqual(x.t.results.map((r) => [r.amount, r.winners[0].id]), [[15, "p0"], [30, "p2"]]);
});

test("Joker: the drawn rank is wild for everybody and shown to everybody; Muflis: the lowest hand wins", () => {
  const x = table(["8S 9H 5D", "KD KC QS"], { variation: "joker", joker: "5C" });
  const v = viewFor(x.t, null);
  assert.deepEqual([v.joker, v.wildRank], ["5C", "5"]);
  x.look("p0");
  assert.deepEqual(viewFor(x.t, "p0").players[0].hand.wild, [false, false, true]);
  assert.equal(viewFor(x.t, "p0").players[0].hand.detail, "Sequence 10 9 8");
  x.ok("p1", "show"); x.end();
  assert.equal(x.t.results[0].winners[0].id, "p0");
  const y = table([TRAIL, WEAK], { variation: "muflis" });
  y.ok("p1", "show"); y.end();
  assert.equal(y.t.results[0].winners[0].id, "p1");
});

test("leaving, sitting out and the clock all pack; the second missed turn in a row sits a player out", () => {
  const x = table([WEAK, PAIR, RUN]);
  assert.ok(removePlayer(x.t, "p1", x.ctx).ok); x.sum();
  assert.equal(x.t.turn.id, "p2");
  assert.equal(viewFor(x.t, null).pot, 30, "the boot stays in the pot");
  assert.ok(sitOut(x.t, "p2", true, x.ctx).ok);
  assert.equal(x.t.phase, "pay"); x.sum();
  assert.ok(addPlayer(x.t, "p1", 1).ok);
  assert.equal(x.p("p1").chips, 990, "back with the same chips");
  const y = table([WEAK, PAIR], { turnTime: 15 });
  y.p("p1").timeouts = 1;
  y.go();
  assert.ok(y.p("p1").sittingOut && y.p("p1").state === "packed" && y.t.phase === "pay");
});

test("settings: only listed values, counted from the next hand", () => {
  assert.ok(cleanSettings({ boot: 500 }).ok);
  assert.equal(cleanSettings({ boot: 500 }).settings.buyIn, 5000);
  for (const bad of [null, [], { boot: 7 }, { potLimit: 3 }, { turnTime: 1 }, { variation: "x" }, { buyIn: 12 }, { buyIn: 10 }, { nope: 1 }, { __proto__: null, constructor: 1 }]) assert.equal(cleanSettings(bad).ok, false);
  const x = table([WEAK, PAIR]);
  assert.ok(setSettings(x.t, { variation: "muflis", boot: 50 }).ok);
  const v = viewFor(x.t, "p0");
  assert.deepEqual([v.settings.variation, v.nextSettings.variation, x.t.stake], ["classic", "muflis", 10]);
});

const strip = (t, viewer) => { // every card this viewer has a right to
  const out = new Set(), me = t.players.find((p) => p.id === viewer);
  const of = (p) => p.places.forEach((i) => out.add(t.deck[i]));
  if (t.joker) out.add(t.deck[t.dealt * 3]);
  for (const p of t.players) if (p.places && (p.shown || (p === me && p.seen))) of(p);
  if (t.side?.step === "compare" && [t.side.asker, t.side.target].includes(viewer)) for (const p of t.players) if ([t.side.asker, t.side.target].includes(p.id)) of(p);
  return out;
};

test("4,000 random hands: chips never appear or vanish, nothing leaks, every hand ends, the best hand wins", () => {
  let seed = 20261230;
  const rng = () => (seed = (seed * 48271) % 2147483647) / 2147483647, pick = (l) => l[Math.floor(rng() * l.length)];
  const seenKinds = new Set(), moves = new Set();
  let hands = 0, sidePots = 0, backs = 0;
  for (let game = 0; hands < 4000; game++) {
    const boot = pick(BOOTS.slice(0, 4));
    const t = createTable({ settings: { variation: pick(["classic", "muflis", "ak47", "joker"]), boot, potLimit: pick(POT_LIMITS), turnTime: pick([15, 0]), buyIn: boot * pick([10, 20, 100]) } });
    const ctx = { now: 1, deck: () => newDeck() }, n = 2 + Math.floor(rng() * 7);
    for (let i = 0; i < n; i++) addPlayer(t, `p${i}`, i);
    for (let step = 0; step < 900 && hands < 4000; step++) {
      const before = JSON.stringify(t), r = rng(), id = pick([...Array(8).keys()].map((i) => `p${i}`)), turn = viewFor(t, null).turn?.id;
      let out = null;
      if (r < 0.04) out = look(t, id, ctx);
      else if (r < 0.05) out = removePlayer(t, id, ctx);
      else if (r < 0.06) out = addPlayer(t, id, Math.floor(rng() * 8));
      else if (r < 0.07) out = rebuy(t, id);
      else if (r < 0.08) out = sitOut(t, id, rng() < 0.5, ctx);
      else if (r < 0.09) out = show(t, id);
      else if (r < 0.1) out = act(t, id, { move: pick(["pack", "bet", "double", "show", "side", "accept", "decline", "x"]), amount: pick([10, 20, 40, -5, 2.5, null]) }, ctx);
      else if (r < 0.11) out = setSettings(t, { variation: pick(["classic", "muflis", "ak47", "joker"]) });
      else if (turn && r < 0.97) {
        const v = viewFor(t, turn);
        if (!v.can.answer && r < 0.3) look(t, turn, ctx);
        const w = viewFor(t, turn);
        const m = rng() < 0.6 ? botMove(w, turn, rng) : w.can.answer ? { move: pick(["accept", "decline"]) } : pick([{ move: "bet", amount: w.can.bet }, { move: "double", amount: w.can.double }, { move: "show", amount: w.can.show }, { move: "side", amount: w.can.side?.cost }].filter((x) => x.amount));
        const res = act(t, turn, m, ctx);
        assert.ok(res.ok, `${JSON.stringify(m)} ${JSON.stringify(w.can)}: ${res.error}`);
        moves.add(m.move);
        botLooks(w, turn, rng); botDelay(w, turn, rng);
      } else if (nextDeadline(t) !== null) { ctx.now = Math.max(ctx.now, nextDeadline(t)); tick(t, ctx); }
      else if (turn) act(t, turn, { move: viewFor(t, turn).can.answer ? "decline" : "pack" }, ctx);
      else for (const p of t.players) { if (!p.chips) rebuy(t, p.id); sitOut(t, p.id, false, ctx); }
      if (out && !out.ok) assert.equal(JSON.stringify(t), before, "a refusal changes nothing");
      assert.equal(onTable(t), t.bank.in - t.bank.out, "chips add up");
      assert.ok(t.players.every((p) => p.chips >= 0 && p.chips % 5 === 0 && p.total % 5 === 0));
      for (const id of new Set([null, turn ?? null, pick(t.players)?.id ?? null])) {
        const text = JSON.stringify(viewFor(t, id)).replace(/"as":\[[^\]]*\]/g, ""), ok = strip(t, id); // "as" is what a wild card stands for, not a card
        for (const [, c] of text.matchAll(/"((?:10|[2-9AJQK])[SHDC])"/g)) assert.ok(ok.has(c), `${id} was sent ${c}`);
        if (t.proof) for (const [i, salt] of t.proof.salts.entries()) assert.ok(!text.includes(salt) || ok.has(t.deck[i]));
        for (const p of viewFor(t, id).players) if (p.hand) assert.ok(p.cards.every((c) => ok.has(c)));
      }
      if (t.phase === "pay" && JSON.parse(before).phase !== "pay") {
        hands++;
        seenKinds.add(t.reason);
        sidePots += t.results.length > 1;
        backs += t.returned.length > 0;
        const v = t.live.variation, joker = t.joker ? t.deck[t.dealt * 3] : null, hand = (id) => rankHand(t.players.find((p) => p.id === id).places.map((i) => t.deck[i]), v, joker);
        for (const res of t.results) {
          assert.equal(res.winners.reduce((s, w) => s + w.amount, 0), res.amount);
          if (res.beat) for (const w of res.winners) { const d = beats(hand(w.id), hand(res.beat.id), v); assert.ok(d > 0 || (d === 0 && res.tie === "payer")); }
        }
      }
    }
  }
  assert.deepEqual([...seenKinds].sort(), ["allin", "limit", "packed", "show"]);
  assert.deepEqual([...moves].sort(), ["accept", "bet", "decline", "double", "pack", "show", "side"]);
  assert.ok(sidePots > 50 && backs > 50, `${sidePots} hands with side pots, ${backs} with chips handed back`);
});

test("a bot decides from its own view only: the other hands and the deck make no difference", () => {
  const deal = (other) => { const x = table([other, PAIR, RUN]); x.look("p1"); x.look("p0"); return botMove(viewFor(x.t, "p1"), "p1", () => 0.5); };
  assert.deepEqual(deal(WEAK), deal(TRAIL));
  const blind = (mine) => { const x = table([WEAK, mine, RUN]); return botMove(viewFor(x.t, "p1"), "p1", () => 0.5); };
  assert.deepEqual(blind(TRAIL), blind("2D 3S 7C"), "a blind bot does not know its own cards");
});
