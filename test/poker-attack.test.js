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
  // Now and then one player has won everything by now: then somebody has to buy in again first.
  for (const p of people) if (!p.seat().chips) p.say({ t: "rebuy", amount: 1000 });
  table.until(() => room.game.deck, "a deal");
  assert.notDeepEqual(leaks(), []);
});

// ---- sending an opponent away

/** Three people with a raise to 500 on the table, and the host to win a lot if both others vanished. */
function raised(t, settings) {
  const table = setUp(t, settings);
  const [host, ben, cat] = ["Ann", "Ben", "Cat"].map((n) => person(table.room, n));
  const people = [host, ben, cat];
  const turn = () => people.find((p) => p.id === table.room.game.turn?.id);
  for (;;) {
    table.until(() => ["bet", "pay"].includes(table.room.game.phase), "a bet");
    if (table.room.game.phase === "pay") { table.until(() => table.room.game.phase !== "pay", "the next hand"); continue; }
    if (table.room.game.dealt < 3) { turn().act("fold"); continue; }
    if (turn() === ben) break;
    if (table.room.look().toCall > 10) { turn().act("fold"); continue; }
    turn().act("call");
  }
  assert.equal(ben.act("raise", 500), undefined);
  const row = (p, viewer = host) => table.room.view(viewer.id).game.players.find((x) => x.id === p.id);
  const said = (text) => table.room.log.some((l) => l.text === text);
  return { ...table, host, ben, cat, people, turn, row, said };
}
/** Everybody checks, or calls, or folds, until this hand is over and the next step was taken. */
function playOut({ room, until, turn }, move = (can) => (can.check ? "check" : "fold")) {
  const { hand } = room.game;
  until(() => { const p = turn(); if (p) p.act(move(room.look(p.id).can)); return room.game.hand !== hand || room.game.phase === "wait"; }, "the end of the hand");
}

test("the host cannot win a pot by removing the others: they play the hand to its end", (t) => {
  const s = raised(t);
  const { room, host, ben, cat } = s;
  const chips = host.seat().chips;
  for (const p of [ben, cat]) assert.equal(host.say({ t: "kick", id: p.id }), undefined);
  assert.ok(s.said("Ben will be removed after this hand."));
  assert.equal(room.game.phase, "bet");
  assert.equal(host.seat().chips, chips);
  assert.deepEqual([s.row(ben).removing, s.row(ben).state, s.row(host).removing], [true, "in", false]);
  assert.equal(room.view(ben.id).game.players.find((p) => p.id === ben.id).cards.length, 2);
  // Nothing the host does next takes the hand away from them, or takes the removal back.
  assert.match(host.say({ t: "kick", id: ben.id }), /already leaves/);
  assert.match(host.say({ t: "makeHost", id: ben.id }), /leaves after this hand/);
  assert.equal(s.row(ben).state, "in");
  // Both others fold to the raise: Ben is paid, and then he goes.
  playOut(s);
  assert.ok(room.log.some((l) => /^Ben wins/.test(l.text)));
  assert.ok(s.said("Ben was removed by the host.") && s.said("Cat was removed by the host."));
  assert.deepEqual(room.seats.map((x) => x.name), ["Ann"]);
  assert.ok(ben.raws.some((r) => r === '{"t":"kicked"}'));
  assert.match(ben.say({ t: "sit", name: "Ben" }), /removed you/);
});

test("somebody the host removed always has a clock, plays on when it is a bet for everything, and goes even if the host does", (t) => {
  const s = raised(t, { turnTime: 0 });
  const { room, host, ben, cat, turn } = s;
  const next = turn();
  const boss = next === host ? host : ben; // whoever is to act is the one to go
  if (boss !== host) assert.equal(host.say({ t: "makeHost", id: ben.id }), undefined);
  const target = next === host ? cat : next;
  if (next === host) host.act("call");
  assert.equal(turn(), target);
  assert.equal(room.view(target.id).game.turn.deadline, null);
  assert.equal(boss.say({ t: "kick", id: target.id }), undefined);
  assert.equal(room.view(target.id).game.turn.deadline, room.clock.now() + 30_000);
  boss.say({ t: "stand" });
  assert.notEqual(room.hostId, target.id, "nobody on their way out becomes host");
  assert.equal(s.row(target, target).removing, true);
  // A restart keeps it.
  const again = PokerRoom.fromJSON({ clock: room.clock, save() {} }, JSON.parse(JSON.stringify(room)));
  assert.deepEqual([...again.leaving], [...room.leaving]);
  if (turn() === target) {
    s.pass(29_000); assert.equal(turn(), target);
    s.pass(2_100); s.pass(50); assert.notEqual(turn(), target);
  }
  playOut(s);
  assert.ok(!room.seat(target.id));
});

test("removing somebody who is all in, away, or not in the hand", (t) => {
  const s = raised(t);
  const { room, host, ben, cat, turn } = s;
  if (turn() === host) host.act("call");
  cat.act("fold");
  assert.equal(host.say({ t: "kick", id: cat.id }), undefined);
  assert.ok(!room.seat(cat.id), "folded: gone at once");
  if (turn() === host) host.act("call");
  s.until(() => room.game.phase === "bet" && turn(), "the flop");
  if (turn() === host) host.act("check");
  ben.act("raise", ben.seat().chips);
  host.say({ t: "kick", id: ben.id });
  room.leave(ben.member);
  assert.equal(ben.seat().state, "allin");
  playOut(s, () => "call");
  assert.ok(room.log.some((l) => /^(Ann|Ben) wins/.test(l.text)));
  assert.ok(!room.seat(ben.id));
});

// ---- going away when the big blind comes

test("going away before every big blind does not pay", (t) => {
  for (const seats of [3, 8]) for (const how of ["sitout", "stand"]) {
    t.mock.timers.reset();
    const table = setUp(t, { turnTime: 0 });
    const { room } = table;
    const people = Array.from({ length: seats }, (_, i) => person(room, `P${i}`));
    const me = people.at(-1);
    let hand = 0, dealt = 0, paid = 0, back = false;
    while (hand < 48) {
      const g = room.game;
      const who = people.find((p) => p.id === g.turn?.id);
      if (who) { who.act("fold"); continue; }
      if (g.phase === "deal" && g.hand !== hand) {
        hand = g.hand;
        if (me.seat()?.state === "in") { dealt++; if (g.big.id === me.id) paid++; }
        if (!me.seat()) me.say({ t: "sit", name: "P" }); else if (me.seat().sittingOut) me.say({ t: "sitout", on: false });
        back = true;
      } else if (g.phase === "pay" && back) {
        back = false;
        // The next chair after this big blind is mine: away.
        const spots = g.players.filter((p) => !p.sittingOut).map((p) => p.spot);
        const next = spots.find((x) => x > g.big.spot) ?? spots[0];
        if (me.seat()?.state === "folded" && next === me.seat().spot) me.say(how === "stand" ? { t: "stand" } : { t: "sitout", on: true });
      }
      table.pass(400);
    }
    assert.ok(dealt <= (paid + 1) * seats, `${seats} seats, ${how}: ${dealt} hands for ${paid} big blinds`);
  }
});

test("waiting for the big blind: who waits, who does not, and what they are told", (t) => {
  const table = setUp(t, { turnTime: 0 });
  const { room, until } = table;
  const people = ["Ann", "Ben", "Cat", "Dan"].map((n) => person(room, n));
  const away = people[1];
  const waiting = () => away.seat().waiting;
  const toDeal = () => { const { hand } = room.game; until(() => { const p = people.find((x) => x.id === room.game.turn?.id); if (p) p.act("fold"); return room.game.hand > hand && room.game.phase === "deal"; }, "the next deal"); };
  toDeal(); toDeal();
  // Away and back with no hand dealt between: nothing to wait for.
  away.say({ t: "sitout", on: true }); away.say({ t: "sitout", on: false });
  assert.equal(waiting(), null);
  toDeal();
  assert.ok(away.seat().state === "in" || away.seat().state === "allin");
  // Back after a deal: waits, and is let in as the big blind.
  away.say({ t: "sitout", on: true });
  toDeal(); toDeal();
  away.say({ t: "sitout", on: false });
  let deals = 0;
  while (away.seat().state === "waiting") { assert.equal(waiting(), "bigBlind"); toDeal(); assert.ok(++deals < 6); }
  assert.equal(room.game.big.id, away.id);
  assert.equal(waiting(), null);
  // With only one other left nobody waits, so the table goes on.
  away.say({ t: "sitout", on: true });
  toDeal();
  away.say({ t: "sitout", on: false });
  assert.equal(waiting(), "bigBlind");
  for (const p of people.slice(2)) p.say({ t: "stand" });
  assert.equal(waiting(), null);
  toDeal();
  assert.equal(away.seat().state, "in");
  // A new person does not wait.
  const eve = person(room, "Eve");
  assert.equal(eve.seat().waiting, null);
  toDeal();
  assert.equal(eve.seat().state, "in");
});
