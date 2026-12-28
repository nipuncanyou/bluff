// A Blackjack table: the same seats, links, photos and saving as Bluff, but the game never stops,
// so there is no lobby. Sit down, bet, play.
import { randomInt } from "node:crypto";
import { Room } from "./rooms.js";
import {
  SPOTS, STEP, act, addPlayer, botBet, botMove, createTable, nextDeadline, placeBet, planBets, refill, removePlayer, tick, viewFor,
} from "./blackjack.js";

const rng = () => randomInt(2 ** 47) / 2 ** 47;
const ORDER = [2, 3, 1, 4, 0, 5]; // chairs fill from the middle outwards
const GONE = 5 * 60_000; // a chair is given up after this long away
const HOST_GRACE = 60_000;
const PLAY_WORDS = { hit: "hits", stand: "stands", double: "doubles", split: "splits" };

export class BlackjackRoom extends Room {
  static kind = "blackjack";
  maxSeats = SPOTS;

  constructor(...args) {
    super(...args);
    this.game = createTable({ rng });
    this.botAt = null; // {key, at}: when the next bot moves
  }

  playing() { return !!this.game && this.game.phase !== "bet"; }
  gameStatus(id) { return this.game?.players.some((p) => p.id === id) ? "in" : null; }
  nameOf(id) { return this.seat(id)?.name ?? "Someone"; }

  gameView(id) {
    const v = viewFor(this.game, id);
    const shift = this.clock.now() - this.gameNow();
    return { ...v, deadline: v.deadline === null ? null : v.deadline + shift, players: v.players.map((p) => ({ ...p, name: this.nameOf(p.id) })) };
  }

  seated(seat) {
    const used = new Set(this.game.players.map((p) => p.spot));
    addPlayer(this.game, seat.id, ORDER.find((s) => !used.has(s)));
  }

  removeSeat(id) {
    removePlayer(this.game, id, { now: this.gameNow(), rng });
    this.seats = this.seats.filter((s) => s.id !== id);
    this.photos.delete(id);
    if (this.hostId === id) this.passHost();
  }

  waitFor() { return new Set(this.seats.filter((s) => s.bot || s.offlineSince == null).map((s) => s.id)); }

  handle(member, msg) {
    const me = this.seat(member.id);
    const ctx = { now: this.gameNow(), rng };
    let out;
    switch (msg.t) {
      case "bet": out = placeBet(this.game, member.id, msg.amount); break;
      case "refill": out = refill(this.game, member.id); break;
      case "act":
        out = act(this.game, member.id, msg.move, ctx);
        if (out.ok) this.addLog(`${me.name} ${PLAY_WORDS[msg.move]}.`);
        break;
      case "start": case "settings": case "endGame": case "pause": return "This table has no such setting.";
      default: return super.handle(member, msg);
    }
    if (!out.ok) { this.sendState(member); return out.error; }
    this.commit();
  }

  /** The bot that should do something now, and what for. */
  botTurn() {
    const g = this.game;
    if (g.phase === "play" && this.seat(g.turn.id)?.bot) {
      const p = g.players.find((x) => x.id === g.turn.id);
      return { id: p.id, key: `${g.round}|${p.id}|${g.turn.h}|${p.hands[g.turn.h].cards.length}` };
    }
    // Bots only bet once a person has, so a table never plays by itself.
    if (g.phase === "bet" && g.players.some((p) => p.bet && !this.seat(p.id)?.bot)) {
      const p = g.players.find((x) => !x.bet && this.seat(x.id)?.bot);
      if (p) return { id: p.id, key: `bet|${g.round}|${p.id}` };
    }
    return null;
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
    if (bot?.key !== this.botAt?.key) this.botAt = bot && { ...bot, at: game + (bot.key.startsWith("bet") ? 250 + rng() * 350 : 1000 + rng() * 700) };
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
      tick(this.game, { now: game, rng });
      changed = true;
    } else if (this.botAt && game >= this.botAt.at && this.botTurn()?.key === this.botAt.key) {
      const { id } = this.botAt;
      this.botAt = null;
      const p = this.game.players.find((x) => x.id === id);
      if (this.game.phase === "bet") {
        if (p.chips < STEP) refill(this.game, id);
        placeBet(this.game, id, botBet(p, rng));
      } else act(this.game, id, botMove(viewFor(this.game, id), id), { now: game });
      changed = true;
    }
    if (changed) this.commit(); else this.plan();
  }

  static checkGame(g) {
    if (!Array.isArray(g.shoe) || !Array.isArray(g.players)) throw new Error("not a blackjack table");
    viewFor(g, null);
  }

  static fromJSON(manager, data) {
    const room = super.fromJSON(manager, data);
    room.game ??= createTable({ rng });
    const ids = new Set(room.seats.map((s) => s.id));
    room.game.players = room.game.players.filter((p) => ids.has(p.id));
    for (const s of room.seats) if (!room.gameStatus(s.id)) room.seated(s);
    return room;
  }
}
