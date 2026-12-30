import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import WebSocket from "ws";
import {
  BUY, DEFAULTS, SPOTS, TIME, act, addPlayer, botBet, botMove, buyIn, choices, cleanSettings, createTable, insure, mostBet, patchSettings, placeBet,
  planBets, pressDeal, rebuy, removePlayer, restore, score, setDealer, setSettings, tick, viewFor, worstCase,
} from "../src/blackjack.js";
import { BlackjackRoom } from "../src/blackjack-room.js";
import { checkShoe, freshCards, makeShoe } from "../src/fair.js";
import { startServer } from "../src/server.js";

const lcg = (s) => () => ((s = (s * 48271) % 2147483647) / 2147483647);
const rankOf = (c) => c.slice(0, -2);
/** A whole, honest shoe whose first cards have the ranks listed, in the order they are dealt. Later shoes are shuffled. */
function rig(ranks, decks = 4) {
  let first = true;
  return (n) => {
    if (!first) return makeShoe(n);
    first = false;
    const pool = freshCards(decks);
    const top = (ranks ? ranks.split(" ") : []).map((r) => pool.splice(pool.findIndex((c) => rankOf(c) === r), 1)[0]);
    return [...top, ...pool];
  };
}
/** A table whose next cards are the ones listed. bank: chips of a player dealer "d", or nothing for the house. */
function table(cards, bets = [100], { bank, settings } = {}) {
  const g = createTable({ make: rig(cards, settings?.decks), settings });
  bets.forEach((b, i) => addPlayer(g, "p" + i, i, 1000));
  if (bank) { addPlayer(g, "d", 5, bank); assert.deepEqual(setDealer(g, "d", true), { ok: true }); }
  bets.forEach((b, i) => assert.deepEqual(placeBet(g, "p" + i, b), { ok: true }));
  return Object.assign(g, { t: 0 });
}
const everyone = (g) => new Set(g.players.map((p) => p.id));
const step = (g) => { g.t = g.deadline; tick(g, { now: g.t }); };
const begin = (g) => { planBets(g, { now: 0, here: new Set() }); step(g); step(g); return g; };
const finish = (g) => { for (let i = 0; i < 60 && g.phase !== "pay"; i++) step(g); assert.equal(g.phase, "pay"); return g; };
const go = (g, id, m) => act(g, id, m, { now: g.t });
const who = (g, id) => g.players.find((p) => p.id === id);
const tableCards = (g) => [...g.dealer, ...g.players.flatMap((p) => p.hands.flatMap((h) => h.cards))];

/** Nothing secret may be anywhere in what is sent: not the salt, not the hole card, not one unseen card. */
function assertNoSecrets(g, sent, note = "") {
  const copy = JSON.parse(JSON.stringify(sent));
  const fair = copy.fair ?? copy.room?.game?.fair ?? copy.game?.fair;
  assert.ok(fair, "the view has a fair block " + note);
  assert.equal(fair.seal, g.shoe.seal);
  if (fair.last) {
    assert.ok(fair.last.shoeNo < g.shoe.no && fair.last.salt !== g.shoe.salt && fair.last.seal !== g.shoe.seal, "only a finished shoe is published " + note);
    delete fair.last; // the same card names live in every shoe, so the old list is looked at apart
  }
  const text = JSON.stringify(copy);
  assert.ok(!text.includes(g.shoe.salt), "salt " + note);
  assert.ok(!/"(salt|cards\w*)":\s*"/.test(text.replace(/"cards":\[/g, "")), "no stray secret field " + note);
  const hidden = g.shoe.cards.slice(g.shoe.used);
  if (["deal", "side", "insure", "play", "wait"].includes(g.phase)) hidden.push(g.dealer[1]);
  for (const c of hidden) assert.ok(!text.includes(`"${c}"`), `hidden card ${c} in phase ${g.phase} ${note}`);
}

test("scores aces both ways", () => {
  for (const [c, total, soft] of [["AS0 KH0", 21, true], ["AS0 AH0", 12, true], ["AS0 AH0 9C0", 21, true], ["AS0 9H0 5C0", 15, false], ["KS0 QH0 5C0", 25, false], ["10S0 7H0", 17, false]])
    assert.deepEqual(score(c.split(" ")), { total, soft });
});

test("settings: defaults, good patches, and bad ones refused whole with a sentence", () => {
  assert.deepEqual(DEFAULTS, { decks: 4, minBuy: 500, maxBuy: 5000, minBet: 10, maxBet: 1000, rebuy: true, turnTime: 25, playerDealer: true, hands: 3, sideBets: true });
  assert.deepEqual(createTable().settings, DEFAULTS);
  for (const patch of [{ decks: 2 }, { decks: 8, turnTime: 0 }, { minBuy: 100, maxBuy: 100000, maxBet: 100000 }, { minBet: 500, maxBet: 500 }, { rebuy: false, playerDealer: false }, { turnTime: 40 }, {}]) {
    const out = patchSettings(DEFAULTS, patch);
    assert.ok(out.ok, JSON.stringify(patch));
    assert.deepEqual(out.settings, { ...DEFAULTS, ...patch });
  }
  for (const patch of [
    { decks: 3 }, { decks: "4" }, { decks: 1 }, { minBuy: 90 }, { minBuy: 105 }, { minBuy: 6000 }, { maxBuy: 100010 }, { maxBuy: 400 }, { minBet: 0 }, { minBet: 15 },
    { minBet: 2000 }, { maxBet: 5010 }, { maxBet: 5 }, { maxBet: 10.5 }, { rebuy: 1 }, { turnTime: 30 }, { turnTime: null }, { playerDealer: "yes" }, { hands: 0 }, { hands: 4 }, { hands: "2" }, { sideBets: 1 },
    { decks: 6, maxBet: 999999 }, null, "x", 5, [],
  ]) {
    const out = patchSettings(DEFAULTS, patch);
    assert.equal(out.ok, false, JSON.stringify(patch));
    assert.ok(typeof out.error === "string" && out.error.length > 10);
  }
  // A patch that is half good changes nothing.
  const g = createTable();
  assert.equal(setSettings(g, { decks: 6, maxBet: 999999 }).ok, false);
  assert.deepEqual(g.settings, DEFAULTS);
  assert.equal(patchSettings(DEFAULTS, { decks: 4 }).same, true);
  for (const junk of [null, 5, { decks: 1, mode: "same", timer: 30 }, { minBet: 50, maxBet: 20 }, { __proto__: { decks: 8 } }]) assert.deepEqual(cleanSettings(junk), DEFAULTS);
  assert.deepEqual(cleanSettings({ decks: 8, other: 1 }), { ...DEFAULTS, decks: 8 });
});

test("buy-in at the chair and buying more", () => {
  assert.equal(BUY, 1000);
  assert.deepEqual(buyIn(DEFAULTS, undefined), { ok: true, amount: 1000 });
  assert.deepEqual(buyIn({ ...DEFAULTS, minBuy: 2000 }, undefined), { ok: true, amount: 2000 });
  assert.deepEqual(buyIn({ ...DEFAULTS, minBuy: 100, maxBuy: 300 }, null), { ok: true, amount: 300 });
  assert.deepEqual(buyIn(DEFAULTS, 500), { ok: true, amount: 500 });
  assert.deepEqual(buyIn(DEFAULTS, 5000), { ok: true, amount: 5000 });
  for (const bad of [490, 5010, 505, "1000", 1000.5, NaN, -500, 0, true, {}]) assert.equal(buyIn(DEFAULTS, bad).ok, false, String(bad));
  const g = createTable({ settings: { minBet: 50 } });
  addPlayer(g, "a", 0, 2000);
  assert.deepEqual([who(g, "a").chips, who(g, "a").bought], [2000, 2000]);
  assert.equal(rebuy(g, "a", 500).error, "You still have chips.");
  who(g, "a").chips = 40;
  assert.equal(viewFor(g, "a").can.rebuy, true);
  for (const bad of [490, 5010, 505, "500", null]) assert.equal(rebuy(g, "a", bad).ok, false);
  assert.equal(rebuy(g, "zz", 500).ok, false);
  assert.ok(rebuy(g, "a", 500).ok);
  assert.deepEqual([who(g, "a").chips, who(g, "a").bought], [540, 2500]);
  assert.equal(viewFor(g, "a").can.rebuy, false);
  who(g, "a").chips = 0;
  setSettings(g, { rebuy: false });
  assert.equal(rebuy(g, "a", 500).ok, false);
  assert.equal(viewFor(g, "a").can.rebuy, false);
  // not in the middle of a hand
  const b = begin(table("K 9 5 9"));
  who(b, "p0").chips = 0;
  assert.equal(rebuy(b, "p0", 500).ok, false);
});

// cards: player, dealer up, player, dealer hole, then draws
const PAYOUTS = [
  ["K 9 Q 9", ["stand"], "win", 100], ["K 9 8 9", ["stand"], "push", 0], ["K 10 7 9", ["stand"], "lose", -100],
  ["K 9 6 9 Q", ["hit"], "bust", -100], ["A 9 K 9", [], "blackjack", 150], ["A A K K", [], "push", 0],
  ["9 A 9 K", [], "lose", -100], ["6 9 5 9 K", ["double"], "win", 200], ["6 9 5 9 2 10", ["double"], "lose", -200], ["K 6 Q 10 K", ["stand"], "win", 100],
  ["5 10 6 9 Q", ["hit"], "win", 100], ["K 6 9 A", ["stand"], "win", 100], ["A 9 9 9 A", ["hit"], "win", 100], ["6 9 5 9 7", ["double"], "push", 0],
];
test("every result pays the right amount from the house", () => {
  for (const [cards, moves, result, net] of PAYOUTS) {
    const g = begin(table(cards));
    assert.equal(viewFor(g, "p0").coverLeft, null);
    for (const m of moves) assert.ok(go(g, "p0", m).ok, cards + m);
    finish(g);
    assert.equal(g.players[0].hands[0].result, result, cards);
    assert.equal(g.players[0].chips, 1000 + net, cards);
  }
});

test("every result pays the right amount from a player's bank, and no chip is made or lost", () => {
  for (const [cards, moves, result, net] of PAYOUTS) {
    const g = begin(table(cards, [100], { bank: 800 }));
    assert.equal(who(g, "d").hands.length, 0);
    assert.equal(who(g, "p0").chips + who(g, "d").chips + who(g, "p0").hands[0].bet, 1800);
    for (const m of moves) assert.ok(go(g, "p0", m).ok, cards + m);
    finish(g);
    assert.equal(who(g, "p0").hands[0].result, result, cards);
    assert.equal(who(g, "p0").chips, 1000 + net, cards);
    assert.equal(who(g, "d").chips, 800 - net, cards);
    step(g);
    assert.equal(g.phase, "bet");
    assert.equal(g.dealerId, "d");
    assert.equal(who(g, "p0").chips + who(g, "d").chips, 1800);
  }
  // split against a bank: both hands settle against it
  const g = begin(table("8 9 8 9 K 3 K", [100], { bank: 800 }));
  assert.ok(go(g, "p0", "split").ok);
  go(g, "p0", "stand"); go(g, "p0", "hit");
  finish(g);
  assert.deepEqual(who(g, "p0").hands.map((h) => h.result), ["push", "win"]);
  assert.deepEqual([who(g, "p0").chips, who(g, "d").chips], [1100, 700]);
});

test("split plays both hands, aces get one card, 21 after a split is not blackjack", () => {
  let g = begin(table("8 9 8 9 K 3 K"));
  assert.ok(choices(g, "p0").split);
  assert.ok(go(g, "p0", "split").ok);
  assert.deepEqual(g.players[0].hands.map((h) => h.cards.length), [2, 2]);
  assert.equal(choices(g, "p0").split, false);
  go(g, "p0", "stand");
  assert.equal(g.turn.h, 1);
  go(g, "p0", "hit");
  finish(g);
  assert.deepEqual(g.players[0].hands.map((h) => h.result), ["push", "win"]);
  assert.equal(g.players[0].chips, 1100);
  g = begin(table("A 9 A 9 5 K"));
  go(g, "p0", "split");
  assert.notEqual(g.phase, "play");
  finish(g);
  assert.deepEqual(g.players[0].hands.map((h) => h.result).sort(), ["lose", "win"]);
  assert.equal(g.players[0].chips, 1000);
});

test("dealer stands on every 17 and does not draw when everybody is out", () => {
  let g = finish((() => { const x = begin(table("K A Q 6")); go(x, "p0", "stand"); return x; })());
  assert.equal(g.dealer.length, 2);
  g = finish((() => { const x = begin(table("K 5 6 6 Q")); go(x, "p0", "hit"); return x; })());
  assert.equal(g.dealer.length, 2);
});

test("bad moves are refused and change nothing", () => {
  const g = createTable({ settings: { minBet: 20, maxBet: 500 } });
  addPlayer(g, "a", 0, 1000);
  for (const x of [-10, 5, 10, 10.5, 1e9, "50", NaN, null, 510, 1010, undefined, {}]) assert.equal(placeBet(g, "a", x).ok, false, String(x));
  assert.equal(placeBet(g, "zz", 20).ok, false);
  assert.equal(who(g, "a").bet, 0);
  assert.ok(placeBet(g, "a", 500).ok);
  assert.ok(placeBet(g, "a", 0).ok, "0 takes the bet back");
  const b = begin(table("K 9 5 9", [600]));
  const before = JSON.stringify(b);
  for (const [id, m] of [["p0", "double"], ["p0", "split"], ["p0", "x"], ["zz", "hit"], ["p0", undefined]]) assert.equal(go(b, id, m).ok, false);
  assert.equal(placeBet(b, "p0", 10).ok, false);
  assert.equal(pressDeal(b, "p0", { now: 0 }).ok, false);
  assert.equal(setDealer(b, "p0", true).ok, false);
  assert.equal(JSON.stringify(b), before);
  assert.equal(b.players[0].chips, 400);
});

test("the table says how many decks, how many cards are left, and deals from the front of the sealed shoe", () => {
  for (const decks of [2, 4, 6, 8]) {
    const g = createTable({ settings: { decks } });
    addPlayer(g, "a", 0, 1000);
    const v = viewFor(g, "a");
    assert.equal(v.decks, decks);
    assert.deepEqual(v.shoe, { left: decks * 52, total: decks * 52 });
    assert.equal(v.fair.shoeNo, 1);
    assert.match(v.fair.seal, /^[0-9a-f]{64}$/);
    assert.equal(v.fair.last, null);
    assert.ok(checkShoe(g.shoe));
    const order = [...g.shoe.cards];
    placeBet(g, "a", 10);
    begin(Object.assign(g, { t: 0 }));
    assert.deepEqual([g.players[0].hands[0].cards[0], g.dealer[0], g.players[0].hands[0].cards[1], g.dealer[1]], order.slice(0, 4));
    assert.deepEqual(viewFor(g, "a").shoe, { left: decks * 52 - 4, total: decks * 52 });
    assert.deepEqual(g.shoe.cards, order);
  }
});

test("the reshuffle point: no round can ever run the shoe dry", () => {
  // Worked by hand for 2 decks and a full table: 8 aces to 8 sevens and 4 eights fit in 256 points, plus the last card of 13 hands.
  assert.equal(worstCase(2, 6), 73);
  assert.equal(worstCase(2, 1), 29);
  for (const decks of [2, 4, 6, 8]) for (let n = 1; n <= SPOTS; n++) {
    assert.ok(worstCase(decks, n) < decks * 52, `${decks} decks, ${n} hands`);
    if (n > 1) assert.ok(worstCase(decks, n) > worstCase(decks, n - 1));
  }
  // The longest round the rules allow, built by brute force from the lowest cards, never beats the bound.
  for (const decks of [2, 4, 6, 8]) for (let n = 1; n <= SPOTS; n++) {
    const low = freshCards(decks).map((c) => (rankOf(c) === "A" ? 1 : Math.min(10, Number(rankOf(c)) || 10))).sort((a, b) => a - b);
    let used = 0;
    for (const cap of [...Array(n * 2).fill(20), 16]) { let sum = 0; while (sum + low[used] <= cap) sum += low[used++]; used++; }
    assert.ok(used <= worstCase(decks, n), `${decks} decks, ${n} hands: ${used} > ${worstCase(decks, n)}`);
  }
  // A table reshuffles when the cards left could not serve everybody sitting there, and never under a quarter of the shoe.
  for (const [decks, seats, need] of [[2, 6, 73], [2, 1, 29], [8, 1, 104], [6, 6, 112], [4, 3, 65]]) {
    const g = Object.assign(createTable({ settings: { decks, hands: 1 } }), { t: 0 });
    for (let i = 0; i < seats; i++) addPlayer(g, "p" + i, i, 1000);
    const roundEndingWith = (left) => {
      placeBet(g, "p0", 10);
      begin(g);
      if (g.phase === "play") go(g, "p0", "stand");
      finish(g);
      g.shoe.used = g.shoe.cards.length - left;
      step(g);
    };
    roundEndingWith(need);
    assert.deepEqual([g.shoe.no, g.shuffled], [1, false], `${decks} decks, ${seats} seats: ${need} left is enough`);
    assert.ok(viewFor(g, "p0").can.bet > 0);
    roundEndingWith(need - 1);
    assert.deepEqual([g.shoe.no, g.shuffled, g.shoe.used], [2, true, 0], `${decks} decks, ${seats} seats: ${need - 1} left is a new shoe`);
  }
  // Somebody who sits down after the bets, when the cards left cannot serve one more, plays from the next hand.
  const g = createTable({ settings: { decks: 2, hands: 1 } });
  addPlayer(g, "a", 0, 1000); addPlayer(g, "b", 1, 1000);
  g.shoe.used = 104 - worstCase(2, 2);
  placeBet(g, "a", 10);
  addPlayer(g, "c", 2, 1000);
  assert.ok(placeBet(g, "b", 10).ok);
  assert.equal(placeBet(g, "c", 10).error, "The shoe is nearly done. You are in from the next hand.");
  assert.equal(viewFor(g, "c").can.bet, 0);
  assert.equal(g.shoe.no, 1, "no new shoe once a bet is down");
});

test("a new shoe is sealed before any bet, and the old one is published and proves itself", () => {
  const g = createTable({ settings: { decks: 2, hands: 1 } });
  for (let i = 0; i < 3; i++) addPlayer(g, "p" + i, i, 100000);
  let now = 0;
  const seen = new Map(); // shoe number -> cards that were on the table
  const seals = new Map();
  for (let r = 0; r < 60; r++) {
    const v = viewFor(g, "p0");
    assert.ok(!seals.has(v.fair.shoeNo) || seals.get(v.fair.shoeNo) === v.fair.seal, "the seal never changes during a shoe");
    seals.set(v.fair.shoeNo, v.fair.seal);
    for (const p of g.players) assert.ok(placeBet(g, p.id, 10).ok);
    planBets(g, { now, here: everyone(g) });
    const mine = seen.get(g.shoe.no) ?? seen.set(g.shoe.no, []).get(g.shoe.no);
    for (let i = 0; g.phase !== "pay"; i++) {
      assert.ok(i < 200);
      if (g.phase === "play") act(g, g.turn.id, botMove(viewFor(g, g.turn.id), g.turn.id), { now });
      else { now = g.deadline; tick(g, { now }); }
    }
    // everything on the table is the next stretch of the sealed order: nothing skipped, nothing twice
    assert.deepEqual(tableCards(g).sort(), g.shoe.cards.slice(mine.length, g.shoe.used).sort());
    mine.push(...g.shoe.cards.slice(mine.length, g.shoe.used));
    now = g.deadline; tick(g, { now });
    assert.equal(g.phase, "bet");
  }
  assert.ok(g.shoe.no > 5, "a 2 deck shoe at a table of 3 ends many times in 60 rounds");
  const last = viewFor(g, null).fair.last;
  assert.equal(last.shoeNo, g.shoe.no - 1);
  assert.equal(last.seal, seals.get(last.shoeNo), "the published shoe is the one whose seal was shown before the bets");
  assert.ok(checkShoe(last));
  assert.deepEqual(last.cards.slice(0, last.used), seen.get(last.shoeNo), "used counts the cards that left the shoe, in order");
  assert.ok(last.used > 104 - worstCase(2, 3) && last.used < 104);
  assert.equal(checkShoe({ ...last, cards: [last.cards[1], last.cards[0], ...last.cards.slice(2)] }), false, "a changed order does not fit the seal");
  assert.ok(!JSON.stringify(viewFor(g, "p0")).includes(g.shoe.salt));
});

test("if a shoe does run out in the middle of a hand, every bet goes back and a new sealed shoe starts", () => {
  // It cannot happen in play, the reshuffle point forbids it, so the test empties the shoe by hand.
  for (const [at, cards, keep] of [["hit", "5 9 6 7", 0], ["double", "5 9 6 7", 0], ["split", "8 9 8 7", 1], ["dealer", "K 6 Q 6", 0]]) {
    const g = begin(table(cards, [100]));
    const sealed = { seal: g.shoe.seal, cards: [...g.shoe.cards] };
    assert.equal(g.turn.id, "p0");
    if (at === "dealer") assert.ok(go(g, "p0", "stand").ok);
    g.shoe.used = g.shoe.cards.length - keep;
    if (at === "dealer") { for (let i = 0; i < 10 && g.phase !== "pay"; i++) step(g); }
    else assert.ok(go(g, "p0", at).ok);
    assert.equal(g.phase, "pay", at);
    assert.equal(viewFor(g, "p0").voided, true);
    assert.equal(g.players[0].chips, 1000, at);
    assert.ok(g.players[0].hands.every((h) => h.result === "push" && h.paid === h.bet));
    const on = tableCards(g);
    assert.ok(on.length === 4 && new Set(on).size === 4, "no card was dealt that was not there, none twice");
    step(g);
    assert.deepEqual([g.phase, g.voided, g.shoe.no, g.shoe.used, g.shuffled], ["bet", false, 2, 0, true]);
    assert.equal(g.last.seal, sealed.seal);
    assert.ok(checkShoe(g.last) && checkShoe(g.shoe));
    assert.deepEqual(g.last.cards, sealed.cards);
  }
  // against a player's bank too: nothing moves
  const g = begin(table("5 9 6 7", [100], { bank: 500 }));
  g.shoe.used = g.shoe.cards.length;
  go(g, "p0", "hit");
  assert.deepEqual([g.phase, who(g, "p0").chips, who(g, "d").chips], ["pay", 1000, 500]);
});

test("the hole card, the shoe and the salt never leave the server early, for anybody, in any phase", () => {
  for (const bank of [0, 900]) {
    const g = table("5 9 6 8 4 K 3", [100, 100], { bank });
    const ids = [...g.players.map((p) => p.id), null, "stranger"];
    const look = () => { for (const id of ids) assertNoSecrets(g, viewFor(g, id), String(id)); };
    look();
    planBets(g, { now: 0, here: everyone(g) }); look();
    step(g); look();
    assert.deepEqual(viewFor(g, bank ? "d" : "p0").dealer, [g.dealer[0], null], "the player dealer sees no more than anybody");
    step(g); look();
    go(g, "p0", "hit"); look();
    go(g, "p0", "stand"); look();
    go(g, "p1", "stand"); look();
    assert.equal(g.phase, "wait");
    assert.equal(viewFor(g, "d").dealer[1], null);
    step(g); look();
    assert.equal(viewFor(g, null).dealer[1], g.dealer[1]);
    finish(g); look();
    step(g); look();
  }
  // every field of a view is one the rules chose to send
  const g = begin(table("5 9 6 8"));
  g.players[0].secret = "x"; g.players[0].hands[0].secret = "y"; g.secret = "z";
  const v = viewFor(g, "p0");
  assert.ok(!JSON.stringify(v).includes("secret"));
  assert.deepEqual(Object.keys(v).sort(), ["can", "coverLeft", "deadline", "dealer", "dealerId", "decks", "fair", "pace", "pays", "phase", "players", "round", "settings", "shoe", "shuffled", "turn", "voided"]);
  assert.deepEqual(Object.keys(v.players[0]).sort(), ["bet", "bought", "boxes", "chips", "extras", "gone", "hands", "id", "last", "out", "pair", "said", "spot", "staked", "three"]);
  assert.deepEqual(Object.keys(v.players[0].hands[0]).sort(), ["bet", "box", "cards", "over", "paid", "result", "split"]);
  assert.deepEqual(Object.keys(v.can).sort(), ["bet", "deal", "dealer", "double", "hands", "hit", "insure", "rebuy", "split", "stand"]);
  assert.deepEqual(Object.keys(v.fair).sort(), ["last", "seal", "shoeNo"]);
  assert.deepEqual(Object.keys(v.shoe).sort(), ["left", "total"]);
});

test("a player takes the dealer's place: who may, when, and what the view says", () => {
  const g = createTable();
  for (const id of ["a", "b", "c"]) addPlayer(g, id, "abc".indexOf(id), 1000);
  assert.equal(viewFor(g, "a").can.dealer, true);
  assert.equal(viewFor(g, null).can.dealer, false);
  assert.equal(setDealer(g, "zz", true).ok, false);
  assert.equal(setDealer(g, "a", "yes").ok, false);
  assert.equal(setDealer(g, "a", false).error, "You are not the dealer.");
  placeBet(g, "a", 100);
  assert.ok(setDealer(g, "a", true).ok);
  assert.deepEqual([g.dealerId, who(g, "a").bet, viewFor(g, "b").dealerId], ["a", 0, "a"]);
  assert.equal(placeBet(g, "a", 10).error, "The dealer does not bet.");
  assert.equal(setDealer(g, "b", true).error, "Somebody is the dealer already.");
  assert.equal(viewFor(g, "b").can.dealer, false);
  assert.equal(viewFor(g, "a").can.dealer, false);
  assert.equal(viewFor(g, "a").can.bet, 0);
  assert.ok(setDealer(g, "a", false).ok);
  assert.equal(g.dealerId, null);
  // too few chips, or a table that does not allow it
  who(g, "b").chips = 20;
  assert.equal(setDealer(g, "b", true).error, "You need 30 chips to be the dealer.");
  assert.equal(viewFor(g, "b").can.dealer, false);
  setSettings(g, { playerDealer: false });
  assert.equal(setDealer(g, "a", true).ok, false);
  assert.equal(viewFor(g, "a").can.dealer, false);
  setSettings(g, { playerDealer: true });
  // bets already down that the newcomer could not cover
  who(g, "b").chips = 1000;
  placeBet(g, "b", 400); placeBet(g, "c", 400);
  assert.equal(setDealer(g, "a", true).ok, false, "1000 chips cover 330 each for two players");
  placeBet(g, "b", 330); placeBet(g, "c", 330);
  assert.ok(setDealer(g, "a", true).ok);
  // not in the middle of a hand
  const b = begin(table("K 9 5 9", [100]));
  addPlayer(b, "x", 4, 1000);
  assert.equal(setDealer(b, "x", true).ok, false);
});

test("a player's bank covers the worst case: an equal share for each player, whoever is first", () => {
  const g = createTable({ make: rig("5 8 9 6 8 9") });
  addPlayer(g, "p0", 0, 1000); addPlayer(g, "p1", 1, 1000); addPlayer(g, "d", 5, 600);
  assert.ok(setDealer(g, "d", true).ok);
  // 600 chips pay 3 to 2 on 400 of bets: 200 for each of the two players, however fast the other one is
  for (const id of ["p0", "p1"]) assert.deepEqual([viewFor(g, id).coverLeft, viewFor(g, id).can.bet, mostBet(g, id)], [200, 200, 200]);
  assert.equal(placeBet(g, "p1", 210).error, "The dealer's chips cover a bet of 200 for each player.");
  assert.ok(placeBet(g, "p1", 200).ok);
  assert.deepEqual([viewFor(g, "p0").coverLeft, viewFor(g, "p0").can.bet], [200, 200], "a full bet by one takes nothing from the other");
  assert.ok(placeBet(g, "p0", 200).ok);
  // a third player sits down: the shares shrink for everybody alike, and bets come down to them
  addPlayer(g, "p2", 2, 1000);
  assert.deepEqual(g.players.map((p) => p.bet), [130, 130, 0, 0]);
  assert.equal(viewFor(g, "p2").coverLeft, 130);
  removePlayer(g, "p2", { now: 0 });
  placeBet(g, "p0", 200); placeBet(g, "p1", 200);
  Object.assign(g, { t: 0 });
  begin(g);
  assert.equal(g.share, 300);
  // p0 has 11: a double costs the bank 400 at worst, their share is 300
  assert.deepEqual([g.turn.id, score(who(g, "p0").hands[0].cards).total], ["p0", 11]);
  assert.equal(viewFor(g, "p0").coverLeft, 100);
  assert.equal(viewFor(g, "p0").can.double, false);
  assert.equal(go(g, "p0", "double").error, "The dealer's chips cannot cover that.");
  go(g, "p0", "stand");
  assert.equal(viewFor(g, "p1").can.split, false);
  assert.equal(go(g, "p1", "split").error, "The dealer's chips cannot cover that.");
  go(g, "p1", "stand");
  finish(g);
  assert.ok(who(g, "d").chips >= 0);
  assert.equal(g.players.reduce((n, p) => n + p.chips, 0), 2600);
  // with a smaller bet the same double is covered
  const h = begin(table("5 9 6 9 K", [100], { bank: 600 }));
  assert.equal(viewFor(h, "p0").coverLeft, 500);
  assert.equal(viewFor(h, "p0").can.double, true);
  assert.ok(go(h, "p0", "double").ok);
  finish(h);
  assert.deepEqual([who(h, "p0").chips, who(h, "d").chips], [1200, 400]);
  // a bank that cannot cover the smallest bet for everybody
  const s = createTable({ settings: { minBet: 100 } });
  addPlayer(s, "a", 0, 1000); addPlayer(s, "b", 1, 1000); addPlayer(s, "d", 5, 310);
  assert.ok(setDealer(s, "d", true).ok);
  assert.equal(placeBet(s, "a", 100).ok, true, "310 covers 100 each for two");
  addPlayer(s, "c", 2, 1000);
  assert.equal(who(s, "a").bet, 0, "it no longer covers 100 for three: the bet comes off");
  assert.equal(placeBet(s, "a", 100).error, "The dealer's chips cannot cover a bet right now.");
  assert.equal(viewFor(s, "a").can.bet, 0);
});

test("the worst case really is covered: blackjacks all round, doubles, splits, and the bank is never short", () => {
  // every player gets a blackjack against the smallest bank that may hold the bets
  let g = table("A A A 9 K K K 9", [200, 200, 200], { bank: 900 });
  assert.equal(viewFor(g, "p0").coverLeft, 200);
  finish(begin(g));
  assert.deepEqual(g.players.map((p) => p.chips), [1300, 1300, 1300, 0]);
  step(g);
  assert.equal(g.dealerId, null, "a bank under three small bets gives the place back to the house");
  // a bank that runs low mid-table: still pays in full, then the house takes over
  g = table("K 6 Q 10 K", [300], { bank: 450 });
  begin(g); go(g, "p0", "stand"); finish(g);
  assert.deepEqual([who(g, "p0").chips, who(g, "d").chips], [1300, 150]);
  step(g);
  assert.equal(g.dealerId, "d", "150 chips are still three small bets");
  assert.equal(viewFor(g, "p0").coverLeft, 100);
  g = table("K 6 Q 10 K", [20], { bank: 40 });
  begin(g); go(g, "p0", "stand"); finish(g); step(g);
  assert.deepEqual([who(g, "d").chips, g.dealerId], [20, null]);
});

test("the player dealer sets the pace and nothing else", () => {
  const g = table("5 9 6 6 4 K", [100], { bank: 900 });
  const here = everyone(g);
  planBets(g, { now: 0, here });
  assert.equal(viewFor(g, "d").can.deal, "start");
  assert.equal(viewFor(g, "p0").can.deal, null);
  assert.equal(pressDeal(g, "p0", { now: 100 }).error, "Only the dealer can do that.");
  assert.equal(g.deadline, TIME.dealer, "everybody has bet: the dealer gets a few seconds, then the timer deals");
  assert.ok(pressDeal(g, "d", { now: 100 }).ok);
  assert.equal(g.deadline, TIME.ready, "an early press waits for the bets to land");
  planBets(g, { now: 100, here });
  assert.equal(viewFor(g, "d").can.deal, null);
  assert.equal(pressDeal(g, "d", { now: 100 }).error, "There is nothing to deal right now.");
  tick(g, { now: 100 });
  assert.equal(g.phase, "bet", "not before its time");
  step(g);
  assert.equal(g.phase, "deal");
  assert.equal(viewFor(g, "d").can.deal, null);
  assert.equal(pressDeal(g, "d", { now: g.t }).ok, false);
  step(g);
  assert.ok(go(g, "p0", "stand").ok);
  // turn the hole card
  assert.deepEqual([g.phase, viewFor(g, "d").can.deal, viewFor(g, "p0").can.deal], ["wait", "turn", null]);
  assert.equal(g.deadline, g.ready + TIME.dealer);
  assert.equal(viewFor(g, "d").dealer[1], null);
  const order = [...g.shoe.cards], used = g.shoe.used;
  assert.ok(pressDeal(g, "d", { now: g.ready + 1000 }).ok);
  assert.equal(g.deadline, g.ready + 1000);
  step(g);
  // draw: 15 must draw, the dealer only says when
  assert.deepEqual([g.phase, viewFor(g, "d").can.deal, score(g.dealer).total], ["dealer", "draw", 15]);
  const ready = g.ready;
  assert.equal(ready, g.t + TIME.hole);
  assert.ok(pressDeal(g, "d", { now: g.t }).ok);
  assert.equal(g.deadline, ready, "never faster than the card can turn");
  step(g);
  assert.deepEqual([g.dealer.length, score(g.dealer).total, viewFor(g, "d").can.deal], [3, 19, null]);
  assert.equal(g.dealer[2], order[used], "the card drawn is the next one of the sealed shoe");
  assert.equal(pressDeal(g, "d", { now: g.t }).ok, false, "19 stands: there is nothing to press");
  finish(g);
  assert.deepEqual([who(g, "p0").hands[0].result, who(g, "p0").chips, who(g, "d").chips], ["lose", 900, 1000]);
  // doing nothing: the timer does every step, with the same cards
  const idle = table("5 9 6 6 4 K", [100], { bank: 900 });
  planBets(idle, { now: 0, here: everyone(idle) });
  step(idle); step(idle); go(idle, "p0", "stand"); finish(idle);
  assert.deepEqual(idle.dealer.map(rankOf), g.dealer.map(rankOf));
  // a dealer who is not here is not waited for
  const away = table("5 9 6 6 4 K", [100], { bank: 900 });
  planBets(away, { now: 0, here: new Set(["p0"]) });
  assert.deepEqual([away.deadline, away.nudge], [TIME.ready, null]);
  step(away); step(away); go(away, "p0", "stand");
  assert.equal(away.nudge, "turn");
  planBets(away, { now: away.t, here: new Set(["p0"]) });
  assert.deepEqual([away.nudge, away.deadline], [null, away.ready]);
});

test("timeout is a stand; no time limit waits for people who are here and not for an empty chair", () => {
  let g = begin(table("5 9 6 9 K", [100]));
  assert.equal(g.deadline, g.t + 25_000);
  step(g);
  assert.deepEqual([g.phase, who(g, "p0").hands[0].cards.length], ["wait", 2]);
  for (const turnTime of [15, 40]) { g = begin(table("5 9 6 9 K", [100], { settings: { turnTime } })); assert.equal(g.deadline, g.t + turnTime * 1000); }
  g = begin(table("5 9 6 9 K", [100, 100], { settings: { turnTime: 0 } }));
  assert.deepEqual([g.phase, g.deadline], ["play", null]);
  planBets(g, { now: g.t, here: everyone(g) });
  assert.equal(g.deadline, null);
  tick(g, { now: g.t + 1e9 });
  assert.equal(g.phase, "play");
  planBets(g, { now: g.t, here: new Set(["p1"]) });
  assert.equal(g.deadline, g.t + TIME.away);
  planBets(g, { now: g.t + 5, here: everyone(g) });
  assert.equal(g.deadline, null, "they came back");
  planBets(g, { now: g.t, here: new Set() });
  step(g);
  assert.equal(g.turn.id, "p1");
  assert.equal(g.deadline, null);
  go(g, "p1", "hit");
  assert.ok(g.phase !== "play" || g.deadline === null);
});

test("leaving, or being removed, in the middle of a hand does not wipe the hand", () => {
  // the host holds the bank, a player has 20 against a 6: removing them changes nothing about what they win
  let g = begin(table("K 6 Q 10 K 5", [100, 100], { bank: 900 }));
  removePlayer(g, "p0", { now: g.t });
  let p = who(g, "p0");
  assert.ok(p && p.gone && viewFor(g, null).players.find((x) => x.id === "p0").gone, "the page still sees them, marked as gone");
  assert.equal(p.hands[0].cards.length, 2, "20 stands by the book");
  assert.equal(g.turn.id, "p1");
  assert.equal(viewFor(g, "p0").can.hit, false);
  assert.equal(go(g, "p0", "hit").ok, false);
  go(g, "p1", "stand");
  finish(g);
  assert.deepEqual([p.hands[0].result, p.chips, who(g, "d").chips], ["win", 1100, 900 - 100 + 100], "paid in full from the bank; p1 lost 100 to it");
  step(g);
  assert.equal(who(g, "p0"), undefined);
  assert.deepEqual(g.book.p0, { bought: 1000, out: 1100, left: 1100 });
  // a hand left before its turn is played by the book, not stood on: 5 and 6 against a 9 hits
  g = begin(table("K 5 9 9 6 6 5 5 K", [100, 100]));
  removePlayer(g, "p1", { now: g.t });
  assert.equal(g.turn.id, "p0");
  assert.equal(who(g, "p1").hands[0].cards.length, 2);
  go(g, "p0", "stand");
  p = who(g, "p1");
  assert.deepEqual([g.phase, p.hands[0].cards.map(rankOf), score(p.hands[0].cards).total], ["wait", ["5", "6", "5", "5"], 21]);
  finish(g);
  assert.equal(p.hands[0].result, "win");
  // leaving on your own turn, in the deal, and during the dealer's part
  g = begin(table("K 5 9 9 6 6 5 5 K", [100, 100]));
  removePlayer(g, "p0", { now: g.t });
  assert.equal(g.turn.id, "p1");
  g = table("K 5 9 9 6 6 5 5 K", [100, 100]); planBets(g, { now: 0, here: new Set() }); step(g);
  assert.equal(g.phase, "deal");
  removePlayer(g, "p1", { now: g.t });
  step(g);
  assert.equal(g.turn.id, "p0");
  go(g, "p0", "stand"); finish(g);
  assert.equal(who(g, "p1").hands[0].cards.length, 4);
  // somebody who is not in the hand just goes; so does anybody between hands and while the table pays
  g = begin(table("K 9 5 6", [100]));
  addPlayer(g, "x", 4, 500);
  removePlayer(g, "x", { now: g.t });
  assert.equal(who(g, "x"), undefined);
  assert.deepEqual(g.book.x, { bought: 500, out: 500, left: 500 });
  go(g, "p0", "stand"); finish(g);
  addPlayer(g, "y", 4, 500);
  removePlayer(g, "y", { now: g.t });
  assert.equal(g.phase, "pay");
  removePlayer(g, "p0", { now: g.t });
  assert.deepEqual([g.phase, g.deadline, g.players.length], ["bet", null, 0]);
  // the last people leave in the middle: the hand is played out at once, and the table is free
  g = begin(table("K 9 5 5 7 8", [100, 100]));
  removePlayer(g, "p0", { now: 0 });
  assert.equal(g.turn.id, "p1");
  removePlayer(g, "p1", { now: 0 });
  assert.deepEqual([g.phase, g.deadline, g.players.length, g.dealer.length], ["bet", null, 0, 0]);
  assert.deepEqual(Object.keys(g.book).sort(), ["p0", "p1"]);
});

test("the player dealer vanishing at every phase: the hand finishes from their bank, then the house deals", () => {
  for (const at of ["bet", "deal", "play", "wait", "dealer", "pay"]) {
    const g = table("K 6 Q 10 K", [100], { bank: 900 });
    planBets(g, { now: 0, here: everyone(g) });
    const until = (phase) => { for (let i = 0; i < 20 && g.phase !== phase; i++) { if (g.phase === "play") go(g, "p0", "stand"); else step(g); } assert.equal(g.phase, phase); };
    until(at);
    removePlayer(g, "d", { now: g.t ?? 0 });
    if (at === "bet") {
      assert.deepEqual([g.dealerId, who(g, "d"), who(g, "p0").bet], [null, undefined, 100]);
      assert.equal(viewFor(g, "p0").coverLeft, null);
      continue;
    }
    if (at === "pay") {
      assert.deepEqual([g.dealerId, who(g, "d"), g.book.d.out, who(g, "p0").chips], [null, undefined, 800, 1100]);
      continue;
    }
    assert.ok(who(g, "d").gone);
    assert.equal(g.dealerId, "d", "the bank stays until everybody is paid");
    assert.equal(g.nudge, null, "nobody is waited for");
    assert.equal(viewFor(g, "d").can.deal, null);
    assert.equal(pressDeal(g, "d", { now: g.t }).ok, false);
    until("pay");
    assert.deepEqual([who(g, "p0").hands[0].result, who(g, "p0").chips, who(g, "d").chips], ["win", 1100, 800], at);
    step(g);
    assert.deepEqual([g.phase, g.dealerId, who(g, "d"), g.book.d.out], ["bet", null, undefined, 800], at);
    assert.ok(placeBet(g, "p0", 1000).ok, "the house covers anything");
  }
  // everybody else has left too: with nobody at the table the hand is settled at once
  const g = begin(table("K 6 Q 10 K", [100], { bank: 900 }));
  removePlayer(g, "d", { now: g.t });
  removePlayer(g, "p0", { now: g.t });
  assert.deepEqual([g.phase, g.players.length, g.book.d.out, g.book.p0.out], ["bet", 0, 800, 1100]);
});

test("settings changed in the middle of a hand wait for the next betting time", () => {
  const g = begin(table("K 9 5 9 K", [100], { bank: 900 }));
  const out = setSettings(g, { decks: 8, minBet: 50, maxBet: 200, turnTime: 15, playerDealer: false });
  assert.deepEqual(out, { ok: true, later: true });
  assert.deepEqual([g.settings.decks, viewFor(g, "p0").decks, viewFor(g, "p0").settings.decks, g.shoe.no], [4, 4, 8, 1]);
  assert.equal(g.deadline, g.t + 25_000);
  assert.ok(setSettings(g, { maxBet: 300 }).ok, "a second change builds on the first");
  go(g, "p0", "stand"); finish(g);
  assert.equal(g.dealerId, "d");
  step(g);
  assert.deepEqual([g.settings.decks, g.settings.maxBet, g.next, g.shoe.no, g.shoe.decks, g.shoe.cards.length, g.shuffled], [8, 300, null, 2, 8, 416, true]);
  assert.equal(g.dealerId, null, "players may no longer deal");
  assert.ok(checkShoe(g.last) && g.last.cards.length === 208);
  assert.equal(placeBet(g, "p0", 40).ok, false);
  assert.equal(placeBet(g, "p0", 310).ok, false);
  // between hands a change is in force at once; bets that no longer fit come off, and a new deck count takes every bet off
  assert.ok(placeBet(g, "p0", 300).ok);
  setSettings(g, { maxBet: 200 });
  assert.deepEqual([who(g, "p0").bet, g.shoe.no], [0, 2]);
  placeBet(g, "p0", 100);
  const seal = g.shoe.seal;
  setSettings(g, { decks: 2 });
  assert.deepEqual([who(g, "p0").bet, g.shoe.no, g.shoe.cards.length], [0, 3, 104], "the new seal comes before the bets");
  assert.notEqual(g.shoe.seal, seal);
  assert.equal(setSettings(g, { decks: 2 }).same, true);
  // a bank that is too small for a new smallest bet gives the place back
  const b = table("", [], { bank: 100 });
  setSettings(b, { minBet: 50 });
  assert.equal(b.dealerId, null);
});

test("standing up and sitting down again hides nothing that was bought", () => {
  const g = createTable();
  addPlayer(g, "a", 0, 1000);
  who(g, "a").chips = 300; // lost 700
  removePlayer(g, "a", { now: 0 });
  assert.deepEqual(g.book.a, { bought: 1000, out: 300, left: 300 });
  addPlayer(g, "a", 3, 500);
  const v = viewFor(g, "a").players[0];
  assert.deepEqual([v.chips, v.bought, v.out], [500, 1500, 300]);
  assert.equal(v.chips + v.out - v.bought, -700, "still 700 down");
  assert.equal(g.book.a, undefined);
  addPlayer(g, "b", 1, 1000);
  assert.deepEqual([who(g, "b").bought, who(g, "b").out], [1000, 0]);
});

test("saved tables come back: this version as it was, an older one or a damaged one with every chip", () => {
  // this version, in the middle of a hand with a player dealer, a split and somebody gone
  const g = begin(table("8 9 8 7 5 5 K 6", [100, 100], { bank: 900 }));
  go(g, "p0", "split");
  removePlayer(g, "p1", { now: g.t });
  planBets(g, { now: g.t, here: everyone(g) });
  const back = restore(JSON.parse(JSON.stringify(g)));
  assert.deepEqual(JSON.parse(JSON.stringify(back)), JSON.parse(JSON.stringify(g)));
  for (const x of [g, back]) { go(x, "p0", "stand"); if (x.phase === "play") go(x, "p0", "stand"); finish(x); }
  assert.deepEqual(back.players.map((p) => p.chips), g.players.map((p) => p.chips));
  assert.deepEqual(back.dealer, g.dealer);
  // the version before: a shoe that was a plain list, no settings, refills, a hand not paid yet
  const old = {
    phase: "play", round: 7, shoe: ["KS0", "5H1", "9D2"], shuffled: false, dealer: ["9S0", "7H0"], turn: { id: "a", h: 0 }, deadline: 5000,
    players: [
      { id: "a", spot: 2, chips: 800, refills: 1, bet: 200, last: 200, hands: [{ cards: ["KH0", "5S0"], bet: 200, over: false, result: null, paid: 0 }] },
      { id: "b", spot: 3, chips: 1500, refills: 0, bet: 0, last: 50, hands: [] },
    ],
  };
  let r = restore(structuredClone(old), { settings: cleanSettings({ mode: "same", decks: 1, timer: 30 }) });
  assert.deepEqual([r.phase, r.round, r.deadline, r.turn, r.dealer.length, r.dealerId, r.last], ["bet", 7, null, null, 0, null, null]);
  assert.deepEqual(r.players.map((p) => [p.id, p.spot, p.chips, p.bought, p.bet, p.hands.length]), [["a", 2, 1000, 2000, 0, 0], ["b", 3, 1500, 1000, 0, 0]]);
  assert.deepEqual(r.settings, DEFAULTS);
  assert.ok(checkShoe(r.shoe) && r.shoe.used === 0 && r.shoe.cards.length === 208);
  assert.ok(placeBet(r, "a", 100).ok);
  // an old table that was paying keeps what was paid, and one that was betting keeps its chips
  r = restore({ ...structuredClone(old), phase: "pay", players: [{ ...old.players[0], chips: 1200, hands: [{ ...old.players[0].hands[0], result: "win", paid: 400 }] }] });
  assert.equal(r.players[0].chips, 1200);
  r = restore({ ...structuredClone(old), phase: "bet", dealer: [], turn: null, players: [{ ...old.players[0], hands: [] }] });
  assert.deepEqual([r.players[0].chips, r.players[0].bet], [800, 0]);
  // damaged files of this version: the chips stay, an unpaid hand gives its bet back, the shoe in play is published
  const mid = () => JSON.parse(JSON.stringify(begin(table("K 9 5 9 K", [100, 100], { bank: 900 }))));
  const total = (x) => x.players.reduce((n, p) => n + p.chips, 0);
  for (const hurt of [
    (x) => { x.shoe.used = 2; }, (x) => { x.dealer.push(x.dealer[0]); }, (x) => { x.players[0].hands[0].cards[0] = x.shoe.cards[100]; },
    (x) => { x.turn = { id: "nobody", h: 0 }; }, (x) => { x.phase = "nonsense"; }, (x) => { x.dealerId = "nobody"; }, (x) => { delete x.settings; },
    (x) => { x.players[0].chips = "many"; }, (x) => { x.deadline = "soon"; }, (x) => { x.players[2].chips = 10; }, (x) => { x.shoe.cards[5] = x.shoe.cards[6]; },
    (x) => { x.players[0].spot = x.players[1].spot; }, (x) => { x.turn = null; }, (x) => { x.v = 1; }, (x) => { x.players[0].hands[0].result = "win"; },
  ]) {
    const x = mid();
    const seal = x.shoe.seal;
    hurt(x);
    const y = restore(x);
    assert.notEqual(y, x, String(hurt));
    assert.deepEqual([y.phase, y.deadline, y.turn, y.dealerId, y.nudge, y.voided], ["bet", null, null, null, null, false], String(hurt));
    assert.equal(restore(JSON.parse(JSON.stringify(y))).shoe.seal, y.shoe.seal, "what comes out is sound");
    if (String(hurt).includes("chips") || String(hurt).includes("result")) continue;
    assert.equal(total(y), 2900, String(hurt));
    assert.deepEqual([y.last.seal, y.shoe.no], [seal, 2]);
  }
  for (const junk of [null, 5, "x", [], {}, { players: "x" }, { players: [null, 5, { id: 7 }, { id: "a", chips: -5 }, { id: "a", chips: 5 }] }]) {
    const y = restore(junk);
    assert.equal(y.phase, "bet");
    assert.ok(y.players.length <= 1 && y.players.every((p) => p.chips === 0));
    viewFor(y, null);
  }
});

test("bots decide from the view a player gets, and bet inside the limits", () => {
  const rng = lcg(5);
  const g = createTable({ settings: { minBet: 50, maxBet: 300 } });
  addPlayer(g, "b", 0, 1000);
  for (let i = 0; i < 200; i++) { const n = botBet(viewFor(g, "b"), rng); assert.ok(n >= 50 && n <= 300 && n % 10 === 0); }
  who(g, "b").chips = 70;
  assert.equal(botBet(viewFor(g, "b"), rng), 70);
  who(g, "b").chips = 45;
  assert.equal(botBet(viewFor(g, "b"), rng), 0);
  who(g, "b").chips = 1000;
  addPlayer(g, "d", 5, 150); setDealer(g, "d", true);
  assert.equal(botBet(viewFor(g, "b"), rng), 100, "never more than the bank covers");
  // the same view always gives the same move, whatever the unseen cards are
  const a = begin(table("K 9 6 5 2 3 4", [100])), b = begin(table("K 9 6 K A A A", [100]));
  assert.notDeepEqual(a.dealer.map(rankOf), b.dealer.map(rankOf));
  const strip = (v) => JSON.stringify({ ...v, fair: 0 }).replace(/[SHDC]\d"/g, '"');
  assert.equal(strip(viewFor(a, "p0")), strip(viewFor(b, "p0")));
  assert.equal(botMove(viewFor(a, "p0"), "p0"), botMove(viewFor(b, "p0"), "p0"));
  assert.equal(botMove(JSON.parse(JSON.stringify(viewFor(a, "p0"))), "p0"), "hit");
});

test("20,000 plain rounds: chips always add up, cards never repeat, sensible house edge", () => {
  const rng = lcg(99);
  const pick = (n) => Math.floor(rng() * n);
  const g = createTable({ settings: { decks: 6 }, make: (n) => makeShoe(n, pick) });
  for (let i = 0; i < 4; i++) addPlayer(g, "b" + i, i, 1000);
  let now = 0, bet = 0, net = 0;
  for (let r = 0; r < 20000; r++) {
    for (const p of g.players) { if (p.chips < 1000) p.chips += 100000; assert.ok(placeBet(g, p.id, 100).ok); }
    const start = g.players.map((p) => p.chips);
    planBets(g, { now, here: new Set() });
    for (let i = 0; g.phase !== "pay"; i++) {
      assert.ok(i < 200);
      if (g.phase === "play") { assert.ok(act(g, g.turn.id, botMove(viewFor(g, g.turn.id), g.turn.id), { now }).ok); continue; }
      now = g.deadline; tick(g, { now });
    }
    const all = tableCards(g);
    assert.equal(new Set(all).size, all.length);
    assert.ok(all.every((c) => c && g.shoe.cards.indexOf(c) < g.shoe.used));
    assert.equal(g.voided, false);
    g.players.forEach((p, i) => { const d = p.hands.reduce((n, h) => n + h.paid - h.bet, 0); assert.equal(p.chips, start[i] + d); net += d; bet += 100; });
    now = g.deadline; tick(g, { now });
  }
  assert.ok(g.shoe.no > 500);
  assert.ok(net / bet > -0.025 && net / bet < 0.008, `player edge ${(100 * net / bet).toFixed(2)}%`);
});

test("20,000 wild rounds: random settings, leaving, dealer changes and saving; no chip made or lost, no shoe run dry, no secret sent", () => {
  const rng = lcg(2024);
  const pick = (n) => Math.floor(rng() * n);
  const one = (list) => list[pick(list.length)];
  const chance = (p) => rng() < p;
  const make = (n) => makeShoe(n, pick);
  let g = createTable({ make });
  const IDS = ["a", "b", "c", "d", "e", "f", "g", "h"];
  let many = 0, sideWins = 0, insured = 0;
  let now = 0, rounds = 0, banked = 0, voided = 0, left = 0, swaps = 0, saves = 0, shoes = 0, looks = 0, pressed = 0;
  const seals = new Map();
  /** Everything every person ever had, against what they bought: only the house's own hands may move it. */
  const cost = (p) => (p.bet + p.pair + p.three) * p.boxes;
  const audit = (where) => {
    let sum = 0;
    for (const p of g.players) {
      assert.ok(Number.isInteger(p.chips) && p.chips >= 0, `${where}: chips ${p.chips}`);
      sum += p.chips + p.out - p.bought + p.hands.reduce((n, h) => n + (h.result ? 0 : h.bet), 0) + p.extras.reduce((n, x) => n + (x.done ? 0 : x.pair + x.three) + (x.insDone ? 0 : x.ins), 0);
    }
    for (const b of Object.values(g.book)) sum += b.out - b.bought;
    assert.equal(sum + g.house, 0, where + ": what people are up is exactly what the house is down");
    const on = tableCards(g);
    assert.equal(new Set(on).size, on.length, where);
    const b = g.dealerId && who(g, g.dealerId);
    if (b && !["bet", "pay"].includes(g.phase)) {
      const owed = g.players.reduce((n, p) => n + p.hands.reduce((m, h) => m + (h.result ? 0 : !p.hands.some((x) => x !== h && x.box === h.box) && h.cards.length === 2 && score(h.cards).total === 21 ? h.bet * 1.5 : h.bet), 0), 0);
      assert.ok(owed <= b.chips, `${where}: the bank owes ${owed} at worst and holds ${b.chips}`);
    }
  };
  const settle = () => {
    assert.equal(g.phase, "pay");
    rounds++;
    if (g.voided) voided++;
    if (g.dealerId) banked++;
    for (const p of g.players) { if (p.boxes > 1 && p.hands.length) many++; for (const x of p.extras) { if (x.pairPaid + x.threePaid) sideWins++; if (x.ins) insured++; } }
  };
  /** A new shoe: its seal is there before any bet, and the one before it proves itself. */
  const noteShoe = () => {
    if (seals.has(g.shoe.no)) return assert.equal(seals.get(g.shoe.no), g.shoe.seal, "the seal never changes during a shoe");
    shoes++;
    assert.deepEqual([g.phase, g.shoe.used, g.players.reduce((n, p) => n + p.bet, 0)], ["bet", 0, 0], "a new seal comes before the bets");
    seals.set(g.shoe.no, g.shoe.seal);
    if (!g.last) return;
    assert.equal(g.last.seal, seals.get(g.last.shoeNo), "the shoe made public is the one that was sealed");
    if (shoes % 7 === 0) assert.ok(checkShoe(g.last), "the finished shoe fits its seal");
  };
  const here = () => new Set(g.players.filter(() => chance(0.9)).map((p) => p.id));
  const look = () => { looks++; for (const id of [one(IDS), null]) assertNoSecrets(g, viewFor(g, id)); };
  const patch = () => {
    const minBet = one([10, 10, 20, 50, 100]);
    const maxBet = Math.max(minBet, one([100, 200, 500, 1000]));
    const maxBuy = Math.max(maxBet, one([1000, 2000, 5000]));
    return { decks: one([2, 2, 4, 6, 8]), minBet, maxBet, maxBuy, minBuy: Math.min(maxBuy, one([100, 500, 1000])), rebuy: chance(0.8), turnTime: one([15, 25, 40, 0]), playerDealer: chance(0.8), hands: one([1, 2, 3, 3]), sideBets: chance(0.8) };
  };
  const sit = () => {
    const id = one(IDS);
    const spot = [0, 1, 2, 3, 4, 5].find((s) => !g.players.some((p) => p.spot === s));
    if (g.players.some((p) => p.id === id) || spot === undefined) return;
    const s = g.next ?? g.settings;
    const buy = buyIn(s, chance(0.5) ? undefined : s.minBuy + 10 * pick((s.maxBuy - s.minBuy) / 10 + 1));
    assert.ok(buy.ok);
    addPlayer(g, id, spot, buy.amount, { make });
    noteShoe();
  };
  const leave = () => {
    if (!g.players.length) return;
    removePlayer(g, one(g.players).id, { now, make });
    left++;
    noteShoe();
  };
  /** Saved and read back, as a restart would. */
  const save = () => { const back = restore(JSON.parse(JSON.stringify(g)), { make }); assert.equal(back.phase, g.phase, "a table of this version is sound"); g = back; saves++; };
  const mischief = () => {
    if (chance(0.02)) leave();
    if (chance(0.004)) { assert.ok(setSettings(g, patch(), { make }).ok); swaps++; noteShoe(); }
    if (chance(0.01)) sit();
    if (chance(0.003)) save();
    if (g.phase === "pay" && g.deadline === null) assert.fail("stuck in pay");
  };
  for (let r = 0; r < 20000; r++) {
    assert.equal(g.phase, "bet");
    noteShoe();
    while (g.players.length < 2 || (g.players.length < SPOTS && chance(0.15))) sit();
    if (chance(0.05)) leave();
    if (chance(0.02)) { assert.ok(setSettings(g, patch(), { make }).ok); swaps++; noteShoe(); }
    if (chance(0.01)) assert.equal(setSettings(g, { decks: 5 }).ok, false);
    for (const p of g.players) if (viewFor(g, p.id).can.rebuy) { const s = g.settings; assert.ok(rebuy(g, p.id, s.minBuy).ok); }
    if (chance(0.08)) { const p = one(g.players); const can = viewFor(g, p.id).can.dealer; assert.equal(setDealer(g, p.id, true).ok, can); }
    if (g.dealerId && chance(0.03)) assert.ok(setDealer(g, g.dealerId, false).ok);
    for (const p of g.players) {
      if (chance(0.1)) continue;
      const most = viewFor(g, p.id).can.bet;
      assert.equal(most, mostBet(g, p.id));
      if (most < g.settings.minBet) { assert.equal(placeBet(g, p.id, g.settings.minBet).ok, false); continue; }
      const n = g.settings.minBet + 10 * pick((most - g.settings.minBet) / 10 + 1);
      assert.ok(placeBet(g, p.id, n).ok, `bet ${n} of ${most}`);
      // Several hands and side bets on top: taken or refused whole, and never more hands than the view offered.
      const v = viewFor(g, p.id), hands = 1 + pick(3), side = () => (chance(0.4) ? 10 * (1 + pick(5)) : 0);
      const small = Math.min(n, g.settings.minBet + 10 * pick(5)), more = placeBet(g, p.id, small, { hands, pair: side(), three: side() });
      if (more.ok) assert.ok(hands <= v.can.hands && cost(p) <= p.chips);
      assert.equal(placeBet(g, p.id, most + 10).ok, false, "one chip more than the view allows is refused");
    }
    if (chance(0.05)) sit(); // somebody sits after the bets: a bank's shares shrink
    audit("bets");
    if (r % 40 === 0) look();
    if (!g.players.some((p) => p.bet)) continue;
    const before = g.round;
    planBets(g, { now, here: here() });
    for (let i = 0; g.phase !== "bet" || g.round === before; i++) {
      assert.ok(i < 600, "the table moves on");
      if (g.phase === "bet" && !g.players.some((p) => p.bet)) break; // everybody who had bet has left
      const was = g.phase;
      mischief();
      if (g.phase === "bet" && was !== "bet") { rounds++; break; } // the last people left: played out at once
      if (g.phase === "bet" && !g.players.some((p) => p.bet)) break;
      planBets(g, { now, here: here() });
      if (g.nudge && chance(0.5)) { assert.ok(pressDeal(g, g.dealerId, { now }).ok); pressed++; }
      if (g.phase === "play" && (g.deadline === null || chance(0.9))) {
        const id = g.turn.id, v = viewFor(g, id);
        assert.ok(v.can.hit && v.can.stand);
        const move = chance(0.7) ? botMove(v, id) : one(["hit", "stand", "double", "split"]);
        const used = g.shoe.used;
        const out = act(g, id, move, { now });
        assert.equal(out.ok, v.can[move], `${move}: the view and the rules agree`);
        if (!out.ok) assert.equal(g.shoe.used, used);
      } else if (g.phase === "insure" && chance(0.8)) {
        const p = one(g.players), n = viewFor(g, p.id).can.insure, had = p.chips;
        const out = insure(g, p.id, chance(0.6));
        if (n) assert.ok(out.ok && (p.said ? p.chips === had - n : p.chips === had)); else assert.ok(!out.ok || p.said === false);
      } else {
        now = Math.max(now, g.deadline);
        tick(g, { now, make });
      }
      if (g.phase === "pay" && was !== "pay") settle();
      noteShoe();
      audit(g.phase);
      if (i % 9 === 0 && r % 25 === 0) look();
    }
  }
  audit("end");
  // every kind of thing happened often enough to mean something
  assert.ok(rounds > 15000 && banked > 1500 && left > 3000 && swaps > 300 && saves > 100 && shoes > 800 && looks > 1000 && pressed > 500 && many > 3000 && sideWins > 500 && insured > 500, JSON.stringify({ many, sideWins, insured, rounds, banked, left, swaps, saves, shoes, looks, pressed }));
  assert.equal(voided, 0, "no shoe ever ran dry in the middle of a hand");
});

// ---- the table as the server runs it, with a clock the test turns by hand ----
function fakeTable() {
  const clock = { t: 1_000_000, timers: [], now() { return this.t; }, after(ms, fn) { const x = { at: this.t + ms, fn, unref() {} }; this.timers.push(x); return x; } };
  const manager = { clock, saved: 0, save() { this.saved++; } };
  const state = { room: new BlackjackRoom(manager, "tabletab", {}), sent: [] };
  const person = (name, buy) => {
    const m = { name, send: (text) => { m.last = text; state.sent.push(text); } };
    state.room.join(m, name + "-token-0123456789012345678901234567890");
    if (buy !== false) assert.equal(state.room.handle(m, { t: "sit", name, buyIn: buy }), undefined);
    return m;
  };
  /** Runs the table's own timer until the test says stop. */
  const run = (until, max = 400) => {
    for (let i = 0; i < max; i++) {
      if (until()) return;
      const room = state.room;
      const timer = room.timer;
      assert.ok(timer, "the table has something planned");
      clock.t = Math.max(clock.t, timer.at);
      timer.fn();
    }
    assert.fail("the table did not get there: " + until);
  };
  const tell = (m, msg) => state.room.handle(m, msg);
  /** These people bet until a hand comes where somebody has a turn (a blackjack ends a hand before anybody plays). */
  const toPlay = (list, amount) => {
    for (let i = 0; i < 30; i++) {
      for (const m of list) assert.equal(tell(m, { t: "bet", amount }), undefined);
      run(() => state.room.game.phase === "play" || (state.room.game.phase === "bet" && !state.room.game.players.some((p) => p.bet)));
      if (state.room.game.phase === "play") return;
    }
    assert.fail("no hand reached a turn");
  };
  return { clock, manager, state, person, run, tell, toPlay };
}

test("the table: buy-in at the chair, settings by the host only, and what everybody is sent", () => {
  const { state, person, tell } = fakeTable();
  const ann = person("Ann", 2000);
  const ben = { send() {} };
  state.room.join(ben, "ben-token-01234567890123456789012345678901");
  for (const bad of [490, 5010, "x", 1005]) assert.equal(tell(ben, { t: "sit", name: "Ben", buyIn: bad }), "Buy in with 500 to 5000 chips, in tens.");
  assert.equal(state.room.seats.length, 1);
  assert.equal(tell(ben, { t: "sit", name: "Ben" }), undefined);
  const view = state.room.view(ben.id).game;
  assert.deepEqual(view.players.map((p) => [p.name, p.chips, p.bought]), [["Ann", 2000, 2000], ["Ben", 1000, 1000]]);
  assert.deepEqual([view.decks, view.shoe.total, view.dealerId, view.coverLeft, view.settings.decks], [4, 208, null, null, 4]);
  assert.equal(tell(ben, { t: "settings", patch: { decks: 8 } }), "Only the host can do that.");
  assert.equal(tell(ann, { t: "settings", patch: { decks: 5 } }), "Pick 2, 4, 6 or 8 decks.");
  assert.equal(tell(ann, { t: "settings" }), "Those settings are not valid.");
  assert.equal(tell(ann, { t: "settings", patch: { decks: 8, minBuy: 100 } }), undefined);
  assert.deepEqual([state.room.settings.decks, state.room.view(null).game.decks, state.room.view(null).settings.minBuy, state.room.view(null).game.fair.shoeNo], [8, 8, 100, 2]);
  assert.ok(state.room.log.some((l) => l.text === "New shoe: 8 decks, shuffled and sealed."));
  assert.equal(tell(ann, { t: "refill" }), "That message is not valid.");
  assert.equal(tell(ann, { t: "pause", on: true }), "This table has no such setting.");
  assert.equal(tell(ben, { t: "rebuy", amount: 500 }), "You still have chips.");
  assert.equal(tell(ben, { t: "deal" }), "Only the dealer can do that.");
  assert.equal(tell(ben, { t: "dealer", on: 1 }), "That message is not valid.");
  assert.equal(tell(ben, { t: "dealer", on: true }), undefined);
  assert.ok(state.room.log.some((l) => l.text === "Ben is the dealer now."));
  assert.equal(state.room.view(ann.id).game.coverLeft, 660);
  // the room's own settings follow the table, and a table made with settings keeps the good ones
  const made = new BlackjackRoom(state.room.manager, "tabletwo", { decks: 2, maxBet: 50, junk: 1 });
  assert.deepEqual([made.settings.decks, made.settings.maxBet, made.game.shoe.cards.length], [2, 50, 104]);
  assert.deepEqual(new BlackjackRoom(state.room.manager, "tablethr", { decks: 3 }).settings, DEFAULTS);
});

test("the table: a step happens whole or not at all", () => {
  const { state, person, tell, run, toPlay } = fakeTable();
  const ann = person("Ann");
  assert.equal(tell(ann, { t: "bet", amount: 100 }), undefined);
  const before = JSON.stringify(state.room.game);
  const quiet = console.error;
  console.error = () => {};
  try {
    // a step that fails half way: the bet is taken, then it throws
    const out = state.room.step((g) => { g.players[0].chips -= 100; g.round++; throw new Error("half way"); });
    assert.equal(out.ok, false);
    assert.equal(JSON.stringify(state.room.game), before, "nothing of the failed step is left");
    // a refused step changes nothing either
    state.room.step((g) => { g.players[0].chips = 0; return { ok: false, error: "no" }; });
    assert.equal(JSON.stringify(state.room.game), before);
    // a timer step that fails in the middle of a hand: the hand is called off and the bets go back
    toPlay([ann], 100);
    const had = state.room.game.players[0].chips + 100;
    const shoe = state.room.game.shoe.no;
    state.room.step(() => { throw new Error("broken"); }, true);
    assert.deepEqual([state.room.game.phase, state.room.game.players[0].chips, state.room.game.players[0].id], ["bet", had, ann.id]);
    assert.ok(state.room.log.some((l) => l.text.includes("every bet went back")));
    assert.deepEqual([state.room.game.last.shoeNo, state.room.game.shoe.no], [shoe, shoe + 1], "the shoe that was in play is published");
  } finally { console.error = quiet; }
  assert.equal(tell(ann, { t: "bet", amount: 100 }), undefined);
  run(() => state.room.game.phase === "pay");
});

test("the table: kicked, gone offline, host change and coming back to a sleeping table never stop it", () => {
  const { state, person, tell, run, clock, toPlay } = fakeTable();
  const ann = person("Ann"), ben = person("Ben"), cy = person("Cy");
  const room = () => state.room;
  const chips = (m) => room().game.players.find((p) => p.id === m.id)?.chips;
  assert.equal(room().hostId, ann.id);
  assert.equal(tell(ann, { t: "dealer", on: true }), undefined);
  // the host holds the bank and removes a player in the middle of a hand: the hand is still played and paid
  toPlay([ben, cy], 100);
  assert.equal(tell(ann, { t: "kick", id: ben.id }), undefined);
  assert.equal(room().seats.length, 2);
  let v = room().view(cy.id).game;
  const gone = v.players.find((p) => p.id === ben.id);
  assert.deepEqual([gone.gone, gone.name, gone.hands.length], [true, "Ben", 1]);
  assert.equal(tell(ben, { t: "sit", name: "Ben" }), "The host removed you from this table. You can still watch.");
  for (const text of state.sent.slice(-6)) assertNoSecrets(room().game, JSON.parse(text).room ? JSON.parse(text) : { fair: room().game.shoe && room().view(null).game.fair });
  run(() => room().game.phase === "pay");
  const hand = room().game.players.find((p) => p.id === ben.id).hands[0];
  assert.ok(hand.result && hand.paid === { bust: 0, lose: 0, push: 100, win: 200, blackjack: 250 }[hand.result]);
  const sum = room().game.players.reduce((n, p) => n + p.chips, 0);
  assert.equal(sum, 3000, "three buy-ins, nothing made, nothing lost");
  run(() => room().game.phase === "bet");
  assert.equal(room().game.players.length, 2);
  // the dealer's socket drops in the middle of a hand: nobody waits for a press, the timer deals
  toPlay([cy], 100);
  room().leave(ann);
  assert.equal(room().view(cy.id).game.dealerId, ann.id);
  assert.equal(tell(cy, { t: "act", move: "stand" }), undefined);
  assert.equal(room().game.nudge, null);
  run(() => room().game.phase === "bet");
  assert.equal(chips(ann) + chips(cy), 3000 - (room().game.book[ben.id].out));
  // a minute on, the host's place passes; five minutes on, the chair is given up and the house deals
  assert.equal(tell(cy, { t: "bet", amount: 50 }), undefined);
  run(() => room().hostId === cy.id);
  run(() => !room().seat(ann.id), 4000);
  run(() => room().game.phase === "bet" && room().game.dealerId === null, 4000);
  assert.ok(room().log.some((l) => l.text === "The house is the dealer again."));
  // everybody leaves in the middle of a hand; the table sleeps; somebody comes back and it carries on
  toPlay([cy], 50);
  room().leave(cy); room().leave(ben);
  assert.equal(room().timer, null, "an empty table sleeps");
  clock.t += 30_000;
  state.room.join(cy, "Cy-token-0123456789012345678901234567890");
  assert.ok(JSON.parse(state.sent.findLast((t) => t.includes('"welcome"'))).id === cy.id);
  assert.ok(room().gameView(cy.id).deadline - clock.t >= 9_000, "they get time for their turn");
  assert.equal(tell(cy, { t: "act", move: "stand" }), undefined);
  run(() => room().game.phase === "bet");
  // saved in the middle of a hand, read back, played on
  toPlay([cy], 50);
  const total = chips(cy) + 50;
  const data = JSON.parse(JSON.stringify(room()));
  assert.ok(!JSON.stringify(room().view(cy.id)).includes(room().game.shoe.salt));
  room().leave(cy);
  state.room = BlackjackRoom.fromJSON(state.room.manager, data);
  assert.deepEqual([room().game.phase, room().seats.length, room().settings.decks], ["play", 1, 4]);
  state.room.join(cy, "Cy-token-0123456789012345678901234567890");
  assert.equal(tell(cy, { t: "act", move: "stand" }), undefined);
  run(() => room().game.phase === "pay");
  const h = room().game.players[0].hands[0];
  assert.equal(chips(cy), total - 50 + h.paid);
  // a table saved by the version before, in the middle of a hand
  const old = { ...data, settings: { mode: "same", decks: 1 }, game: { phase: "play", round: 3, shoe: ["KS0"], shuffled: false, dealer: ["9S0", "7H0"], turn: { id: cy.id, h: 0 }, deadline: 1,
    players: [{ id: cy.id, spot: 2, chips: 700, refills: 2, bet: 300, last: 300, hands: [{ cards: ["KH0", "5S0"], bet: 300, over: false, result: null, paid: 0 }] }] } };
  const back = BlackjackRoom.fromJSON(state.room.manager, JSON.parse(JSON.stringify(old)));
  assert.deepEqual([back.game.phase, back.game.players[0].chips, back.game.players[0].bought, back.settings.decks, back.paused], ["bet", 1000, 3000, 4, false]);
  back.join(cy, "Cy-token-0123456789012345678901234567890");
  assert.equal(back.handle(cy, { t: "bet", amount: 100 }), undefined);
  // a saved table with no game at all, and one with a chair but no chips
  const bare = BlackjackRoom.fromJSON(state.room.manager, { ...data, game: null, gameAt: undefined, paused: true });
  assert.deepEqual([bare.game.phase, bare.game.players.length, bare.game.players[0].chips, bare.paused], ["bet", 1, 1000, false]);
});

test("the table: bots bet for a person who deals, never deal, and leave when they cannot buy", () => {
  const { state, person, tell, run } = fakeTable();
  const ann = person("Ann", 5000);
  const room = () => state.room;
  tell(ann, { t: "addBot" }); tell(ann, { t: "addBot" });
  const bots = room().seats.filter((s) => s.bot);
  assert.equal(bots.length, 2);
  assert.equal(room().timer, null, "bots do not start a hand by themselves");
  assert.equal(tell(ann, { t: "dealer", on: true }), undefined);
  let rounds = 0, was = "bet";
  run(() => {
    const g = room().game;
    if (g.phase === "pay" && was !== "pay") { rounds++; assert.equal(g.players.reduce((n, p) => n + p.chips, 0), g.players.reduce((n, p) => n + p.bought, 0)); }
    was = g.phase;
    assert.ok(g.dealerId === ann.id || g.dealerId === null);
    for (const m of [ann.id, bots[0].id, null]) assertNoSecrets(g, room().view(m).game);
    return rounds >= 25;
  }, 5000);
  assert.ok(room().game.players.filter((p) => p.id !== ann.id).every((p) => p.last > 0 && p.last <= 1000));
  // no chips and no buying more: the bot gets up
  assert.equal(tell(ann, { t: "settings", patch: { rebuy: false } }), undefined);
  run(() => room().game.phase === "bet" && room().game.settings.rebuy === false, 200);
  room().game.players.find((p) => p.id === bots[0].id).chips = 0;
  tell(ann, { t: "dealer", on: false });
  run(() => room().game.dealerId === null && room().game.phase === "bet", 200); // the bots may have bet already: then it counts from the next round
  assert.equal(tell(ann, { t: "bet", amount: 10 }), undefined);
  // The bot may have had a bet down when its chips went. Then it plays that round, and gets up when the next one is bet on.
  run(() => {
    const g = room().game, gone = !room().seat(bots[0].id);
    if (!gone && !room().timer) { assert.equal(g.phase, "bet"); assert.equal(tell(ann, { t: "bet", amount: 10 }), undefined); assert.ok(room().timer, "a bet starts the table again"); }
    return gone;
  }, 400);
  assert.ok(room().log.some((l) => l.text.endsWith("ran out of chips and left.")));
});

test("live: a player dealer, a player and a bot play rounds over real sockets", async (t) => {
  const app = await startServer({ port: 0, dataDir: await mkdtemp(path.join(tmpdir(), "bj-")), speed: 40 });
  t.after(() => app.close());
  const url = `http://localhost:${app.port}`;
  const { id } = await (await fetch(url + "/api/rooms", { method: "POST", body: JSON.stringify({ game: "blackjack" }) })).json();
  for (const p of ["/blackjack", "/b/" + id]) assert.equal((await fetch(url + p)).status, 200);
  const errors = [];
  const join = () => new Promise((ok) => {
    const ws = new WebSocket(`ws://localhost:${app.port}/ws?room=${id}`);
    const c = { ws, send: (m) => ws.send(JSON.stringify(m)), rounds: new Set(), banked: new Set(), leaks: 0, pressed: 0, salts: new Set(), seals: new Map(), proved: 0, seen: new Map() };
    ws.on("open", () => c.send({ t: "hello" }));
    ws.on("message", (raw) => {
      const m = JSON.parse(raw);
      if (m.t === "error") errors.push(m.message);
      if (m.t === "welcome") { c.id = m.id; c.token = m.token; ok(c); }
      if (m.t !== "state") return;
      c.room = m.room;
      const g = m.room.game, me = g.players.find((p) => p.id === c.id);
      if (["deal", "play", "wait"].includes(g.phase) && g.dealer[1] !== null) c.leaks++;
      // the seal of a shoe is seen before its cards, and never changes
      if (c.seals.has(g.fair.shoeNo) && c.seals.get(g.fair.shoeNo) !== g.fair.seal) c.leaks++;
      c.seals.set(g.fair.shoeNo, g.fair.seal);
      const text = JSON.stringify({ ...m, room: { ...m.room, game: { ...g, fair: { ...g.fair, last: null } } } });
      if (/"salt"/.test(text.replace('"last":null', "")) || text.includes('"used"')) c.leaks++;
      const mine = c.seen.get(g.fair.shoeNo) ?? c.seen.set(g.fair.shoeNo, new Set()).get(g.fair.shoeNo);
      for (const card of [...g.dealer, ...g.players.flatMap((p) => p.hands.flatMap((h) => h.cards))]) if (card) mine.add(card);
      if (g.fair.last && !c.salts.has(g.fair.last.salt)) {
        // a finished shoe: the seal shown before fits, and every card that was on the table came from its dealt part
        c.salts.add(g.fair.last.salt);
        const dealt = new Set(g.fair.last.cards.slice(0, g.fair.last.used));
        if (checkShoe(g.fair.last) && g.fair.last.seal === c.seals.get(g.fair.last.shoeNo) && [...(c.seen.get(g.fair.last.shoeNo) ?? [])].every((x) => dealt.has(x))) c.proved++;
        else c.leaks++;
      }
      if (g.phase === "pay") { c.rounds.add(g.round); if (g.dealerId) c.banked.add(g.round); }
      if (!me || c.idle) return;
      if (g.can.deal && c.deals && c.asked !== `${g.round}${g.phase}${g.dealer.length}`) { c.asked = `${g.round}${g.phase}${g.dealer.length}`; c.pressed++; c.send({ t: "deal" }); }
      const key = `${g.phase}${g.round}${g.turn?.h}${me.hands.map((h) => h.cards.length)}${g.dealerId}${g.fair.shoeNo}`;
      if (c.key === key) return;
      if (c.deals && !c.done && g.dealerId !== c.id) { if (g.can.dealer) { c.key = key; c.send({ t: "dealer", on: true }); } return; }
      if (g.phase === "bet" && !me.bet && g.dealerId !== c.id) {
        if (g.can.rebuy) { c.send({ t: "rebuy", amount: 500 }); return; }
        if (g.can.bet >= 10) { c.key = key; c.send({ t: "bet", amount: 10 }); }
      }
      if (g.can.hit) { c.key = key; c.send({ t: "act", move: botMove(g, c.id) }); }
    });
  });
  const wait = async (fn) => { for (let i = 0; i < 600; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 25)); } assert.fail("timed out " + fn); };
  const a = await join(), b = await join();
  a.deals = true;
  a.send({ t: "sit", name: "Ann", buyIn: 3000 }); b.send({ t: "sit", name: "Ben" });
  await wait(() => b.room?.seats.length === 2);
  a.send({ t: "settings", patch: { decks: 2 } });
  await wait(() => b.room.game.decks === 2 && b.room.game.shoe.total === 104);
  a.send({ t: "addBot" });
  await wait(() => b.room.game.dealerId === a.id);
  { const v = b.room.game; if (v.phase === "bet") assert.equal(v.coverLeft, Math.floor(v.players.find((p) => p.id === a.id).chips / 1.5 / (v.players.length - 1) / 10) * 10, "the bank is shared by the players alike"); }
  await wait(() => a.banked.size >= 8 && b.banked.size >= 8 && a.pressed >= 8 && b.proved >= 1);
  assert.equal(a.leaks + b.leaks, 0);
  const g = a.room.game;
  assert.ok(g.players.find((p) => p.id.startsWith("bot-")).last > 0);
  assert.equal(g.players.find((p) => p.id === a.id).last, 0, "the dealer never bets");
  // nothing is made or lost against a player's bank: whatever is on the table is what was bought
  await wait(() => a.room.game.phase === "bet");
  assert.equal(a.room.game.players.reduce((n, p) => n + p.chips, 0), a.room.game.players.reduce((n, p) => n + p.bought, 0));
  b.idle = true; // an idle player does not hold anybody up
  const n = a.rounds.size;
  await wait(() => a.rounds.size >= n + 2);
  // the dealer walks out in the middle of a hand: it is finished and paid, then the house deals
  b.idle = false; b.key = null;
  await wait(() => a.room.game.phase === "play");
  const round = a.room.game.round;
  a.done = true;
  a.send({ t: "stand" });
  await wait(() => b.room.game.dealerId === null && b.room.game.round > round);
  assert.ok(b.rounds.has(round));
  assert.ok(b.room.log.some((l) => l.text === "The house is the dealer again."));
  assert.equal(b.room.hostId, b.id);
  assert.equal(b.room.game.coverLeft, null);
  const m = b.rounds.size;
  await wait(() => b.rounds.size >= m + 2);
  // The clock runs 40 times too fast here, so on a busy machine a move can arrive just after its time ran out. Being told so is right.
  const late = ["There is nothing to deal right now.", "It is not your turn.", "Only the dealer can do that."];
  assert.deepEqual(errors.filter((e) => !late.includes(e)), []);
  assert.equal(b.room.game.players.every((p) => Number.isInteger(p.chips) && p.chips >= 0), true);
  a.ws.close(); b.ws.close();
});

test("with buying more switched off, standing up and sitting down again gives no new chips", () => {
  const g = createTable({ settings: { rebuy: false } });
  addPlayer(g, "a", 0, 1000);
  g.players[0].chips = 0; g.house += 1000; // everything lost
  removePlayer(g, "a", { now: 0 });
  addPlayer(g, "a", 0, 1000);
  assert.deepEqual([g.players[0].chips, g.players[0].bought, g.players[0].out], [0, 1000, 0]);
  g.players[0].chips = 400; g.house -= 400;
  removePlayer(g, "a", { now: 0 });
  addPlayer(g, "a", 0, 5000);
  assert.deepEqual([g.players[0].chips, g.players[0].bought, g.players[0].out], [400, 1000, 0]);
  assert.equal(setSettings(g, { rebuy: true }).ok, true);
  removePlayer(g, "a", { now: 0 });
  addPlayer(g, "a", 0, 1000);
  assert.deepEqual([g.players[0].chips, g.players[0].bought, g.players[0].out], [1000, 2000, 400]);
});
