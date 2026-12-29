import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import WebSocket from "ws";
import { DiceRoom } from "../src/dice-room.js";
import { checkRoll } from "../public/dice/fair.js";
import { legal, suggest } from "../public/dice/rules.js";
import { startServer } from "../src/server.js";

const rest = (ms) => new Promise((r) => setTimeout(r, ms));
const cleanups = [], faults = [], rooms = new Map();
// The server runs in this process, so the tests can compare what was sent with what is true.
const commit = DiceRoom.prototype.commit;
DiceRoom.prototype.commit = function () {
  rooms.set(this.id, this);
  const g = this.game, most = g.settings.dice;
  for (const p of g.players) if (p.dice < 0 || p.dice > most) faults.push(`${p.dice} dice in one cup`);
  return commit.call(this);
};
const realError = console.error;
let quiet = false;
console.error = (...a) => { if (!quiet) { faults.push(a.map(String).join(" ")); realError(...a); } };
afterEach(async () => { quiet = false; for (const fn of cleanups.splice(0).reverse()) await fn(); assert.deepEqual(faults.splice(0), []); });

async function boot(opts = {}) {
  const dataDir = opts.dataDir ?? await mkdtemp(path.join(tmpdir(), "dice-test-"));
  const app = await startServer({ port: 0, dataDir, ...opts });
  cleanups.push(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  return { ...app, dataDir, url: `http://127.0.0.1:${app.port}` };
}
async function newRoom(app, settings) {
  const res = await fetch(`${app.url}/api/rooms`, { method: "POST", body: JSON.stringify({ game: "dice", settings }) });
  assert.equal(res.status, 201);
  return (await res.json()).id;
}

class Client {
  constructor(app, room, token) {
    this.msgs = []; this.problems = []; this.waiters = new Set(); this.seals = new Map(); this.checked = 0;
    this.ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws?room=${room}`);
    this.closed = new Promise((r) => this.ws.on("close", (c) => { r(c); this.poke(); }));
    this.ws.on("error", () => {});
    this.ws.on("open", () => this.send({ t: "hello", token }));
    this.ws.on("message", (d) => {
      const raw = d.toString(), m = JSON.parse(raw);
      if (m.t === "welcome") { this.id = m.id; this.token = m.token; }
      this.msgs.push(m);
      if (m.t === "seal") this.seals.set(m.label, m.seal);
      if (m.t === "state") { this.room = m.room; try { this.check(m.room, raw); } catch (e) { this.problems.push(e); } this.onState?.(m.room.game); }
      this.poke();
    });
    cleanups.push(() => { this.ws.terminate(); assert.deepEqual(this.problems.map(String), []); });
  }
  /** Every message on arrival: only your own dice while the cups are down, no secret, and the seal first. */
  check(room, raw) {
    const g = room.game, open = g.phase === "reveal" || (g.phase === "over" && !!g.reveal);
    for (const p of g.players) if (p.id !== this.id && !open) assert.equal(p.hand, null, "another player's dice were sent");
    const truth = rooms.get(room.id)?.game;
    if (truth?.proof && !open) assert.ok(!raw.includes(truth.proof.salt) || truth.phase !== g.phase, "the secret was sent early");
    if (g.proof) {
      assert.equal(this.seals.get(g.proof.label), g.proof.seal, "dice before their seal");
      assert.equal("salt" in g.proof, open); assert.equal("cups" in g.proof, open);
      if (open) checkRoll(g.proof, this.seals.get(g.proof.label)).then((r) => { if (!r.ok) this.problems.push(new Error(r.reason)); this.checked++; });
    }
    if (g.can) assert.equal(g.turn.id, this.id);
    assert.ok(!raw.includes('"token"'));
  }
  poke() { for (const w of [...this.waiters]) w(); }
  send(m) { if (this.ws.readyState === 1) this.ws.send(typeof m === "string" ? m : JSON.stringify(m)); }
  until(look, ms = 9000) {
    return new Promise((ok, no) => {
      const timer = setTimeout(() => { this.waiters.delete(go); no(new Error(`timed out: ${look} in ${this.g?.phase}`)); }, ms);
      const go = () => { const v = this.room && look(this.g, this); if (!v) return; clearTimeout(timer); this.waiters.delete(go); ok(v); };
      this.waiters.add(go); go();
    });
  }
  async refused(m, pattern) {
    const from = this.msgs.length; this.send(m);
    const e = await this.until(() => this.msgs.slice(from).find((x) => x.t === "error"));
    assert.match(e.message, pattern);
  }
  get g() { return this.room?.game; }
  me(id = this.id) { return this.g.players.find((p) => p.id === id); }
  act(m) { this.send({ t: "act", seq: this.g.seq, ...m }); }
  /** Plays by itself: mostly the ready bid, sometimes a call. */
  auto(call = 0.3) {
    let done = -1;
    const go = (g) => {
      if (!g.can || g.seq === done) return;
      done = g.seq;
      const prev = g.bids.at(-1) ?? null, b = suggest(this.me().hand, prev, g.total, g.settings.ones);
      if (prev && (!b || Math.random() < call)) this.act({ move: g.can.exact && Math.random() < 0.3 ? "exact" : "liar" });
      else { assert.ok(legal(b, prev, g.total)); this.act({ move: "bid", ...b }); }
    };
    this.onState = go; if (this.g) go(this.g);
    return this;
  }
  drop() { this.ws.terminate(); return this.closed; }
}
async function sit(app, id, name) { const c = new Client(app, id); await c.until(() => c.id); c.send({ t: "sit", name }); await c.until((g, x) => x.me()); return c; }
async function table(app, n, settings) { const id = await newRoom(app, settings), all = []; for (let i = 0; i < n; i++) all.push(await sit(app, id, "P" + i)); return { id, all, room: () => rooms.get(id) }; }
/** Every page has the news the first one has. */
const level = (all) => { const { seq, phase, game } = all[0].g; return Promise.all(all.map((c) => c.until((g) => g.game > game || (g.seq >= seq && g.phase === phase)))); };
const turnOf = async (all) => { await level(all); return all.find((c) => c.id === all[0].g.turn?.id); };

test("whole games with people, a watcher and a late joiner: nobody is sent dice or a secret they may not have", async () => {
  const app = await boot({ speed: 120 }), { id, all } = await table(app, 4, { turnTime: 30, exact: true }), [a] = all;
  const watcher = new Client(app, id); await watcher.until(() => true);
  for (const c of all) c.auto();
  a.send({ t: "start" });
  await a.until((g) => g.round >= 2);
  const late = await sit(app, id, "Late");
  assert.equal(late.me().state, "wait");
  assert.equal(late.me().hand, null);
  late.auto();
  await a.until((g) => g.phase === "over", 30000);
  assert.equal(a.g.players.filter((p) => p.state === "in").length, 1);
  assert.ok(watcher.checked > 3);
  a.send({ t: "start" });
  await a.until((g) => g.game === 2);
  await level([a, late]);
  assert.equal(late.me().state, "in", "whoever joined late plays in the next game");
  await a.until((g) => g.phase === "over", 30000);
  assert.equal(a.room.seats.reduce((n, s) => n + s.stats.wins, 0), 2);
});

test("late, doubled, wrong and senseless taps change nothing", async () => {
  const app = await boot({ speed: 40 }), { all } = await table(app, 3, { turnTime: 0 }), [a] = all;
  a.send({ t: "start" });
  await a.until((g) => g.phase === "bid");
  const first = await turnOf(all), other = all.find((c) => c !== first), seq = first.g.seq;
  await other.refused({ t: "act", move: "bid", count: 2, face: 3, seq }, /./);
  await first.refused({ t: "act", move: "liar", seq }, /./);
  for (const bad of [{ count: 0, face: 3 }, { count: 16, face: 3 }, { count: 2, face: 7 }, { count: 1.5, face: 2 }, { count: "2", face: 2 }, {}]) await first.refused({ t: "act", move: "bid", seq, ...bad }, /./);
  await first.refused({ t: "act", move: "exact", seq }, /./);
  await first.refused({ t: "act", move: "fold", seq }, /not valid/);
  assert.equal(a.g.bids.length, 0);
  first.act({ move: "bid", count: 3, face: 4 }); first.send({ t: "act", move: "bid", count: 3, face: 4, seq });
  await a.until((g) => g.bids.length === 1);
  await rest(60);
  assert.equal(a.g.bids.length, 1);
  const next = await turnOf(all);
  for (const low of [{ count: 3, face: 4 }, { count: 3, face: 3 }, { count: 2, face: 6 }]) await next.refused({ t: "act", move: "bid", seq: next.g.seq, ...low }, /./);
  for (const junk of ["{", "null", "[]", '{"t":5}', '{"t":"act"}', '{"t":"settings","patch":5}', "x".repeat(200)]) next.send(junk);
  next.send({ t: "sit", name: "Again" });
  await rest(80);
  assert.equal(a.g.bids.length, 1);
  await other.refused({ t: "pause" }, /./);
});

test("coming back with the token keeps the seat and the dice, in every phase", async () => {
  const app = await boot({ speed: 12 }), { id, all } = await table(app, 2, { turnTime: 0 }), [a, b] = all;
  a.send({ t: "start" });
  let c = b;
  for (const phase of ["roll", "bid", "reveal"]) {
    await c.until((g) => g.phase === phase);
    const before = { me: c.id, hand: c.me().hand };
    await c.drop();
    const d = new Client(app, id, c.token);
    await d.until(() => d.id);
    assert.equal(d.id, before.me);
    if (d.g.phase === phase && phase !== "roll") assert.deepEqual(d.me().hand, before.hand);
    assert.ok(d.seals.has(d.g.proof.label));
    c = d;
    if (phase === "bid") { const who = () => [a, c].find((x) => x.id === a.g.turn?.id); await rest(40); who().act({ move: "bid", count: 2, face: 5 }); await a.until((g) => g.bids.length); await rest(30); who().act({ move: "liar" }); }
  }
});

test("leaving in the middle: the round goes on, dice stay until it ends, the last one wins", async () => {
  const app = await boot({ speed: 40 }), { id, all } = await table(app, 3, { turnTime: 0 }), [a] = all;
  a.send({ t: "start" });
  await a.until((g) => g.phase === "bid");
  const first = await turnOf(all), rests = all.filter((c) => c !== first);
  first.act({ move: "bid", count: 2, face: 2 });
  await a.until((g) => g.bids.length === 1);
  first.send({ t: "stand" }); // the one who made the bid goes
  await rests[0].until((g) => g.players.find((p) => p.id === first.id)?.left);
  assert.equal(rests[0].g.total, 15, "the dice on the table are the ones that were bid on");
  await rest(30);
  const caller = await turnOf(rests);
  await first.refused({ t: "sit", name: "Back" }, /round is over/);
  caller.act({ move: "liar" });
  await caller.until((g) => g.phase === "reveal");
  assert.equal(caller.g.proof.cups.length, 3);
  await caller.until((g) => g.round === 2);
  assert.ok(!caller.g.players.some((p) => p.id === first.id));
  await rests[1].until((g) => g.round === 2);
  rests[0].send({ t: "stand" });
  await rests[1].until((g) => g.phase === "over");
  assert.equal(rests[1].g.winner, rests[1].id);
  assert.equal(rests[1].room.hostId, rests[1].id, "the host seat moved on");
  first.send({ t: "sit", name: "Back" });
  await first.until((g, x) => x.me());
  assert.equal(rooms.get(id).seats.length, 2);
});

test("removed by the host, in turn: the turn passes and they cannot sit again", async () => {
  const app = await boot({ speed: 40 }), { all } = await table(app, 4, { turnTime: 0 }), [a] = all;
  a.send({ t: "start" });
  await a.until((g) => g.phase === "bid");
  while ((await turnOf(all)) === a) { a.act({ move: "bid", count: 1, face: 2 }); await a.until((g) => g.turn.id !== a.id); await rest(30); }
  const out = await turnOf(all);
  await all.find((c) => c !== a && c !== out).refused({ t: "kick", id: out.id }, /host/);
  a.send({ t: "kick", id: out.id });
  await a.until((g) => g.turn && g.turn.id !== out.id);
  await rest(40);
  assert.ok(out.msgs.some((m) => m.t === "kicked"));
  out.send({ t: "sit", name: "Again" });
  await rest(60);
  assert.ok(!rooms.get(a.room.id).seats.some((s) => s.id === out.id));
});

test("time runs out: a move is made from that player's own dice, and the game never stops", async () => {
  const app = await boot({ speed: 400 }), { all } = await table(app, 3, { turnTime: 15 }), [a] = all;
  a.send({ t: "start" });
  await a.until((g) => g.phase === "over", 40000);
  assert.ok(a.room.log.some((l) => /ran out of time/.test(l.text)));
});

test("somebody who dropped is played for even without a clock, and the host seat passes on", async () => {
  const app = await boot({ speed: 300 }), { all } = await table(app, 3, { turnTime: 0 }), [a, b, c] = all;
  a.send({ t: "start" }); b.auto(); c.auto();
  await b.until((g) => g.phase === "bid");
  await a.drop();
  await b.until((g, x) => x.room.hostId !== a.id);
  await b.until((g) => g.phase === "over", 40000);
  assert.ok(b.g.game >= 1);
});

test("bots: one person can play, only with own dice in what a bot is shown; when only bots are left the host may start again", async () => {
  const app = await boot({ speed: 60 }), { id, all: [a] } = await table(app, 1, { turnTime: 15 }), seen = [];
  const look = DiceRoom.prototype.look;
  DiceRoom.prototype.look = function (who) { const v = look.call(this, who); if (who?.startsWith?.("bot") || this.seat(who)?.bot) seen.push([who, v]); return v; };
  cleanups.push(() => { DiceRoom.prototype.look = look; });
  await a.refused({ t: "start" }, /./);
  for (let i = 0; i < 3; i++) { a.send({ t: "addBot" }); await a.until((g) => g.players.length === i + 2); }
  a.auto(1); // calls everything, so it is soon out
  a.send({ t: "start" });
  let again = false;
  for (let i = 0; i < 12 && !again; i++) {
    await a.until((g) => g.phase === "over" || g.onlyBots, 40000);
    again = a.g.onlyBots;
    const n = a.g.game; a.send({ t: "start" }); await a.until((g) => g.game === n + 1);
  }
  assert.ok(again, "the person was out before the bots were done");
  assert.ok(seen.length > 3);
  for (const [who, v] of seen) for (const p of v.players) if (p.id !== who && v.phase === "bid") assert.equal(p.hand, null);
  a.send({ t: "stand" });
  await rest(100);
  assert.ok(!rooms.get(id).playing(), "bots do not play on alone");
});

test("a bot that breaks does not stop the table", async () => {
  const app = await boot({ speed: 60 }), { all: [a], room } = await table(app, 1, { turnTime: 15 });
  a.send({ t: "addBot" }); await a.until((g) => g.players.length === 2);
  const real = room().context;
  room().context = function () { return { ...real.call(this), auto: () => ({ move: "bid", count: 99, face: 9 }) }; };
  quiet = true;
  a.auto(0.5); a.send({ t: "start" });
  await a.until((g) => g.round >= 2 || g.phase === "over", 20000);
  faults.length = 0;
});

test("a restart goes on with the same dice and the same seal", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "dice-test-")), app = await startServer({ port: 0, dataDir, speed: 20 }); app.url = `http://127.0.0.1:${app.port}`;
  const { id, all } = await table(app, 2, { turnTime: 0 }), [a] = all;
  a.send({ t: "start" });
  await a.until((g) => g.phase === "bid");
  const hand = a.me().hand, seal = a.g.proof.seal;
  await app.close();
  const two = await boot({ dataDir, speed: 20 }), again = new Client(two, id, a.token);
  await again.until((g) => g.phase === "bid");
  assert.deepEqual(again.me().hand, hand);
  assert.equal(again.g.proof.seal, seal);
});

test("a saved table that is broken still opens", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "dice-test-")), app = await startServer({ port: 0, dataDir }); app.url = `http://127.0.0.1:${app.port}`;
  const { id, all: [a] } = await table(app, 2);
  a.send({ t: "start" }); await a.until((g) => g.phase !== "lobby");
  await app.close();
  const file = (await readdir(dataDir, { recursive: true })).find((f) => f.includes(id) && f.endsWith(".json")), at = path.join(dataDir, file), data = JSON.parse(await readFile(at, "utf8"));
  data.game.players = "nonsense";
  await writeFile(at, JSON.stringify(data));
  quiet = true;
  const two = await boot({ dataDir }), c = new Client(two, id, a.token);
  await c.until((g) => g.phase === "lobby");
  assert.ok(c.me());
  faults.length = 0;
});

test("settings: host only, refused whole, and in a game they count from the next one", async () => {
  const app = await boot({ speed: 60 }), { all: [a, b] } = await table(app, 2, { turnTime: 0 });
  await b.refused({ t: "settings", patch: { dice: 3 } }, /host/);
  for (const patch of [{ dice: 9 }, { turnTime: 7 }, { ones: "yes" }, { dice: 3, nope: 1 }]) await a.refused({ t: "settings", patch }, /./);
  assert.equal(a.room.settings.dice, 5);
  a.send({ t: "settings", patch: { dice: 3, exact: true } });
  await a.until((g, x) => x.room.settings.dice === 3);
  a.send({ t: "start" });
  await a.until((g) => g.phase === "bid");
  assert.equal(a.g.total, 6);
  a.send({ t: "settings", patch: { dice: 4, ones: false } });
  await a.until((g, x) => x.room.settings.dice === 4);
  assert.equal(a.g.settings.dice, 3); assert.equal(a.g.settings.ones, true);
  a.send({ t: "endGame" });
  await a.until((g) => g.phase === "lobby");
  a.send({ t: "start" });
  await a.until((g) => g.phase === "bid");
  assert.equal(a.g.total, 8); assert.equal(a.g.settings.ones, false);
});

test("eight chairs, no more; photos, words and names work as elsewhere", async () => {
  const app = await boot(), { id, all } = await table(app, 8);
  const nine = new Client(app, id); await nine.until(() => nine.id);
  await nine.refused({ t: "sit", name: "Nine" }, /./);
  await all[0].refused({ t: "addBot" }, /./);
  all[1].send({ t: "react", k: 2 });
  await all[0].until((g, x) => x.msgs.some((m) => m.t === "react" && m.id === all[1].id && m.k === 2));
  all[1].send({ t: "rename", name: "New name" });
  await all[0].until((g) => g.players.some((p) => p.name === "New name"));
});

test("http: the page, its links and which game a code belongs to", async () => {
  const app = await boot(), id = await newRoom(app);
  for (const p of ["/dice", `/d/${id}`]) { const r = await fetch(app.url + p); assert.equal(r.status, 200); assert.match(await r.text(), /Liar's Dice/); assert.match(r.headers.get("content-security-policy") ?? "", /'self'/); }
  for (const f of ["app.js", "scene.js", "flat.js", "layout.js", "rules.js", "fair.js", "style.css"]) assert.equal((await fetch(`${app.url}/dice/${f}`)).status, 200, f);
  assert.equal((await (await fetch(`${app.url}/api/rooms/${id}`)).json()).game, "dice");
  const other = await (await fetch(`${app.url}/api/rooms`, { method: "POST", body: "{}" })).json();
  assert.equal((await (await fetch(`${app.url}/api/rooms/${other.id}`)).json()).game, "bluff");
});
