import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import WebSocket from "ws";
import { startServer } from "../src/server.js";
import { TeenpattiRoom } from "../src/teenpatti-room.js";

const sha = (s) => createHash("sha256").update(s).digest("hex");
const CARD = /"((?:10|[2-9AJQK])[SHDC])"/g;
const PHRASE = /\b(10|[2-9AJQK]) of (spades|hearts|diamonds|clubs)\b/g;
const rest = (ms) => new Promise((r) => setTimeout(r, ms));
const cleanups = [], rooms = new Map(), decks = new Map(), faults = [];

// The server runs in this process, so the tests can compare what was sent with the truth.
const change = TeenpattiRoom.prototype.change;
TeenpattiRoom.prototype.change = function (fn) {
  rooms.set(this.id, this);
  return change.call(this, (t, ctx) => {
    let made = null;
    const out = fn(t, { ...ctx, deck: () => (made = ctx.deck()) });
    if (made) decks.set(made.proof.root, { room: this.id, hand: t.hand, cards: made.cards, ...made.proof });
    return out;
  });
};
const commit = TeenpattiRoom.prototype.commit;
TeenpattiRoom.prototype.commit = function () {
  rooms.set(this.id, this);
  const g = this.game, out = g.phase === "pay" ? 0 : [...g.players, ...g.dead].reduce((n, p) => n + p.total, 0);
  if (g.players.reduce((n, p) => n + p.chips, 0) + out !== g.bank.in - g.bank.out) faults.push(`chips do not add up in ${g.phase}`);
  return commit.call(this);
};
const realError = console.error;
console.error = (...a) => { faults.push(a.map(String).join(" ")); realError(...a); };
afterEach(async () => { const f = faults.splice(0); for (const fn of cleanups.splice(0).reverse()) await fn(); assert.deepEqual(f, []); });

async function boot(opts = {}) {
  let { dataDir } = opts;
  if (!dataDir) { dataDir = await mkdtemp(path.join(tmpdir(), "teenpatti-test-")); cleanups.push(() => rm(dataDir, { recursive: true, force: true })); }
  const app = await startServer({ port: 0, ...opts, dataDir });
  cleanups.push(() => app.close());
  return { ...app, dataDir, url: `http://127.0.0.1:${app.port}` };
}
async function newRoom(app, settings) {
  const res = await fetch(`${app.url}/api/rooms`, { method: "POST", body: JSON.stringify({ game: "teenpatti", settings }) });
  assert.equal(res.status, 201);
  return (await res.json()).id;
}
const GAME = ["game", "actionSeq", "can", "canLook", "canRebuy", "canShow", "deadline", "dealer", "dealerSpot", "dealt", "hand", "joker", "lastAct", "limit", "nextSettings", "payer", "phase", "players", "pot", "pots", "proof", "reason", "results", "returned", "settings", "side", "stake", "turn", "wildRank"].sort();
const PLAYER = ["bought", "cards", "chips", "hand", "id", "last", "left", "name", "removing", "seen", "shown", "sittingOut", "spot", "state", "total"];

class Client {
  constructor(app, room, token) {
    Object.assign(this, { msgs: [], raws: [], problems: [], sealed: new Map() });
    this.ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws?room=${room}`);
    this.ws.on("error", () => {});
    this.ws.on("open", () => this.send({ t: "hello", token }));
    this.ws.on("message", (data) => {
      const raw = data.toString(), msg = JSON.parse(raw);
      if (msg.t === "welcome") { this.id = msg.id; this.token = msg.token; }
      try { this.check(msg, raw); } catch (err) { this.problems.push(err); }
      this.msgs.push(msg); this.raws.push(raw);
      if (msg.t === "state") { this.room = msg.room; this.onState?.(msg.room); }
    });
    cleanups.push(() => this.ws.terminate());
  }
  /** Every message: only planned fields, only cards this person may see, seals before cards. */
  check(msg, raw) {
    if (msg.t !== "welcome") assert.ok(!raw.includes('"token"'));
    if (msg.t === "seals") { assert.equal(sha(msg.seals.join("")), msg.root); this.sealed.set(msg.hand, msg.root); }
    const g = msg.room?.game;
    if (!g) return assert.equal([...raw.matchAll(CARD)].length, 0);
    assert.deepEqual(Object.keys(g).sort(), GAME);
    const may = new Set(g.joker ? [g.joker] : []), pair = g.side?.step === "compare" && [g.side.asker, g.side.target];
    for (const p of g.players) {
      assert.deepEqual(Object.keys(p).sort(), PLAYER);
      const right = p.shown || (p.id === this.id && p.seen) || (pair && pair.includes(this.id) && pair.includes(p.id));
      if (!right) assert.ok(!p.hand && !p.cards?.some(Boolean), "a hand was sent that this person may not see");
      for (const c of p.cards ?? []) if (c) may.add(c);
    }
    for (const [, c] of raw.replace(/"as":\[[^\]]*\]/g, "").matchAll(CARD)) assert.ok(may.has(c), `leaked ${c}`);
    if (g.proof) for (const x of g.proof.seen) assert.ok(may.has(x.card) && sha(`${x.place}|${x.card}|${x.salt}`) === g.proof.seals[x.place]);
    if (may.size) assert.equal(this.sealed.get(g.hand), g.proof.root, "cards before their seals");
    if (g.can) assert.equal(g.turn.id, this.id);
  }
  send(msg) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(msg)); }
  act(move, amount) { this.send({ t: "act", move, amount, hand: this.g.hand, seq: this.g.actionSeq }); }
  get g() { return this.room.game; }
  me() { return this.g.players.find((p) => p.id === this.id); }
  drop() { this.ws.terminate(); }
}
async function upTo(look, what = String(look), ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await rest(3)) { const got = look(); if (got) return got; }
  throw new Error(`timed out waiting for ${what}`);
}
async function join(app, id, name, token) {
  const c = new Client(app, id, token);
  await upTo(() => c.room, "the first state");
  if (name) { c.send({ t: "sit", name }); await upTo(() => c.me(), `${name} seated`); }
  return c;
}
async function table(names, settings = {}, opts = {}) {
  const app = await boot(opts), id = await newRoom(app, settings), players = [];
  for (const n of names) players.push(await join(app, id, n));
  return { app, id, players, room: rooms.get(id) };
}
const mover = (players) => upTo(() => players.find((p) => p.room?.game.can && p.g.actionSeq === rooms.get(p.room.id).game.actionSeq), "somebody to move");
const pick = (l) => l[Math.floor(Math.random() * l.length)];
function autoplay(p) {
  let done = "";
  p.onState = ({ game: g }) => {
    const me = p.me(), key = `${g.hand}|${g.actionSeq}|${g.phase}|${!!me?.sittingOut}`;
    if (key === done) return;
    done = key;
    if (me?.sittingOut) return p.send({ t: "sitout", on: false });
    if (g.canRebuy && me && !me.chips) return p.send({ t: "rebuy" });
    if (g.canShow && Math.random() < 0.3) return p.send({ t: "show" });
    if (g.canLook && Math.random() < 0.3) { p.send({ t: "look", hand: g.hand }); if (g.can) return; }
    if (!g.can) return;
    const c = g.can, m = c.answer ? [pick(["accept", "decline"])] : pick([["bet", c.bet], ["bet", c.bet], ["double", c.double], ["show", c.show], ["side", c.side?.cost], ["side", c.side?.cost], ["pack", 1]].filter((x) => x[1]));
    p.act(...m);
    if (Math.random() < 0.3) p.act(...m); // some taps come twice
  };
  p.onState(p.room);
}

test("many hands over real sockets, with bots and a watcher: nobody is sent what they may not see", async () => {
  for (const variation of ["joker", "classic"]) {
    const { app, id, players, room } = await table(["Riya", "Aman", "Zoya"], { variation, turnTime: 60, potLimit: 50 }, { speed: 60 });
    const watcher = await join(app, id);
    for (let i = 0; i < 3; i++) players[0].send({ t: "addBot" });
    players.forEach(autoplay);
    await upTo(() => room.game.hand >= 9, "9 hands", 60_000);
    const all = [...players, watcher];
    for (const p of all) {
      p.onState = null;
      assert.deepEqual(p.problems, []);
      const raws = p.raws.join("\n"), saw = new Map();
      for (const m of p.msgs) if (m.room?.game?.proof) { const r = m.room.game.proof.root; saw.set(r, new Set([...(saw.get(r) ?? []), ...m.room.game.proof.seen.map((x) => x.card)])); }
      for (const [root, d] of decks) if (d.room === id) d.salts.forEach((salt, i) => { if (!saw.get(root)?.has(d.cards[i])) assert.ok(!raws.includes(salt), "a secret of an unseen card was sent"); });
      for (const o of all) if (o !== p) assert.ok(!raws.includes(o.token));
    }
    // The log names a card only when it is the joker or somebody showed it.
    const shows = watcher.room.log.map((l) => l.text).filter((t) => PHRASE.test(t));
    assert.ok(shows.every((t) => / shows |The joker is/.test(t)));
  }
});

test("a doubled or late tap never lands on a later decision, and a wrong price is refused", async () => {
  const { players, room } = await table(["Riya", "Aman", "Zoya"], { turnTime: 0 }, { speed: 20 });
  const p = await mover(players), { hand, actionSeq } = p.g;
  p.send({ t: "act", move: "bet", amount: 5, hand, seq: actionSeq });
  await upTo(() => p.msgs.some((m) => m.t === "error"));
  assert.match(p.msgs.find((m) => m.t === "error").message, /costs 10/);
  for (let i = 0; i < 5; i++) p.act("bet", 10);
  await upTo(() => room.game.actionSeq > actionSeq);
  const next = await mover(players), seq = next.g.actionSeq;
  for (const x of players) x.send({ t: "act", move: "pack", hand, seq: actionSeq });
  await rest(80);
  assert.equal(room.game.actionSeq, seq);
  assert.ok(room.game.players.every((x) => x.state !== "packed"));
  for (const bad of [{ t: "act" }, { t: "act", move: "bet", amount: "10", hand, seq }, { t: "look" }, { t: "settings", patch: 4 }, { t: "sitout", on: 1 }, { t: "act", move: "__proto__", hand, seq }]) next.send(bad);
  await rest(60);
  assert.equal(room.game.actionSeq, seq);
});

test("lifting your cards sends them to you alone, and everybody learns that you looked", async () => {
  const { players, room } = await table(["Riya", "Aman"], { turnTime: 0 }, { speed: 20 });
  await mover(players);
  const [a, b] = players;
  assert.deepEqual(a.me().cards, [null, null, null]);
  a.send({ t: "look", hand: a.g.hand });
  await upTo(() => a.me().cards[0]);
  assert.deepEqual(a.me().cards, room.game.players.find((p) => p.id === a.id).places.map((i) => room.game.deck[i]));
  const seenByB = await upTo(() => { const p = b.g.players.find((x) => x.id === a.id); return p.seen && p; });
  assert.deepEqual([seenByB.cards, seenByB.hand], [[null, null, null], null]);
  assert.ok(b.room.log.some((l) => l.text === "Riya looks at their cards."));
});

test("a reload keeps the seat and the cards, and a restart of the server keeps the hand", async () => {
  const { app, id, players, room } = await table(["Riya", "Aman"], { turnTime: 0 }, { speed: 20 });
  await mover(players);
  const a = players[0];
  a.send({ t: "look", hand: a.g.hand });
  await upTo(() => a.me().cards[0]);
  const cards = a.me().cards, hand = room.game.hand;
  a.drop();
  const back = await join(app, id, null, a.token);
  assert.equal(back.id, a.id);
  assert.deepEqual(back.me().cards, cards);
  await app.close();
  const again = await boot({ dataDir: app.dataDir, speed: 20 });
  const third = await join(again, id, null, a.token);
  assert.deepEqual([third.g.hand, third.me().cards], [hand, cards]);
  assert.deepEqual(third.problems, []);
});

test("only the host changes the table; a removed player finishes the hand; one person can play with bots", async () => {
  const { players, room } = await table(["Riya", "Aman"], { turnTime: 0 }, { speed: 30 });
  const [a, b] = players;
  b.send({ t: "settings", patch: { boot: 50 } });
  await upTo(() => b.msgs.some((m) => m.t === "error" && /Only the host/.test(m.message)));
  await mover(players);
  a.send({ t: "settings", patch: { variation: "ak47", boot: 25 } });
  await upTo(() => a.g.nextSettings?.variation === "ak47");
  a.send({ t: "kick", id: b.id });
  await upTo(() => a.g.players.find((p) => p.id === b.id)?.removing);
  assert.equal(room.game.players.length, 2, "still in this hand");
  (await mover(players)).act("pack");
  await upTo(() => b.msgs.some((m) => m.t === "kicked"));
  a.send({ t: "addBot" });
  const hand = room.game.hand;
  autoplay(a);
  await upTo(() => room.game.hand >= hand + 3, "three hands against a bot", 30_000);
  assert.equal(a.g.settings.variation, "ak47");
});

test("pages and links", async () => {
  const app = await boot(), id = await newRoom(app, { variation: "muflis" });
  for (const p of ["/teenpatti", `/t/${id}`]) { const r = await fetch(app.url + p); assert.equal(r.status, 200); assert.match(await r.text(), /Teen Patti/); }
  assert.equal((await (await fetch(`${app.url}/api/rooms/${id}`)).json()).game, "teenpatti");
});
