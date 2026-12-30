// Rooms: seats, host rules, timers, bots, persistence. Talks to the engine only
// through its exported functions; talks to sockets only through member.send().
import { createHash, randomBytes, randomInt } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { checkShoe, makeShoe, sealShoe } from "./fair.js";
import {
  RANKS, act, botAction, createGame, nextDeadline, normalizeSettings, rankOf, removePlayer, tick, viewFor,
} from "./engine.js";

export const MAX_ROOMS = 2000;
export const MAX_SOCKETS = 60; // people at one table, not counting reconnecting players
export const MAX_OPEN = 90; // every open socket at one table
const MAX_SEATS = 10;
const CHAT_KEEP = 60;
const LOG_KEEP = 80;
const CHAT_CHARS = 300;
const HOST_GRACE = 60_000;
const OFFLINE_ACT = 45_000;
const IDLE_DELETE = 24 * 3600_000;
const WAKE_GRACE = 10_000;
const SAVE_DELAY = 400;
const SEND_GAP = 50; // real ms between two snapshots, so a burst of changes costs one
const MAX_SLEEP = 3600_000;
const ID_CHARS = "abcdefghjkmnpqrstuvwxyz23456789"; // no i, l, o, 0, 1
const ID_RE = /^[a-hjkmnp-z2-9]{8}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;
const BOT_NAMES = ["Bot Asha", "Bot Dev", "Bot Mira", "Bot Kabir", "Bot Tara", "Bot Rohan", "Bot Leela", "Bot Arjun", "Bot Zoya", "Bot Neel"];
const RANK_WORDS = { A: "Ace", J: "Jack", Q: "Queen", K: "King" };

const rng = () => randomInt(2 ** 47) / 2 ** 47;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const rankText = (rank, n) => (RANK_WORDS[rank] ?? rank) + (n === 1 ? "" : "s");
const cardsText = (n) => `${n} card${n === 1 ? "" : "s"}`;
/** Checks a small JPEG by its own header: the size has to be small in pixels too. */
export function readPhoto(data) {
  if (typeof data !== "string" || data.length > 8000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return null;
  const b = Buffer.from(data, "base64");
  if (b.length < 100 || b[0] !== 0xff || b[1] !== 0xd8 || b[b.length - 2] !== 0xff || b[b.length - 1] !== 0xd9) return null;
  for (let i = 2; i + 9 < b.length && b[i] === 0xff;) {
    const kind = b[i + 1];
    if (kind === 0xc0 || kind === 0xc2) {
      const tall = b.readUInt16BE(i + 5), wide = b.readUInt16BE(i + 7);
      return tall > 0 && wide > 0 && tall <= 256 && wide <= 256 ? b : null;
    }
    if (kind < 0xc0 || kind === 0xd9 || kind === 0xda) return null;
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

const REACTIONS = 6; // the words live in the client
/** What each player did this game. Lies nobody called stay secret until the game is over. */
const newTally = () => ({ plays: 0, lies: 0, caught: 0, calls: 0, good: 0, took: 0 });

/** Up to four awards, one per player where possible. */
function awardsFor(tally, results) {
  const rows = results.map((r) => ({ id: r.id, ...newTally(), ...tally[r.id] }));
  const top = (list, key) => list.filter((r) => r[key] > 0).sort((a, b) => b[key] - a[key]);
  const kinds = [
    ["Biggest liar", top(rows, "lies"), (r) => `${r.lies} ${r.lies === 1 ? "lie" : "lies"}, caught ${r.caught}`],
    ["Best caller", top(rows, "good"), (r) => `${r.good} of ${r.calls} calls right`],
    ["Most honest", top(rows.filter((r) => r.lies === 0 && r.plays > 2), "plays"), (r) => `No lies in ${r.plays} plays`],
    ["Heaviest hand", top(rows, "took"), (r) => `Picked up ${cardsText(r.took)}`],
  ];
  const used = new Set();
  return kinds.flatMap(([title, list, text]) => {
    const r = list.find((x) => !used.has(x.id)) ?? list[0];
    if (!r) return [];
    used.add(r.id);
    return [{ title, id: r.id, text: text(r) }];
  });
}

export const newStats = () => ({ games: 0, wins: 0, calls: 0, goodCalls: 0, bluffs: 0, caught: 0 });

/** Time source. speed > 1 runs the whole table faster (tests only). */
export function makeClock(speed = 1) {
  const t0 = Date.now();
  return {
    now: () => (speed === 1 ? Date.now() : Math.round(t0 + (Date.now() - t0) * speed)),
    after: (ms, fn) => setTimeout(fn, Math.ceil(ms / speed)),
  };
}

export const validToken = (t) => typeof t === "string" && TOKEN_RE.test(t);
export const newToken = () => randomBytes(32).toString("base64url");

/** Public id of a token in one room. One way, so tokens are never stored anywhere. */
const publicId = (roomId, token) =>
  createHash("sha256").update(`${roomId}:${token}`).digest("base64url").slice(0, 16);

function cleanText(raw, max) {
  if (typeof raw !== "string") return "";
  // \p{C}: control, format (bidi overrides, zero width), surrogates, unassigned
  const text = raw.slice(0, 4000).normalize("NFC").replace(/[\t\r\n]/g, " ").replace(/\p{C}/gu, "").replace(/\s+/g, " ").trim();
  return Array.from(text).slice(0, max).join("").trim();
}

function cleanAction(raw) {
  if (!isObject(raw)) return null;
  if (raw.type === "pass") return { type: "pass" };
  if (raw.type === "call") {
    return ["string", "number"].includes(typeof raw.playId) ? { type: "call", playId: raw.playId } : null;
  }
  if (raw.type !== "play" || !Array.isArray(raw.cards) || !raw.cards.length || raw.cards.length > 156) return null;
  if (!raw.cards.every((c) => typeof c === "string" && c.length <= 5)) return null;
  const action = { type: "play", cards: [...raw.cards] };
  if (typeof raw.rank === "string" && RANKS.includes(raw.rank)) action.rank = raw.rank;
  return action;
}

const EVENT_FIELDS = {
  play: ["playerId", "count", "rank", "playId"],
  pass: ["playerId"],
  timeout: ["playerId"],
  aside: ["count"],
  call: ["callerId", "playerId", "rank", "cards", "bluff", "takerId", "taken"],
  out: ["playerId", "place"],
  left: ["playerId"],
  over: ["results"],
};

/** What the clock does for a player who is away, when there is no turn timer. */
function autoAction(view) {
  if (view.can.pass) return { type: "pass" };
  if (!view.can.play || !view.hand?.length) return null;
  const pick = (list) => list[Math.floor(rng() * list.length)];
  const held = view.rank ? view.hand.filter((c) => rankOf(c) === view.rank) : [];
  const card = pick(held.length ? held : view.hand);
  return { type: "play", cards: [card], rank: view.rank ?? rankOf(card) };
}

export class Room {
  static kind = "bluff";
  maxSeats = MAX_SEATS;
  /** After somebody took a chair. */
  seated() {}
  constructor(manager, id, settings) {
    this.manager = manager;
    this.clock = manager.clock;
    this.id = id;
    this.settings = normalizeSettings(settings);
    this.hostId = null;
    this.paused = false;
    this.gameNo = 0;
    this.seats = []; // {id,name,bot,stats,offlineSince}
    this.chat = [];
    this.log = [];
    this.photos = new Map(); // seat id -> {key, data}; memory only, gone with the table
    this.noPhoto = new Set(); // people whose photo the host took off
    this.kicked = [];
    this.game = null;
    this.lastLoserId = null;
    this.tally = {}; // this game only
    this.awards = null; // set when a game ends
    this.fair = null; // Bluff: {seal, salt, cards} of this game. Salt and cards stay here until it is over.
    this.members = new Set(); // connected sockets after hello: {id, send(json)}
    this.open = new Set(); // {member, ws} for each of them
    this.sentAt = -Infinity;
    this.sendTimer = null;
    this.sockets = 0; // every open socket, hello or not
    this.lastActive = this.clock.now();
    // The engine sees its own clock, which stands still while the table is paused
    // or empty. Only the public view is translated back to wall time.
    this.gameAt = this.clock.now(); // engine time when last frozen or resumed
    this.runningSince = null; // wall time of last resume, null while frozen
    this.turn = { key: "", at: 0 };
    this.botPlans = new Map(); // botId -> {key, at}
    this.botDecided = new Map(); // botId -> play it already chose not to call
    this.timer = null;
    this.saveTimer = null;
    this.saving = null;
    this.deleted = false;
  }

  // ---- time ----
  gameNow() {
    return this.runningSince === null ? this.gameAt : this.gameAt + (this.clock.now() - this.runningSince);
  }

  /** Freeze or resume the engine clock to match paused / anybody here. */
  updateClock() {
    const run = !this.paused && this.members.size > 0;
    if (run === (this.runningSince !== null)) return;
    this.gameAt = this.gameNow();
    this.runningSince = run ? this.clock.now() : null;
  }

  // ---- lookups ----
  idFor(token) { return publicId(this.id, token); }
  /** Cut one connection now, without waiting for its close handshake. */
  drop(link) {
    this.open.delete(link);
    this.sockets = this.open.size;
    link.ws.terminate();
  }
  seat(id) { return this.seats.find((s) => s.id === id); }
  isOnline(id) {
    for (const m of this.members) if (m.id === id) return true;
    return false;
  }
  playing() { return !!this.game && viewFor(this.game, null).phase !== "over"; }
  gameStatus(id) {
    return this.game ? viewFor(this.game, null).players.find((p) => p.id === id)?.status ?? null : null;
  }
  nameOf(id) {
    return this.seat(id)?.name ?? (this.game && viewFor(this.game, null).players.find((p) => p.id === id)?.name) ?? "Someone";
  }
  uniqueName(name, selfId) {
    const taken = new Set(this.seats.filter((s) => s.id !== selfId).map((s) => s.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    for (let n = 2; ; n++) {
      const tail = ` ${n}`;
      const next = Array.from(name).slice(0, 16 - tail.length).join("").trimEnd() + tail;
      if (!taken.has(next.toLowerCase())) return next;
    }
  }
  addLog(text) {
    this.log.push({ at: this.clock.now(), text });
    if (this.log.length > LOG_KEEP) this.log.splice(0, this.log.length - LOG_KEEP);
  }

  // ---- views and sending ----
  gameView(viewerId) {
    if (!this.game) return null;
    const status = this.gameStatus(viewerId);
    const view = viewFor(this.game, status && status !== "left" ? viewerId : null);
    const shift = this.clock.now() - this.gameNow();
    const wall = (t) => (typeof t === "number" ? t + shift : null);
    const named = (list) => list?.map((p) => ({ ...p, name: this.seat(p.id)?.name ?? p.name })) ?? null;
    return {
      ...view,
      windowEndsAt: wall(view.windowEndsAt),
      deadline: wall(view.deadline),
      reveal: view.reveal && { ...view.reveal, endsAt: wall(view.reveal.endsAt) },
      players: named(view.players),
      results: named(view.results),
      can: this.paused ? { play: false, pass: false, call: false } : view.can,
    };
  }

  view(viewerId, shared = this.sharedView()) {
    return { ...shared, youId: viewerId, game: this.gameView(viewerId) };
  }

  sharedView() {
    const online = new Set([...this.members].map((m) => m.id));
    return {
      id: this.id, settings: this.settings, hostId: this.hostId, paused: this.paused, gameNo: this.gameNo,
      seats: this.seats.map((s) => ({ id: s.id, name: s.name, bot: s.bot, online: s.bot || online.has(s.id), photo: this.photos.get(s.id)?.key ?? null, stats: { ...s.stats } })),
      watchers: [...online].filter((id) => !this.seat(id)).length,
      chat: this.chat, log: this.log, awards: this.playing() ? null : this.awards,
      fair: this.game && this.fair ? { seal: this.fair.seal, last: this.playing() ? null : { ...this.fair } } : null,
    };
  }

  sendAll(msg) {
    const text = JSON.stringify(msg);
    for (const m of [...this.members]) m.send(text);
  }

  sendState(member) {
    member.send(JSON.stringify({ t: "state", now: this.clock.now(), room: this.view(member.id) }));
  }

  /** Call after every change: send snapshots, save, and re-plan timers and bots. */
  commit() {
    if (this.deleted) return;
    this.lastActive = this.clock.now();
    this.updateClock();
    this.plan();
    const wait = this.sentAt + SEND_GAP - performance.now();
    if (wait <= 0) this.sendSnapshots();
    else this.sendTimer ??= setTimeout(() => this.sendSnapshots(), wait);
    this.manager.save(this);
  }

  sendSnapshots() {
    clearTimeout(this.sendTimer);
    this.sendTimer = null;
    this.sentAt = performance.now();
    if (this.deleted) return;
    // Everything but the hand is the same for everybody, so it is written out once.
    const head = `{"t":"state","now":${this.clock.now()},"room":${JSON.stringify(this.sharedView()).slice(0, -1)}`;
    const views = new Map();
    for (const m of [...this.members]) {
      if (!views.has(m.id)) views.set(m.id, `${head},"youId":${JSON.stringify(m.id)},"game":${JSON.stringify(this.gameView(m.id))}}}`);
      m.send(views.get(m.id));
    }
  }

  // ---- engine ----
  /** Run an engine step on a copy, so a throw can never leave a half-changed game. */
  step(fn) {
    const copy = structuredClone(this.game);
    const out = fn(copy, { now: this.gameNow(), rng });
    if (out && out.ok === false) return out;
    this.game = copy;
    const events = Array.isArray(out) ? out : out?.events ?? [];
    for (const ev of events) this.onEvent(ev);
    return { ok: true, events };
  }

  /** Same, for steps nobody asked for: if the engine fails, end the game instead of looping. */
  safeStep(fn) {
    try {
      return this.step(fn);
    } catch (err) {
      console.error(`room ${this.id}: engine error`, err);
      this.game = null;
      this.paused = false;
      this.addLog("The game hit a problem and was ended.");
      return { ok: true, events: [] };
    }
  }

  onEvent(raw) {
    const fields = EVENT_FIELDS[raw?.type];
    if (!fields) return;
    const ev = { type: raw.type };
    for (const f of fields) ev[f] = raw[f];
    const name = (id) => this.nameOf(id);
    const stat = (id, key) => { const s = this.seat(id); if (s) s.stats[key]++; };
    const count = (id, key, n = 1) => { (this.tally[id] ??= newTally())[key] += n; };
    switch (ev.type) {
      case "play": {
        const cards = this.game.plays.find((p) => p.id === ev.playId)?.cards ?? [];
        count(ev.playerId, "plays");
        if (cards.some((c) => rankOf(c) !== ev.rank)) count(ev.playerId, "lies");
        this.addLog(`${name(ev.playerId)} says ${ev.count} ${rankText(ev.rank, ev.count)}.`);
        break;
      }
      case "pass": this.addLog(`${name(ev.playerId)} passes.`); break;
      case "timeout": this.addLog(`${name(ev.playerId)} ran out of time.`); break;
      case "aside": this.addLog(`Everyone passed. ${cardsText(ev.count)} set aside.`); break;
      case "call":
        this.addLog(`${name(ev.callerId)} calls bluff on ${name(ev.playerId)}. ${ev.bluff ? "It was a bluff" : "It was true"}. ${name(ev.takerId)} takes ${cardsText(ev.taken)}.`);
        count(ev.callerId, "calls");
        count(ev.takerId, "took", ev.taken);
        if (ev.bluff) { count(ev.callerId, "good"); count(ev.playerId, "caught"); }
        stat(ev.callerId, "calls");
        if (ev.bluff) { stat(ev.callerId, "goodCalls"); stat(ev.playerId, "bluffs"); stat(ev.playerId, "caught"); }
        break;
      case "out": this.addLog(`${name(ev.playerId)} is out in place ${ev.place}.`); break;
      case "left": this.addLog(`${name(ev.playerId)} left the game.`); break;
      case "over": {
        const results = ev.results ?? [];
        for (const r of results) { stat(r.id, "games"); if (r.place === 1) stat(r.id, "wins"); }
        const last = results.reduce((a, b) => (!a || b.place > a.place ? b : a), null);
        const first = results.find((r) => r.place === 1);
        this.awards = awardsFor(this.tally, results);
        this.lastLoserId = last?.id ?? null;
        this.paused = false;
        this.addLog(first ? `Game over. ${name(first.id)} wins.` : "Game over.");
        break;
      }
    }
    this.sendAll({ t: "event", event: ev });
  }

  // ---- one timer for everything ----
  plan() {
    clearTimeout(this.timer);
    this.timer = null;
    if (this.deleted || !this.members.size) return; // an empty table sleeps
    const now = this.clock.now();
    let due = Infinity;
    const host = this.seat(this.hostId);
    if (host?.offlineSince != null && this.nextHost(true)) due = host.offlineSince + HOST_GRACE;
    if (this.runningSince !== null && this.playing()) {
      const inGame = Math.min(nextDeadline(this.game) ?? Infinity, this.planTurn(), this.planBots());
      due = Math.min(due, now + (inGame - this.gameNow()));
    }
    if (due === Infinity) return;
    // The floor keeps a deadline that will not clear from turning into a busy loop.
    this.timer = this.clock.after(Math.min(Math.max(due - now, 20), MAX_SLEEP), () => this.wake());
    this.timer.unref?.();
  }

  /** Notes when the turn began. Returns when to act for an absent player, or Infinity. */
  planTurn() {
    const v = viewFor(this.game, null);
    const key = [v.phase, v.turnId, v.lastPlay?.id, v.passedIds.length, v.pileCount, v.asideCount].join("|");
    if (key !== this.turn.key) this.turn = { key, at: this.gameNow() };
    const seat = this.seat(v.turnId);
    if (v.phase !== "turn" || !seat || seat.bot || seat.offlineSince == null || nextDeadline(this.game) !== null) return Infinity;
    const away = this.gameNow() - (this.clock.now() - seat.offlineSince);
    return Math.max(this.turn.at, away) + OFFLINE_ACT;
  }

  planBots() {
    let due = Infinity;
    const now = this.gameNow();
    for (const seat of this.seats) {
      if (!seat.bot) continue;
      const key = this.botKey(seat.id);
      if (!key) { this.botPlans.delete(seat.id); continue; }
      let plan = this.botPlans.get(seat.id);
      if (plan?.key !== key) {
        // Thinking time counts from the start of the turn, so the call window is not added on top.
        plan = { key, at: Math.max(this.turn.at + 1200 + rng() * 1800, now + 300) };
        this.botPlans.set(seat.id, plan);
      }
      due = Math.min(due, plan.at);
    }
    return due;
  }

  /** What this bot has to decide right now, or null. */
  botKey(id) {
    const status = this.gameStatus(id);
    if (!status || status === "left") return null;
    const v = viewFor(this.game, id);
    if (v.phase !== "turn") return null;
    if (v.can.play || v.can.pass) return `turn|${this.turn.key}`;
    // On its own turn it waits for the window; otherwise one look per play.
    if (!v.can.call || v.turnId === id || this.botDecided.get(id) === v.lastPlay.id) return null;
    return `call|${v.lastPlay.id}`;
  }

  wake() {
    this.timer = null;
    if (this.deleted) return;
    try {
      this.runDue();
    } catch (err) {
      console.error(`room ${this.id}: timer error`, err);
      this.plan();
    }
  }

  runDue() {
    let changed = false;
    const host = this.seat(this.hostId);
    if (host?.offlineSince != null && this.clock.now() >= host.offlineSince + HOST_GRACE && this.nextHost(true)) {
      this.passHost();
      changed = true;
    }
    if (this.runningSince !== null && this.playing()) {
      const now = this.gameNow();
      const deadline = nextDeadline(this.game);
      if (deadline !== null && now >= deadline) {
        this.safeStep((g, ctx) => tick(g, ctx));
        changed = true;
      } else if (now >= this.planTurn()) {
        changed = this.actForAbsent() || changed;
      } else {
        // One bot per wake: its move changes what the others should think about.
        const next = [...this.botPlans].filter(([, p]) => p.at <= now).sort((a, b) => a[1].at - b[1].at)[0];
        if (next) changed = this.runBot(next[0], next[1].key) || changed;
      }
    }
    if (changed) this.commit(); else this.plan();
  }

  actForAbsent() {
    const id = viewFor(this.game, null).turnId;
    const action = autoAction(viewFor(this.game, id));
    if (!action) { this.turn.at = this.gameNow(); return false; }
    this.onEvent({ type: "timeout", playerId: id });
    if (!this.safeStep((g, ctx) => act(g, id, action, ctx)).ok) this.turn.at = this.gameNow();
    return true;
  }

  runBot(id, plannedKey) {
    this.botPlans.delete(id);
    if (this.botKey(id) !== plannedKey) return false; // the table moved on
    const view = viewFor(this.game, id);
    let action = null;
    try { action = botAction(view, rng); } catch (err) { console.error(`room ${this.id}: bot error`, err); }
    const mustMove = plannedKey.startsWith("turn");
    if (!mustMove) {
      this.botDecided.set(id, view.lastPlay.id);
      if (action?.type !== "call") return false;
    }
    if (action && this.safeStep((g, ctx) => act(g, id, action, ctx)).ok) return true;
    if (!mustMove || !this.game) return !this.game;
    const fallback = autoAction(view);
    return !!fallback && this.safeStep((g, ctx) => act(g, id, fallback, ctx)).ok;
  }

  // ---- host ----
  nextHost(onlineOnly) {
    const others = this.seats.filter((s) => !s.bot && s.id !== this.hostId && !this.leaving?.has(s.id));
    return others.find((s) => this.isOnline(s.id)) ?? (onlineOnly ? undefined : others[0]);
  }
  passHost(to = this.nextHost(false)) {
    this.hostId = to?.id ?? null;
    if (to) this.addLog(`${to.name} is now the host.`);
  }

  // ---- connections ----
  join(member, token) {
    member.id = publicId(this.id, token);
    const waking = this.members.size === 0;
    this.members.add(member);
    const now = this.clock.now();
    // Nobody was here, so nobody was "away": everyone gets the full grace again.
    if (waking) for (const s of this.seats) if (!s.bot) s.offlineSince = now;
    const seat = this.seat(member.id);
    if (seat) seat.offlineSince = null;
    if (waking && !this.paused && this.playing()) this.wokeUp();
    member.send(JSON.stringify({ t: "welcome", id: member.id, token, now }));
    this.commit();
  }

  /** The first person is back at a table that was asleep in the middle of a game. */
  wokeUp() {
    // Do not greet a returning player with a turn that has half a second left.
    const v = viewFor(this.game, null);
    if (v.phase === "turn" && v.deadline !== null) this.gameAt = Math.min(this.gameAt, v.deadline - Math.min(WAKE_GRACE, this.settings.timer * 1000 || WAKE_GRACE));
  }

  leave(member) {
    if (!this.members.delete(member) || this.deleted) return;
    const seat = this.seat(member.id);
    if (seat && !this.isOnline(member.id)) seat.offlineSince = this.clock.now();
    this.commit();
  }

  // ---- seats ----
  removeSeat(id) {
    const status = this.playing() ? this.gameStatus(id) : null;
    // The engine step runs first so events still find the name.
    if (status === "in" || status === "pending") this.safeStep((g, ctx) => removePlayer(g, id, ctx));
    this.seats = this.seats.filter((s) => s.id !== id);
    this.botPlans.delete(id);
    this.botDecided.delete(id);
    this.photos.delete(id);
    if (this.hostId === id) this.passHost();
    if (!this.seats.some((s) => !s.bot) && this.playing()) this.stopGame("Nobody is left at the table, so the game ended.");
  }

  stopGame(text) {
    this.game = null;
    this.paused = false;
    this.botPlans.clear();
    this.botDecided.clear();
    this.addLog(text);
  }

  /** Handles one message. Returns an error sentence, or nothing. */
  handle(member, msg) {
    const me = this.seat(member.id);
    const isHost = !!me && this.hostId === me.id;
    const hostOnly = ["start", "settings", "addBot", "kick", "pause", "endGame", "makeHost", "photoOff"];
    if (hostOnly.includes(msg.t) && !isHost) return "Only the host can do that.";
    switch (msg.t) {
      case "sit": {
        if (me) return "You already have a seat.";
        if (this.kicked.includes(member.id)) return "The host removed you from this table. You can still watch.";
        if (this.seats.length >= this.maxSeats) return "The table is full.";
        const name = cleanText(msg.name, 16);
        if (!name) return "Type a name first.";
        if (/^bot\b/i.test(name)) return "Names that begin with Bot are only for bots.";
        const seat = { id: member.id, name: this.uniqueName(name), bot: false, stats: newStats(), offlineSince: null };
        this.seats.push(seat);
        this.seated(seat);
        this.addLog(`${seat.name} sat down.`);
        if (!this.hostId) this.hostId = seat.id;
        break;
      }
      case "stand": {
        if (!me) return "You do not have a seat.";
        this.removeSeat(me.id);
        this.addLog(`${me.name} left the table.`);
        break;
      }
      case "rename": {
        if (!me) return "Sit down first.";
        const name = cleanText(msg.name, 16);
        if (!name) return "Type a name first.";
        if (/^bot\b/i.test(name)) return "Names that begin with Bot are only for bots.";
        const next = this.uniqueName(name, me.id);
        if (next === me.name) return;
        this.addLog(`${me.name} is now called ${next}.`);
        me.name = next;
        break;
      }
      case "photo": {
        if (!me) return "Sit down first.";
        if (msg.data === null) { if (!this.photos.delete(me.id)) return; break; }
        if (this.noPhoto.has(me.id)) return "The host took your photo off at this table.";
        const data = readPhoto(msg.data);
        if (!data) return "That picture did not work. Try another one.";
        this.photos.set(me.id, { key: randomBytes(16).toString("base64url"), data });
        break;
      }
      case "photoOff": {
        const target = typeof msg.id === "string" ? this.seat(msg.id) : null;
        if (!target) return "That player is not at the table.";
        if (!this.photos.delete(target.id)) return;
        if (target !== me) this.noPhoto.add(target.id);
        break;
      }
      case "chat": {
        if (!me) return "Sit down to chat.";
        const text = cleanText(msg.text, CHAT_CHARS);
        if (!text) return;
        const entry = { id: me.id, name: me.name, text, at: this.clock.now() };
        this.chat.push(entry);
        if (this.chat.length > CHAT_KEEP) this.chat.shift();
        this.sendAll({ t: "chat", ...entry });
        break;
      }
      case "react": {
        if (!me) return "Sit down first.";
        if (!Number.isInteger(msg.k) || msg.k < 0 || msg.k >= (this.reactions ?? REACTIONS)) return "That message is not valid.";
        this.sendAll({ t: "react", id: me.id, k: msg.k });
        return;
      }
      case "act": {
        const status = this.gameStatus(member.id);
        if (!me || !this.playing() || !status || status === "left") return "You are not in this game.";
        if (this.paused) return "The game is paused.";
        const action = cleanAction(msg.action);
        if (!action) return "That move is not valid.";
        const out = this.step((g, ctx) => act(g, member.id, action, ctx));
        if (!out.ok) { this.sendState(member); return out.error; }
        break;
      }
      case "start": {
        if (this.playing()) return "A game is already running.";
        if (this.seats.length < 2) return "You need at least 2 players.";
        let cards = null;
        this.game = createGame({
          deck: (decks) => (cards = makeShoe(decks)),
          players: this.seats.map(({ id, name }) => ({ id, name })),
          settings: this.settings, rng, now: this.gameNow(),
          leaderId: this.seat(this.lastLoserId) ? this.lastLoserId : undefined,
        });
        this.gameNo++;
        this.fair = { ...sealShoe(cards), cards };
        this.sendAll({ t: "seal", no: this.gameNo, seal: this.fair.seal }); // before any message that holds a card
        this.tally = {};
        this.awards = null;
        this.paused = false;
        this.turn = { key: "", at: 0 };
        this.botPlans.clear();
        this.botDecided.clear();
        this.addLog(`Game ${this.gameNo} started.`);
        break;
      }
      case "settings": {
        if (this.playing()) return "Settings can change between games.";
        if (!isObject(msg.settings)) return "Those settings are not valid.";
        this.settings = normalizeSettings({ ...this.settings, ...msg.settings });
        this.addLog(`${me.name} changed the settings.`);
        break;
      }
      case "addBot": {
        if (this.seats.length >= this.maxSeats) return "The table is full.";
        const free = BOT_NAMES.find((n) => !this.seats.some((s) => s.name === n)) ?? "Bot";
        const seat = { id: `bot-${randomBytes(9).toString("base64url")}`, name: this.uniqueName(free), bot: true, stats: newStats(), offlineSince: null };
        this.seats.push(seat);
        this.seated(seat);
        this.addLog(`${seat.name} sat down.`);
        break;
      }
      case "kick": {
        const target = typeof msg.id === "string" ? this.seat(msg.id) : null;
        if (!target) return "That player is not at the table.";
        if (target === me) return "Use leave to give up your own seat.";
        this.removeSeat(target.id);
        this.addLog(`${target.name} was removed by the host.`);
        if (!target.bot) {
          this.kicked = [...this.kicked, target.id].slice(-200);
          for (const m of [...this.members]) if (m.id === target.id) m.send(JSON.stringify({ t: "kicked" }));
        }
        break;
      }
      case "pause": {
        if (typeof msg.on !== "boolean") return "That message is not valid.";
        if (!this.playing()) return "There is no game to pause.";
        if (msg.on === this.paused) return;
        this.paused = msg.on;
        this.addLog(msg.on ? `${me.name} paused the game.` : `${me.name} resumed the game.`);
        break;
      }
      case "endGame": {
        if (!this.playing()) return "There is no game to end.";
        this.stopGame(`${me.name} ended the game.`);
        break;
      }
      case "makeHost": {
        const target = typeof msg.id === "string" ? this.seat(msg.id) : null;
        if (!target || target.bot) return "Pick a player at the table.";
        if (target === me) return;
        this.passHost(target);
        break;
      }
      default: return "That message is not valid.";
    }
    this.commit();
  }

  // ---- saving ----
  toJSON() {
    return {
      v: 1, kind: this.constructor.kind, id: this.id, settings: this.settings, hostId: this.hostId, paused: this.paused, gameNo: this.gameNo,
      seats: this.seats.map(({ id, name, bot, stats }) => ({ id, name, bot, stats })),
      chat: this.chat, log: this.log, kicked: this.kicked, game: this.game, lastLoserId: this.lastLoserId, tally: this.tally, awards: this.awards, fair: this.fair,
      lastActive: this.lastActive, gameAt: this.gameNow(),
    };
  }

  /** Throws if a saved game cannot be used. */
  static checkGame(game) { viewFor(game, null); nextDeadline(game); }

  static fromJSON(manager, data) {
    const room = new this(manager, data.id, data.settings);
    room.seats = data.seats.map((s) => ({
      id: String(s.id), name: String(s.name), bot: s.bot === true, stats: { ...newStats(), ...s.stats }, offlineSince: null,
    }));
    room.hostId = room.seat(data.hostId) ? data.hostId : null;
    room.gameNo = Number(data.gameNo) || 0;
    room.chat = Array.isArray(data.chat) ? data.chat.slice(-CHAT_KEEP) : [];
    room.log = Array.isArray(data.log) ? data.log.slice(-LOG_KEEP) : [];
    room.kicked = Array.isArray(data.kicked) ? data.kicked : [];
    room.lastLoserId = data.lastLoserId ?? null;
    room.tally = isObject(data.tally) ? data.tally : {};
    room.awards = Array.isArray(data.awards) ? data.awards : null;
    room.fair = data.game && checkShoe(data.fair) ? data.fair : null;
    room.lastActive = Number(data.lastActive) || room.clock.now();
    if (data.game && Number.isFinite(data.gameAt)) {
      try {
        this.checkGame(data.game);
        room.game = data.game;
        room.gameAt = data.gameAt; // frozen until somebody connects
        room.paused = data.paused === true && room.playing();
      } catch {
        room.game = null;
        room.addLog("The last game could not be restored.");
      }
    }
    return room;
  }
}

export class Rooms {
  constructor({ dataDir, clock = makeClock(), kinds = [Room] }) {
    this.kinds = new Map(kinds.map((K) => [K.kind, K]));
    this.dir = path.resolve(dataDir);
    this.clock = clock;
    this.rooms = new Map();
    mkdirSync(this.dir, { recursive: true });
    this.load();
    this.sweeper = setInterval(() => this.sweep(), 10 * 60_000);
    this.sweeper.unref();
  }

  load() {
    for (const file of readdirSync(this.dir)) {
      if (file.endsWith(".tmp")) { rmSync(path.join(this.dir, file), { force: true }); continue; }
      const id = file.replace(/\.json$/, "");
      if (id === file || !ID_RE.test(id)) continue;
      try {
        const data = JSON.parse(readFileSync(path.join(this.dir, file), "utf8"));
        if (data.id !== id) throw new Error("id does not match the file name");
        this.rooms.set(id, (this.kinds.get(data.kind) ?? Room).fromJSON(this, data));
      } catch (err) {
        console.error(`could not restore room ${id}: ${err.message}`);
      }
    }
    this.sweep();
  }

  get(id) { return this.rooms.get(id); }

  /** Returns the new room, or null when the server is full. */
  create(settings, kind = "bluff") {
    if (this.rooms.size >= MAX_ROOMS && !this.makeSpace()) return null;
    let id;
    do id = Array.from({ length: 8 }, () => ID_CHARS[randomInt(ID_CHARS.length)]).join(""); while (this.rooms.has(id));
    const room = new (this.kinds.get(kind) ?? Room)(this, id, isObject(settings) ? settings : {});
    this.rooms.set(id, room);
    this.save(room);
    return room;
  }

  /** When full, drop the oldest empty table: first one nobody sat at, then one with no game on. */
  makeSpace() {
    const now = this.clock.now();
    const oldest = (fits) => {
      let found = null;
      for (const r of this.rooms.values()) if (!r.sockets && fits(r) && (!found || r.lastActive < found.lastActive)) found = r;
      return found;
    };
    const room = oldest((r) => !r.seats.length && now - r.lastActive >= 60_000)
      ?? oldest((r) => !r.playing() && now - r.lastActive >= 10 * 60_000);
    if (!room) return false;
    this.remove(room);
    return true;
  }

  sweep() {
    for (const r of [...this.rooms.values()]) {
      if (!r.sockets && this.clock.now() - r.lastActive > IDLE_DELETE) this.remove(r);
    }
  }

  file(room) { return path.join(this.dir, `${room.id}.json`); }

  remove(room) {
    room.deleted = true;
    clearTimeout(room.timer);
    clearTimeout(room.saveTimer);
    clearTimeout(room.sendTimer);
    this.rooms.delete(room.id);
    Promise.resolve(room.saving).then(() => rm(this.file(room), { force: true })).catch((err) => console.error(`could not delete room ${room.id}: ${err.message}`));
  }

  save(room) {
    if (room.saveTimer || room.deleted || this.closed) return;
    room.saveTimer = setTimeout(async () => {
      await room.saving;
      room.saveTimer = null;
      if (room.deleted || this.closed) return;
      room.saving = this.write(room).catch((err) => console.error(`could not save room ${room.id}: ${err.message}`));
    }, SAVE_DELAY);
    room.saveTimer.unref();
    room.dirty = true;
  }

  async write(room) {
    room.dirty = false;
    const tmp = `${this.file(room)}.tmp`;
    try {
      await writeFile(tmp, JSON.stringify(room), { mode: 0o600 });
      await rename(tmp, this.file(room));
    } catch (err) {
      room.dirty = true;
      throw err;
    }
  }

  /** Stop all timers and put every unsaved room on disk. */
  async close() {
    this.closed = true;
    clearInterval(this.sweeper);
    for (const room of this.rooms.values()) {
      clearTimeout(room.timer);
      clearTimeout(room.saveTimer);
      clearTimeout(room.sendTimer);
      await room.saving;
      // A running game is always written: its clock moved since the last save.
      if (!room.dirty && !room.game) { room.deleted = true; continue; }
      try {
        const tmp = `${this.file(room)}.tmp`;
        writeFileSync(tmp, JSON.stringify(room), { mode: 0o600 });
        renameSync(tmp, this.file(room));
      } catch (err) {
        console.error(`could not save room ${room.id}: ${err.message}`);
      }
      room.deleted = true;
    }
  }
}
