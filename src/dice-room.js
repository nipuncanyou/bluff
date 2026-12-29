// A Liar's Dice table: the same seats, links, photos and saving as the other games. The rules live in dice.js; this
// file decides who may ask for what, when the clock runs, and which log lines everybody reads.
import { randomInt } from "node:crypto";
import { bidText } from "../public/dice/rules.js";
import { SPOTS, act, addPlayer, choices, cleanSettings, createTable, nextDeadline, playFor, removePlayer, running, setSettings, start, stop, tick, viewFor } from "./dice.js";
import { botDelay, botMove } from "./dice-bots.js";
import { rollCups } from "./dice-fair.js";
import { Room } from "./rooms.js";

const rng = () => randomInt(2 ** 47) / 2 ** 47;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const AWAY = 45_000; // after this long offline a player is no longer waited for
const AWAY_TURN = 5_000; // what their turns take from then on
const GONE = 10 * 60_000; // and after this long the chair is given up
const HOST_GRACE = 60_000;
const LATE = 1000; // a tap sent in time may arrive this much after the clock ran out
const WAKE_GRACE = 10_000;
const BOT_MIN = 1500;
const BOT_MAX = 6000;

export class DiceRoom extends Room {
  static kind = "dice";
  maxSeats = SPOTS;

  constructor(manager, id, settings) {
    super(manager, id, {});
    this.game = createTable({ settings: cleanSettings(settings ?? {}).ok ? settings ?? {} : {} });
    this.gone = {}; // id -> name of people who left while their dice are still on the table, or who just won
    this.botAt = null; // {id, key, at}: when the next bot moves
  }

  // ---- looking at the table ----
  playing() { return !!this.game && running(this.game); }
  look(id = null) { return viewFor(this.game, id); }
  gameStatus(id) { return this.game.players.find((p) => p.id === id && !p.left)?.state ?? null; }
  nameOf(id) { return this.seat(id)?.name ?? this.gone[id] ?? "Someone"; }
  /** Nobody but bots has dice left, so the people need not wait for them to finish. */
  onlyBots() { return this.playing() && !this.game.players.some((p) => p.state === "in" && !p.left && !this.seat(p.id)?.bot); }

  gameView(id) {
    const v = this.look(id), shift = this.clock.now() - this.gameNow(), wall = (t) => (typeof t === "number" ? t + shift : null);
    return {
      ...v, phaseAt: wall(v.phaseAt), endsAt: wall(v.endsAt), onlyBots: this.onlyBots(),
      turn: v.turn && { ...v.turn, at: wall(v.turn.at), deadline: wall(v.turn.deadline) },
      reveal: v.reveal && { ...v.reveal, verdictAt: wall(v.reveal.verdictAt), steps: v.reveal.steps.map((s) => ({ ...s, at: wall(s.at) })) },
      players: v.players.map((p) => ({ ...p, name: this.nameOf(p.id) })),
      winnerName: v.winner && this.nameOf(v.winner),
    };
  }

  sharedView() { return { ...super.sharedView(), settings: this.game.nextSettings ?? this.game.settings }; }

  // ---- changing it ----
  context() { return { now: this.gameNow(), pick: (n) => randomInt(n), roll: (label, wants) => rollCups(label, wants), auto: (view, id) => botMove(view, id, rng) }; }

  /** Everything that changes the table goes through here: on a copy, so a throw leaves nothing half done. */
  change(fn) {
    const copy = structuredClone(this.game), before = this.look(), out = fn(copy, this.context());
    if (out?.ok === false) return out;
    this.game = copy;
    this.report(before, this.look());
    return { ok: true };
  }

  /** Log lines, worked out only from what a stranger at the table can see. */
  report(a, b) {
    const name = (id) => this.nameOf(id);
    if (b.game !== a.game) this.addLog(`Game ${b.game} started.`);
    if (b.change && (b.change.round !== a.change?.round || b.game !== a.game)) {
      const now = b.players.find((p) => p.id === b.change.id);
      this.addLog(b.change.by > 0 ? `${name(b.change.id)} wins a die back.` : now?.state === "out" ? `${name(b.change.id)} loses the last die and is out.` : `${name(b.change.id)} loses a die${now ? ` and has ${now.dice} left` : ""}.`);
    }
    const last = b.bids.at(-1);
    if (last && (b.round !== a.round || b.game !== a.game || b.bids.length > a.bids.length)) this.addLog(`${name(last.id)} bids ${bidText(last)}.`);
    if (b.reveal && !a.reveal) {
      const { caller, bidder, kind, bid, count } = b.reveal;
      this.addLog(`${name(caller)} calls ${kind === "exact" ? "exact" : "liar"} on ${name(bidder)}'s ${bidText(bid)}. There ${count === 1 ? "is 1" : `are ${count}`}.`);
    }
    if (b.phase === "over" && a.phase !== "over") {
      for (const p of b.players) { const s = this.seat(p.id); if (s && p.place) { s.stats.games++; if (p.id === b.winner) s.stats.wins++; } }
      this.addLog(`${name(b.winner)} wins the game.`);
    }
  }

  /** The seal of a roll goes to everybody by itself, before any message that holds a die of that round. */
  sendSeal() {
    const { proof } = this.game;
    if (!proof) return;
    const text = JSON.stringify({ t: "seal", label: proof.label, seal: proof.seal });
    for (const m of [...this.members]) if (m.sealed !== proof.seal) { m.sealed = proof.seal; m.send(text); }
  }

  commit() {
    if (this.deleted) return;
    const here = new Set(this.game.players.map((p) => p.id));
    for (const id of Object.keys(this.gone)) if (!here.has(id) && this.game.winner !== id) delete this.gone[id];
    this.sendSeal();
    super.commit();
  }

  /** A step nobody asked for failed. Trying again would fail again, so this game ends and the seats stay. */
  recover() {
    try {
      const old = this.game;
      this.game = createTable({ settings: cleanSettings(old.settings ?? {}).ok ? old.settings : {} });
      Object.assign(this.game, { game: Number(old.game) || 0, seq: (Number(old.seq) || 0) + 1 });
      for (const s of this.seats) this.seated(s);
      this.botAt = null;
      this.addLog("The game hit a problem and was ended.");
      this.commit();
    } catch (err) { console.error(`room ${this.id}: the table could not be mended`, err); }
  }

  // ---- seats ----
  freeSpot() { const used = new Set(this.game.players.map((p) => p.spot)); return Array.from({ length: SPOTS }, (_, i) => i).find((s) => !used.has(s)); }
  seated(seat) {
    const out = addPlayer(this.game, seat.id, this.freeSpot());
    if (!out.ok) throw new Error(`could not seat a player: ${out.error}`);
    delete this.gone[seat.id];
  }
  cannotSit(id) {
    if (this.game.players.some((p) => p.id === id)) return "Your dice are still on the table. Sit down again when this round is over.";
    return this.freeSpot() === undefined ? "The table is full until this round is over." : null;
  }

  removeSeat(id) {
    this.gone[id] = this.nameOf(id);
    const out = this.change((t, ctx) => removePlayer(t, id, ctx));
    if (!out.ok) console.error(`room ${this.id}: could not remove a player: ${out.error}`);
    this.seats = this.seats.filter((s) => s.id !== id);
    this.photos.delete(id);
    if (this.hostId === id) this.passHost();
    if (!this.seats.some((s) => !s.bot) && this.playing()) this.stopGame("Nobody is left at the table, so the game ended.");
  }

  stopGame(text) { this.change((t) => { stop(t); }); this.botAt = null; this.addLog(text); }

  // ---- messages ----
  handle(member, msg) {
    const me = this.seat(member.id), host = !!me && this.hostId === me.id;
    let out;
    switch (msg.t) {
      case "sit":
        if (!me && !this.kicked.includes(member.id) && this.seats.length < this.maxSeats) { const no = this.cannotSit(member.id); if (no) return no; }
        return super.handle(member, msg);
      case "addBot":
        if (host && this.seats.length < this.maxSeats) { const no = this.cannotSit("bot-new"); if (no) return no; }
        return super.handle(member, msg);
      case "act": {
        if (!me) return "You are not in this game.";
        if (!["bid", "liar", "exact"].includes(msg.move) || !Number.isInteger(msg.seq)) return "That move is not valid.";
        if (msg.move === "bid" && !(Number.isInteger(msg.count) && Number.isInteger(msg.face))) return "That bid is not valid.";
        // A doubled or late tap was meant for a decision that is over. Never apply it to a new one.
        if (msg.seq !== this.game.seq) { this.sendState(member); return; }
        const move = msg.move === "bid" ? { move: "bid", count: msg.count, face: msg.face } : { move: msg.move };
        out = this.change((t, ctx) => act(t, me.id, move, ctx));
        break;
      }
      case "start":
        if (!host) return "Only the host can do that.";
        if (this.onlyBots()) this.stopGame("The bots stop here.");
        out = this.change((t, ctx) => start(t, ctx));
        break;
      case "settings":
        if (!host) return "Only the host can do that.";
        if (!isObject(msg.patch)) return "Those settings are not valid.";
        out = this.change((t) => setSettings(t, msg.patch));
        if (out.ok) this.addLog(`${me.name} changed the settings.${this.playing() ? " They count from the next game." : ""}`);
        break;
      case "pause": return "This table has no such setting.";
      default: return super.handle(member, msg);
    }
    if (!out.ok) { this.sendState(member); return out.error; }
    this.commit();
  }

  // ---- connections ----
  /** Do not greet a returning player with a turn that has half a second left. */
  wokeUp() {
    const end = this.game.turn?.deadline;
    if (this.game.phase === "bid" && typeof end === "number") this.gameAt = Math.min(this.gameAt, end - Math.min(WAKE_GRACE, this.game.settings.turnTime * 1000));
  }

  // ---- one timer for everything ----
  /** Whose turn it is, and when it began in engine time. */
  planTurn() { const { phase, turn, seq } = this.game; return phase === "bid" ? { id: turn.id, at: turn.at, key: `${seq}|${turn.id}` } : null; }

  /** Engine time when a player who is long gone is played for, or Infinity. */
  absentAt(turn) {
    const seat = turn && this.seat(turn.id);
    if (!seat || seat.bot || seat.offlineSince == null) return Infinity;
    return Math.max(this.gameNow() - (this.clock.now() - seat.offlineSince) + AWAY, turn.at + AWAY_TURN);
  }

  planBot(turn) {
    if (!turn || !this.seat(turn.id)?.bot) { this.botAt = null; return; }
    if (this.botAt?.key === turn.key) return;
    let wait = BOT_MIN;
    try { wait = botDelay(this.look(turn.id), turn.id, rng); } catch (err) { console.error(`room ${this.id}: bot delay error`, err); }
    this.botAt = { ...turn, at: turn.at + Math.min(Math.max(Number.isFinite(wait) ? wait : BOT_MIN, BOT_MIN), BOT_MAX) };
  }

  engineDue() { const due = nextDeadline(this.game); return due === null ? Infinity : due + (this.game.phase === "bid" ? LATE : 0); }

  plan() {
    clearTimeout(this.timer);
    this.timer = null;
    if (this.deleted || !this.members.size) return; // an empty table sleeps
    const now = this.clock.now();
    let due = Infinity;
    for (const s of this.seats) {
      if (s.bot || s.offlineSince == null) continue;
      due = Math.min(due, s.offlineSince + GONE);
      if (s.id === this.hostId && this.nextHost(true)) due = Math.min(due, s.offlineSince + HOST_GRACE);
    }
    const turn = this.planTurn();
    this.planBot(turn);
    due = Math.min(due, now + Math.min(this.engineDue(), this.absentAt(turn), this.botAt?.at ?? Infinity) - this.gameNow());
    if (due === Infinity) return;
    // The floor keeps a deadline that will not clear from turning into a busy loop.
    this.timer = this.clock.after(Math.min(Math.max(due - now, 20), 3600_000), () => this.wake());
    this.timer.unref?.();
  }

  /** Nothing that goes wrong at one table may stop its clock, or the other tables. */
  wake() {
    this.timer = null;
    if (this.deleted) return;
    try { this.runDue(); } catch (err) {
      console.error(`room ${this.id}: game ${this.game.game} failed in ${this.game.phase}`, err);
      this.recover();
    }
  }

  runDue() {
    const now = this.clock.now();
    let changed = false;
    for (const s of [...this.seats]) {
      if (s.bot || s.offlineSince == null) continue;
      const away = now - s.offlineSince;
      if (away >= GONE) { this.removeSeat(s.id); this.addLog(`${s.name} was away too long.`); changed = true; continue; }
      if (away >= HOST_GRACE && s.id === this.hostId && this.nextHost(true)) { this.passHost(); changed = true; }
    }
    const game = this.gameNow(), turn = this.planTurn();
    if (game >= this.engineDue()) {
      if (turn) this.addLog(`${this.nameOf(turn.id)} ran out of time.`);
      this.change((t, ctx) => tick(t, ctx));
      changed = true;
    } else if (game >= this.absentAt(turn)) {
      this.addLog(`${this.nameOf(turn.id)} is away.`);
      this.change((t, ctx) => playFor(t, turn.id, ctx));
      changed = true;
    } else if (this.botAt && this.botAt.key === turn?.key && game >= this.botAt.at) {
      this.botAt = null;
      this.change((t, ctx) => playFor(t, turn.id, ctx));
      changed = true;
    }
    if (changed) this.commit(); else this.plan();
  }

  // ---- saving ----
  toJSON() { return { ...super.toJSON(), gone: this.gone }; }

  /** Throws if a saved table cannot be used. */
  static checkGame(g) {
    if (!isObject(g) || !Array.isArray(g.players) || !Array.isArray(g.bids) || !cleanSettings({}, g.settings).ok) throw new Error("not a dice table");
    for (const id of [null, ...g.players.map((p) => p.id)]) { viewFor(g, id); choices(g, id); }
    nextDeadline(g);
  }

  static fromJSON(manager, data) {
    const room = super.fromJSON(manager, data);
    room.game ??= createTable();
    room.gone = isObject(data.gone) ? data.gone : {};
    // Seats and table always agree when we write them. If a file says otherwise, the seats win.
    const known = new Set(room.seats.map((s) => s.id));
    room.game.players = room.game.players.filter((p) => known.has(p.id) || p.left);
    for (const s of room.seats) if (!room.game.players.some((p) => p.id === s.id)) room.seated(s);
    return room;
  }
}
