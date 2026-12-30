// A Blackjack table: the same seats, links, photos and saving as Bluff, but the game never stops,
// so there is no lobby. Sit down, bet, play.
import { randomInt } from "node:crypto";
import { Room } from "./rooms.js";
import {
  SPOTS, act, addPlayer, botBet, botMove, buyIn, cleanSettings, createTable, freeSpot, insure, nextDeadline, placeBet, planBets, pressDeal,
  rebuy, removePlayer, restore, setDealer, setSettings, tick, viewFor,
} from "./blackjack.js";

const rng = () => randomInt(2 ** 47) / 2 ** 47; // for how long a bot thinks and how much it bets. Never for cards.
const ORDER = [2, 3, 1, 4, 0, 5]; // chairs fill from the middle outwards
const GONE = 5 * 60_000; // a chair is given up after this long away
const HOST_GRACE = 60_000;
const WAKE_GRACE = 10_000;
const PLAY_WORDS = { hit: "hits", stand: "stands", double: "doubles", split: "splits" };

export class BlackjackRoom extends Room {
  static kind = "blackjack";
  maxSeats = SPOTS;

  constructor(manager, id, settings) {
    super(manager, id, settings);
    this.settings = cleanSettings(settings); // what the host last chose; the table follows at the next betting time
    this.game = createTable({ settings: this.settings });
    this.botAt = null; // {key, at}: when the next bot moves
    this.buyNext = null; // the buy-in of whoever is sitting down right now
    this.seen = this.marks();
  }

  playing() { return !!this.game && this.game.phase !== "bet"; }
  gameStatus(id) { return this.game?.players.some((p) => p.id === id && !p.gone) ? "in" : null; }
  nameOf(id) { return this.seat(id)?.name ?? "Someone"; }

  gameView(id) {
    const v = viewFor(this.game, id);
    const shift = this.clock.now() - this.gameNow();
    return { ...v, deadline: v.deadline === null ? null : v.deadline + shift, players: v.players.map((p) => ({ ...p, name: p.name ?? this.nameOf(p.id) })) };
  }

  /**
   * One rules step, made on a copy: it happens whole or not at all, so a failure can never
   * leave bets taken with no round. must: the step cannot be skipped (a timer, somebody leaving);
   * if it fails all the same, the hand is called off and every bet goes back.
   */
  step(fn, must = false) {
    const copy = structuredClone(this.game);
    try {
      const out = fn(copy, { now: this.gameNow() });
      if (out && out.ok === false) return out;
      this.game = copy;
      return out ?? { ok: true };
    } catch (err) {
      console.error(`room ${this.id}: blackjack error`, err);
      if (!must) return { ok: false, error: "That did not work. Try again." };
    }
    this.game = restore(this.game, { settings: this.settings, force: true });
    for (const s of [...this.seats]) if (!this.gameStatus(s.id)) this.seated(s);
    this.botAt = null;
    this.addLog("This hand hit a problem, so every bet went back.");
    return { ok: true };
  }

  // ---- what the log says about the table itself ----
  marks() { return { dealerId: this.game.dealerId, shoe: this.game.shoe.no, voided: this.game.voided }; }
  tell() {
    const was = this.seen;
    const now = this.seen = this.marks();
    if (now.shoe !== was.shoe) this.addLog(`New shoe: ${this.game.shoe.decks} decks, shuffled and sealed.`);
    if (now.dealerId !== was.dealerId) this.addLog(now.dealerId ? `${this.nameOf(now.dealerId)} is the dealer now.` : "The house is the dealer again.");
    if (now.voided && !was.voided) this.addLog("The shoe ran out, so every bet went back.");
  }
  commit() {
    if (!this.deleted) {
      this.settings = this.game.next ?? this.game.settings;
      this.tell();
    }
    super.commit();
  }

  wokeUp() {
    // Do not greet a returning player with a turn that has half a second left.
    const g = this.game;
    if (g.phase === "play" && g.deadline !== null) this.gameAt = Math.min(this.gameAt, g.deadline - Math.min(WAKE_GRACE, g.settings.turnTime * 1000));
  }

  seated(seat) {
    const spot = freeSpot(this.game, ORDER);
    if (spot === undefined) { this.seats = this.seats.filter((s) => s !== seat); return; }
    addPlayer(this.game, seat.id, spot, this.buyNext ?? buyIn(this.settings, null).amount);
  }

  /** The chair is free at once. Cards already dealt to it stay until that hand is paid. */
  removeSeat(id) {
    const seat = this.seat(id);
    this.step((g, ctx) => {
      removePlayer(g, id, ctx);
      const stays = g.players.find((p) => p.id === id);
      if (stays && seat) stays.name = seat.name;
    }, true);
    this.seats = this.seats.filter((s) => s.id !== id);
    this.game.players = this.game.players.filter((p) => p.id !== id || p.gone); // only after a failed step
    this.photos.delete(id);
    if (this.hostId === id) this.passHost();
  }

  waitFor() { return new Set(this.seats.filter((s) => s.bot || s.offlineSince == null).map((s) => s.id)); }

  handle(member, msg) {
    const me = this.seat(member.id);
    let out;
    switch (msg.t) {
      case "sit": {
        const buy = buyIn(this.settings, msg.buyIn);
        if (!buy.ok) return buy.error;
        if (!me && !this.kicked.includes(member.id) && this.game.players.some((p) => p.id === member.id)) return "Your last hand is still being played. Sit down when it is over.";
        if (!me && this.seats.length < this.maxSeats && freeSpot(this.game, ORDER) === undefined) return "The table is full until this hand is over.";
        this.buyNext = buy.amount;
        try { return super.handle(member, msg); } finally { this.buyNext = null; }
      }
      case "addBot":
        if (this.seats.length < this.maxSeats && freeSpot(this.game, ORDER) === undefined) return "The table is full until this hand is over.";
        return super.handle(member, msg);
      case "settings":
        if (!me || this.hostId !== me.id) return "Only the host can do that.";
        out = this.step((g) => setSettings(g, msg.patch));
        if (out.ok && out.same) return;
        if (out.ok) this.addLog(`${me.name} changed the table settings.${out.later ? " They start with the next hand." : ""}`);
        break;
      case "bet": out = this.step((g) => placeBet(g, member.id, msg.amount, { hands: msg.hands, pair: msg.pair, three: msg.three })); break;
      case "insure":
        out = this.step((g) => insure(g, member.id, msg.yes));
        if (out.ok && me && msg.yes) this.addLog(`${me.name} takes insurance.`);
        break;
      case "rebuy":
        out = this.step((g) => rebuy(g, member.id, msg.amount));
        if (out.ok && me) this.addLog(`${me.name} bought ${msg.amount} more chips.`);
        break;
      case "dealer": out = this.step((g) => setDealer(g, member.id, msg.on)); break;
      case "deal": out = this.step((g, ctx) => pressDeal(g, member.id, ctx)); break;
      case "act":
        out = this.step((g, ctx) => act(g, member.id, msg.move, ctx));
        if (out.ok && me) this.addLog(`${me.name} ${PLAY_WORDS[msg.move]}.`);
        break;
      case "start": case "endGame": case "pause": return "This table has no such setting.";
      default: return super.handle(member, msg);
    }
    if (!out.ok) { this.sendState(member); return out.error; }
    this.commit();
  }

  /** The bot that should do something now, and what for. Bots never deal. */
  botTurn() {
    const g = this.game;
    if (g.phase === "play" && this.seat(g.turn.id)?.bot) {
      const p = g.players.find((x) => x.id === g.turn.id);
      return { id: p.id, key: `${g.round}|${p.id}|${g.turn.h}|${p.hands[g.turn.h].cards.length}` };
    }
    if (g.phase === "insure") {
      const p = g.players.find((x) => x.hands.length && x.said === null && this.seat(x.id)?.bot);
      return p ? { id: p.id, key: `insure|${g.round}|${p.id}` } : null;
    }
    if (g.phase !== "bet") return null;
    // Bots only bet once a person has, or for a person who deals, so a table never plays by itself.
    const person = (id) => { const s = this.seat(id); return !!s && !s.bot; };
    if (!g.players.some((p) => p.bet && person(p.id)) && !(person(g.dealerId) && this.isOnline(g.dealerId))) return null;
    for (const p of g.players) {
      if (p.bet || p.id === g.dealerId || !this.seat(p.id)?.bot) continue;
      const v = viewFor(g, p.id);
      if (v.can.bet >= v.settings.minBet || p.chips < v.settings.minBet) return { id: p.id, key: `bet|${g.round}|${p.id}|${p.chips}|${g.shoe.no}` };
    }
    return null;
  }

  /** A bot decides from the view a person in its chair would get, and from nothing else. */
  runBot(id) {
    const phase = this.game.phase;
    const out = this.step((g, ctx) => {
      const view = viewFor(g, id);
      if (phase === "insure") return insure(g, id, false); // over time insurance only costs
      if (phase !== "bet") return act(g, id, botMove(view, id), ctx);
      if (view.can.rebuy) return rebuy(g, id, buyIn(view.settings, null).amount);
      return placeBet(g, id, botBet(view, rng) || -1);
    });
    if (out.ok || phase !== "bet" || this.game.players.find((p) => p.id === id)?.chips >= this.game.settings.minBet) return;
    const name = this.nameOf(id);
    this.removeSeat(id);
    this.addLog(`${name} ran out of chips and left.`);
  }

  plan() {
    clearTimeout(this.timer);
    this.timer = null;
    if (this.deleted || !this.members.size) return;
    const now = this.clock.now();
    const game = this.gameNow();
    planBets(this.game, { now: game, here: this.waitFor() });
    let due = Infinity;
    for (const s of this.seats) {
      if (s.bot || s.offlineSince == null) continue;
      due = Math.min(due, s.offlineSince + GONE);
      if (s.id === this.hostId && this.nextHost(true)) due = Math.min(due, s.offlineSince + HOST_GRACE);
    }
    const bot = this.botTurn();
    if (bot?.key !== this.botAt?.key) this.botAt = bot && { ...bot, at: game + (bot.key.startsWith("bet") ? 500 + rng() * 900 : 2100 + rng() * 1100) };
    const next = Math.min(nextDeadline(this.game) ?? Infinity, this.botAt?.at ?? Infinity);
    due = Math.min(due, now + (next - game));
    if (due === Infinity) return;
    this.timer = this.clock.after(Math.min(Math.max(due - now, 20), 3600_000), () => this.wake());
    this.timer.unref?.();
  }

  runDue() {
    const now = this.clock.now();
    const game = this.gameNow();
    let changed = false;
    for (const s of [...this.seats]) {
      if (s.bot || s.offlineSince == null) continue;
      if (now >= s.offlineSince + GONE) { this.removeSeat(s.id); this.addLog(`${s.name} was away too long.`); changed = true; }
      else if (s.id === this.hostId && now >= s.offlineSince + HOST_GRACE && this.nextHost(true)) { this.passHost(); changed = true; }
    }
    const due = nextDeadline(this.game);
    if (due !== null && game >= due) {
      this.step((g) => tick(g, { now: game }), true);
      changed = true;
    } else if (this.botAt && game >= this.botAt.at && this.botTurn()?.key === this.botAt.key) {
      const { id } = this.botAt;
      this.botAt = null;
      this.runBot(id);
      changed = true;
    }
    if (changed) this.commit(); else this.plan();
  }

  static checkGame() {} // restore() takes whatever was saved

  static fromJSON(manager, data) {
    const room = super.fromJSON(manager, data);
    const g = room.game = restore(data.game, { settings: room.settings });
    room.paused = false;
    if (Number.isFinite(data.gameAt)) room.gameAt = data.gameAt; // frozen until somebody connects
    else if (g.deadline !== null) g.deadline = room.gameAt;
    // Chairs and chips go together: nobody plays without a chair, nobody sits without chips.
    for (const p of g.players) if (p.gone && room.seat(p.id)) delete p.gone;
    for (const p of [...g.players]) if (!p.gone && !room.seat(p.id)) removePlayer(g, p.id, { now: room.gameAt });
    for (const s of [...room.seats]) if (!room.gameStatus(s.id)) room.seated(s);
    room.settings = g.next ?? g.settings;
    room.seen = room.marks();
    return room;
  }
}
