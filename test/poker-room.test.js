import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, test } from "node:test";
import WebSocket from "ws";
import { PokerRoom } from "../src/poker-room.js";
import { startServer } from "../src/server.js";

const sha = (s) => createHash("sha256").update(s).digest("hex");
const CARD = /"((?:10|[2-9AJQK])[SHDC])"/g;
const PHRASE = /\b(?:10|[2-9AJQK]) of (?:spades|hearts|diamonds|clubs)\b/g;
const word = (c) => `${c.slice(0, -1)} of ${{ S: "spades", H: "hearts", D: "diamonds", C: "clubs" }[c.at(-1)]}`;
const rest = (ms) => new Promise((r) => setTimeout(r, ms));
const cleanups = [];
const cleanUp = async () => { for (const fn of cleanups.splice(0).reverse()) await fn(); };

// ---- the truth, read inside the server ----
// The server runs in this process, so the tests can see what no page may see: every deck and every
// salt. All of it is searched for in everything that was sent.
const rooms = new Map(); // id -> room
const decks = new Map(); // root -> {room, hand, cards, salts, seals}
const open = new Map(); // room|hand -> cards that were open to everybody, in words
const faults = [];
const change = PokerRoom.prototype.change;
PokerRoom.prototype.change = function (fn, opts) {
  rooms.set(this.id, this);
  const done = change.call(this, (t, ctx) => {
    let made = null;
    const out = fn(t, { ...ctx, deck: () => (made = ctx.deck()) });
    if (made) decks.set(made.proof.root, { room: this.id, hand: t.hand, cards: made.cards, ...made.proof });
    return out;
  }, opts);
  // What everybody at the table has been allowed to see, hand by hand.
  const v = this.look();
  const key = `${this.id}|${v.hand}`;
  if (!open.has(key)) open.set(key, new Set());
  for (const c of [...v.board, ...v.players.flatMap((p) => p.cards ?? [])]) if (c) open.get(key).add(word(c));
  return done;
};
const fromJSON = PokerRoom.fromJSON;
PokerRoom.fromJSON = function (...args) {
  const room = fromJSON.apply(this, args);
  rooms.set(room.id, room);
  return room;
};
/** Chips are only made by buying in and only leave by cashing out. Checked after every single change. */
const commit = PokerRoom.prototype.commit;
PokerRoom.prototype.commit = function () {
  rooms.set(this.id, this);
  const g = this.game;
  const inFront = g.phase === "pay" ? 0 : [...g.players, ...g.dead].reduce((n, p) => n + p.total, 0);
  const chips = g.players.reduce((n, p) => n + p.chips, 0) + inFront;
  if (chips !== g.bank.in - g.bank.out) faults.push(`chips do not add up in ${g.phase}: ${chips} on the table, ${g.bank.in - g.bank.out} paid for`);
  return commit.call(this);
};
const realError = console.error;
let quiet = false;
console.error = (...args) => { if (!quiet) { faults.push(args.map(String).join(" ")); realError(...args); } };
afterEach(async () => { quiet = false; const f = faults.splice(0); await cleanUp(); assert.deepEqual(f, [], "the server printed an error"); });

async function tempDir() {
  const dir = await mkdtemp(path.join(tmpdir(), "poker-test-"));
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
  const res = await fetch(`${app.url}/api/rooms`, { method: "POST", body: JSON.stringify({ game: "poker", settings }) });
  assert.equal(res.status, 201);
  return (await res.json()).id;
}

const GAME = ["actionSeq", "blinds", "board", "board2", "board3", "boards", "bomb", "bonus", "bots", "button", "buttonSpot", "can", "canRebuy", "canShow", "canStart", "choosing", "deadline", "every", "hand", "heat", "lastAct", "minTo", "mode", "nextSettings", "nit", "phase", "players", "pots", "proof", "results", "returned", "setting", "settings", "street", "toCall", "tour", "turn", "twice"];
const PLAYER = ["bet", "bought", "cards", "chips", "handName", "handName2", "id", "last", "left", "name", "order", "ready", "removing", "shown", "sittingOut", "spot", "state", "total", "waiting"];

class Client {
  constructor(app, room, token) {
    this.msgs = [];
    this.raws = [];
    this.problems = [];
    this.waiters = new Set();
    this.sealed = new Map(); // hand -> root, as this page was told
    this.ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws?room=${room}`);
    this.closed = new Promise((r) => this.ws.on("close", (code) => { r(code); this.poke(); }));
    this.ws.on("error", () => {});
    this.ws.on("open", () => { if (token !== null) this.send({ t: "hello", token }); });
    this.ws.on("message", (data) => {
      const raw = data.toString();
      const msg = JSON.parse(raw);
      if (msg.t === "welcome") { this.id = msg.id; this.token = msg.token; }
      try { this.check(msg, raw); } catch (err) { this.problems.push(err); }
      this.msgs.push(msg);
      this.raws.push(raw);
      if (msg.t === "state") { this.room = msg.room; this.now = msg.now; this.onState?.(msg.room); }
      if (msg.t === "error") this.onRefused?.();
      this.poke();
    });
    cleanups.push(() => this.ws.terminate());
  }
  /** Every message, on arrival: only planned fields, only cards this viewer may see, seals first. */
  check(msg, raw) {
    if (msg.t !== "welcome") assert.ok(!raw.includes('"token"'));
    if (msg.t === "seals") {
      assert.deepEqual(Object.keys(msg).sort(), ["hand", "root", "seals", "t"]);
      assert.equal(msg.seals.length, 52);
      assert.equal(sha(msg.seals.join("")), msg.root);
      this.sealed.set(msg.hand, msg.root);
    }
    const g = msg.room?.game;
    if (!g) return assert.equal([...raw.matchAll(CARD)].length, 0, `a card in ${msg.t}`);
    assert.deepEqual(Object.keys(g).sort(), GAME);
    const allowed = new Set(g.board);
    for (const p of g.players) {
      assert.deepEqual(Object.keys(p).sort(), PLAYER);
      if (p.id !== this.id && !p.shown) {
        assert.ok(!p.cards?.some(Boolean), "an unseen hand was sent");
        assert.equal(p.handName, null, "an unseen hand was named");
      }
      for (const c of p.cards ?? []) if (c) allowed.add(c);
    }
    for (const [, c] of raw.matchAll(CARD)) assert.ok(allowed.has(c), `leaked ${c}`);
    if (g.proof) {
      assert.deepEqual(Object.keys(g.proof).sort(), ["root", "seals", "seen"]);
      assert.equal(g.proof.root, sha(g.proof.seals.join("")));
      // Every opened place is a card this page can see, and it is the card that was sealed there.
      for (const x of g.proof.seen) assert.ok(allowed.has(x.card) && sha(`${x.place}|${x.card}|${x.salt}`) === g.proof.seals[x.place], "a wrong proof");
      assert.deepEqual(new Set(g.proof.seen.map((x) => x.card)), allowed);
    }
    if (allowed.size) assert.equal(this.sealed.get(g.hand), g.proof.root, `cards of hand ${g.hand} before its seals`);
    let hand = null; // the log names a card only in its own hand, after everybody could see it
    for (const { text } of msg.room.log) {
      if (/^Hand /.test(text)) hand = text.replace(/\D/g, "");
      if (hand) for (const [c] of text.matchAll(PHRASE)) assert.ok(open.get(`${msg.room.id}|${hand}`)?.has(c), `the log gave away the ${c}`);
    }
    assert.ok(g.turn === null || typeof g.turn.id === "string");
    if (g.can) assert.equal(g.turn.id, this.id);
  }
  poke() { for (const w of [...this.waiters]) w(); }
  send(msg) { if (this.ws.readyState === 1) this.ws.send(typeof msg === "string" ? msg : JSON.stringify(msg)); }
  until(check, what = String(check), ms = 8000) {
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
  async refused(msg, pattern) {
    const from = this.msgs.length;
    this.send(msg);
    const err = await this.until(() => this.msgs.slice(from).find((m) => m.t === "error"), `an error for ${JSON.stringify(msg).slice(0, 80)}`);
    assert.match(err.message, pattern);
  }
  get g() { return this.room.game; }
  me(id = this.id) { return this.room.game.players.find((p) => p.id === id); }
  seat() { return this.room.seats.find((s) => s.id === this.id); }
  drop() { this.ws.terminate(); return this.closed; }
  act(move, to) { this.send({ t: "act", move, to, hand: this.g.hand, seq: this.g.actionSeq }); }
  /** Plays by itself from what this page was sent. style(can, g) -> [move, to?] */
  autoplay(style = anything) {
    let done = "";
    this.onState = (room) => {
      const g = room.game;
      if (!g.can) return;
      const key = `${g.hand}|${g.actionSeq}`;
      if (key === done) return;
      done = key;
      this.act(...style(g.can, g));
    };
    // At test speed a move can hit the message limit. A person would just press again.
    this.onRefused = () => setTimeout(() => { done = ""; this.onState?.(this.room); }, 120);
    if (this.room) this.onState(this.room);
  }
  stop() { this.onState = this.onRefused = null; }
}
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const free = (can) => [can.check ? "check" : "call"];
function anything(can) {
  const to = can.min + Math.floor((Math.random() ** 3 * (can.max - can.min)) / 5) * 5;
  const moves = [free(can), free(can), free(can), ["fold"]];
  if (can.canRaise) moves.push(["raise", pick([can.min, can.max, to])], ["raise", to]);
  return pick(moves);
}

async function join(app, room, name, token, buyIn) {
  const c = new Client(app, room, token);
  await c.until((r) => r, "first state");
  if (name) { c.send({ t: "sit", name, buyIn }); await c.until(() => c.seat(), `${name} seated`); }
  return c;
}
async function table(names, settings = {}, opts = {}) {
  const app = await boot(opts);
  const id = await newRoom(app, settings);
  const players = [];
  for (const n of names) players.push(await join(app, id, n));
  return { app, id, players, room: rooms.get(id) };
}
const betting = (r) => r.game.phase === "bet" && r.game.turn;
const mover = async (players) => {
  const room = rooms.get((await players[0].until((r) => r)).id);
  await upTo(() => room.game.phase === "bet", "betting");
  const { hand, actionSeq, turn } = room.game;
  const p = players.find((c) => c.id === turn.id);
  await p.until((r) => r.game.hand === hand && r.game.actionSeq === actionSeq && r.game.can, "the mover's own view");
  return p;
};
/** Waits until the table inside the server is there. */
async function upTo(look, what = String(look), ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await rest(3)) if (look()) return;
  throw new Error(`timed out waiting for ${what}`);
}
/** Everybody checks or calls until the table is in this phase and street. */
async function playTo(players, room, phase, street = null) {
  for (const p of players) p.autoplay(free);
  await upTo(() => room.game.phase === phase && (!street || room.game.street === street), `${phase} ${street ?? ""}`);
  for (const p of players) p.stop();
}
const clean = (...clients) => { for (const c of clients) assert.deepEqual(c.problems, []); };

/** Searches everything this page ever got for secrets of every deck its table used. */
function searchSecrets(client, id) {
  const all = client.raws.join("\n");
  const seen = new Map(); // root -> cards this page saw in views of that hand
  for (const m of client.msgs) {
    const g = m.room?.game;
    if (!g?.proof?.root) continue;
    if (!seen.has(g.proof.root)) seen.set(g.proof.root, new Set());
    const s = seen.get(g.proof.root);
    for (const c of [...g.board, ...g.players.flatMap((p) => p.cards ?? [])]) if (c) s.add(c);
  }
  let hidden = 0, opened = 0;
  for (const [root, d] of decks) {
    if (d.room !== id) continue;
    d.salts.forEach((salt, i) => {
      if (seen.get(root)?.has(d.cards[i])) { opened++; return; }
      hidden++;
      assert.ok(!all.includes(salt), `the salt of an unseen card (place ${i}, hand ${d.hand}) was sent`);
    });
  }
  assert.ok(!all.includes('"salts"') && !all.includes('"deck"') && !all.includes('"burned"'));
  return { hidden, opened };
}

// ---- hidden information, over real sockets ----

test("many hands with people, a watcher and a late joiner: nobody is sent a card or secret they may not have", async () => {
  const { app, id, players, room } = await table(["Riya", "Aman", "Zoya"], { turnTime: 60 }, { speed: 60 });
  const [a, b, c] = players;
  const watcher = await join(app, id);
  a.send({ t: "addBot" });
  a.send({ t: "addBot" });
  for (const p of players) {
    p.autoplay((can, g) => { const m = anything(can); if (Math.random() < 0.4) p.act(...m); return m; }); // some taps come twice
    // Buy again when broke, and now and then show a hand nobody saw.
    const play = p.onState;
    let asked = "";
    p.onState = (r) => {
      play(r);
      const g = r.game, me = g.players.find((x) => x.id === p.id), key = `${g.hand}|${g.phase}`;
      if (key === asked) return;
      if (me?.sittingOut) { asked = key; return p.send({ t: "sitout", on: false }); } // a slow machine ran the clock out
      if (g.canShow && Math.random() < 0.3) { asked = key; p.send({ t: "show" }); } else if (me && !me.chips && g.canRebuy) { asked = key; p.send({ t: "rebuy", amount: 500 }); }
    };
  }
  await upTo(() => room.game.hand >= 8, "8 hands", 60_000);
  const late = await join(app, id, "Kabir");
  late.autoplay();
  await upTo(() => room.game.hand >= 25, "25 hands", 100_000);
  const all = [a, b, c, watcher, late];
  for (const p of all) p.stop();
  clean(...all);
  let opened = 0;
  for (const p of all) {
    const n = searchSecrets(p, id);
    assert.ok(n.hidden > 800, "the search looked at real secrets");
    opened += n.opened;
    for (const o of all) if (o !== p) assert.ok(!p.raws.some((raw) => raw.includes(o.token)), "another person's token was sent");
    assert.ok(p.sealed.size >= 16);
  }
  assert.ok(opened > 300);
  // The hands really were varied: some seen to the end, some won unseen.
  const results = a.msgs.map((m) => m.room?.game?.results?.[0]?.winners[0]).filter(Boolean);
  assert.ok(results.some((w) => w.name) && results.some((w) => !w.name));
});

// ---- taps ----

test("a doubled or late tap never lands on a later decision", async () => {
  const { players, room } = await table(["Riya", "Aman"], { turnTime: 0 }, { speed: 20 });
  const p = await mover(players);
  const { hand, actionSeq } = p.g;
  for (let i = 0; i < 6; i++) p.act("call"); // a stuck finger
  await upTo(() => room.game.actionSeq > actionSeq);
  const next = await mover(players);
  const seq = next.g.actionSeq;
  // Now the other player's turn: old taps, from both, with the old numbers.
  for (const x of players) for (const move of ["fold", "call", "check"]) x.send({ t: "act", move, hand, seq: actionSeq });
  next.send({ t: "act", move: "fold", hand: hand - 1, seq });
  next.send({ t: "act", move: "fold", hand: hand + 1, seq });
  await rest(80);
  assert.equal(room.game.actionSeq, seq);
  assert.deepEqual(room.game.players.map((x) => x.state), ["in", "in"]);
  assert.ok(!next.msgs.some((m) => m.t === "error"), "a doubled tap is not an error to the person");
  next.act("check");
  await upTo(() => room.game.actionSeq > seq || room.game.phase !== "bet");
  assert.equal(room.game.hand, hand);
  clean(...players);
});

test("moves that make no sense change nothing", async () => {
  const { app, id, players, room } = await table(["Riya", "Aman"], { turnTime: 0 }, { speed: 20 });
  const p = await mover(players);
  const other = players.find((x) => x !== p);
  const at = { hand: p.g.hand, seq: p.g.actionSeq };
  const before = JSON.stringify(room.game);
  for (const m of [{}, { move: "fold" }, { move: "win", ...at }, { move: "__proto__", ...at }, { move: ["fold"], ...at }, { move: "fold", hand: "1", seq: at.seq },
    { move: "raise", ...at }, { move: "raise", to: "40", ...at }, { move: "raise", to: 1e400, ...at }, { move: "raise", to: 40.5, ...at }, { move: "raise", to: 22, ...at },
    { move: "raise", to: -40, ...at }, { move: "raise", to: 15, ...at }, { move: "raise", to: 5000, ...at }, { move: "check", ...at }]) {
    await p.refused({ t: "act", ...m }, /^[A-Z].*\.$/);
    await rest(100); // stay under the message limit
  }
  await other.refused({ t: "act", move: "fold", ...at }, /not your turn/);
  const w = await join(app, id);
  await w.refused({ t: "act", move: "fold", ...at }, /not in this hand/);
  for (const m of [{ t: "rebuy", amount: 100 }, { t: "sitout", on: true }, { t: "show" }]) await w.refused(m, /Sit down/);
  await p.refused({ t: "rebuy", amount: "9" }, /not valid/);
  await p.refused({ t: "sitout", on: 1 }, /not valid/);
  await p.refused({ t: "show" }, /when the hand is over/);
  await rest(300);
  for (const t of ["pause", "endGame"]) await players[0].refused({ t }, /no such setting/);
  assert.equal(JSON.stringify(room.game), before);
  clean(p, other, w);
});

test("a flood from one page does not disturb the table", async () => {
  const { app, id, players, room } = await table(["Riya", "Aman"], { turnTime: 0 }, { speed: 20 });
  const p = await mover(players);
  const flooder = await join(app, id, "Zoya");
  for (let i = 0; i < 400; i++) flooder.send({ t: "act", move: "raise", to: 1000, hand: 1, seq: i });
  assert.equal(await flooder.closed, 1008);
  const seq = room.game.actionSeq;
  p.act("call");
  await upTo(() => room.game.actionSeq > seq);
  assert.ok(flooder.msgs.length < 120);
  clean(...players, flooder);
});

// ---- tabs, drops, leaving ----

test("two tabs of one person show the same hand, and only one tap counts", async () => {
  const { app, id, players, room } = await table(["Riya", "Aman"], { turnTime: 0 }, { speed: 20 });
  const p = await mover(players);
  const tab = await join(app, id, null, p.token);
  assert.equal(tab.id, p.id);
  assert.deepEqual(tab.me().cards, p.me().cards);
  assert.ok(tab.g.can && tab.seat());
  const { hand, actionSeq } = p.g;
  p.act("call");
  tab.act("raise", tab.g.can.max);
  await upTo(() => room.game.actionSeq > actionSeq);
  await rest(60);
  assert.equal(room.game.hand, hand);
  const mine = room.game.players.find((x) => x.id === p.id);
  assert.ok(mine.total === 10 || mine.state === "allin");
  assert.equal(room.game.actionSeq, actionSeq + 1, "one tap, one move");
  await p.drop();
  await rest(50);
  assert.equal(room.seat(tab.id).offlineSince, null, "still here in the other tab");
  clean(...players, tab);
});

test("dropping and coming back works at every phase", async () => {
  const { app, id, players, room } = await table(["Riya", "Aman"], { turnTime: 60 }, { speed: 8 });
  let [a, b] = players;
  for (const [phase, street] of [["deal"], ["bet", "preflop"], ["street", "flop"], ["bet", "turn"], ["showdown"], ["pay"], ["deal"]]) {
    await playTo([a, b], room, phase, street);
    const { hand } = room.game;
    const truth = room.look(b.id).players.find((p) => p.id === b.id).cards;
    const old = b;
    await b.drop();
    b = await join(app, id, null, old.token);
    assert.equal(b.id, old.id);
    if (b.g.hand === hand && b.g.phase !== "wait") assert.deepEqual(b.me().cards, truth, phase);
    assert.ok(!b.me().sittingOut);
    clean(old, b);
  }
  clean(a);
});

test("the host leaves in the middle of a hand: they are folded, the next person is host, the hand is paid", async () => {
  const { players: [a, b, c], room } = await table(["Riya", "Aman", "Zoya"], { turnTime: 0 }, { speed: 20 });
  await upTo(() => room.game.players.filter((p) => p.state === "in").length === 3 || room.game.phase === "bet");
  await playTo([a, b, c], room, "pay"); // everybody is in from the second hand
  await upTo(() => room.game.phase === "bet");
  const { hand } = room.game;
  a.send({ t: "stand" });
  await b.until((r) => r.hostId === b.id && r.seats.length === 2);
  assert.ok(!room.game.players.some((p) => p.id === a.id));
  b.send({ t: "addBot" });
  await b.until((r) => r.seats.length === 3);
  b.autoplay(free); c.autoplay(free);
  await upTo(() => room.game.hand > hand && room.game.phase === "bet");
  assert.equal(a.room.watchers, 1, "they can still watch");
  a.send({ t: "sit", name: "Riya", buyIn: 300 });
  await a.until(() => a.seat());
  assert.equal(a.me().chips, 300);
  assert.equal(a.room.hostId, b.id);
  clean(a, b, c);
});

test("removed in the middle of a hand, in and out of turn", async () => {
  for (const inTurn of [true, false]) {
    const { players, room } = await table(["Riya", "Aman", "Zoya"], { turnTime: 0 }, { speed: 20 });
    const [a, b, c] = players;
    await playTo(players, room, "pay");
    for (const p of players) p.autoplay(free);
    await upTo(() => room.game.phase === "bet" && room.game.players.length === 3 && room.game.players.every((p) => p.state === "in") && room.game.turn.id !== a.id);
    for (const p of players) p.stop();
    const { hand } = room.game;
    const target = (room.game.turn.id === b.id) === inTurn ? b : c;
    a.send({ t: "kick", id: target.id });
    await a.until((r) => r.game.players.find((p) => p.id === target.id).removing);
    assert.equal(target.me().state, "in", "the hand is still theirs");
    for (const p of players) p.autoplay(free);
    await target.until(() => target.msgs.some((m) => m.t === "kicked"));
    await target.until((r) => r.seats.length === 2);
    for (const p of players) p.stop();
    assert.ok(!target.g.can && !target.me());
    await target.refused({ t: "sit", name: "Back" }, /removed/);
    const left = players.filter((p) => p !== target);
    for (const p of left) p.autoplay(free);
    await upTo(() => room.game.hand > hand, "the next hand");
    clean(...players);
  }
});

test("leaving while all in: the hand plays on and is paid, and the chair is free afterwards", async () => {
  const { players: [a, b, c], room } = await table(["Riya", "Aman", "Zoya"], { turnTime: 0 }, { speed: 20 });
  await playTo([a, b, c], room, "pay");
  await upTo(() => room.game.phase === "bet");
  const p = await mover([a, b, c]);
  p.act("raise", p.g.can.max);
  await upTo(() => room.game.players.find((x) => x.id === p.id).state === "allin");
  p.send({ t: "stand" });
  await p.until((r) => r.seats.length === 2);
  const others = [a, b, c].filter((x) => x !== p);
  assert.equal(others[0].g.players.find((x) => x.id === p.id).name, p === a ? "Riya" : p === b ? "Aman" : "Zoya");
  await p.refused({ t: "sit", name: "Again" }, /still being played/);
  const { hand } = room.game;
  for (const x of others) x.autoplay(free);
  await upTo(() => room.game.results, "paid");
  assert.ok(room.log.every((l) => !l.text.includes("Someone")));
  await upTo(() => room.game.hand > hand || room.game.phase === "wait");
  assert.ok(!room.game.players.some((x) => x.id === p.id));
  assert.deepEqual(room.gone, {});
  p.send({ t: "sit", name: "Again" });
  await p.until(() => p.seat());
  clean(a, b, c);
});

test("one person left wins the pot and waits; everybody gone leaves a table that still works", async () => {
  const { players: [a, b], room } = await table(["Riya", "Aman"], { turnTime: 0 }, { speed: 20 });
  await upTo(() => room.game.phase === "bet");
  b.send({ t: "stand" });
  await a.until((r) => r.game.phase === "pay");
  assert.equal(a.g.results[0].winners[0].id, a.id);
  assert.equal(a.g.results[0].winners[0].name, null);
  await a.until((r) => r.game.phase === "wait");
  assert.equal(a.me().chips + room.game.bank.out, 2000);
  await rest(150);
  assert.equal(room.game.phase, "wait");
  a.send({ t: "stand" });
  await a.until((r) => r.seats.length === 0 && r.hostId === null);
  b.send({ t: "sit", name: "Aman" });
  await b.until((r) => r.hostId === b.id);
  a.send({ t: "sit", name: "Riya" });
  await b.until(betting);
  await Promise.all([a.drop(), b.drop()]);
  await rest(100);
  const asleep = JSON.stringify(room.game);
  await rest(300);
  assert.equal(JSON.stringify(room.game), asleep, "an empty table stands still");
  clean(a, b);
});

// ---- the clock ----

test("the clock checks or folds, and twice in a row sits a player out", async () => {
  const { players, room } = await table(["Riya", "Aman"], { turnTime: 15 }, { speed: 100 });
  const p = await mover(players);
  const { deadline } = p.g.turn;
  // 100 times faster: a hiccup of 50 ms here is 5 s there. That the time is given in full is checked in the next test.
  assert.ok(deadline - p.now > 0 && deadline - p.now <= 15_000);
  await upTo(() => room.game.players.some((x) => x.sittingOut), "somebody sat out");
  await players[0].until((r) => r.game.phase === "wait");
  assert.ok(room.log.some((l) => /ran out of time/.test(l.text)));
  assert.ok(room.log.some((l) => /is sitting out/.test(l.text)));
  const out = players.find((x) => room.game.players.find((y) => y.id === x.id).sittingOut);
  const { hand } = room.game;
  out.send({ t: "sitout", on: false });
  await upTo(() => room.game.hand > hand, "dealt in again");
  clean(...players);
});

test("a tap that was sent in time counts even when the line is slow", async () => {
  const { players, room } = await table(["Riya", "Aman"], { turnTime: 15 }, { speed: 4 });
  const p = await mover(players);
  const seq = p.g.actionSeq;
  // Move the table to just after the end of the turn, inside the allowance.
  room.gameAt += p.g.turn.deadline - p.now + 300;
  room.plan();
  assert.equal(room.game.actionSeq, seq);
  assert.ok(room.gameNow() > room.game.deadline - 200);
  p.act("call");
  await upTo(() => room.game.actionSeq > seq);
  assert.equal(room.game.lastAct.move, "call");
  assert.ok(!room.log.some((l) => /ran out of time/.test(l.text)));
  await upTo(() => room.game.turn && room.game.deadline - room.gameNow() > 14_000, "the next player has the full time");
  clean(...players);
});

test("without a clock, somebody who dropped is played for after a while and sat out", async () => {
  const { players, room } = await table(["Riya", "Aman", "Zoya"], { turnTime: 0 }, { speed: 100 });
  const [a, b, c] = players;
  await playTo(players, room, "bet", "flop");
  await b.drop();
  await upTo(() => room.seat(b.id).offlineSince != null, "seen as away");
  const left = room.seat(b.id).offlineSince, away = () => room.clock.now() - left;
  a.autoplay(free); c.autoplay(free);
  await upTo(() => room.game.players.find((p) => p.id === b.id).sittingOut, "sat out");
  const { hand } = room.game;
  await upTo(() => room.game.hand > hand + 2, "the others play on");
  // Ten minutes are six seconds here, so a slow computer may already be past them.
  const spent = away();
  assert.ok(room.seat(b.id) || spent >= 600_000, `the chair is kept (gone after ${spent} ms)`);
  await upTo(() => !room.seat(b.id), "the chair is given up after ten minutes", 20_000);
  assert.ok(away() >= 600_000, "and not sooner");
  clean(...players);
});

test("the host seat passes on after a minute away", async () => {
  const { players: [a, b], room } = await table(["Riya", "Aman"], { turnTime: 0 }, { speed: 100 });
  await a.drop();
  await rest(100);
  assert.equal(room.hostId, a.id);
  await b.until((r) => r.hostId === b.id);
  clean(a, b);
});

test("coming back to a sleeping table leaves time to think", async () => {
  const { app, id, players, room } = await table(["Riya", "Aman"], { turnTime: 15 }, { speed: 10 });
  const p = await mover(players);
  await upTo(() => room.game.deadline - room.gameNow() < 4000, "little time left");
  await Promise.all(players.map((x) => x.drop()));
  await upTo(() => room.members.size === 0);
  await rest(200);
  const back = await join(app, id, null, p.token);
  assert.equal(back.g.turn.id, p.id);
  assert.ok(back.g.turn.deadline - back.now >= 9000);
  clean(back);
});

// ---- a restart ----

test("a restart in the middle of a hand goes on from the same cards, at every phase", async () => {
  for (const [phase, street] of [["deal"], ["bet", "preflop"], ["street", "flop"], ["bet", "river"], ["showdown"], ["pay"]]) {
    const { app, id, players, room } = await table(["Riya", "Aman", "Zoya"], { turnTime: 60 }, { speed: 20 });
    await playTo(players, room, "pay");
    await playTo(players, room, "deal"); // all three are in now
    await playTo(players, room, phase, street);
    const { hand } = room.game;
    await app.close();
    const file = path.join(app.dataDir, `${id}.json`);
    const saved = await readFile(file, "utf8");
    for (const p of players) assert.ok(!saved.includes(p.token), "tokens are never written down");
    const was = JSON.parse(saved).game;
    assert.equal(was.hand, hand);
    const again = await boot({ dataDir: app.dataDir, speed: 25 });
    const now = rooms.get(id);
    assert.notEqual(now, room);
    assert.deepEqual(now.game, was, phase);
    const back = [];
    for (const p of players) back.push(await join(again, id, null, p.token));
    for (const p of back) {
      const mine = was.players.find((x) => x.id === p.id);
      if (p.g.hand === hand && p.g.phase !== "wait") assert.deepEqual(p.me().cards, mine.places.map((i) => was.deck[i]));
    }
    for (const p of back) p.autoplay(free);
    await upTo(() => now.game.hand > hand + 1, `play goes on after ${phase}`);
    clean(...players, ...back);
  }
});

test("a saved table that is broken still opens", async () => {
  const { app, id, players } = await table(["Riya", "Aman"], { turnTime: 0 }, { speed: 20 });
  await mover(players);
  await app.close();
  const file = path.join(app.dataDir, `${id}.json`);
  const good = JSON.parse(await readFile(file, "utf8"));
  for (const game of [null, {}, [], { ...good.game, players: null }, { ...good.game, deck: null }, { ...good.game, settings: { smallBlind: 7 } }, { ...good.game, players: good.game.players.slice(1) }]) {
    await writeFile(file, JSON.stringify({ ...good, game }));
    quiet = true;
    const again = await boot({ dataDir: app.dataDir, speed: 60 });
    const back = [];
    for (const p of players) back.push(await join(again, id, null, p.token));
    assert.ok(back.every((p) => p.seat() && p.me()));
    const room = rooms.get(id);
    const { hand } = room.game;
    for (const p of back) p.autoplay(free);
    await upTo(() => room.game.hand > hand, `a hand after ${JSON.stringify(game)?.slice(0, 40)}`);
    await again.close();
    quiet = false;
  }
  faults.length = 0;
});

for (const breakage of [{ phase: "nonsense" }, { deck: null }]) test(`if the rules fail in the middle of a hand, it is called off and everybody has their chips: ${Object.keys(breakage)}`, async () => {
  const { players, room } = await table(["Riya", "Aman"], { turnTime: 15 }, { speed: 30 });
  await playTo(players, room, "bet", "flop");
  const { hand } = room.game;
  quiet = true;
  Object.assign(room.game, breakage, { deadline: 0 });
  room.plan();
  await upTo(() => room.log.some((l) => /called off/.test(l.text)));
  quiet = false;
  assert.equal(room.game.players.reduce((n, p) => n + p.chips + p.total, 0), 2000);
  for (const p of players) p.autoplay(free);
  await upTo(() => room.game.hand > hand + 1, "the next hands");
  clean(...players);
});

// ---- bots ----

test("bots take their time, play on with a person, and never alone", async () => {
  const { players: [a], room } = await table(["Riya"], { turnTime: 30 }, { speed: 40 });
  a.send({ t: "addBot" });
  a.send({ t: "addBot" });
  const turns = new Map();
  const runBot = room.runBot;
  room.runBot = function (id) { turns.set(this.turn.key, this.gameNow() - this.turn.at); return runBot.call(this, id); };
  a.autoplay(free);
  await upTo(() => { if (room.game.canRebuy || (room.game.phase === "wait" && !room.game.players[0].chips)) a.send({ t: "rebuy", amount: 1000 }); return room.game.hand >= 5; }, "five hands", 40_000); // a player who calls everything goes broke now and then
  for (const ms of turns.values()) assert.ok(ms >= 900, `a bot moved after ${ms} ms`);
  assert.ok(turns.size >= 5);
  a.send({ t: "sitout", on: true });
  await a.until((r) => r.game.phase === "wait", "the bots stop", 20_000);
  const { hand } = room.game;
  await rest(300); // 12 s of table time
  assert.equal(room.game.hand, hand);
  a.send({ t: "sitout", on: false });
  await upTo(() => room.game.hand > hand, "and start again");
  a.send({ t: "stand" });
  await a.until((r) => r.game.phase === "wait" && r.seats.every((s) => s.bot), "stop again", 20_000);
  await rest(200);
  assert.equal(room.game.phase, "wait");
  clean(a);
});

test("a bot that breaks or answers nonsense is played for safely", async () => {
  const { players: [a], room } = await table(["Riya"], { turnTime: 0 }, { speed: 40 });
  quiet = true;
  const view = room.gameView;
  room.gameView = function (id) { return id.startsWith("bot-") ? null : view.call(this, id); };
  a.send({ t: "addBot" });
  a.autoplay(free);
  await upTo(() => room.game.hand >= 3, "three hands");
  quiet = false;
  clean(a);
});

test("a broke bot buys in again", async () => {
  const { players: [a], room } = await table(["Riya"], { turnTime: 0 }, { speed: 40 });
  a.send({ t: "addBot" });
  await a.until((r) => r.seats.length === 2);
  a.send({ t: "sitout", on: true });
  await upTo(() => room.game.phase === "wait" && room.game.players.every((p) => p.sittingOut));
  const bot = () => room.game.players.find((p) => p.id !== a.id);
  room.game.bank.out += bot().chips;
  bot().chips = 0;
  a.send({ t: "sitout", on: false });
  await upTo(() => bot().bought === 2000 && !bot().sittingOut);
  await upTo(() => room.game.phase === "bet", "a new hand");
  clean(a);
});

// ---- money, settings ----

test("buying in, buying again and sitting out follow the table's limits", async () => {
  const { app, id, players: [a, b], room } = await table(["Riya", "Aman"], { turnTime: 0, minBuy: 200, maxBuy: 1500 }, { speed: 20 });
  assert.equal(a.me().chips + a.me().total, 1000);
  const c = await join(app, id);
  for (const buyIn of [195, 1505, 203]) await c.refused({ t: "sit", name: "Zoya", buyIn }, /Buy in/);
  for (const buyIn of ["500", null, 1e99, 500.5, {}]) await c.refused({ t: "sit", name: "Zoya", buyIn }, /not valid/);
  assert.equal(room.seats.length, 2);
  c.send({ t: "sit", name: "Zoya", buyIn: 200 });
  await c.until(() => c.seat());
  assert.equal(c.me().chips, 200);
  c.send({ t: "rebuy", amount: 300 });
  await c.until(() => c.me().bought === 500);
  await c.refused({ t: "rebuy", amount: 1005 }, /up to 1000 more/);
  await upTo(() => room.game.phase === "bet");
  await a.refused({ t: "rebuy", amount: 200 }, /when this hand is over/);
  // Sitting out in the middle of a hand folds at once; the other one is paid.
  const inHand = room.game.players.find((p) => p.state === "in");
  const p = [a, b, c].find((x) => x.id === inHand.id);
  p.send({ t: "sitout", on: true });
  p.send({ t: "sitout", on: true });
  await p.until(() => p.me().sittingOut && !p.g.can);
  await upTo(() => room.game.phase === "bet" && room.game.players.find((x) => x.id === p.id).state === null, "a hand without them");
  p.send({ t: "sitout", on: false });
  await p.until(() => !p.me().sittingOut);
  clean(a, b, c);
});

test("settings: host only, refused whole, and they count from the next hand", async () => {
  const { players, room } = await table(["Riya", "Aman"], { turnTime: 0 }, { speed: 20 });
  const [a, b] = players;
  await mover(players);
  await b.refused({ t: "settings", patch: { smallBlind: 10 } }, /Only the host/);
  for (const patch of [null, [], "x", { smallBlind: 7 }, { turnTime: 30, evil: 1 }, { minBuy: 500, maxBuy: 300 }]) await a.refused({ t: "settings", patch }, /^[A-Z].*\.$/);
  assert.equal(room.game.settings.turnTime, 0);
  a.send({ t: "settings", patch: { smallBlind: 25, autoStart: false } });
  await b.until((r) => r.settings.smallBlind === 25);
  assert.equal(b.g.settings.smallBlind, 5, "this hand goes on as it began");
  await playTo(players, room, "wait");
  await rest(150);
  assert.equal(room.game.phase, "wait");
  await a.until((r) => r.game.canStart);
  await b.refused({ t: "start" }, /Only the host/);
  a.send({ t: "start" });
  await b.until(betting);
  assert.equal(b.g.settings.bigBlind, 50);
  await a.refused({ t: "start" }, /already being played/);
  clean(a, b);
});

test("a table made with settings has them, and nonsense falls back to the usual ones", async () => {
  const app = await boot();
  for (const [given, small] of [[{ smallBlind: 50 }, 50], [undefined, 5], [{ smallBlind: 3 }, 5], [{ nope: 1 }, 5], [[1], 5], ["x", 5]]) {
    const w = await join(app, await newRoom(app, given));
    assert.equal(w.room.settings.smallBlind, small);
    assert.equal(w.g.phase, "wait");
    clean(w);
  }
});

test("eight chairs, no more", async () => {
  const { app, id, players: [a], room } = await table(["Riya"], { turnTime: 0 });
  for (let i = 0; i < 7; i++) a.send({ t: "addBot" });
  await a.until((r) => r.seats.length === 8);
  assert.equal(new Set(room.game.players.map((p) => p.spot)).size, 8);
  await a.refused({ t: "addBot" }, /full/);
  const c = await join(app, id);
  await c.refused({ t: "sit", name: "Zoya" }, /full/);
  clean(a, c);
});

// ---- the parts shared with the other games ----

test("photos, reactions, chat and names work as in the other games", async () => {
  const { app, id, players: [a, b] } = await table(["Riya", "Aman"], { turnTime: 0 });
  const w = await join(app, id);
  a.send({ t: "react", k: 2 });
  for (const c of [a, b, w]) assert.deepEqual(await c.until(() => c.msgs.find((m) => m.t === "react")), { t: "react", id: a.id, k: 2 });
  await w.refused({ t: "react", k: 1 }, /Sit down/);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 112, 0, 112, 1, 1, 0x11, 0, 0xff, 0xda]), Buffer.alloc(300, 7), Buffer.from([0xff, 0xd9])]).toString("base64");
  b.send({ t: "photo", data: jpeg });
  const key = await a.until((r) => r.seats[1].photo);
  assert.equal((await fetch(`${app.url}/photo/${id}/${key}`)).headers.get("content-type"), "image/jpeg");
  a.send({ t: "photoOff", id: b.id });
  await a.until((r) => !r.seats[1].photo);
  assert.equal((await fetch(`${app.url}/photo/${id}/${key}`)).status, 404);
  b.send({ t: "chat", text: "hello" });
  await w.until((r) => r.chat.length === 1);
  b.send({ t: "rename", name: "Aman K" });
  await w.until((r) => r.game.players.some((p) => p.name === "Aman K"));
  a.send({ t: "makeHost", id: b.id });
  await w.until((r) => r.hostId === b.id);
  clean(a, b, w);
});

test("http: the poker page and which game a code belongs to", async () => {
  const app = await boot();
  const id = await newRoom(app);
  assert.deepEqual(await (await fetch(`${app.url}/api/rooms/${id}`)).json(), { game: "poker" });
  const page = fileURLToPath(new URL("../public/poker/index.html", import.meta.url));
  assert.match(await (await fetch(app.url + "/poker")).text(), /<title>Poker with friends/);
  for (const p of [`/p/${id}`, `/p/${id}/`]) {
    const res = await fetch(app.url + p);
    assert.equal(res.status, existsSync(page) ? 200 : 404, p);
    if (res.ok) assert.equal(await res.text(), await readFile(page, "utf8"));
  }
  assert.equal((await fetch(`${app.url}/p/a/b`)).status, 404);
  const make = async (body) => (await (await fetch(`${app.url}/api/rooms`, { method: "POST", body })).json()).id;
  for (const [body, game] of [["{}", "bluff"], ['{"game":"blackjack"}', "blackjack"], ['{"game":"constructor"}', "bluff"], ['{"game":["poker"]}', "bluff"]]) {
    assert.deepEqual(await (await fetch(`${app.url}/api/rooms/${await make(body)}`)).json(), { game });
  }
});
