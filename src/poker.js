// No-Limit Texas Hold'em. Pure: state in, state out. The clock and the cards come from outside (ctx = {now, deck}).
// wait -> deal -> bet <-> street -> showdown -> pay -> next hand. Play chips only.
//
// Every action is checked in full before anything changes, so a refusal leaves the table exactly as it was.
// A wrong call from our own code (no clock, a broken deck) throws, also before anything changes.
//
// Who pays the blinds: the button moves to the next player who is dealt in, and the blinds are the next two after it
// (with two players the button is the small blind). One exception keeps it fair when people come and go: nobody pays the
// big blind two hands running, so when that would happen the button moves one player further. Nobody posts extra to join.
// Somebody who was away while a hand was dealt waits until the big blind comes to them, so going away saves no blinds.
import { rank } from "./poker-hands.js";

export const UNIT = 5; // smallest chip, and every amount is a multiple of it
export const SPOTS = 8;
/** Milliseconds. `payTime` and the deal use them the same way the page does. */
export const TIME = {
  card: 260, land: 2600, gather: 1900, settle: 1000, flop: 3300, turn: 2100, river: 2300, runout: 1500,
  showdown: 1300, show: 1800, pay: 4800, unseen: 3200, potsShown: 3, between: 1300,
};
export const DEFAULTS = Object.freeze({ smallBlind: 5, bigBlind: 10, minBuy: 200, maxBuy: 2000, rebuy: true, turnTime: 30, autoStart: true });
export const DEFAULT_BUY = 1000;
export const SMALL_BLINDS = Object.freeze([5, 10, 25, 50, 100, 250, 500]);
export const TURN_TIMES = Object.freeze([15, 30, 60, 0]);
const STREETS = ["preflop", "flop", "turn", "river"];

export const payTime = (pots) => TIME.pay * Math.min(TIME.potsShown, Math.max(1, pots)) + TIME.between;

const fail = (error) => ({ ok: false, error });
const done = () => ({ ok: true });
const isAmount = (n) => Number.isSafeInteger(n) && n > 0 && n % UNIT === 0;
const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
const highest = (list, f) => list.reduce((n, x) => Math.max(n, f(x)), 0);
function clock(ctx) {
  if (!Number.isFinite(ctx?.now)) throw new TypeError("ctx.now must be a time.");
  return ctx.now;
}

// ---- settings

/** Limits that the patch does not mention are moved just enough to suit new blinds; anything asked for is kept or refused. */
export function cleanSettings(patch, current = DEFAULTS) {
  if (patch === null || typeof patch !== "object" || Array.isArray(patch)) return fail("Those settings are not valid.");
  const has = (k) => Object.hasOwn(patch, k);
  if (Object.keys(patch).some((k) => !Object.hasOwn(DEFAULTS, k))) return fail("There is no such setting.");
  const s = {};
  for (const k of Object.keys(DEFAULTS)) s[k] = has(k) ? patch[k] : current[k];
  if (!SMALL_BLINDS.includes(s.smallBlind)) return fail(`The small blind can be ${SMALL_BLINDS.slice(0, -1).join(", ")} or ${SMALL_BLINDS.at(-1)}.`);
  if (has("bigBlind") && s.bigBlind !== s.smallBlind * 2) return fail("The big blind is always twice the small blind.");
  s.bigBlind = s.smallBlind * 2;
  const least = s.bigBlind * 10;
  const most = s.bigBlind * 1000;
  if (!isAmount(s.minBuy) || !isAmount(s.maxBuy)) return fail(`Buy-ins must be whole multiples of ${UNIT}.`);
  if (!has("minBuy")) s.minBuy = Math.min(Math.max(s.minBuy, least), has("maxBuy") ? Math.max(s.maxBuy, least) : most);
  if (!has("maxBuy")) s.maxBuy = Math.min(Math.max(s.maxBuy, s.minBuy), most);
  if (s.minBuy < least) return fail(`The smallest buy-in must be at least ${least}, which is 10 big blinds.`);
  if (s.maxBuy > most) return fail(`The largest buy-in can be at most ${most}, which is 1,000 big blinds.`);
  if (s.maxBuy < s.minBuy) return fail("The largest buy-in must be at least the smallest buy-in.");
  if (typeof s.rebuy !== "boolean" || typeof s.autoStart !== "boolean") return fail("That setting is either on or off.");
  if (!TURN_TIMES.includes(s.turnTime)) return fail("The time for a turn can be 15, 30 or 60 seconds, or no limit.");
  return { ok: true, settings: s };
}

export function createTable({ settings = {} } = {}) {
  const clean = cleanSettings(settings);
  if (!clean.ok) throw new TypeError(clean.error);
  return {
    settings: clean.settings, // what the host asked for: used for buying in and from the next hand on
    live: null, // the settings this hand is played with
    phase: "wait", step: null, hand: 0, street: null, actionSeq: 0, deadline: null,
    players: [], // sorted by spot
    dead: [], // {id, total, bet}: chips of people who folded and left the table during this hand
    button: null, small: null, big: null, // {id, spot}
    lastBig: null, // who paid the big blind last hand
    deck: null, proof: null, dealt: 0, board: 0, // hands dealt, and board cards turned so far
    level: 0, raiseBy: 0, // the bet to match on this street, and the size of the last full bet or raise
    turn: null, aggressor: null, lastAct: null, faceUp: false, queue: [], results: null, returned: null,
    bank: { in: 0, out: 0 }, // every chip ever bought and cashed out
    cashed: {}, // id -> {chips, bought, waits} of people who left, so that leaving wipes no loss and sells no chips
  };
}

export function setSettings(t, patch) {
  const clean = cleanSettings(patch, t.settings);
  if (!clean.ok) return clean;
  t.settings = clean.settings;
  recheckStart(t);
  return done();
}

// ---- people

const seated = (t, id) => t.players.find((p) => p.id === id && !p.left);
const byId = (t, id) => t.players.find((p) => p.id === id);
const isLive = (p) => p.state === "in" || p.state === "allin";
const liveOnes = (t) => t.players.filter(isLive);
const open = (t) => t.players.filter((p) => p.state === "in");
const ready = (t) => t.players.filter((p) => !p.sittingOut && !p.left && p.chips > 0);
/** Waits for the big blind. Only while two others play on: a table never stops for this. */
const isWaiting = (t, p) => p.waits && !p.sittingOut && !p.left && !isLive(p) && p.chips > 0
  && t.players.filter((x) => !x.waits && !x.sittingOut && !x.left && (x.chips > 0 || isLive(x))).length >= 2;
const inPlay = (t) => t.phase !== "wait" && t.phase !== "pay"; // chips are at stake
/** Once nothing is left to decide, a hand plays on even if its owner walks away. */
const decided = (t) => t.faceUp || t.phase === "showdown" || ((t.phase === "deal" || t.phase === "street") && open(t).length <= 1 && bettingOver(t));
/** Players clockwise, starting with the one after this spot. */
const after = (list, spot) => {
  const far = (p) => (p.spot - spot - 1 + SPOTS) % SPOTS;
  return [...list].sort((a, b) => far(a) - far(b));
};

const place = ({ id, spot }) => ({ id, spot });

const canStart = (t) => t.phase === "wait" && ready(t).length >= 2;
function recheckStart(t) {
  if (t.phase === "wait" && !(t.settings.autoStart && canStart(t))) t.deadline = null;
}

const blank = () => ({ state: null, places: null, bet: 0, total: 0, acted: false, shown: false, mucked: false, last: null });

export const defaultBuy = (settings) => Math.min(Math.max(DEFAULT_BUY, settings.minBuy), settings.maxBuy);

const MAX_CASHED = 200;
/** Somebody's chips leave the table with them. */
function cashOut(t, p) {
  t.bank.out += p.chips;
  t.cashed = { ...t.cashed, [p.id]: { chips: p.chips, bought: p.bought, waits: p.waits } };
  const ids = Object.keys(t.cashed);
  if (ids.length > MAX_CASHED) delete t.cashed[ids[0]];
}

export function addPlayer(t, id, spot, buyIn = defaultBuy(t.settings)) {
  if (typeof id !== "string" || !id) return fail("That player is not valid.");
  if (seated(t, id)) return fail("You are already at the table.");
  if (byId(t, id)) return fail("Your last hand is still being played. Sit down when it is over.");
  if (!Number.isInteger(spot) || spot < 0 || spot >= SPOTS) return fail("There is no such seat.");
  if (t.players.some((p) => p.spot === spot)) return fail("That seat is taken.");
  const { minBuy, maxBuy, rebuy: sells } = t.settings;
  const old = t.cashed?.[id];
  if (old && !sells) { // the same chips again: a new stack would be buying more
    if (!old.chips) return fail("This table does not allow buying more chips.");
    buyIn = old.chips;
  } else {
    if (!isAmount(buyIn)) return fail(`Buy in with a whole multiple of ${UNIT}.`);
    if (buyIn < minBuy || buyIn > maxBuy) return fail(`Buy in for ${minBuy} to ${maxBuy}.`);
  }
  if (old) delete t.cashed[id];
  // chips - bought stays what this person has won or lost so far.
  t.players.push({ id, spot, chips: buyIn, bought: buyIn + (old ? old.bought - old.chips : 0), sittingOut: false, waits: old?.waits ?? false, timeouts: 0, left: false, ...blank() });
  t.players.sort((a, b) => a.spot - b.spot);
  t.bank.in += buyIn;
  return done();
}

export function removePlayer(t, id, ctx) {
  const p = seated(t, id);
  if (!p) return fail("You are not at this table.");
  const live = inPlay(t) && isLive(p);
  if (live && (p.state === "allin" || decided(t))) { // the hand plays on, and is cashed out when it ends
    p.left = true;
    p.sittingOut = true;
    return done();
  }
  const now = live ? clock(ctx) : 0;
  if (live) p.state = "folded";
  if (inPlay(t) && p.total) t.dead.push({ id: p.id, total: p.total, bet: p.bet });
  cashOut(t, p);
  t.players.splice(t.players.indexOf(p), 1);
  if (live) afterFold(t, now);
  recheckStart(t);
  return done();
}

export function rebuy(t, id, amount) {
  const p = seated(t, id);
  if (!p) return fail("Sit down first.");
  if (!t.settings.rebuy) return fail("This table does not allow buying more chips.");
  if (inPlay(t) && isLive(p)) return fail("You can buy chips when this hand is over.");
  if (!isAmount(amount)) return fail(`Buy chips in whole multiples of ${UNIT}.`);
  const { minBuy, maxBuy } = t.settings;
  if (p.chips + amount > maxBuy) return fail(p.chips + UNIT > maxBuy ? `You already have the most this table allows to buy, ${maxBuy}.` : `You can buy up to ${maxBuy - p.chips} more.`);
  if (p.chips + amount < minBuy) return fail(`You need at least ${minBuy} in front of you, so buy ${minBuy - p.chips} or more.`);
  p.chips += amount;
  p.bought += amount;
  t.bank.in += amount;
  return done();
}

export function sitOut(t, id, on, ctx) {
  const p = seated(t, id);
  if (!p) return fail("Sit down first.");
  if (typeof on !== "boolean") return fail("That choice is not valid.");
  if (on && inPlay(t) && p.state === "in" && !decided(t)) {
    const now = clock(ctx);
    p.sittingOut = true;
    fold(t, p);
    afterFold(t, now);
  } else p.sittingOut = on;
  p.timeouts = 0;
  recheckStart(t);
  return done();
}

const canShow = (t, p) => t.phase === "pay" && !!p && !p.left && !!p.places && !p.shown;

export function show(t, id) {
  const p = seated(t, id);
  if (!p) return fail("Sit down first.");
  if (t.phase !== "pay") return fail("You can show your cards when the hand is over.");
  if (!canShow(t, p)) return fail(p.shown ? "Your cards are already shown." : "You have no cards to show.");
  p.shown = true;
  return done();
}

// ---- the deal

const SUITS = "SHDC";
const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const ALL_CARDS = new Set([...SUITS].flatMap((s) => RANKS.map((r) => r + s)));

function freshDeck(ctx) {
  if (typeof ctx.deck !== "function") throw new TypeError("ctx.deck must hand out a deck.");
  const { cards, proof = null } = ctx.deck();
  if (!Array.isArray(cards) || cards.length !== 52 || new Set(cards).size !== 52 || !cards.every((c) => ALL_CARDS.has(c))) throw new TypeError("That is not a full deck.");
  if (proof && (proof.salts?.length !== 52 || proof.seals?.length !== 52 || typeof proof.root !== "string")) throw new TypeError("That deck is not sealed properly.");
  return { cards: [...cards], proof: proof && { salts: [...proof.salts], seals: [...proof.seals], root: proof.root } };
}

/** Where the board comes from: after the hands, one card is burned before each street. */
const boardPlaces = (t) => {
  const from = t.dealt * 2;
  return [from + 1, from + 2, from + 3, from + 5, from + 7];
};
const boardCards = (t) => (t.deck ? boardPlaces(t).slice(0, t.board).map((i) => t.deck[i]) : []);
const cardsOf = (t, p) => p.places.map((i) => t.deck[i]);

/** Who is dealt in, and who has the button and the blinds. The button and the small blind pass over whoever is
 *  waiting for the big blind; when the big blind comes to one of them, they are in again. */
function lineUp(t) {
  const all = ready(t);
  let sure = all.filter((p) => !p.waits);
  if (sure.length < 2) sure = all;
  const order = after(sure, t.button?.spot ?? -1);
  const from = (button) => {
    const [next] = after(sure, button.spot);
    const [big] = after(all, next.spot);
    return big === button ? { button, small: button, big: next } : { button, small: next, big };
  };
  let roles = from(order[0]);
  if (roles.big.id === t.lastBig) roles = from(order[1]);
  return { ...roles, list: all.filter((p) => sure.includes(p) || p === roles.big) };
}

function deal(t, now, { cards, proof }) {
  const { list, button, small, big } = lineUp(t);
  for (const p of t.players) p.waits = !list.includes(p) && (p.waits || p.sittingOut);
  for (const id of Object.keys(t.cashed ?? {})) t.cashed[id].waits = true;
  t.button = place(button);
  t.small = place(small);
  t.big = place(big);
  t.lastBig = t.big.id;
  t.live = { ...t.settings };
  t.hand++;
  t.deck = cards;
  t.proof = proof;
  t.dealt = list.length;
  t.phase = "deal";
  t.street = "preflop";
  after(list, t.button.spot).forEach((p, i) => { p.state = "in"; p.places = [i, i + list.length]; });
  put(byId(t, t.small.id), t.live.smallBlind);
  put(byId(t, t.big.id), t.live.bigBlind);
  t.level = t.raiseBy = t.live.bigBlind; // a short blind changes nothing for the others
  t.deadline = now + list.length * 2 * TIME.card + TIME.land;
}

/** Moves chips from the stack to the front, as many as there are. */
function put(p, amount) {
  const n = Math.min(amount, p.chips);
  p.chips -= n;
  p.bet += n;
  p.total += n;
  if (!p.chips) p.state = "allin";
}

/** For tables that do not start by themselves. */
export function start(t, ctx) {
  if (t.phase !== "wait") return fail("A hand is already being played.");
  if (!canStart(t)) return fail("Two players with chips are needed to start.");
  deal(t, clock(ctx), freshDeck(ctx));
  return done();
}

// ---- betting

/** The biggest bet on this street by anybody else, those who folded or left included. */
const highestOther = (t, me) => Math.max(highest(t.players, (p) => (p === me ? 0 : p.bet)), highest(t.dead, (d) => d.bet));

const needsToAct = (t, p) => p.state === "in" && (!p.acted || p.bet < t.level);
/** Nothing left to ask: all have matched, or one player is left with chips and nobody to bet against. */
function bettingOver(t) {
  const list = open(t);
  if (!list.some((p) => needsToAct(t, p))) return true;
  return list.length === 1 && list[0].bet >= highestOther(t, list[0]);
}

function giveTurn(t, spot, now) {
  if (bettingOver(t)) return endStreet(t, now);
  t.phase = "bet";
  t.step = null;
  t.turn = place(after(t.players.filter((p) => needsToAct(t, p)), spot)[0]);
  t.actionSeq++;
  t.deadline = t.live.turnTime ? now + t.live.turnTime * 1000 : null;
}

export function choices(t, id) {
  if (t.phase !== "bet" || t.turn?.id !== id) return null;
  const p = seated(t, id);
  if (!p) return null;
  const owes = Math.max(0, t.level - p.bet);
  const max = p.bet + p.chips;
  // After acting, only a full raise's worth of new betting lets a player raise again (several short all-ins can add up to one).
  const canRaise = max > t.level && (!p.acted || owes >= t.raiseBy) && open(t).length > 1;
  return {
    check: owes === 0, call: owes > 0, callAmount: Math.min(owes, p.chips),
    min: canRaise ? Math.min(t.level + t.raiseBy, max) : null, max: canRaise ? max : null, canRaise,
  };
}

export function act(t, id, action, ctx) {
  const now = clock(ctx);
  const { move, to } = action ?? {};
  if (!["fold", "check", "call", "raise"].includes(move)) return fail("That move is not valid.");
  const p = seated(t, id);
  if (!p) return fail("Sit down first.");
  const can = choices(t, id);
  if (!can) return fail("It is not your turn.");
  if (move === "check" && !can.check) return fail(`You cannot check. It is ${can.callAmount} to call.`);
  if (move === "call" && !can.call) return fail("There is nothing to call.");
  if (move === "raise") {
    if (!can.canRaise) return fail("You cannot raise here.");
    if (!isAmount(to)) return fail(`Bet in whole multiples of ${UNIT}.`);
    if (to > can.max) return fail("You do not have that many chips.");
    if (to < can.min) return fail(can.min === can.max ? `You can only go all in, for ${can.max}.` : t.level ? `The smallest raise is to ${can.min}.` : `The smallest bet is ${can.min}.`);
  }
  p.timeouts = 0;
  play(t, p, move, to, now);
  return done();
}

function fold(t, p) {
  p.state = "folded";
  p.last = "fold";
  t.lastAct = { id: p.id, move: "fold", amount: 0, allIn: false };
}

/** A checked move, by the player whose turn it is. */
function play(t, p, move, to, now) {
  if (move === "fold") { fold(t, p); return afterFold(t, now); }
  const had = p.chips;
  let word = move;
  if (move === "call") put(p, t.level - p.bet);
  if (move === "raise") {
    if (!t.level) word = "bet";
    put(p, to - p.bet);
    if (to - t.level >= t.raiseBy) t.raiseBy = to - t.level; // a short all-in leaves the size of a raise as it was
    t.level = to;
    t.aggressor = p.id;
  }
  p.acted = true;
  p.last = word;
  t.lastAct = { id: p.id, move: word, amount: move === "raise" ? to : had - p.chips, allIn: p.state === "allin" };
  giveTurn(t, p.spot, now);
}

/** Somebody has just folded or left, perhaps out of turn. */
function afterFold(t, now) {
  if (liveOnes(t).length === 1) return winUnseen(t, now);
  if (t.phase !== "bet") return; // between streets: the next round of betting sorts itself out
  const p = byId(t, t.turn.id);
  if (!bettingOver(t) && p && needsToAct(t, p)) return; // still thinking, on the same clock
  giveTurn(t, t.turn.spot, now);
}

/** The part of a bet that nobody matched goes back. */
function returnUncalled(t) {
  const top = liveOnes(t).reduce((a, b) => (b.bet > a.bet ? b : a));
  const extra = top.bet - highestOther(t, top);
  if (extra <= 0) return;
  top.bet -= extra;
  top.total -= extra;
  top.chips += extra;
  if (top.state === "allin") top.state = "in";
  t.returned = { id: top.id, amount: extra };
}

function gather(t) {
  for (const p of t.players) {
    p.bet = 0;
    p.acted = false;
    if (p.state !== "folded") p.last = null;
  }
  for (const d of t.dead) d.bet = 0;
  t.level = 0;
  t.raiseBy = t.live.bigBlind;
  t.turn = null;
}

function endStreet(t, now) {
  returnUncalled(t);
  const bets = t.players.some((p) => p.bet);
  gather(t);
  if (open(t).length <= 1) t.faceUp = true;
  if (t.street === "river") return startShowdown(t, now);
  t.aggressor = null;
  if (t.faceUp) for (const p of liveOnes(t)) p.shown = true;
  t.phase = "street";
  t.step = "gather";
  t.deadline = now + (bets ? TIME.gather : TIME.settle) + (t.faceUp ? TIME.runout : 0); // the last move is seen before the next card comes
}

function turnCards(t, now) {
  t.street = STREETS[STREETS.indexOf(t.street) + 1];
  t.board = { flop: 3, turn: 4, river: 5 }[t.street];
  t.step = "cards";
  t.deadline = now + TIME[t.street];
}

function afterCards(t, now) {
  if (!t.faceUp) return giveTurn(t, t.button.spot, now);
  if (t.street === "river") return startShowdown(t, now);
  t.step = "gather";
  t.deadline = now + TIME.runout;
}

// ---- pots and the end of a hand

/** One pot per all-in level: [{amount, ids}]. Folded chips stay in the levels they reached. */
function splitPots(live, folded) {
  const pots = [];
  const all = [...live.map((x) => x.amount), ...folded];
  let from = 0;
  for (const level of [...new Set(live.map((x) => x.amount))].filter((n) => n > 0).sort((a, b) => a - b)) {
    pots.push({ amount: sum(all, (n) => Math.max(0, Math.min(n, level) - from)), ids: live.filter((x) => x.amount >= level).map((x) => x.id) });
    from = level;
  }
  // Chips of people who left, above what anybody still in has put in: they belong to the last pot.
  const over = sum(folded, (n) => Math.max(0, n - from));
  if (over && pots.length) pots.at(-1).amount += over;
  else if (over) pots.push({ amount: over, ids: live.map((x) => x.id) });
  return pots;
}

/** Chips already in the middle. Someone who left has their last bet swept in at once. */
const pots = (t) => splitPots(
  liveOnes(t).map((p) => ({ id: p.id, amount: p.total - p.bet })),
  [...t.players.filter((p) => p.state === "folded").map((p) => p.total - p.bet), ...t.dead.map((d) => d.total)],
);

const handOf = (t, p) => rank([...cardsOf(t, p), ...boardCards(t)]);

function startShowdown(t, now) {
  const list = after(liveOnes(t), t.button.spot);
  const first = Math.max(0, list.findIndex((p) => p.id === t.aggressor));
  t.queue = [...list.slice(first), ...list.slice(0, first)].filter((p) => !p.shown).map((p) => p.id);
  t.phase = "showdown";
  t.step = null;
  t.turn = null;
  t.deadline = now + TIME.showdown;
}

/** Can this hand still win some pot, going by the hands already on the table? */
function mayWin(t, p) {
  const { score } = handOf(t, p);
  return pots(t).some(({ ids }) => ids.includes(p.id) && ids.every((id) => {
    const other = byId(t, id);
    return !other.shown || handOf(t, other).score <= score;
  }));
}

function showNext(t, now) {
  while (t.queue.length) {
    const p = byId(t, t.queue.shift());
    if (t.faceUp || mayWin(t, p)) {
      p.shown = true;
      t.deadline = now + TIME.show;
      return;
    }
    p.mucked = true;
  }
  payOut(t, now);
}

function payOut(t, now) {
  capLeft(t);
  const hands = new Map(liveOnes(t).map((p) => [p.id, handOf(t, p)]));
  t.results = pots(t).map(({ amount, ids }, pot) => {
    const best = ids.reduce((a, id) => (hands.get(id).score > hands.get(a).score ? id : a));
    const winners = after(ids.filter((id) => hands.get(id).score === hands.get(best).score).map((id) => byId(t, id)), t.button.spot);
    const each = Math.floor(amount / UNIT / winners.length) * UNIT;
    const odd = (amount - each * winners.length) / UNIT; // spare units, one each, from the left of the button
    return { pot, amount, winners: winners.map((p, i) => ({ id: p.id, amount: each + (i < odd ? UNIT : 0), name: hands.get(p.id).name, best: [...hands.get(p.id).best] })) };
  });
  finishPaying(t, now + payTime(t.results.length));
}

/** Everyone left is all-in: chips nobody left could match go back, also to someone who bet them and then walked away. */
function capLeft(t) {
  if (open(t).length) return;
  const top = highest(liveOnes(t), (p) => p.total);
  for (const p of t.players) if (p.state === "folded" && p.total > top) {
    const amount = p.total - top;
    p.chips += amount; p.total = top; p.bet = 0;
    if (!t.returned || amount > t.returned.amount) t.returned = { id: p.id, amount };
  }
  for (const d of t.dead) if (d.total > top) {
    t.bank.out += d.total - top;
    if (t.cashed?.[d.id]) t.cashed[d.id].chips += d.total - top;
    d.total = top; d.bet = 0;
  }
}

/** Everybody else folded: no cards are shown. */
function winUnseen(t, now) {
  returnUncalled(t);
  const bets = t.players.some((p) => p.bet);
  const [p] = liveOnes(t);
  capLeft(t);
  const amount = sum(t.players, (x) => x.total) + sum(t.dead, (d) => d.total);
  t.results = [{ pot: 0, amount, winners: [{ id: p.id, amount, name: null, best: [] }] }];
  finishPaying(t, now + (bets ? TIME.gather : 0) + TIME.unseen + TIME.between);
}

function finishPaying(t, deadline) {
  gather(t);
  for (const r of t.results) for (const w of r.winners) byId(t, w.id).chips += w.amount;
  t.phase = "pay";
  t.step = null;
  t.queue = [];
  t.deadline = deadline;
}

/** Clears the table for the next hand. */
function clear(t) {
  for (const p of t.players) if (p.left) cashOut(t, p);
  t.players = t.players.filter((p) => !p.left);
  for (const p of t.players) Object.assign(p, blank());
  Object.assign(t, {
    phase: "wait", step: null, street: null, deadline: null, live: null, dead: [], small: null, big: null, deck: null, proof: null, dealt: 0, board: 0,
    level: 0, raiseBy: 0, turn: null, aggressor: null, lastAct: null, faceUp: false, queue: [], results: null, returned: null,
  });
}

// ---- the clock

/** When tick is next needed: null for never, 0 for right away (two players have just become ready). */
export function nextDeadline(t) {
  if (t.phase !== "wait") return t.deadline;
  return t.settings.autoStart && canStart(t) ? t.deadline ?? 0 : null;
}

/** Does the one thing that is due, if anything is. Returns whether the table changed. */
export function tick(t, ctx) {
  const now = clock(ctx);
  const due = nextDeadline(t);
  if (due === null || now < due) return false;
  switch (t.phase) {
    case "wait":
      if (t.deadline === null) t.deadline = now + TIME.between;
      else deal(t, now, freshDeck(ctx));
      break;
    case "deal": giveTurn(t, t.big.spot, now); break;
    case "bet": timeOut(t, now); break;
    case "street": if (t.step === "gather") turnCards(t, now); else afterCards(t, now); break;
    case "showdown": showNext(t, now); break;
    case "pay": nextHand(t, ctx); break;
    default: throw new Error(`Unknown phase ${t.phase}`);
  }
  return true;
}

function timeOut(t, now) {
  const p = byId(t, t.turn.id);
  const away = ++p.timeouts >= 2;
  play(t, p, choices(t, p.id).check ? "check" : "fold", undefined, now);
  if (away) sitOut(t, p.id, true, { now });
}

function nextHand(t, ctx) {
  const fresh = t.settings.autoStart && ready(t).length >= 2 ? freshDeck(ctx) : null; // before anything changes
  clear(t);
  if (fresh) deal(t, clock(ctx), fresh);
}

// ---- what one person may see

const NAMES = { J: "Jack", Q: "Queen", K: "King", A: "Ace" };
/** Two cards are too few for the hand ranker. */
function pairName(cards) {
  const [a, b] = cards.map((c) => c.slice(0, -1)).sort((x, y) => RANKS.indexOf(y) - RANKS.indexOf(x));
  if (a === b) return `Pair of ${NAMES[a] ? NAMES[a] + "s" : a + "s"}`;
  return `${NAMES[a] ?? a} high`;
}

/** Fields are listed one by one, so nothing new in the table is ever sent by accident. */
export function viewFor(t, viewerId) {
  const me = seated(t, viewerId);
  const board = boardCards(t);
  const here = (x) => (x && byId(t, x.id) ? x.id : null);
  const seen = []; // places in the deck this person may look at
  const players = t.players.map((p) => {
    const mine = p === me;
    const visible = !!p.places && (mine || p.shown);
    if (visible) seen.push(...p.places);
    const name = visible && (p.shown || isLive(p));
    return {
      id: p.id, spot: p.spot, chips: p.chips, bet: p.bet, total: p.total,
      state: p.state ?? (p.sittingOut || !p.chips ? "out" : "waiting"),
      sittingOut: p.sittingOut, left: p.left, bought: p.bought,
      cards: visible ? cardsOf(t, p) : isLive(p) && !p.mucked ? [null, null] : null,
      shown: p.shown,
      handName: !name ? null : board.length ? handOf(t, p).name : pairName(cardsOf(t, p)),
      last: p.last, waiting: isWaiting(t, p) ? "bigBlind" : null,
    };
  });
  if (t.deck) seen.push(...boardPlaces(t).slice(0, t.board));
  const now = t.live ?? t.settings;
  const changed = Object.keys(now).some((k) => now[k] !== t.settings[k]);
  const betting = t.phase === "deal" || t.phase === "bet" || t.phase === "street";
  return {
    hand: t.hand, phase: t.phase, street: t.street, actionSeq: t.actionSeq,
    settings: { ...now }, nextSettings: changed ? { ...t.settings } : null,
    button: here(t.button), buttonSpot: t.button?.spot ?? null, blinds: { small: here(t.small), big: here(t.big) },
    board, pots: inPlay(t) ? pots(t) : [],
    toCall: betting ? t.level : 0, minTo: betting ? t.level + t.raiseBy : 0,
    turn: t.phase === "bet" ? { id: t.turn.id, deadline: t.deadline } : null,
    lastAct: t.lastAct && { ...t.lastAct },
    players,
    can: me ? choices(t, me.id) : null,
    canShow: canShow(t, me),
    canRebuy: !!me && t.settings.rebuy && !(inPlay(t) && isLive(me)) && me.chips + UNIT <= t.settings.maxBuy,
    canStart: canStart(t) && !t.settings.autoStart,
    results: t.results && t.results.map((r) => ({ pot: r.pot, amount: r.amount, winners: r.winners.map((w) => ({ id: w.id, amount: w.amount, name: w.name, best: [...w.best] })) })),
    returned: t.returned && { ...t.returned },
    proof: t.proof && { root: t.proof.root, seals: [...t.proof.seals], seen: seen.map((place) => ({ place, card: t.deck[place], salt: t.proof.salts[place] })) },
    deadline: t.deadline,
  };
}
