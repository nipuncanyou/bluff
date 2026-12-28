import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import WebSocket from "ws";
import { START, act, addPlayer, botBet, botMove, choices, createTable, placeBet, planBets, refill, removePlayer, score, tick, viewFor } from "../src/blackjack.js";
import { startServer } from "../src/server.js";

const lcg = (s) => () => ((s = (s * 48271) % 2147483647) / 2147483647);
/** A table whose next cards are the ones listed, in the order they leave the shoe. */
function table(cards, bets = [100]) {
  const g = createTable({ rng: lcg(7) });
  bets.forEach((b, i) => { addPlayer(g, "p" + i, i); assert.ok(placeBet(g, "p" + i, b).ok); });
  g.shoe.push(...cards.split(" ").map((c, i) => c + "SHDC"[i % 4] + "9").reverse());
  return Object.assign(g, { t: 0 });
}
const step = (g) => { g.t = g.deadline; tick(g, { now: g.t, rng: lcg(3) }); };
const begin = (g) => { planBets(g, { now: 0, here: new Set(g.players.map((p) => p.id)) }); step(g); step(g); return g; };
const finish = (g) => { for (let i = 0; i < 40 && g.phase !== "pay"; i++) step(g); return g; };
const go = (g, id, m) => act(g, id, m, { now: g.t });

test("scores aces both ways", () => {
  for (const [c, total, soft] of [["AS0 KH0", 21, true], ["AS0 AH0", 12, true], ["AS0 AH0 9C0", 21, true], ["AS0 9H0 5C0", 15, false], ["KS0 QH0 5C0", 25, false], ["10S0 7H0", 17, false]])
    assert.deepEqual(score(c.split(" ")), { total, soft });
});

test("every result pays the right amount", () => {
  // cards: player, dealer up, player, dealer hole, then draws
  for (const [cards, moves, result, chips] of [
    ["K 9 Q 9", ["stand"], "win", 1100], ["K 9 8 9", ["stand"], "push", 1000], ["K 10 7 9", ["stand"], "lose", 900],
    ["K 9 6 9 Q", ["hit"], "bust", 900], ["A 9 K 9", [], "blackjack", 1150], ["A A K K", [], "push", 1000],
    ["9 A 9 K", [], "lose", 900], ["6 9 5 9 K", ["double"], "win", 1200], ["K 6 Q 10 K", ["stand"], "win", 1100],
    ["5 10 6 9 Q", ["hit"], "win", 1100], ["K 6 9 A", ["stand"], "win", 1100],
  ]) {
    const g = begin(table(cards));
    for (const m of moves) assert.ok(go(g, "p0", m).ok, cards + m);
    finish(g);
    assert.equal(g.players[0].hands[0].result, result, cards);
    assert.equal(g.players[0].chips, chips, cards);
  }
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
  const g = createTable({ rng: lcg(5) });
  addPlayer(g, "a", 0);
  for (const x of [-10, 5, 10.5, 1e9, "50", NaN, null, 5010]) assert.equal(placeBet(g, "a", x).ok, false);
  assert.equal(placeBet(g, "zz", 10).ok, false);
  assert.equal(refill(g, "a").ok, false);
  const b = begin(table("K 9 5 9", [600]));
  for (const [id, m] of [["p0", "double"], ["p0", "split"], ["p0", "x"], ["zz", "hit"], ["p0", undefined]]) assert.equal(go(b, id, m).ok, false);
  assert.equal(placeBet(b, "p0", 10).ok, false);
  assert.equal(b.players[0].chips, 400);
});

test("the hole card and the shoe never leave the server early", () => {
  const g = begin(table("K 9 5 8"));
  const text = JSON.stringify(viewFor(g, "p0"));
  assert.ok(!text.includes(g.dealer[1]) && !text.includes("shoe"));
  assert.deepEqual(viewFor(g, "p0").dealer, [g.dealer[0], null]);
});

test("20,000 rounds: chips always add up, cards never repeat, sensible house edge", () => {
  const rng = lcg(99);
  const g = createTable({ rng });
  for (let i = 0; i < 4; i++) addPlayer(g, "b" + i, i);
  let now = 0, bet = 0, net = 0;
  for (let r = 0; r < 20000; r++) {
    for (const p of g.players) { if (p.chips < 1000) p.chips += 100000; assert.ok(placeBet(g, p.id, 100).ok); }
    const start = g.players.map((p) => p.chips);
    planBets(g, { now, here: new Set() });
    for (let i = 0; g.phase !== "pay"; i++) {
      assert.ok(i < 200);
      if (g.phase === "play") { assert.ok(act(g, g.turn.id, botMove(viewFor(g, g.turn.id), g.turn.id), { now }).ok); continue; }
      now = g.deadline; tick(g, { now, rng });
    }
    const all = [...g.dealer, ...g.players.flatMap((p) => p.hands.flatMap((h) => h.cards))];
    assert.equal(new Set(all).size, all.length);
    assert.ok(all.every((c) => c && !g.shoe.includes(c)));
    g.players.forEach((p, i) => { const d = p.hands.reduce((n, h) => n + h.paid - h.bet, 0); assert.equal(p.chips, start[i] + d); net += d; bet += 100; });
    now = g.deadline; tick(g, { now, rng });
  }
  assert.ok(net / bet > -0.025 && net / bet < 0.008, `player edge ${(100 * net / bet).toFixed(2)}%`);
  assert.ok(botBet({ chips: 15 }, rng) === 10);
});

test("leaving in the middle never blocks the table", () => {
  const g = begin(table("K 9 5 5 7 8", [100, 100]));
  assert.equal(g.turn.id, "p0");
  removePlayer(g, "p0", { now: 0, rng: lcg(1) });
  assert.equal(g.turn.id, "p1");
  removePlayer(g, "p1", { now: 0, rng: lcg(1) });
  assert.equal(g.phase, "bet");
  assert.equal(g.deadline, null);
});

test("live: two people and a bot play rounds over real sockets", async (t) => {
  const app = await startServer({ port: 0, dataDir: await mkdtemp(path.join(tmpdir(), "bj-")), speed: 40 });
  t.after(() => app.close());
  const url = `http://localhost:${app.port}`;
  const { id } = await (await fetch(url + "/api/rooms", { method: "POST", body: JSON.stringify({ game: "blackjack" }) })).json();
  for (const p of ["/blackjack", "/b/" + id]) assert.equal((await fetch(url + p)).status, 200);
  const errors = [];
  const join = () => new Promise((ok) => {
    const ws = new WebSocket(`ws://localhost:${app.port}/ws?room=${id}`);
    const c = { ws, send: (m) => ws.send(JSON.stringify(m)), rounds: new Set(), leaks: 0 };
    ws.on("open", () => c.send({ t: "hello" }));
    ws.on("message", (raw) => {
      const m = JSON.parse(raw);
      if (m.t === "error") errors.push(m.message);
      if (m.t === "welcome") { c.id = m.id; c.token = m.token; ok(c); }
      if (m.t !== "state") return;
      c.room = m.room;
      const g = m.room.game, me = g.players.find((p) => p.id === c.id);
      if (["deal", "play", "wait"].includes(g.phase) && g.dealer[1] !== null) c.leaks++;
      if (g.phase === "pay") c.rounds.add(g.round);
      if (!me || c.idle) return;
      const key = `${g.phase}${g.round}${g.turn?.h}${me.hands.map((h) => h.cards.length)}`;
      if (c.key === key) return;
      if (g.phase === "bet" && !me.bet) { c.key = key; c.send(me.chips < 10 ? { t: "refill" } : { t: "bet", amount: 10 }); if (me.chips < 10) c.key = null; }
      if (g.can.hit) { c.key = key; c.send({ t: "act", move: botMove(g, c.id) }); }
    });
  });
  const wait = async (fn) => { for (let i = 0; i < 400; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 25)); } assert.fail("timed out " + fn); };
  const a = await join(), b = await join();
  a.send({ t: "sit", name: "Ann" }); b.send({ t: "sit", name: "Ben" });
  await wait(() => b.room?.seats.length === 2);
  a.send({ t: "addBot" });
  await wait(() => a.rounds.size >= 8 && b.rounds.size >= 8);
  assert.equal(a.leaks + b.leaks, 0);
  assert.ok(a.room.game.players.find((p) => p.id.startsWith("bot-")).last > 0);
  b.idle = true; // an idle player does not hold anybody up
  const n = a.rounds.size;
  await wait(() => a.rounds.size >= n + 2);
  b.ws.close();
  a.send({ t: "kick", id: b.id });
  await wait(() => a.room.seats.length === 2);
  assert.deepEqual(errors, []);
  assert.equal(a.room.game.players.every((p) => Number.isInteger(p.chips) && p.chips >= 0), true);
  a.ws.close();
  assert.equal(START, 1000);
});
