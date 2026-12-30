// Several hands at once, side bets and insurance.
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, act, addPlayer, choices, createTable, insure, pairHit, placeBet, planBets, removePlayer, restore, setDealer, setSettings, sidePays, threeHit, tick, viewFor } from "../src/blackjack.js";
import { freshCards } from "../src/fair.js";

/** A table whose shoe starts with exactly these cards ("8S 8H"), with 1,000 chips for everybody. */
function table(cards, { bank, settings, players = 1 } = {}) {
  const make = (n) => {
    const pool = freshCards(n);
    const top = cards.split(" ").map((c) => pool.splice(pool.findIndex((x) => x.slice(0, -1) === c), 1)[0]);
    return [...top, ...pool.filter((c) => /^(7|8|9)/.test(c)), ...pool.filter((c) => !/^(7|8|9)/.test(c))];
  };
  const g = createTable({ make, settings });
  for (let i = 0; i < players; i++) addPlayer(g, "p" + i, i, 1000);
  if (bank) { addPlayer(g, "d", 5, bank); assert.ok(setDealer(g, "d", true).ok); }
  return Object.assign(g, { t: 0 });
}
const who = (g, id = "p0") => g.players.find((p) => p.id === id);
const step = (g) => { g.t = g.deadline; tick(g, { now: g.t }); };
const deal = (g) => { planBets(g, { now: 0, here: new Set() }); step(g); return g; };
const finish = (g) => { for (let i = 0; i < 60 && g.phase !== "pay"; i++) step(g); assert.equal(g.phase, "pay"); return g; };
const go = (g, m, id = "p0") => act(g, id, m, { now: g.t });

test("which cards win a side bet", () => {
  const pair = (t) => pairHit(t.split(" ").map((c) => c + "0")), three = (t) => threeHit(t.split(" ").map((c) => c + "1"));
  assert.deepEqual(["8S 8S", "8S 8C", "8H 8D", "8S 8H", "KS QS", "10S JS"].map(pair), ["perfect", "coloured", "coloured", "mixed", null, null]);
  assert.deepEqual(["9H 9H 9H", "4S 5S 6S", "QD AD KD", "9H 9S 9D", "10H 8S 9D", "AS 2H 3D", "KS AH 2D", "2C 9C KC", "2C 9C KH", "5S 5S 5H", "5S 5S 9S"].map(three),
    ["suited", "straightflush", "straightflush", "trips", "straight", "straight", null, "flush", null, "trips", "flush"]);
});

test("the house keeps less than 4 percent of a side bet at every number of decks, counted over every deal there is", () => {
  for (const decks of [2, 4, 6, 8]) {
    const pays = sidePays(decks), kinds = freshCards(1).map((c) => c), N = decks * 52;
    let pair = 0, three = 0, all2 = 0, all3 = 0;
    const names = { perfect: 0, coloured: 1, mixed: 2 }, threes = { suited: 0, straightflush: 1, trips: 2, straight: 3, flush: 4 };
    kinds.forEach((a, i) => kinds.forEach((b, j) => {
      const w2 = decks * (decks - (i === j));
      const p = pairHit([a, b]);
      all2 += w2; pair += w2 * (p ? pays.pair[names[p]] : -1);
      kinds.forEach((c, k) => {
        const w3 = w2 * (decks - (i === k) - (j === k)), t = threeHit([a, b, c]);
        all3 += w3; three += w3 * (t ? pays.three[threes[t]] : -1);
      });
    }));
    assert.deepEqual([all2, all3], [N * (N - 1), N * (N - 1) * (N - 2)], "every deal is counted once");
    const edge = [-100 * pair / all2, -100 * three / all3];
    for (const e of edge) assert.ok(e > 1 && e < 4, `${decks} decks: ${edge.map((x) => x.toFixed(2))}`);
    console.log(`${decks} decks, house keeps: pairs ${edge[0].toFixed(2)}%, 21+3 ${edge[1].toFixed(2)}%`);
  }
});

test("three hands: dealt in order, played in order, each paid for itself", () => {
  // dealt: hand 1, hand 2, hand 3, dealer, and again
  const g = table("10S 5H 10D 9C KH 6D 9S 8C KC");
  assert.ok(placeBet(g, "p0", 100, { hands: 3 }).ok);
  assert.equal(viewFor(g, "p0").players[0].staked, 300);
  deal(g);
  assert.equal(who(g).chips, 700);
  assert.deepEqual(who(g).hands.map((h) => h.cards.map((c) => c.slice(0, -1)).join(" ")), ["10S KH", "5H 6D", "10D 9S"]);
  step(g);
  assert.deepEqual([g.phase, g.turn], ["play", { id: "p0", h: 0 }]);
  assert.ok(go(g, "stand").ok);
  assert.deepEqual(g.turn, { id: "p0", h: 1 });
  assert.ok(go(g, "double").ok); // 21
  assert.deepEqual(g.turn, { id: "p0", h: 2 });
  assert.ok(go(g, "stand").ok);
  finish(g); // dealer 9 + 8 = 17
  assert.deepEqual(who(g).hands.map((h) => [h.result, h.bet, h.paid]), [["win", 100, 200], ["win", 200, 400], ["win", 100, 200]]);
  assert.equal(who(g).chips, 1400);
  step(g);
  assert.deepEqual([g.phase, who(g).hands.length, who(g).boxes, who(g).last], ["bet", 0, 3, 100], "the same bet can be made again");
});

test("splitting one of several hands leaves the others alone; each can be split once", () => {
  const g = table("8S AH 10D 8H KH 9S 2C 3C");
  placeBet(g, "p0", 100, { hands: 2 });
  deal(g); step(g);
  assert.deepEqual([g.turn.h, who(g).hands[1].over], [0, true], "a blackjack on the second hand needs no turn");
  assert.ok(choices(g, "p0").split);
  assert.ok(go(g, "split").ok);
  assert.deepEqual(who(g).hands.map((h) => [h.box, h.cards.length]), [[0, 2], [0, 2], [1, 2]]);
  assert.equal(choices(g, "p0").split, false);
  const v = viewFor(g, "p0").players[0];
  assert.deepEqual(v.hands.map((h) => h.split), [true, true, false]);
  assert.equal(v.staked, 300);
  go(g, "stand"); go(g, "stand"); finish(g);
  assert.deepEqual([who(g).hands[2].result, who(g).hands[2].paid], ["blackjack", 250], "still a blackjack, still 3 to 2");
});

test("side bets are paid as soon as the deal lies open, each hand for itself", () => {
  // hand 1: 8S 8S perfect pair; hand 2: 4H 5H with the dealer's 6H, straight flush
  const g = table("8S 4H 6H 8S 5H 10C");
  assert.ok(placeBet(g, "p0", 100, { hands: 2, pair: 20, three: 10 }).ok);
  deal(g);
  assert.equal(who(g).chips, 1000 - 260);
  assert.ok(!JSON.stringify(viewFor(g, "p0")).includes("perfect"), "nothing is said before the cards have landed");
  step(g);
  assert.equal(g.phase, "side");
  const [a, b] = who(g).extras, pays = sidePays(4);
  assert.deepEqual([a.pairHit, a.pairPaid, a.threeHit, b.pairHit, b.threeHit, b.threePaid], ["perfect", 20 * (1 + pays.pair[0]), null, null, "straightflush", 10 * (1 + pays.three[1])]);
  assert.equal(who(g).chips, 740 + a.pairPaid + b.threePaid);
  assert.equal(viewFor(g, "p0").players[0].staked, 200);
  assert.equal(viewFor(g, "p0").dealer[1], null);
  step(g);
  assert.equal(g.phase, "play");
});

test("insurance: offered on an ace, costs half, pays 2 to 1, and evens out against a blackjack", () => {
  const start = (cards, opt) => { const g = table(cards, opt); assert.ok(placeBet(g, "p0", 100, { hands: 2 }).ok); deal(g); step(g); return g; };
  let g = start("10S 9H AD 9C 9S KH"); // the dealer has it
  assert.deepEqual([g.phase, viewFor(g, "p0").can.insure, viewFor(g, "p0").dealer[1]], ["insure", 100, null]);
  assert.ok(insure(g, "p0", true).ok);
  assert.equal(who(g).chips, 700);
  assert.equal(insure(g, "p0", true).ok, false, "once");
  finish(g);
  assert.deepEqual([who(g).chips, who(g).extras[0].insPaid], [1000, 150], "the bets are lost and the insurance brings them back");
  g = start("10S 9H AD 9C 9S 7H"); // it does not
  insure(g, "p0", true); step(g);
  assert.deepEqual([g.phase, who(g).chips, who(g).extras[0].insDone, who(g).extras[0].insPaid], ["play", 700, true, 0]);
  g = start("10S 9H AD 9C 9S KH"); // no answer is a no
  finish(g);
  assert.equal(who(g).chips, 800);
  g = table("AS AD KS KH"); // a blackjack with insurance is even money
  placeBet(g, "p0", 100); deal(g); step(g);
  insure(g, "p0", true); finish(g);
  assert.equal(who(g).chips, 1100);
  g = table("10S AD 9C KH"); // no chips for it: not offered, and nobody waits
  placeBet(g, "p0", 1000); deal(g); step(g);
  assert.equal(viewFor(g, "p0").can.insure, 0);
  assert.equal(insure(g, "p0", true).ok, false);
  planBets(g, { now: g.t, here: new Set(["p0"]) });
  assert.ok(g.deadline - g.t <= 1000);
  g = table("10S 10D 9C AH"); // a ten showing: no offer, looked at at once
  placeBet(g, "p0", 100); deal(g); step(g);
  assert.equal(g.phase, "wait");
});

test("insurance waits for people who are here and have not answered, and tells nobody what the hidden card is", () => {
  const views = ["KH", "7H"].map((hole) => {
    const g = table(`10S 9H AD 9C 9S ${hole}`, { players: 2 });
    placeBet(g, "p0", 100); placeBet(g, "p1", 100); deal(g); step(g);
    const end = g.deadline, plan = (...ids) => planBets(g, { now: g.t, here: new Set(ids) });
    plan("p0", "p1"); assert.equal(g.deadline, end);
    insure(g, "p0", false); plan("p0", "p1"); assert.equal(g.deadline, end, "one is still thinking");
    const v = viewFor(g, "p1");
    insure(g, "p1", true); plan("p0", "p1"); assert.ok(g.deadline < end);
    return JSON.stringify({ ...v, fair: 0 });
  });
  assert.equal(views[0], views[1]);
});

test("a player's bank: insurance and several hands are always covered, side bets are the house's", () => {
  for (const hole of ["KH", "7H"]) {
    const g = table(`AS 9H AD KC 9S ${hole}`, { bank: 300 });
    assert.equal(placeBet(g, "p0", 110, { hands: 2 }).ok, false, "two hands share what the bank can cover");
    assert.ok(placeBet(g, "p0", 100, { hands: 2, pair: 100, three: 100 }).ok);
    deal(g); step(g); step(g);
    assert.equal(g.phase, "insure");
    const sides = g.house;
    assert.equal(who(g, "d").chips, 300, "the side bets did not touch the bank");
    insure(g, "p0", true);
    for (let i = 0; i < 40 && g.phase !== "pay"; i++) step(g);
    assert.ok(who(g, "d").chips >= 0);
    assert.equal(g.house, sides);
    assert.equal(who(g).chips + who(g, "d").chips + g.house, 1300);
  }
});

test("a bet with something wrong in it is refused whole", () => {
  const g = table("2S");
  for (const [n, more] of [[100, { hands: 4 }], [100, { hands: 0 }], [100, { hands: 1.5 }], [100, { hands: null }], [100, { hands: "2" }], [100, { pair: 5 }], [100, { pair: -10 }], [100, { three: 110 }], [100, { pair: NaN }], [400, { hands: 3 }], [300, { hands: 3, pair: 50 }]]) {
    assert.equal(placeBet(g, "p0", n, more).ok, false, JSON.stringify([n, more]));
    assert.equal(who(g).bet, 0);
  }
  assert.ok(placeBet(g, "p0", 300, { hands: 3, pair: 30 }).ok);
  assert.ok(setSettings(g, { hands: 1, sideBets: false }).ok);
  assert.deepEqual([who(g).bet, who(g).boxes, who(g).pair], [0, 1, 0], "a bet the new settings do not allow comes back");
  assert.equal(placeBet(g, "p0", 100, { hands: 2 }).error, "This table plays one hand each.");
  assert.equal(placeBet(g, "p0", 100, { pair: 10 }).error, "This table has no side bets.");
  assert.deepEqual([DEFAULTS.hands, DEFAULTS.sideBets], [3, true]);
});

test("nobody can take the last cards of a shoe with extra hands before the others have bet", () => {
  const g = table("2S", { players: 6, settings: { decks: 2 } });
  assert.ok(placeBet(g, "p0", 10, { hands: 3 }).ok);
  assert.ok(placeBet(g, "p1", 10, { hands: viewFor(g, "p1").can.hands }).ok);
  for (const id of ["p2", "p3", "p4", "p5"]) assert.ok(placeBet(g, id, 10, { hands: viewFor(g, id).can.hands }).ok, id);
  assert.ok(g.players.every((p) => p.bet), "everybody plays");
});

test("leaving, saving and a damaged table keep every chip of the new bets", () => {
  for (const at of ["deal", "side", "insure", "play"]) {
    const g = table("8S 4H AD 8S 5H 6C", { players: 2 });
    placeBet(g, "p0", 100, { hands: 2, pair: 20, three: 10 }); 
    deal(g);
    if (at !== "deal") step(g);
    if (at === "insure" || at === "play") step(g);
    if (at === "insure") insure(g, "p0", true);
    if (at === "play") step(g);
    assert.equal(g.phase, at);
    const back = restore(JSON.parse(JSON.stringify(g)));
    assert.deepEqual(back, JSON.parse(JSON.stringify(g)), at + ": a sound table is used as it is");
    const p = who(g), whole = p.chips + viewFor(g, "p0").players[0].staked;
    assert.equal(who(restore(JSON.parse(JSON.stringify(g)), { force: true })).chips, whole, at + ": what was not settled comes back");
    removePlayer(g, "p0", { now: g.t });
    assert.equal(g.phase, "bet", "nobody is left in the hand, so it is played out");
    assert.equal(g.book.p0.out - g.book.p0.bought + g.house, 0, at);
  }
});
