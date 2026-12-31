// A poker table: the same seats, links, photos and saving as the other games. Hands follow each other
// by themselves, so there is no lobby. The rules live in poker.js; this file decides who may ask for
// what, when the clock runs, and which log lines everybody reads.
import { randomInt } from "node:crypto";
import {
  SPOTS, act, addPlayer, choices, choose, cleanSettings, createTable, defaultBuy, endTour, layOut, nextDeadline, unset, rebuy, removePlayer, setSettings, show, sitOut,
  start, tick, viewFor,
} from "./poker.js";
import { botChoice, botDelay, botMove } from "./poker-bots.js";
import { aboutBots, newMinds, personality, restoreMinds, watch } from "./poker-minds.js";
import { newDeck } from "./poker-fair.js";
import { finish, mayRebuy, out as leaveTour } from "./poker-tour.js";
import { houseWay } from "./poker-set.js";
import { KINDS, gameName } from "../public/poker/games.js";
import { Room } from "./rooms.js";

const rng = () => randomInt(2 ** 47) / 2 ** 47;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const ORDER = [0, 4, 2, 6, 1, 5, 3, 7]; // chairs fill evenly round the table
const AWAY = 45_000; // after this long offline a player is no longer waited for
const AWAY_TURN = 5_000; // what their turns take from then on
const GONE = 10 * 60_000; // and after this long the chair is given up
const HOST_GRACE = 60_000;
const LEAVER_TURN = 30_000; // a turn of somebody the host removed, at a table without a clock
const LATE = 1000; // a tap sent in time may arrive this much after the clock ran out
const WAKE_GRACE = 10_000;
const BOT_MIN = 1900;
const BOT_MAX = 6000;
const SAY_AFTER = 3400; // the result has to be seen first
// What a bot says after a big pot, as places in the list of words in public/poker/app.js.
const SAYS = { beat: [5, 6, 7], lost: [5, 8], won: [3, 8], stole: [1, 3] };
const SUITS = { S: "spades", H: "hearts", D: "diamonds", C: "clubs" };
const STREETS = { 3: "Flop", 4: "Turn", 5: "River" };
const MOVES = ["fold", "check", "call", "raise"];

const num = (n) => n.toLocaleString("en-US");
const cardText = (c) => `${c.slice(0, -1)} of ${SUITS[c.at(-1)]}`;
/** Holding cards in a hand that is not settled yet. */
const live = (p, phase) => phase !== "pay" && (p.state === "in" || p.state === "allin");

export class PokerRoom extends Room {
  reactions = 9; // the words live in public/poker/app.js
  static kind = "poker";
  maxSeats = SPOTS;

  constructor(manager, id, settings) {
    super(manager, id, {});
    // Settings that make no sense are left out as a whole; the host sees the usual ones and can change them.
    this.game = createTable({ settings: cleanSettings(settings ?? {}).ok ? settings ?? {} : {} });
    this.gone = {}; // id -> name of people who left while their all-in hand plays on
    this.leaving = new Map(); // id -> engine time: removed by the host, but this hand is still theirs
    this.botAt = null; // {id, key, at}: when the next bot moves
    this.buyIn = undefined; // what the person sitting down right now asked for
    this.minds = newMinds(); // what the bots remember of everybody here, and their moods
    this.choiceAt = null; // {key, id, at}: when a bot picks the game
    this.saying = null; // {id, k, at}: what a bot says next, in engine time
    this.small = Infinity; // the small blind last spoken of
    this.names = {}; // everybody who played in the tournament, also once they have left
    this.sealed = null; // root of the last deck whose seals were sent out
  }

  // ---- looking at the table ----
  playing() { return !!this.game && this.game.phase !== "wait"; }
  look(id = null) { return viewFor(this.game, id, this.gameNow()); }
  gameStatus(id) { return this.look().players.find((p) => p.id === id)?.state ?? null; }
  nameOf(id) { return this.seat(id)?.name ?? this.gone[id] ?? "Someone"; }

  /** Engine time when the turn ends, or null when there is no hurry. */
  turnEnd(turn) {
    if (!turn) return null;
    return turn.deadline ?? (this.leaving.has(turn.id) ? Math.max(this.turn.at, this.leaving.get(turn.id)) + LEAVER_TURN : null);
  }

  gameView(id) {
    const v = this.look(id);
    const shift = this.clock.now() - this.gameNow();
    const wall = (t) => (typeof t === "number" ? t + shift : null);
    return {
      ...v,
      tour: v.tour && { ...v.tour, nextAt: wall(v.tour.nextAt), names: Object.fromEntries([...new Set([...v.tour.in, ...v.tour.out.map((o) => o.id), ...Object.keys(v.tour.scores)])].map((x) => [x, this.seat(x)?.name ?? this.names[x] ?? this.nameOf(x)])) },
      deadline: wall(v.deadline),
      turn: v.turn && { ...v.turn, deadline: wall(this.turnEnd(v.turn)) },
      choosing: v.choosing && { ...v.choosing, deadline: wall(v.choosing.deadline) },
      players: v.players.map((p) => ({ ...p, name: this.nameOf(p.id), removing: this.leaving.has(p.id) })),
      bots: aboutBots(this.minds, this.bots(), this.seat(id) ? id : null),
    };
  }

  /** room.settings is what the host asked for; game.settings is what this hand is played with. */
  sharedView() { return { ...super.sharedView(), settings: this.game.settings }; }

  bots() { return new Map(this.seats.filter((s) => s.bot).map((s) => [s.id, s.name])); }

  /** The bots take in what a stranger at the table could see, and nothing else. A fault here never stops the game. */
  learn(before, after, acted) {
    try {
      const said = watch(this.minds, before, after, acted, this.bots());
      if (!said || rng() > personality(said.name).chatty) return;
      const list = SAYS[said.why];
      this.saying = { id: said.id, k: list[Math.floor(rng() * list.length)], at: this.gameNow() + SAY_AFTER };
    } catch (err) {
      console.error(`room ${this.id}: the bots lost their memory`, err);
      this.minds = newMinds();
    }
  }

  /** What a tournament has to say to everybody. */
  tell(was, now, small) {
    if (now.on && !was?.on) this.addLog(`The tournament has started: ${now.entries} players.`);
    if (now.on && was?.on && small > this.small) this.addLog(`Blinds go up to ${num(small)} and ${num(small * 2)}.`);
    if (!this.playing() || small > this.small || !was?.on) this.small = small;
    for (const o of now.out.slice(was?.on ? was.out.length : 0)) if (was?.on && !now.over) this.addLog(`${this.names[o.id] ?? "Someone"} is out in place ${o.place}${o.by ? `, knocked out by ${this.names[o.by] ?? "someone"}` : ""}.`);
    if (now.over && !was?.over) this.addLog(`${this.names[now.over[0]?.id] ?? "Someone"} wins the tournament.`);
  }

  // ---- changing it ----
  /** Everything that changes the table goes through here: on a copy, so a throw leaves nothing half done.
   *  acted: the player whose turn it was is making their move, or the clock makes it for them. */
  change(fn, { acted = false } = {}) {
    const copy = structuredClone(this.game);
    const before = this.look();
    const out = fn(copy, { now: this.gameNow(), deck: (game) => newDeck(game) });
    if (out?.ok === false) return out;
    this.game = copy;
    const after = this.look();
    if (after.tour) { for (const s of this.seats) this.names[s.id] = s.name; this.tell(before.tour, after.tour, after.settings.smallBlind); }
    this.report(before, after, acted);
    this.learn(before, after, acted);
    return { ok: true };
  }

  /** A step nobody asked for failed. Trying again would fail again, so this hand is called off and
   *  everybody gets back what they put in. Reads as little of the old table as it can. */
  callOff() {
    const old = this.game;
    const t = createTable({ settings: old.settings });
    for (const p of old.players) {
      if (!this.seat(p.id) || !addPlayer(t, p.id, p.spot).ok) continue;
      const fresh = t.players.find((x) => x.id === p.id);
      fresh.chips = p.chips + (old.phase === "pay" ? 0 : p.total); // in "pay" the winners already have it
      fresh.bought = p.bought;
      fresh.waits = p.waits;
      fresh.sittingOut = p.sittingOut;
    }
    const chips = t.players.reduce((n, p) => n + p.chips, 0);
    Object.assign(t, { hand: old.hand, actionSeq: old.actionSeq + 1, button: old.button, lastBig: old.lastBig, every: old.every ?? null, cashed: old.cashed ?? {}, tour: old.tour ?? null, scores: old.scores ?? {}, bank: { in: old.bank.in, out: old.bank.in - chips } });
    if (t.tour && !t.tour.over) {
      for (const id of [...t.tour.in]) if (t.tour.in.length > 1 && !t.players.some((p) => p.id === id)) leaveTour(t, id);
      if (t.tour.in.length < 2 || t.tour.ending) finish(t);
    }
    this.game = t;
    this.botAt = null;
    this.addLog("That hand hit a problem and was called off. Every bet went back.");
  }

  /** For a table so damaged that even calling the hand off fails: everybody gets a new stack. */
  startAfresh() {
    const { settings, hand, actionSeq } = this.game;
    this.game = createTable({ settings: cleanSettings(settings ?? {}).ok ? settings ?? {} : {} });
    Object.assign(this.game, { hand: Number(hand) || 0, actionSeq: (Number(actionSeq) || 0) + 1 });
    this.botAt = null;
    for (const s of this.seats) this.seated(s);
    this.addLog("This table hit a problem and started afresh. Everybody has new chips.");
  }

  /** Called from timers, where anything thrown would end the whole server: this never throws. */
  recover() {
    for (const mend of [() => this.callOff(), () => this.startAfresh()]) {
      try {
        mend();
        return this.commit();
      } catch (err) {
        console.error(`room ${this.id}: the table could not be mended`, err);
      }
    }
  }

  /** Log lines, worked out only from what a stranger at the table can see. */
  report(a, b, acted) {
    const name = (id) => this.nameOf(id);
    const was = new Map(a.players.map((p) => [p.id, p]));
    if (b.choosing?.game && !a.choosing?.game) this.addLog(`${name(b.choosing.id)} picks ${gameName(b.choosing.game)}.`);
    if (b.hand !== a.hand) this.addLog(b.mode === b.settings.game && b.mode === "holdem" ? `Hand ${num(b.hand)}.` : `Hand ${num(b.hand)}: ${gameName(b.settings.game)}.`);
    if (acted) {
      const { id, move, amount, allIn } = b.lastAct;
      const words = { fold: "folds", check: "checks", call: `calls ${num(amount)}`, bet: `bets ${num(amount)}`, raise: `raises to ${num(amount)}` }[move];
      this.addLog(`${name(id)} ${words}${allIn ? ", all in" : ""}.`);
    } else if (a.hand === b.hand) {
      for (const p of b.players) if (p.state === "folded" && was.get(p.id)?.state === "in") this.addLog(`${name(p.id)} folds.`);
    }
    if (b.returned && !a.returned) this.addLog(`${num(b.returned.amount)} goes back to ${name(b.returned.id)}.`);
    for (const p of b.players) {
      const old = was.get(p.id);
      if (p.shown && !(old?.shown && a.hand === b.hand) && p.cards?.every(Boolean)) this.addLog(`${name(p.id)} shows ${(p.order ?? p.cards.map((_, k) => k)).map((k) => cardText(p.cards[k])).join(p.cards.length > 2 ? ", " : " and ")}.`);
      if (old && old.sittingOut !== p.sittingOut && !this.seat(p.id)?.bot) this.addLog(p.sittingOut ? `${name(p.id)} is sitting out.` : `${name(p.id)} is back.`);
    }
    for (let n = a.hand === b.hand ? Math.max(a.board.length, 2) + 1 : 3; n <= b.board.length; n++) {
      if (STREETS[n]) [b.board, ...(b.boards > 1 ? [b.board2, b.board3] : [])].forEach((cards, i) => cards && this.addLog(`${STREETS[n]}${b.boards > 1 ? ` on board ${i + 1}` : ""}: ${cards.slice(n === 3 ? 0 : n - 1, n).map(cardText).join(", ")}.`));
    }
    if (b.phase === "pay" && b.results && !(a.phase === "pay" && a.hand === b.hand)) {
      const nth = (run) => (b.boards > 1 ? ` on board ${run + 1}` : run ? " on the second board" : " on the first board");
      for (const pot of b.results.filter((r) => r.takes)) this.addLog(pot.winners.length > 1 ? `Board ${pot.run + 1} is tied between ${pot.winners.map((w) => name(w.id)).join(" and ")}, with ${pot.winners[0].name}.` : `${name(pot.winners[0].id)} takes board ${pot.run + 1} with ${pot.winners[0].name}.`);
      for (const pot of b.results) if (!pot.takes) for (const w of pot.winners) this.addLog(`${name(w.id)} wins ${num(w.amount)}${w.name ? ` with ${w.name}` : ""}${pot.half ? (pot.half === "low" ? ", the low half" : ", the high half") : pot.run == null ? "" : nth(pot.run)}.`);
      for (const { kind, id, pays } of b.bonus ?? []) {
        const sum = num(pays.reduce((n, x) => n + x.amount, 0));
        this.addLog(kind === "seven" ? `7-2 game: ${name(id)} gets ${sum} from the others.` : `Nit game: ${name(id)} is the nit and pays ${sum}.`);
      }
    }
  }

  /** The seals of a new deck go out by themselves, before any message that holds a card of that hand. */
  sendSeals(to = this.members) {
    const { hand, proof } = this.look();
    if (!proof?.root || !proof.seals) return;
    if (to === this.members && this.sealed === proof.root) return;
    this.sealed = proof.root; // one person joining: everybody else has them already
    const text = JSON.stringify({ t: "seals", hand, root: proof.root, seals: proof.seals });
    for (const m of [...to]) m.send(text);
  }

  commit() {
    if (this.deleted) return;
    if (this.game.phase === "wait") this.finishRemovals();
    const here = new Set(this.game.players.map((p) => p.id));
    for (const id of Object.keys(this.gone)) if (!here.has(id)) delete this.gone[id];
    if (this.game.phase === "wait") this.settleSeats();
    this.sendSeals();
    super.commit();
  }

  // ---- seats ----
  seated(seat) {
    const used = new Set(this.game.players.map((p) => p.spot));
    const out = addPlayer(this.game, seat.id, ORDER.find((s) => !used.has(s)), this.buyIn, this.gameNow());
    if (!out.ok) throw new Error(`could not seat a player: ${out.error}`);
    delete this.gone[seat.id];
  }

  /** Why this chair cannot be taken, or null. Asked before anything changes. */
  cannotSit(id, buyIn) {
    if (buyIn !== undefined && !Number.isSafeInteger(buyIn)) return "That buy-in is not valid.";
    if (this.game.players.some((p) => p.id === id)) return "Your last hand is still being played. Sit down again when it is over.";
    const used = new Set(this.game.players.map((p) => p.spot));
    const spot = ORDER.find((s) => !used.has(s));
    if (spot === undefined) return "The table is full until this hand is over.";
    const out = addPlayer(structuredClone(this.game), id, spot, buyIn);
    return out.ok ? null : out.error;
  }

  /** The hand is over: whoever the host removed during it goes now. */
  finishRemovals() {
    for (const id of [...this.leaving.keys()]) {
      const name = this.nameOf(id);
      if (this.seat(id)) this.removeSeat(id);
      this.leaving.delete(id);
      this.addLog(`${name} was removed by the host.`);
    }
  }

  removeSeat(id) {
    if (this.leaving.delete(id)) for (const m of [...this.members]) if (m.id === id) m.send(JSON.stringify({ t: "kicked" }));
    this.gone[id] = this.nameOf(id);
    const out = this.change((t, ctx) => removePlayer(t, id, ctx));
    if (!out.ok) console.error(`room ${this.id}: could not remove a player: ${out.error}`);
    this.seats = this.seats.filter((s) => s.id !== id);
    this.photos.delete(id);
    if (this.hostId === id) this.passHost();
  }

  /** Between hands: bots only play while a person does, and they buy in again by themselves. */
  settleSeats() {
    const { settings } = this.game;
    if (settings.tour) { // a tournament is played to its end, whoever is still in it
      for (const s of this.seats) {
        const p = this.game.players.find((x) => x.id === s.id);
        if (!s.bot) continue;
        if (!p.chips && this.game.tour && mayRebuy(this.game, p) && this.game.phase === "pay" && this.change((t, { now }) => rebuy(t, s.id, 0, now)).ok) this.addLog(`${s.name} buys in again.`);
        if (p.sittingOut) this.change((t, ctx) => sitOut(t, s.id, false, ctx));
      }
      return;
    }
    const table = new Map(this.game.players.map((p) => [p.id, p]));
    const person = this.seats.some((s) => !s.bot && !table.get(s.id).sittingOut && table.get(s.id).chips > 0);
    for (const s of this.seats) {
      const p = table.get(s.id);
      if (!s.bot) continue;
      if (p.chips === 0 && person && this.game.settings.rebuy) this.change((t) => rebuy(t, s.id, defaultBuy(t.settings)));
      if (p.sittingOut === person) this.change((t, ctx) => sitOut(t, s.id, !person, ctx));
    }
  }

  // ---- messages ----
  handle(member, msg) {
    const me = this.seat(member.id);
    let out;
    switch (msg.t) {
      case "sit": {
        if (!me && !this.kicked.includes(member.id) && this.seats.length < this.maxSeats) {
          const no = this.cannotSit(member.id, msg.buyIn);
          if (no) return no;
        }
        this.buyIn = msg.buyIn;
        try { return super.handle(member, msg); } finally { this.buyIn = undefined; }
      }
      case "addBot":
        if (me && me.id === this.hostId && this.seats.length < this.maxSeats) {
          const no = this.cannotSit("bot-new", undefined);
          if (no) return no;
        }
        return super.handle(member, msg);
      case "act": {
        if (!me) return "You are not in this hand.";
        if (!MOVES.includes(msg.move) || !Number.isInteger(msg.hand) || !Number.isInteger(msg.seq)) return "That move is not valid.";
        if (msg.move === "raise" && !Number.isSafeInteger(msg.to)) return "That amount is not valid.";
        // A doubled or late tap was meant for a decision that is over. Never apply it to a new one.
        const now = this.look();
        if (msg.hand !== now.hand || msg.seq !== now.actionSeq) { this.sendState(member); return; }
        const move = msg.move === "raise" ? { move: "raise", to: msg.to } : { move: msg.move };
        out = this.change((t, ctx) => act(t, me.id, move, ctx), { acted: true });
        break;
      }
      case "rebuy":
        if (!me) return "Sit down first.";
        if (!Number.isSafeInteger(msg.amount)) return "That amount is not valid.";
        out = this.change((t, { now }) => rebuy(t, me.id, msg.amount, now));
        if (out.ok) this.addLog(this.game.settings.tour ? `${me.name} buys in again.` : `${me.name} buys ${num(msg.amount)} more.`);
        break;
      case "sitout":
        if (!me) return "Sit down first.";
        if (typeof msg.on !== "boolean") return "That message is not valid.";
        if (this.look().players.find((p) => p.id === me.id)?.sittingOut === msg.on) return;
        out = this.change((t, ctx) => sitOut(t, me.id, msg.on, ctx));
        break;
      case "show":
        if (!me) return "Sit down first.";
        out = this.change((t) => show(t, me.id));
        break;
      case "kick": {
        const target = typeof msg.id === "string" ? this.seat(msg.id) : null;
        const p = this.game.players.find((x) => x.id === target?.id);
        if (!me || this.hostId !== me.id || !p || target === me || !(live(p, this.game.phase) || this.leaving.has(p.id))) return super.handle(member, msg);
        // Nobody can win a pot by sending an opponent away: they play this hand to its end.
        if (this.leaving.has(p.id)) return `${target.name} already leaves after this hand.`;
        this.leaving.set(p.id, this.gameNow());
        if (!target.bot) this.kicked = [...this.kicked, p.id].slice(-200);
        this.addLog(`${target.name} will be removed after this hand.`);
        return this.commit();
      }
      case "makeHost":
        if (me && this.hostId === me.id && this.leaving.has(msg.id)) return "That player leaves after this hand.";
        return super.handle(member, msg);
      case "settings":
        if (!me || this.hostId !== me.id) return "Only the host can do that.";
        if (!isObject(msg.patch)) return "Those settings are not valid.";
        out = this.change((t) => setSettings(t, msg.patch));
        if (out.ok) this.addLog(`${me.name} changed the settings. They count from the next hand.`);
        break;
      case "choose":
        if (!me) return "Sit down first.";
        if (typeof msg.game !== "string") return "That game is not valid.";
        out = this.change((t, ctx) => choose(t, me.id, msg.game, ctx));
        break;
      case "layout":
        if (!me) return "Sit down first.";
        if (msg.hand !== this.game.hand || !Array.isArray(msg.order) || msg.order.length > 6) return "That layout is not valid.";
        out = this.change((t, ctx) => layOut(t, me.id, msg.order, ctx));
        break;
      case "start": // only needed when hands do not start by themselves
        if (!me || this.hostId !== me.id) return "Only the host can do that.";
        out = this.change((t, ctx) => start(t, ctx));
        break;
      case "endTour":
        if (!me || this.hostId !== me.id) return "Only the host can do that.";
        out = this.change((t) => endTour(t));
        break;
      case "endGame": case "pause": return "This table has no such setting.";
      default: return super.handle(member, msg);
    }
    if (!out.ok) { this.sendState(member); return out.error; }
    this.commit();
  }

  // ---- connections ----
  join(member, token) {
    member.id = this.idFor(token);
    const waking = this.members.size === 0;
    this.members.add(member);
    const now = this.clock.now();
    // Nobody was here, so nobody was "away": everyone gets the full grace again.
    if (waking) for (const s of this.seats) if (!s.bot) s.offlineSince = now;
    const seat = this.seat(member.id);
    if (seat) seat.offlineSince = null;
    // Do not greet a returning player with a turn that has half a second left.
    const end = waking ? this.turnEnd(this.look().turn) : null;
    if (typeof end === "number") this.gameAt = Math.min(this.gameAt, end - Math.min(WAKE_GRACE, this.game.settings.turnTime * 1000 || WAKE_GRACE));
    member.send(JSON.stringify({ t: "welcome", id: member.id, token, now }));
    this.sendSeals([member]);
    this.commit();
  }

  // ---- one timer for everything ----
  /** Whose turn it is, and when it began in engine time. */
  planTurn() {
    const v = this.look();
    const key = v.turn ? `${v.hand}|${v.actionSeq}|${v.turn.id}` : "";
    if (key !== this.turn.key) this.turn = { key, at: this.gameNow() };
    return v.turn && { id: v.turn.id, key, deadline: v.turn.deadline };
  }

  /** Engine time when a player who is long gone is played for, or Infinity. */
  absentAt(turn) {
    const seat = turn && this.seat(turn.id);
    if (!seat || seat.bot || seat.offlineSince == null) return Infinity;
    const away = this.gameNow() - (this.clock.now() - seat.offlineSince);
    return Math.max(away + AWAY, this.turn.at + AWAY_TURN);
  }

  /** Engine time when somebody on their way out has used up a turn that has no other clock, or Infinity. */
  leaverAt(turn) { return turn?.deadline === null ? (this.turnEnd(turn) ?? Infinity) + LATE : Infinity; }

  /** Dealer's choice, and a bot has the button: it takes a moment to pick. */
  planChoice() {
    const c = this.game.choosing, key = c && !c.game && this.seat(c.id)?.bot ? `${this.game.hand}|${c.id}` : "";
    if (this.choiceAt?.key !== key) this.choiceAt = key ? { key, id: c.id, at: this.gameNow() + 2600 } : null;
  }

  /** Bots lay out their cards one after another, as people do. */
  planSet() {
    const id = unset(this.game).find((x) => this.seat(x)?.bot), key = id ? `${this.game.hand}|${id}` : "";
    if (this.setAt?.key !== key) this.setAt = key ? { key, id, at: this.gameNow() + 2400 + rng() * 2600 } : null;
  }

  planBot(turn) {
    if (!turn || !this.seat(turn.id)?.bot) { this.botAt = null; return; }
    if (this.botAt?.key === turn.key) return;
    let wait = BOT_MIN;
    try { wait = botDelay(this.gameView(turn.id), turn.id, rng); } catch (err) { console.error(`room ${this.id}: bot delay error`, err); }
    if (!Number.isFinite(wait)) wait = BOT_MIN;
    this.botAt = { ...turn, at: this.turn.at + Math.min(Math.max(wait, BOT_MIN), BOT_MAX) };
  }

  engineDue() {
    const due = nextDeadline(this.game);
    return due === null ? Infinity : due + (this.game.phase === "bet" ? LATE : 0);
  }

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
      if (this.canRest(s)) due = Math.min(due, s.offlineSince + AWAY);
    }
    const turn = this.planTurn();
    this.planBot(turn);
    this.planChoice();
    this.planSet();
    due = Math.min(due, now + Math.min(this.engineDue(), this.absentAt(turn), this.leaverAt(turn), this.botAt?.at ?? Infinity, this.saying?.at ?? Infinity, this.choiceAt?.at ?? Infinity, this.setAt?.at ?? Infinity) - this.gameNow());
    if (due === Infinity) return;
    // The floor keeps a deadline that will not clear from turning into a busy loop.
    this.timer = this.clock.after(Math.min(Math.max(due - now, 20), 3600_000), () => this.wake());
    this.timer.unref?.();
  }

  /** Not in the hand, not sitting out yet: can be sat out without touching a hand. */
  canRest(seat) {
    const p = this.game.players.find((x) => x.id === seat.id);
    return !!p && !p.sittingOut && !live(p, this.game.phase);
  }

  /** Nothing that goes wrong at one table may stop its clock, or the other tables. */
  wake() {
    this.timer = null;
    if (this.deleted) return;
    try {
      this.runDue();
    } catch (err) {
      console.error(`room ${this.id}: hand ${this.game.hand} failed in ${this.game.phase}`, err);
      this.recover();
    }
  }

  sendSnapshots() {
    try {
      super.sendSnapshots();
    } catch (err) {
      console.error(`room ${this.id}: hand ${this.game.hand} cannot be shown`, err);
      if (!this.playing()) return;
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
      if (away >= AWAY && this.canRest(s)) { this.change((t, ctx) => sitOut(t, s.id, true, ctx)); changed = true; }
    }
    const game = this.gameNow();
    if (this.saying && game >= this.saying.at) {
      const { id, k } = this.saying;
      this.saying = null;
      if (this.seat(id)) this.sendAll({ t: "react", id, k });
    }
    const turn = this.planTurn();
    this.planChoice();
    this.planSet();
    if (this.choiceAt && game >= this.choiceAt.at) {
      const { id } = this.choiceAt;
      this.choiceAt = null;
      const out = this.change((t, ctx) => choose(t, id, botChoice(id, this.nameOf(id), rng, this.game.choosing?.players ?? 2), ctx));
      if (!out.ok) console.error(`room ${this.id}: bot choice refused: ${out.error}`);
      changed = true;
    } else if (this.setAt && game >= this.setAt.at) {
      const { id } = this.setAt, v = this.look(id), p = v.players.find((x) => x.id === id);
      this.setAt = null;
      const out = this.change((t, ctx) => layOut(t, id, houseWay(p.cards, [v.board, v.board2, v.board3].filter(Boolean), KINDS[v.settings.game].win === "majority"), ctx));
      if (!out.ok) console.error(`room ${this.id}: bot layout refused: ${out.error}`);
      changed = true;
    } else if (game >= this.engineDue()) {
      this.runClock();
      changed = true;
    } else if (game >= this.leaverAt(turn)) {
      this.addLog(`${this.nameOf(turn.id)} ran out of time.`);
      this.playSafe(turn.id);
      changed = true;
    } else if (game >= this.absentAt(turn)) {
      this.addLog(`${this.nameOf(turn.id)} is away.`);
      this.playSafe(turn.id);
      changed = true;
    } else if (this.botAt && this.botAt.key === turn?.key && game >= this.botAt.at) {
      this.runBot(turn.id);
      changed = true;
    }
    if (changed) this.commit(); else this.plan();
  }

  runClock() {
    const late = this.look().turn;
    if (late) this.addLog(`${this.nameOf(late.id)} ran out of time.`);
    if (["wait", "pay"].includes(this.game.phase)) { // the next step may deal
      this.finishRemovals();
      this.settleSeats();
    }
    this.change((t, ctx) => { tick(t, ctx); }, { acted: !!late });
  }

  /** Check if that is free, otherwise fold. */
  playSafe(id) {
    const move = choices(this.game, id)?.check ? "check" : "fold";
    const out = this.change((t, ctx) => act(t, id, { move }, ctx), { acted: true });
    if (!out.ok) throw new Error(`could not ${move} for ${id}: ${out.error}`);
  }

  runBot(id) {
    this.botAt = null;
    try {
      const { move, to } = botMove(this.gameView(id), id, rng, this.minds);
      const out = this.change((t, ctx) => act(t, id, { move, to }, ctx), { acted: true });
      if (out.ok) return;
      console.error(`room ${this.id}: bot move refused: ${out.error}`);
    } catch (err) {
      console.error(`room ${this.id}: bot error`, err);
    }
    this.playSafe(id);
  }

  // ---- saving ----
  toJSON() { return { ...super.toJSON(), names: this.names, gone: this.gone, leaving: [...this.leaving], minds: { people: this.minds.people, moods: this.minds.moods } }; }

  /** Throws if a saved table cannot be used. */
  static checkGame(g) {
    if (!isObject(g) || !Array.isArray(g.players) || !isObject(g.settings)) throw new Error("not a poker table");
    if (!cleanSettings({}, g.settings).ok) throw new Error("the settings are not valid");
    viewFor(g, null);
    for (const p of g.players) viewFor(g, p.id);
    nextDeadline(g);
  }

  static fromJSON(manager, data) {
    const room = super.fromJSON(manager, data);
    room.game ??= createTable();
    room.gone = isObject(data.gone) ? data.gone : {};
    room.names = isObject(data.names) ? data.names : {};
    room.minds = restoreMinds(data.minds);
    for (const e of Array.isArray(data.leaving) ? data.leaving : []) if (Array.isArray(e) && room.seat(e[0]) && Number.isFinite(e[1])) room.leaving.set(e[0], e[1]);
    // Seats and table always agree when we write them. If a file says otherwise, the seats win.
    const known = new Set(room.seats.map((s) => s.id));
    room.game.players = room.game.players.filter((p) => known.has(p.id) || p.left);
    for (const s of room.seats) if (!room.game.players.some((p) => p.id === s.id)) room.seated(s);
    return room;
  }
}
