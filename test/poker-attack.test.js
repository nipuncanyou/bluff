// Attacks on the poker table that once worked, or that must never start to. The clock and the timers are
// fake here, so whole evenings pass in milliseconds.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PokerRoom } from "../src/poker-room.js";
import { newToken } from "../src/rooms.js";

/** A clock that jumps from one timer to the next. */
function fakeTime(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 1_700_000_000_000;
  const clock = { now: () => now, after: (ms, fn) => setTimeout(() => fn(), ms) };
  return { clock, pass(ms = 20) { now += ms; t.mock.timers.tick(ms); } };
}
function setUp(t, settings) {
  const time = fakeTime(t);
  const room = new PokerRoom({ clock: time.clock, save() {} }, "abcdefgh", settings);
  return { ...time, room, until: (ok, what) => { for (let i = 0; i < 20_000; i++) { if (ok()) return; time.pass(); } assert.fail(`never happened: ${what}`); } };
}
/** One browser: everything it is sent is kept as text. */
function person(room, name, token = newToken()) {
  const raws = [];
  const member = { id: null, send: (text) => raws.push(text) };
  room.join(member, token);
  const me = {
    member, raws, token, id: member.id,
    say: (msg) => room.handle(member, msg),
    seat: () => room.look().players.find((p) => p.id === member.id),
    act: (move, to) => { const g = room.look(); return me.say({ t: "act", move, to, hand: g.hand, seq: g.actionSeq }); },
  };
  if (name) assert.equal(me.say({ t: "sit", name }), undefined);
  return me;
}
/** Both go all in until one has nothing left. Returns [loser, winner]. */
function ruin({ room, until }, a, b) {
  for (;;) {
    until(() => ["bet", "pay"].includes(room.game.phase), "a bet or the end of a hand");
    if (room.game.phase === "pay") {
      const loser = [a, b].find((x) => x.seat().chips === 0);
      if (loser) return [loser, loser === a ? b : a];
      until(() => room.game.phase !== "pay", "the next hand");
      continue;
    }
    const who = [a, b].find((x) => x.id === room.game.turn.id);
    const can = room.look(who.id).can;
    assert.equal(can.canRaise ? who.act("raise", can.max) : who.act(can.call ? "call" : "check"), undefined);
  }
}

test("no buying again means no getting up and sitting down for a new stack either", (t) => {
  const table = setUp(t, { rebuy: false });
  const [loser, winner] = ruin(table, person(table.room, "Ann"), person(table.room, "Ben"));
  assert.match(loser.say({ t: "rebuy", amount: 1000 }), /does not allow/);
  loser.say({ t: "stand" });
  assert.match(loser.say({ t: "sit", name: "Ann", buyIn: 2000 }) ?? "sat down with new chips", /does not allow/);
  // Whoever left with chips comes back to the same ones, not to more and not to fewer.
  const had = winner.seat();
  winner.say({ t: "stand" });
  assert.equal(winner.say({ t: "sit", name: "Ben", buyIn: 200 }), undefined);
  assert.equal(winner.seat().chips, had.chips);
  assert.equal(winner.seat().bought, had.bought);
});

test("getting up does not wipe a loss from the scores", (t) => {
  const table = setUp(t);
  const [loser] = ruin(table, person(table.room, "Ann"), person(table.room, "Ben"));
  loser.say({ t: "stand" });
  assert.equal(loser.say({ t: "sit", name: "Ann" }), undefined);
  const { chips, bought } = loser.seat();
  assert.equal(chips - bought, -1000);
});

test("a damaged saved table can never stop the server", (t) => {
  t.mock.method(console, "error", () => {});
  const table = setUp(t);
  person(table.room, "Ann");
  person(table.room, "Ben");
  table.until(() => table.room.game.phase === "bet", "a bet");
  const saved = JSON.stringify(table.room);
  const breaks = [
    (g) => { delete g.bank; g.phase = "showdown"; },
    (g) => { delete g.bank; g.turn = { id: "nobody", spot: 3 }; },
    (g) => { g.players[1].left = {}; g.turn = { id: "nobody", spot: 3 }; },
    (g) => { g.players[1].left = {}; g.phase = "showdown"; },
    (g) => { delete g.queue; delete g.dead; g.phase = "showdown"; },
  ];
  for (const [i, spoil] of breaks.entries()) {
    const data = JSON.parse(saved);
    spoil(data.game);
    let room;
    try { room = PokerRoom.fromJSON({ clock: table.clock, save() {} }, data); } catch { continue; } // left out when loading: fine
    try { person(room); } catch { /* the server answers this with an error */ }
    // Nothing catches what a timer throws: it would end the process, and every table with it.
    assert.doesNotThrow(() => { for (let n = 0; n < 1500; n++) table.pass(100); }, `damage ${i}`);
  }
});

test("swapping every card a person may not see changes nothing they are sent", (t) => {
  const table = setUp(t);
  const { room } = table;
  const people = ["Ann", "Ben", "Cat"].map((n) => person(room, n));
  people[0].say({ t: "addBot" });
  const watcher = person(room);
  /** Same table, but with the hidden cards and their salts in other places. */
  const leaks = () => {
    const real = room.game;
    if (!real.deck) return [];
    const n = real.dealt * 2;
    const found = [];
    for (const id of [...people.map((p) => p.id), watcher.id, ...room.seats.filter((s) => s.bot).map((s) => s.id)]) {
      const open = new Set([n + 1, n + 2, n + 3, n + 5, n + 7].slice(0, real.board));
      for (const p of real.players) if (p.places && (p.id === id || p.shown)) for (const i of p.places) open.add(i);
      const hidden = [...Array(52).keys()].filter((i) => !open.has(i));
      const copy = structuredClone(real);
      hidden.forEach((from, i) => {
        const to = hidden[(i + 1) % hidden.length];
        copy.deck[to] = real.deck[from];
        copy.proof.salts[to] = real.proof.salts[from];
      });
      const before = JSON.stringify(room.view(id));
      room.game = copy;
      const after = JSON.stringify(room.view(id));
      room.game = real;
      if (before !== after) found.push(`${real.phase} ${id}`);
    }
    return found;
  };
  const phases = new Set();
  for (let i = 0; i < 250 || phases.size < 5; i++) {
    assert.ok(i < 20_000, `only saw ${[...phases]}`);
    if (room.game.deck) phases.add(room.game.phase);
    assert.deepEqual(leaks(), []);
    const who = people.find((p) => p.id === room.game.turn?.id);
    if (who) { const can = room.look(who.id).can; who.act(can.check ? "check" : i % 7 ? "call" : "fold"); } else table.pass(200);
  }
  // The alarm works: one burned card in the view, and it goes off.
  const real = PokerRoom.prototype.gameView;
  t.mock.method(PokerRoom.prototype, "gameView", function (id) { return { ...real.call(this, id), burned: this.game.deck?.[this.game.dealt * 2] }; });
  table.until(() => room.game.deck, "a deal");
  assert.notDeepEqual(leaks(), []);
});
