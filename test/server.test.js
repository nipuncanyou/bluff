import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import WebSocket from "ws";
import { botAction, rankOf } from "../src/engine.js";
import { startServer } from "../src/server.js";
import { readPhoto } from "../src/rooms.js";

const CARD = /"((?:10|[A2-9JQK])[SHDC][0-2])"/g;
const cleanups = [];
after(async () => { for (const fn of cleanups.reverse()) await fn(); });

async function tempDir() {
  const dir = await mkdtemp(path.join(tmpdir(), "bluff-test-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function boot(opts = {}) {
  const dataDir = opts.dataDir ?? await tempDir();
  const app = await startServer({ port: 0, dataDir, ...opts });
  cleanups.push(() => app.close());
  return { ...app, dataDir, url: `http://127.0.0.1:${app.port}` };
}

async function newRoom(app, settings) {
  const res = await fetch(`${app.url}/api/rooms`, { method: "POST", body: JSON.stringify({ settings }) });
  assert.equal(res.status, 201);
  const { id } = await res.json();
  assert.match(id, /^[a-z2-9]{8}$/);
  return id;
}

/** Fails if a message holds a card the receiver may not see, or a field nobody planned to send. */
function assertClean(msg, raw) {
  const allowed = new Set([
    ...(msg.room?.game?.hand ?? []), ...(msg.room?.game?.reveal?.cards ?? []),
    ...(msg.event?.type === "call" ? msg.event.cards : []),
    ...(msg.room?.game?.phase === "over" ? msg.room.fair?.last?.cards ?? [] : []), // the sealed deck, once nothing is secret
  ]);
  if (msg.t === "state" && msg.room.fair) {
    assert.deepEqual(Object.keys(msg.room.fair).sort(), ["last", "seal"]);
    if (msg.room.game?.phase !== "over") assert.equal(msg.room.fair.last, null);
  }
  if (msg.t !== "state") assert.ok(!raw.includes('"salt"'));
  for (const [, card] of raw.matchAll(CARD)) assert.ok(allowed.has(card), `leaked ${card} in ${msg.t}`);
  if (msg.t !== "welcome") assert.ok(!raw.includes('"token"'));
  if (msg.t !== "state") return;
  if (msg.room.game && msg.room.game.phase !== "over") assert.equal(msg.room.awards, null, "awards name lies, so never during a game");
  assert.deepEqual(Object.keys(msg.room).sort(), ["awards", "chat", "fair", "game", "gameNo", "hostId", "id", "log", "paused", "seats", "settings", "watchers", "youId"]);
  for (const s of msg.room.seats) assert.deepEqual(Object.keys(s).sort(), ["bot", "id", "name", "online", "photo", "stats"]);
  if (msg.room.game) {
    assert.deepEqual(Object.keys(msg.room.game).sort(), ["asideCount", "can", "canCallIds", "deadline", "decks", "hand", "isLead", "lastPlay", "leaderId", "maxPlay", "mode", "passedIds", "phase", "pileCount", "players", "plays", "rank", "results", "reveal", "turnId", "windowEndsAt"]);
    for (const p of msg.room.game.players) assert.deepEqual(Object.keys(p).sort(), ["count", "id", "name", "place", "status"]);
    for (const p of msg.room.game.plays) assert.deepEqual(Object.keys(p).sort(), ["count", "id", "playerId", "rank"]);
  }
}

class Client {
  constructor(app, room, token) {
    this.msgs = [];
    this.raws = [];
    this.problems = [];
    this.room = null;
    this.waiters = new Set();
    this.ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws?room=${room}`);
    this.closed = new Promise((r) => this.ws.on("close", (code) => { this.code = code; r(code); this.poke(); }));
    this.ws.on("error", () => {});
    this.ws.on("open", () => { if (token !== null) this.send({ t: "hello", token }); });
    this.ws.on("message", (data) => {
      const raw = data.toString();
      const msg = JSON.parse(raw);
      try { assertClean(msg, raw); } catch (err) { this.problems.push(err); }
      this.msgs.push(msg);
      this.raws.push(raw);
      if (msg.t === "welcome") { this.id = msg.id; this.token = msg.token; }
      if (msg.t === "state") { this.room = msg.room; this.now = msg.now; this.onState?.(msg.room); }
      if (msg.t === "error" && this.onRefused) this.onRefused();
      this.poke();
    });
    cleanups.push(() => this.ws.terminate());
  }
  poke() { for (const w of [...this.waiters]) w(); }
  send(msg) { this.ws.send(typeof msg === "string" || Buffer.isBuffer(msg) ? msg : JSON.stringify(msg)); }
  until(check, what = String(check), ms = 5000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiters.delete(look); reject(new Error(`timed out waiting for ${what}`)); }, ms);
      const look = () => {
        const got = check(this.room);
        if (!got) return;
        clearTimeout(timer);
        this.waiters.delete(look);
        resolve(got);
      };
      this.waiters.add(look);
      look();
    });
  }
  /** Send and wait for the first error that comes back. */
  async refused(msg, pattern) {
    const from = this.msgs.length;
    this.send(msg);
    const err = await this.until(() => this.msgs.slice(from).find((m) => m.t === "error"), `an error for ${JSON.stringify(msg).slice(0, 80)}`);
    assert.match(err.message, pattern);
  }
  events(type) { return this.msgs.filter((m) => m.t === "event" && m.event.type === type).map((m) => m.event); }
  me() { return this.room.seats.find((s) => s.id === this.id); }
  drop() { this.ws.terminate(); return this.closed; }
  /** Plays by itself, using only what this client was sent. */
  autoplay() {
    let done = "";
    this.onState = (room) => {
      const g = room.game;
      if (!g || !(g.can.play || g.can.pass)) return;
      const key = [room.gameNo, g.turnId, g.lastPlay?.id, g.passedIds.length, g.pileCount, g.hand.length].join();
      if (key === done) return;
      done = key;
      this.send({ t: "act", action: botAction(g, Math.random) });
    };
    // At test speed a move can hit the message limit. A person would just press again.
    this.onRefused = () => setTimeout(() => { done = ""; if (this.ws.readyState === 1) this.onState?.(this.room); }, 120);
    if (this.room) this.onState(this.room);
  }
}

async function join(app, room, name, token) {
  const c = new Client(app, room, token);
  await c.until((r) => r, "first state");
  if (name) { c.send({ t: "sit", name }); await c.until(() => c.me(), `${name} seated`); }
  return c;
}

/** A table with a running game. The clock is real unless speed is given. */
async function table(names, settings = {}, opts = {}) {
  const app = await boot(opts);
  const id = await newRoom(app, settings);
  const players = [];
  for (const n of names) players.push(await join(app, id, n));
  return { app, id, players };
}
async function start(players) {
  players[0].send({ t: "start" });
  for (const p of players) await p.until((r) => r.game?.phase === "turn", "game start");
}
const turnOf = (players) => players.find((p) => p.id === players[0].room.game.turnId);
const lead = (p) => ({ t: "act", action: { type: "play", cards: [p.room.game.hand[0]], rank: rankOf(p.room.game.hand[0]) } });
const clean = (...clients) => { for (const c of clients) assert.deepEqual(c.problems, []); };

// ---- full games ----

for (const settings of [
  { mode: "same", window: 1, timer: 15 },
  { mode: "ladder", window: 0, timer: 0 },
  { mode: "same", callers: "next", end: "first", decks: 2 },
]) {
  test(`two people and two bots play to the end: ${JSON.stringify(settings)}`, async () => {
    const { app, id, players } = await table(["Riya", "Aman"], settings, { speed: 100 });
    const [riya, aman] = players;
    const watcher = await join(app, id);
    riya.send({ t: "addBot" });
    riya.send({ t: "addBot" });
    await riya.until((r) => r.seats.length === 4);
    riya.autoplay();
    aman.autoplay();
    riya.send({ t: "start" });
    await riya.until((r) => r.game?.phase === "over", "game over", 60_000);
    await aman.until((r) => r.game?.phase === "over");
    const { game, seats, log } = riya.room;
    assert.equal(game.results.length, 4);
    assert.equal(riya.events("over").length, 1);
    assert.deepEqual(seats.map((s) => s.stats.games), [1, 1, 1, 1]);
    assert.equal(seats.reduce((n, s) => n + s.stats.wins, 0), 1);
    const calls = riya.events("call");
    assert.equal(seats.reduce((n, s) => n + s.stats.calls, 0), calls.length);
    assert.equal(seats.reduce((n, s) => n + s.stats.bluffs, 0), calls.filter((c) => c.bluff).length);
    assert.ok(log.length > 0 && log.length <= 80);

    // Hidden information, over every message each side received.
    clean(riya, aman, watcher);
    for (const c of [riya, aman, watcher]) {
      const others = [riya, aman, watcher].filter((o) => o !== c);
      for (const raw of c.raws) for (const o of others) assert.ok(!raw.includes(o.token), "another player's token was sent");
    }
    assert.ok(watcher.msgs.every((m) => !m.room?.game?.hand));

    // Last place leads the next game.
    riya.onState = null;
    aman.onState = null;
    const loser = Math.max(...game.results.map((r) => r.place));
    riya.send({ t: "start" });
    await riya.until((r) => r.gameNo === 2 && r.game);
    const first = riya.msgs.find((m) => m.room?.gameNo === 2).room.game.leaderId;
    assert.equal(game.results.find((r) => r.id === first).place, loser);
  });
}

test("bots wait before moving and never act twice for one turn", async () => {
  const { players: [a] } = await table(["Riya"], { window: 0, timer: 0 }, { speed: 40 });
  a.send({ t: "addBot" });
  a.send({ t: "addBot" });
  await a.until((r) => r.seats.length === 3);
  a.autoplay();
  a.send({ t: "start" });
  await a.until((r) => r.game?.phase === "over", "game over", 60_000);
  const moves = [];
  let at = null;
  for (const m of a.msgs) {
    if (m.t === "event" && ["play", "pass"].includes(m.event.type)) moves.push(m.event.playerId);
    if (m.t !== "state" || !m.room.game) continue;
    const g = m.room.game;
    if (at && at.turnId !== g.turnId && at.turnId?.startsWith("bot-") && g.lastPlay?.playerId === at.turnId) {
      assert.ok(m.now - at.now >= 1000, `a bot moved after ${m.now - at.now} ms`);
    }
    if (!at || at.turnId !== g.turnId || at.pile !== g.pileCount) at = { turnId: g.turnId, now: m.now, pile: g.pileCount };
  }
  assert.ok(moves.length > 5);
  assert.equal(a.msgs.filter((m) => m.t === "error").length, 0);
  clean(a);
});

// ---- seats, host, kick ----

test("a token restores the seat, in every tab", async () => {
  const { app, id, players: [a, b] } = await table(["Riya", "Aman"]);
  await start([a, b]);
  const hand = b.room.game.hand;
  await b.drop();
  await a.until((r) => !r.seats[1].online, "Aman offline");
  const tab1 = await join(app, id, null, b.token);
  const tab2 = await join(app, id, null, b.token);
  assert.equal(tab1.id, b.id);
  assert.equal(tab2.token, b.token);
  assert.deepEqual(tab1.room.game.hand, hand);
  assert.deepEqual(tab2.room.game.hand, hand);
  await tab1.drop();
  await a.until((r) => r.seats[1].online);
  tab2.send({ t: "rename", name: "Aman K" });
  await a.until((r) => r.seats[1].online && r.game.players[1].name === "Aman K");
  const stranger = await join(app, id, null, "x".repeat(40));
  assert.notEqual(stranger.id, b.id);
  assert.equal(stranger.room.game.hand, null);
  assert.equal(stranger.room.watchers, 1);
});

test("names are cleaned, limited and unique", async () => {
  const { app, id, players: [a] } = await table(["  Ri\u0000\u202Eya  "]);
  assert.equal(a.me().name, "Riya");
  const b = await join(app, id, "riya");
  assert.equal(b.me().name, "riya 2");
  const c = await join(app, id, "a".repeat(50));
  const d = await join(app, id, "a".repeat(50));
  assert.equal(c.me().name, "a".repeat(16));
  assert.equal(d.me().name, `${"a".repeat(14)} 2`);
  const e = await join(app, id);
  for (const name of ["", "  \u200b ", 5, null, {}]) await e.refused({ t: "sit", name }, /name/);
});

test("the host seat passes on when the host leaves, hands over, or stays away", async () => {
  const { app, id, players: [a, b, c] } = await table(["Riya", "Aman", "Zoya"], {}, { speed: 100 });
  assert.equal(b.room.hostId, a.id);
  await b.refused({ t: "addBot" }, /host/);
  await b.refused({ t: "start" }, /host/);
  a.send({ t: "makeHost", id: c.id });
  await b.until((r) => r.hostId === c.id);
  await a.refused({ t: "addBot" }, /host/);
  await c.drop();
  await b.until((r) => !r.seats[2].online);
  assert.equal(b.room.hostId, c.id, "a short drop keeps the host");
  await b.until((r) => r.hostId === a.id, "host passed after 60 s away");
  a.send({ t: "stand" });
  await b.until((r) => r.hostId === b.id);
  assert.equal(b.room.seats.length, 2);
  const back = await join(app, id, null, c.token);
  assert.equal(back.me().name, "Zoya");
  assert.equal(back.room.hostId, b.id);
});

test("a kicked player loses the seat and cards but may watch", async () => {
  const { players: [a, b, c] } = await table(["Riya", "Aman", "Zoya"], { timer: 0 });
  await start([a, b, c]);
  await a.refused({ t: "kick", id: a.id }, /own seat/);
  await a.refused({ t: "kick", id: "nobody" }, /not at the table/);
  a.send({ t: "kick", id: b.id });
  await b.until(() => b.msgs.some((m) => m.t === "kicked"));
  await b.until((r) => r.seats.length === 2 && r.game.players[1].status === "left");
  assert.equal(b.room.game.hand, null);
  assert.equal(b.room.watchers, 1);
  await b.refused({ t: "sit", name: "Aman" }, /removed/);
  await b.refused({ t: "act", action: { type: "pass" } }, /not in this game/);
  assert.equal(a.room.game.phase, "turn");
  assert.notEqual(a.room.game.turnId, b.id);
  c.send({ t: "stand" });
  await a.until((r) => r.game.phase === "over");
  assert.equal(a.room.game.results[0].id, a.id);
  clean(a, b, c);
});

test("sitting during a game gives a seat for the next one", async () => {
  const { app, id, players: [a, b] } = await table(["Riya", "Aman"]);
  await start([a, b]);
  const c = await join(app, id, "Zoya");
  assert.equal(c.room.game.hand, null);
  await c.refused({ t: "act", action: { type: "pass" } }, /not in this game/);
  await a.refused({ t: "settings", settings: { timer: 60 } }, /between games/);
  await a.refused({ t: "start" }, /already running/);
  a.send({ t: "endGame" });
  await a.until((r) => r.game === null);
  a.send({ t: "settings", settings: { timer: 60, mode: "evil", __proto__: 1 } });
  await a.until((r) => r.settings.timer === 60);
  assert.equal(a.room.settings.mode, "same");
  await start([a, b, c]);
  assert.equal(c.room.game.players.length, 3);
});

test("when the last person gives up the seat, bots do not play on", async () => {
  const { players: [a] } = await table(["Riya"]);
  a.send({ t: "addBot" });
  a.send({ t: "addBot" });
  await a.until((r) => r.seats.length === 3);
  await start([a]);
  a.send({ t: "stand" });
  await a.until((r) => r.game === null && r.hostId === null);
  a.send({ t: "sit", name: "Riya" });
  await a.until((r) => r.hostId === a.id);
});

// ---- clock ----

test("pause stops moves, bots and deadlines, and resume shifts them", async () => {
  const { players: [a] } = await table(["Riya"], { window: 0, timer: 30 }, { speed: 50 });
  a.send({ t: "addBot" });
  await a.until((r) => r.seats.length === 2);
  await start([a]);
  a.send({ t: "pause", on: true });
  await a.until((r) => r.paused);
  const before = a.room.game;
  const left = before.deadline - a.now;
  assert.deepEqual(before.can, { play: false, pass: false, call: false });
  const seen = a.events("play").length;
  await new Promise((r) => setTimeout(r, 1000)); // 50 s of table time, past every deadline
  assert.equal(a.events("play").length, seen);
  assert.equal(a.events("timeout").length, 0);
  await a.refused({ t: "act", action: { type: "pass" } }, /paused/);
  a.send({ t: "pause", on: false });
  await a.until((r) => !r.paused);
  const resumed = a.msgs.filter((m) => m.t === "state" && !m.room.paused).at(-1);
  assert.equal(resumed.room.game.turnId, before.turnId);
  assert.ok(Math.abs(resumed.room.game.deadline - resumed.now - left) < 500, "the same time is left");
  await a.until((r) => r.game?.turnId !== before.turnId || r.game.pileCount, "play goes on");
});

test("an absent player is played for, with and without a turn timer", async () => {
  for (const timer of [0, 15]) {
    const { players: [a, b] } = await table(["Riya", "Aman"], { window: 0, timer }, { speed: 100 });
    await start([a, b]);
    if (turnOf([a, b]) === a) { a.send(lead(a)); await a.until((r) => r.game.turnId === b.id); }
    await b.drop();
    const { at } = await a.until(() => a.events("timeout").length && { at: a.now }, "timeout");
    assert.equal(a.events("timeout")[0].playerId, b.id);
    assert.ok(at);
    clean(a);
  }
});

test("an empty table sleeps: nobody loses a turn while everybody is away", async () => {
  const { app, id, players: [a, b] } = await table(["Riya", "Aman"], { window: 0, timer: 15 }, { speed: 100 });
  a.send({ t: "addBot" });
  await a.until((r) => r.seats.length === 3);
  await start([a, b]);
  a.send({ t: "pause", on: true });
  await a.until((r) => r.paused);
  a.send({ t: "pause", on: false });
  await Promise.all([a.drop(), b.drop()]);
  await new Promise((r) => setTimeout(r, 100));
  const file = path.join(app.dataDir, `${id}.json`);
  await new Promise((r) => setTimeout(r, 600));
  const one = await readFile(file, "utf8");
  await new Promise((r) => setTimeout(r, 1000)); // 100 s of table time
  assert.equal(await readFile(file, "utf8"), one, "nothing changed while empty");
  const back = await join(app, id, null, a.token);
  if (back.room.game.deadline !== null) assert.ok(back.room.game.deadline - back.now >= 9000);
});

// ---- persistence ----

test("a restart restores a running game, seats and sane deadlines", async () => {
  const dataDir = await tempDir();
  const { app, id, players: [a, b] } = await table(["Riya", "Aman"], { timer: 30, window: 0 }, { dataDir });
  a.send({ t: "chat", text: "hello there" });
  await start([a, b]);
  const mover = turnOf([a, b]);
  mover.send(lead(mover));
  await a.until((r) => r.game.pileCount === 1);
  await b.until((r) => r.game.pileCount === 1);
  const hands = [a.room.game.hand, b.room.game.hand];
  await app.close();
  assert.equal(await a.closed, 1001);

  const saved = await readFile(path.join(dataDir, `${id}.json`), "utf8");
  assert.ok(!saved.includes(a.token) && !saved.includes(b.token), "tokens are never written down");
  assert.ok((await readdir(dataDir)).every((f) => !f.endsWith(".tmp")));
  await writeFile(path.join(dataDir, "badbadba.json"), "{ not json");
  await writeFile(path.join(dataDir, "badbadbb.json"), '{"id":"badbadbb"}');

  const again = await boot({ dataDir });
  const a2 = await join(again, id, null, a.token);
  const b2 = await join(again, id, null, b.token);
  assert.deepEqual([a2.room.game.hand, b2.room.game.hand], hands);
  assert.equal(b2.room.hostId, a.id);
  assert.equal(a2.room.chat[0].text, "hello there");
  const left = b2.room.game.deadline - b2.now;
  assert.ok(left >= 9000 && left <= 30_000, `${left} ms left on the turn`);
  const next = turnOf([a2, b2]);
  next.send({ t: "act", action: { type: "call", playId: a2.room.game.lastPlay.id } });
  const [call] = await a2.until(() => a2.events("call").length && a2.events("call"));
  assert.equal(call.bluff, false);
  clean(a2, b2);
});

// ---- junk ----

test("junk, wrong types and out of turn moves change nothing", async () => {
  const { app, id, players: [a, b] } = await table(["Riya", "Aman"], { timer: 0 });
  await start([a, b]);
  const mover = turnOf([a, b]);
  const other = mover === a ? b : a;
  const pause = () => new Promise((r) => setTimeout(r, 110)); // stay under the rate limit
  const before = JSON.stringify(mover.room.game);
  for (const raw of ["", "{", "null", "5", "[]", '"x"', "{}", '{"t":5}', '{"t":"__proto__"}', '{"t":"constructor"}', Buffer.from([0, 255, 1])]) {
    await mover.refused(raw, /valid/);
    await pause();
  }
  const bad = [
    null, 7, [], {}, { type: "win" }, { type: "play" }, { type: "play", cards: "AS0", rank: "A" }, { type: "play", cards: [] },
    { type: "play", cards: [null], rank: "A" }, { type: "play", cards: [other.room.game.hand[0]], rank: "A" },
    { type: "play", cards: [mover.room.game.hand[0]], rank: "Z" }, { type: "play", cards: Array(3).fill(mover.room.game.hand[0]), rank: "A" },
    { type: "call" }, { type: "call", playId: 99 }, { type: "pass" },
  ];
  for (const action of bad) { await mover.refused({ t: "act", action }, /./); await pause(); }
  await other.refused(lead(other), /turn/);
  for (const msg of [{ t: "kick", id: {} }, { t: "makeHost", id: 5 }, { t: "settings", settings: [] }, { t: "pause", on: "yes" }]) await a.refused(msg, /./);
  await mover.refused({ t: "hello", token: "again" }, /Already/);
  assert.equal(JSON.stringify(mover.room.game), before);

  const silent = new Client(app, id, null);
  await new Promise((r) => silent.ws.on("open", r));
  await silent.refused({ t: "sit", name: "x" }, /hello/);
  const weird = new Client(app, id, { nested: true });
  await weird.until((r) => r);
  assert.match(weird.token, /^[A-Za-z0-9_-]{43}$/);

  weird.send("x".repeat(9000));
  assert.equal(await weird.closed, 1009);
  const flooder = await join(app, id);
  for (let i = 0; i < 400; i++) flooder.send({ t: "nonsense" });
  assert.equal(await flooder.closed, 1008);
  assert.ok(flooder.msgs.filter((m) => m.t === "error").length < 60);
  mover.send(lead(mover));
  await other.until((r) => r.game.pileCount === 1, "the table still works");
  clean(a, b);
});

test("chat reaches everyone, trimmed, from seated players only", async () => {
  const { app, id, players: [a] } = await table(["Riya"]);
  const w = await join(app, id);
  a.send({ t: "chat", text: `  <b>hi</b>\n${"x".repeat(900)}` });
  const entry = await w.until(() => w.msgs.find((m) => m.t === "chat"));
  assert.equal(entry.name, "Riya");
  assert.equal(entry.text.length, 300);
  assert.ok(entry.text.startsWith("<b>hi</b> x"));
  await w.until((r) => r.chat.length === 1);
  await w.refused({ t: "chat", text: "me too" }, /Sit down/);
  for (let i = 0; i < 6; i++) a.send({ t: "chat", text: "spam" });
  await a.until(() => a.msgs.some((m) => m.t === "error" && /Slow/.test(m.message)));
});

test("table and socket limits", async () => {
  const { app, id, players: [a] } = await table(["Riya"]);
  for (let i = 0; i < 9; i++) a.send({ t: "addBot" });
  await a.until((r) => r.seats.length === 10);
  assert.equal(new Set(a.room.seats.map((s) => s.name)).size, 10);
  await a.refused({ t: "addBot" }, /full/);
  const others = Array.from({ length: 59 }, () => new Client(app, id));
  await Promise.all(others.map((c) => c.until((r) => r, "sixty people at one table", 20_000)));
  const extra = new Client(app, id);
  assert.equal(await extra.closed, 4008);
  await others[0].drop();
  await a.until((r) => r.watchers === 58);
  await join(app, id);
  const lost = new Client(app, "zzzzzzzz");
  assert.equal(await lost.closed, 4004);
  assert.equal(lost.msgs[0].t, "noroom");
});

// ---- http ----

const rawGet = (port, target, headers = "") => new Promise((resolve, reject) => {
  const s = net.connect(port, "127.0.0.1", () => s.write(`GET ${target} HTTP/1.1\r\nHost: x\r\n${headers}Connection: close\r\n\r\n`));
  let out = "";
  s.on("data", (d) => { out += d; });
  s.on("end", () => resolve(out));
  s.on("error", reject);
});

test("http: pages, headers, bad paths and bad bodies", async () => {
  const app = await boot();
  const health = await fetch(`${app.url}/healthz`);
  assert.equal(health.status, 200);
  for (const p of ["/", "/bluff", "/r/abcdefgh", "/blackjack", "/b/abcdefgh"]) {
    const res = await fetch(app.url + p);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /text\/html/);
    const csp = res.headers.get("content-security-policy");
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /connect-src 'self' ws:\/\/127/);
    assert.ok(!csp.includes("unsafe"));
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal((await fetch(app.url + p, { headers: { "If-None-Match": res.headers.get("etag") } })).status, 304);
  }
  for (const p of ["/../package.json", "/..%2fpackage.json", "/%2e%2e/src/server.js", "/fonts/../../package.json", "/..%5cpackage.json", "/%00", "/%", "/.git/config", "/fonts", "//etc/passwd", "/nope.js", "http://x/../package.json"]) {
    assert.match(await rawGet(app.port, p), /^HTTP\/1\.1 404/, p);
  }
  const post = (body, headers) => fetch(`${app.url}/api/rooms`, { method: "POST", body, headers });
  assert.equal((await post("{nope")).status, 400);
  assert.equal((await post("x".repeat(20_000))).status, 413);
  for (const ok of ["", "null", "5", '{"settings":[1]}', '{"settings":{"decks":99}}']) assert.equal((await post(ok)).status, 201);
  assert.equal((await post("{}", { Origin: "https://evil.example" })).status, 403);
  assert.equal((await fetch(`${app.url}/api/rooms`)).status, 405);
  assert.equal((await fetch(app.url, { method: "DELETE" })).status, 405);
});

test("http: the home page, each game's own page, and which game a table code belongs to", async () => {
  const app = await boot();
  const page = async (p) => (await fetch(app.url + p)).text();
  assert.match(await page("/"), /<title>Card Table: card games with friends<\/title>/);
  assert.match(await page("/"), /\/site\/site\.js/);
  assert.match(await page("/bluff"), /<title>Bluff with friends: Card Table<\/title>/);
  assert.equal(await page("/bluff/"), await page("/bluff"));
  assert.match(await page("/r/abcdefgh"), /src="\/app\.js"/);
  assert.match(await page("/blackjack"), /<title>Blackjack with friends: Card Table<\/title>/);
  const make = async (body) => (await (await fetch(`${app.url}/api/rooms`, { method: "POST", body })).json()).id;
  const [bluff, blackjack] = [await make("{}"), await make('{"game":"blackjack"}')];
  const look = (id, init) => fetch(`${app.url}/api/rooms/${id}`, init);
  assert.deepEqual(await (await look(bluff)).json(), { game: "bluff" });
  assert.deepEqual(await (await look(blackjack)).json(), { game: "blackjack" });
  assert.equal((await look("zzzzzzzz")).status, 404);
  assert.match((await look("zzzzzzzz")).headers.get("content-type"), /json/);
  assert.equal((await look(bluff, { method: "POST" })).status, 405);
  for (const bad of ["ABCDEFGH", "abc", "abcdefgh1", "abcdefgl", `${bluff}/`, `${bluff}/x`]) assert.equal((await look(bad)).status, 404, bad);
});

test("websocket origin must match the host, also behind a proxy", async () => {
  const app = await boot();
  const id = await newRoom(app);
  const attempt = (headers, target = `/ws?room=${id}`) => new Promise((resolve) => {
    const req = http.get({ port: app.port, host: "127.0.0.1", path: target, headers: {
      Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": 13, "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==", ...headers } });
    req.on("upgrade", (res, socket) => { socket.destroy(); resolve(101); });
    req.on("response", (res) => { res.resume(); resolve(res.statusCode); });
    req.on("error", () => resolve("error"));
  });
  assert.equal(await attempt({}), 101);
  assert.equal(await attempt({ Host: "bluff.example", Origin: "https://bluff.example" }), 101);
  assert.equal(await attempt({ Host: "bluff.example:443", Origin: "https://bluff.example" }), 101);
  assert.equal(await attempt({ Host: "bluff.example", Origin: "https://evil.example" }), 403);
  assert.equal(await attempt({ Host: "bluff.example", Origin: "https://bluff.example.evil.com" }), 403);
  assert.equal(await attempt({ Host: "bluff.example", Origin: "null" }), 403);
  assert.equal(await attempt({}, "/other"), 404);
});

test("reactions reach everyone from seated players, and floods are dropped", async () => {
  const { app, id, players: [a, b] } = await table(["Ann", "Ben"]);
  const w = await join(app, id);
  a.send({ t: "react", k: 2 });
  for (const c of [a, b, w]) assert.deepEqual(await c.until(() => c.msgs.find((m) => m.t === "react")), { t: "react", id: a.id, k: 2 });
  await w.refused({ t: "react", k: 1 }, /Sit down/);
  for (const k of [6, "1"]) await b.refused({ t: "react", k }, /not valid/);
  for (let i = 0; i < 12; i++) a.send({ t: "react", k: 0 });
  a.send({ t: "chat", text: "done" });
  await b.until(() => b.room && b.msgs.some((m) => m.t === "chat" && m.text === "done"));
  assert.ok(b.msgs.filter((m) => m.t === "react").length <= 4);
});

test("awards appear when the game ends and match what was played", async () => {
  const { players: [a, b] } = await table(["Ann", "Ben"], { window: 0, timer: 15, end: "first" }, { speed: 40 });
  a.autoplay(); b.autoplay();
  a.send({ t: "start" });
  await a.until((r) => r.game?.phase === "over", "game over", 60_000);
  const { awards, game } = a.room;
  assert.ok(Array.isArray(awards) && awards.length <= 4);
  const ids = new Set(game.results.map((r) => r.id));
  for (const w of awards) { assert.deepEqual(Object.keys(w).sort(), ["id", "text", "title"]); assert.ok(ids.has(w.id)); }
  const liar = awards.find((w) => w.title === "Biggest liar");
  const caught = a.events("call").filter((e) => e.bluff && e.playerId === liar?.id).length;
  if (liar) assert.match(liar.text, new RegExp(`^\\d+ lies?, caught ${caught}$`));
  for (const c of [a, b]) assert.deepEqual(c.problems, []);
});

const jpeg = (w = 112, h = 112, pad = 300) => Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0, 0xff, 0xda]), Buffer.alloc(pad, 7), Buffer.from([0xff, 0xd9])]).toString("base64");

test("only small real jpegs count as photos", () => {
  assert.ok(readPhoto(jpeg()));
  for (const x of [null, 5, "", "hello", "data:image/jpeg;base64," + jpeg(), jpeg(60000, 60000), jpeg(0, 9), jpeg(112, 112, 9000),
    Buffer.from("<svg onload=alert(1)>".repeat(20)).toString("base64"), Buffer.alloc(400, 0xff).toString("base64"), jpeg().slice(0, 60)]) assert.equal(readPhoto(x), null);
});

test("seat photos: own seat only, served by key, gone when taken off, removed or left", async () => {
  const { app, id, players: [a, b] } = await table(["Ann", "Ben"]);
  const photo = (c, who) => c.room.seats.find((s) => s.id === who.id)?.photo;
  const get = (key, room = id) => fetch(`${app.url}/photo/${room}/${key}`);
  b.send({ t: "photo", data: jpeg() });
  const key = await a.until(() => photo(a, b));
  const res = await get(key);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/jpeg");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(Buffer.from(await res.arrayBuffer()).toString("base64"), jpeg());
  assert.equal((await get(key, await newRoom(app))).status, 404);
  assert.equal((await get("A".repeat(22))).status, 404);
  await b.refused({ t: "photo", data: "nope" }, /did not work/);
  await b.refused({ t: "photoOff", id: a.id }, /Only the host/);
  const w = await join(app, id);
  await w.refused({ t: "photo", data: jpeg() }, /Sit down/);
  a.send({ t: "photoOff", id: b.id });
  await b.until(() => photo(b, b) === null);
  assert.equal((await get(key)).status, 404);
  await b.refused({ t: "photo", data: jpeg() }, /host took your photo off/);
  a.send({ t: "photo", data: jpeg() });
  const mine = await b.until(() => photo(b, a));
  a.send({ t: "stand" });
  await b.until((r) => r.seats.length === 1);
  assert.equal((await get(mine)).status, 404);
  for (const c of [a, b, w]) assert.deepEqual(c.problems, []);
});

test("photos never reach the disk", async () => {
  const { app, id, players: [a] } = await table(["Ann"]);
  a.send({ t: "photo", data: jpeg() });
  await a.until(() => a.me().photo);
  await new Promise((r) => setTimeout(r, 700));
  const text = await readFile(path.join(app.dataDir, `${id}.json`), "utf8").catch(async () => (await Promise.all((await readdir(app.dataDir, { recursive: true })).map((f) => readFile(path.join(app.dataDir, f), "utf8").catch(() => "")))).join(""));
  assert.ok(text.includes("Ann"));
  assert.ok(!text.includes(jpeg().slice(0, 80)) && !text.includes("photo"));
});
