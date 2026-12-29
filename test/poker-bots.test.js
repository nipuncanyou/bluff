import { test } from "node:test";
import assert from "node:assert/strict";
import { botDelay, botMove, chance, personality, place, strength } from "../src/poker-bots.js";
import { CARDS, NAMES, RIVALS, match, playHand, seeded } from "./poker-bots-league.mjs";

const pick = (rng, list) => list[Math.floor(rng() * list.length)];
const five = (rng, most) => Math.floor(rng() * (most / 5 + 1)) * 5;
const deal = (rng, n) => { const d = [...CARDS]; return Array.from({ length: n }, () => d.splice(Math.floor(rng() * d.length), 1)[0]); };
const real = (file) => import(`../src/${file}`).catch((err) => { if (err.code === "ERR_MODULE_NOT_FOUND") return null; throw err; });

/** Any situation the bot could be shown, likely or not. */
function oddView(rng) {
  const n = 2 + Math.floor(rng() * 7), shown = pick(rng, [0, 3, 4, 5]);
  const cards = deal(rng, 7), chips = pick(rng, [5, 10, 35, 200, 1000, 500000]);
  const players = Array.from({ length: n }, (_, spot) => ({
    id: `p${spot}`, name: pick(rng, NAMES), spot, chips: five(rng, 2000), bet: five(rng, pick(rng, [0, 10, 500])), total: 0,
    state: pick(rng, ["in", "in", "allin", "folded", "waiting", "out"]), cards: null,
  }));
  const me = Object.assign(pick(rng, players), { chips, state: "in", cards: cards.slice(0, 2) });
  const level = Math.max(...players.map((p) => p.bet)), owed = level - me.bet, max = me.bet + chips;
  const canRaise = max > level && rng() < 0.8;
  const min = canRaise ? (rng() < 0.2 ? max : Math.min(max, level + five(rng, 400) + 5)) : pick(rng, [null, 0]);
  const big = pick(rng, [10, 20, 1000]);
  return {
    id: me.id,
    view: {
      settings: { smallBlind: big / 2, bigBlind: big }, board: cards.slice(2, 2 + shown), button: players[0].id,
      blinds: { small: null, big: pick(rng, [null, ...players.map((p) => p.id)]) }, pots: shown ? [{ amount: five(rng, 1000), ids: [me.id] }] : [], players,
      can: { check: owed === 0, call: owed > 0, callAmount: Math.min(owed, chips), min, max: canRaise ? max : min, canRaise },
    },
  };
}

function assertLegal({ move, to }, can) {
  const say = JSON.stringify({ move, to, can });
  if (move === "raise") assert.ok(can.canRaise && Number.isInteger(to) && to % 5 === 0 && to >= can.min && to <= can.max, say);
  else assert.ok(move === "check" ? can.check : move === "call" ? can.call : move === "fold" && !can.check, say);
}

test("10,000 odd situations: never a move that is not allowed, and the view is left alone", () => {
  const rng = seeded(1), seen = {};
  for (let i = 0; i < 10000; i++) {
    const { view, id } = oddView(rng);
    const before = i % 50 ? null : JSON.stringify(view);
    const move = botMove(view, id, rng);
    assertLegal(move, view.can);
    if (before) assert.equal(JSON.stringify(view), before);
    seen[move.move] = (seen[move.move] ?? 0) + 1;
  }
  for (const move of ["fold", "check", "call", "raise"]) assert.ok(seen[move] > 200, `${move}: ${seen[move]}`);
});

test("rng at its very ends is safe too", () => {
  const rng = seeded(2);
  for (const end of [0, 1 - 2 ** -47]) for (let i = 0; i < 1000; i++) { const { view, id } = oddView(rng); assertLegal(botMove(view, id, () => end), view.can); }
});

test("the choice never changes when hidden things change, and nobody else's cards are even looked at", () => {
  const rng = seeded(3);
  for (let i = 0; i < 1500; i++) {
    const { view, id } = oddView(rng);
    const plain = botMove(view, id, seeded(i));
    const rest = CARDS.filter((c) => !view.board.includes(c) && !view.players.find((p) => p.id === id).cards.includes(c));
    const spoiled = {
      ...view, deck: rest, proof: { salts: rest }, results: [{ winner: "p0" }],
      players: view.players.map((p) => {
        if (p.id === id) return p;
        const other = { ...p, handName: pick(rng, ["Pair of Aces", "Flush, Ace high"]), shown: true };
        return Object.defineProperty(other, "cards", { get() { throw new Error("looked at another player's cards"); } });
      }),
    };
    assert.deepEqual(botMove(spoiled, id, seeded(i)), plain);
    assert.equal(botDelay(spoiled, id, seeded(i)), botDelay(view, id, seeded(i)));
  }
});

test("thinking time: 1900 to 4600 ms, longer for dear decisions, and the same whatever the bot holds", () => {
  const rng = seeded(4), free = [], dear = [];
  for (let i = 0; i < 5000; i++) {
    const { view, id } = oddView(rng);
    const ms = botDelay(view, id, seeded(i));
    assert.ok(Number.isInteger(ms) && ms >= 1900 && ms <= 4600, String(ms));
    const me = view.players.find((p) => p.id === id);
    if (view.can.check) free.push(ms); else if (view.can.callAmount === me.chips) dear.push(ms);
    me.cards = deal(rng, 2);
    assert.equal(botDelay(view, id, seeded(i)), ms);
  }
  const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
  assert.ok(mean(dear) > mean(free) + 600, `${mean(free)} ${mean(dear)}`);
});

test("bet sizes say nothing about the hand", () => {
  const rng = seeded(5), sizes = { good: [], poor: [] };
  const view = (cards) => ({
    settings: { bigBlind: 10 }, board: ["AS", "9H", "4D", "7C", "2S"], blinds: {}, pots: [{ amount: 100, ids: ["a", "b"] }],
    players: [{ id: "a", name: "Bot Mira", spot: 0, chips: 950, bet: 0, state: "in", cards }, { id: "b", spot: 1, chips: 950, bet: 0, state: "in", cards: [null, null] }],
    can: { check: true, call: false, callAmount: 0, min: 10, max: 950, canRaise: true },
  });
  for (let i = 0; i < 2500; i++) for (const [kind, cards] of [["good", ["AH", "AD"]], ["poor", ["3H", "6D"]]]) {
    const { move, to } = botMove(view(cards), "a", rng);
    if (move === "raise") sizes[kind].push(to);
  }
  const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
  assert.ok(sizes.poor.length > 150, `bluffs: ${sizes.poor.length}`);
  assert.ok(sizes.good.length > 1250 && sizes.good.length < 2450, `value bets, with some traps: ${sizes.good.length}`);
  assert.ok(Math.abs(mean(sizes.good) - mean(sizes.poor)) < 8, `${mean(sizes.good)} ${mean(sizes.poor)}`);
  assert.deepEqual([...new Set(sizes.good)].sort(), [...new Set(sizes.poor)].sort());
});

test("hands are ranked properly", async () => {
  const toInt = (id) => (CARDS.indexOf(id) % 13) * 4 + "CDHS".indexOf(id.at(-1));
  const s = (text) => strength(text.split(" ").map(toInt));
  const order = ["AS KH 9D 7C 5S 3H 2D", "2S 2H 9D 7C 5S KH AD", "KS KH 9D 9C AS 3H 2D", "KS KH KD 9C AS 3H 2D", "AS 2H 3D 4C 5S KH KD", "2S 3H 4D 5C 6S KH KD",
    "2S 4S 7S 9S KS KH KD", "2S 2H 2D 3C 3S KH QD", "2S 2H 2D 2C 3S 3H 3D", "AS 2S 3S 4S 5S KH KD", "10S JS QS KS AS KH KD"].map(s);
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.equal(new Set(order).size, order.length);
  assert.equal(s("KS KH 9D 9C 5S 5H AD"), s("KD KC 9H 9S AS 3H 2D")); // three pairs: only the best two count
  const hands = await real("poker-hands.js");
  if (!hands) return;
  const rng = seeded(6);
  for (let i = 0; i < 5000; i++) {
    const [a, b, c, d, ...board] = deal(rng, 9), one = [a, b, ...board], two = [c, d, ...board];
    assert.equal(Math.sign(s(one.join(" ")) - s(two.join(" "))), Math.sign(hands.rank(one).score - hands.rank(two).score), `${one} / ${two}`);
  }
});

test("chances are close to the known ones, and quick to work out", () => {
  const rng = seeded(7);
  const near = (cards, rivals, known) => assert.ok(Math.abs(Array.from({ length: 20 }, () => chance(cards, [], rivals, rng)).reduce((x, y) => x + y) / 20 - known) < 0.02, `${cards} ${rivals}`);
  near(["AS", "AH"], 1, 0.852); near(["7S", "2H"], 1, 0.346); near(["AS", "AH"], 7, 0.389);
  const from = performance.now();
  for (let i = 0; i < 100; i++) chance(["AS", "KH"], [], 7, rng);
  assert.ok((performance.now() - from) / 100 < 25);
  assert.ok(place(["AS", "AH"]) < 0.01 && place(["AS", "KS"]) < 0.05 && place(["7S", "2H"]) > 0.9);
});

test("starting hands: more on the button than first to speak, aces never thrown away", () => {
  const rng = seeded(8), count = { early: 0, button: 0 };
  const view = (spot, cards, bet = 10) => ({
    settings: { bigBlind: 10 }, board: [], blinds: { big: "p2" }, pots: [],
    players: Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, name: "Bot Dev", spot: i, chips: 1000, bet: i === 1 ? 5 : i === 2 ? 10 : i === 3 && bet > 10 ? bet : 0, state: spot === 0 && i > 3 ? "folded" : "in", cards: i === spot ? cards : [null, null] })),
    can: { check: false, call: true, callAmount: bet, min: bet * 2, max: 1000, canRaise: true },
  });
  for (let i = 0; i < 2000; i++) {
    const cards = deal(rng, 2);
    if (botMove(view(3, cards), "p3", rng).move === "raise") count.early++;
    if (botMove(view(0, cards), "p0", rng).move !== "fold") count.button++;
    assert.notEqual(botMove(view(0, ["AS", "AH"], 1000), "p0", rng).move, "fold");
  }
  assert.ok(count.early > 150 && count.early < 700 && count.button > count.early * 1.5, JSON.stringify(count));
});

test("each name has its own steady character", () => {
  for (const n of NAMES) assert.deepEqual(personality(n), personality(n));
  assert.equal(new Set(NAMES.map((n) => JSON.stringify(personality(n)))).size, NAMES.length);
});

test("chips add up at a full table of bots, and simple players lose to them", () => {
  const rng = seeded(9);
  for (let i = 0; i < 100; i++) {
    const seats = NAMES.map((name) => ({ id: name, name, chips: 5 + five(rng, 1500), move: botMove }));
    assert.ok(Math.abs(playHand(seats, rng).reduce((a, b) => a + b)) < 1e-6);
  }
  for (const name of ["always folds", "always calls", "bets whenever checked to"]) {
    const { rate, margin } = match(RIVALS[name], 800, { seed: 9 });
    assert.ok(rate > 0, `${name}: ${rate} +/- ${margin}`);
  }
});

test("the real table accepts every move of eight bots", async (t) => {
  const engine = await real("poker.js");
  if (!engine) return t.skip("src/poker.js is not here yet");
  const rng = seeded(10), table = engine.createTable();
  const ctx = { now: 0, deck: () => ({ cards: deal(rng, 52), proof: null }) };
  NAMES.forEach((name, i) => assert.ok(engine.addPlayer(table, name, i, 200 + five(rng, 1800)).ok));
  while (table.hand < 150) {
    if (table.phase === "bet") {
      const { id } = table.turn, out = engine.act(table, id, botMove(engine.viewFor(table, id), id, rng), ctx);
      assert.ok(out.ok, out.error);
    } else {
      if (table.phase === "pay") for (const p of table.players) if (!p.chips) engine.rebuy(table, p.id, 200 + five(rng, 1800));
      ctx.now = engine.nextDeadline(table);
      assert.ok(engine.tick(table, ctx));
    }
  }
});
