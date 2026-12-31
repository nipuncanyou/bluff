// No-Limit Texas Hold'em. Pure: state in, state out. The clock and the cards come from outside (ctx = {now, deck}).
// wait -> deal -> bet <-> street -> (set ->) showdown -> pay -> next hand. Play chips only.
// set: only in games where every board gets two cards of your own. Everybody still in lays theirs out at the same time, unseen.
//
// Every action is checked in full before anything changes, so a refusal leaves the table exactly as it was.
// A wrong call from our own code (no clock, a broken deck) throws, also before anything changes.
//
// Who pays the blinds: the button moves to the next player who is dealt in, and the blinds are the next two after it
// (with two players the button is the small blind). One exception keeps it fair when people come and go: nobody pays the
// big blind two hands running, so when that would happen the button moves one player further. Nobody posts extra to join.
// Somebody who was away while a hand was dealt waits until the big blind comes to them, so going away saves no blinds.
//
// Extras the host can turn on, all off to begin with:
//  - other games (public/poker/games.js): Omaha, short deck, Pineapple and ten more, the first four in turn, or picked by whoever gets
//    the button before the cards are dealt. Bets have no limit in any of them.
//  - bomb: every so many hands everybody puts in the same and the flop comes at once. The button and the blinds then
//    stand still for one hand, so a bomb pot never lets anybody skip a blind.
//  - twice: once everybody is all in, the rest of the board is dealt two times and each pot is shared between the two.
//  - seven: whoever takes the whole main pot with a 7 and a 2 is paid by everybody who was dealt in, and has to show.
//  - nit: whoever is the last without enough wins pays all the others. A win is the whole main pot.
import { bestHand, lowHand } from "./poker-hands.js";
import { houseWay, isOrder } from "./poker-set.js";
import { isMonster } from "../public/poker/great.js";
import { TOUR, TOUR_DEFAULTS, blindsAt, enter, finish, levelAt, mayRebuy, out, rebought, running, settle, startTour, stillOpen, tourView, waiting } from "./poker-tour.js";
import { KINDS, boardsIn, canTwice, cardsIn, deckOf, everyOf, fits, gamesOf, mainOf } from "../public/poker/games.js";

export const UNIT = 5; // smallest chip, and every amount is a multiple of it
export const SPOTS = 8;
/** Milliseconds. `payTime` and the deal use them the same way the page does. */
export const TIME = {
  card: 260, land: 2600, gather: 1900, settle: 1000, flop: 3300, turn: 2100, river: 2300, runout: 2400,
  showdown: 1300, show: 1800, pay: 4800, monster: 3200, unseen: 3200, potsShown: 3, between: 1300, bonus: 4200,
  boardFlop: 1250, boardCard: 850, set: 45_000, away: 1400, rebuy: 12_000, // what every further board adds to a street, and the time to lay out the cards
};
export const DEFAULTS = Object.freeze({ smallBlind: 5, bigBlind: 10, minBuy: 200, maxBuy: 2000, rebuy: true, turnTime: 30, autoStart: true, game: "holdem", twice: false, bomb: 0, seven: 0, nit: 0, ...TOUR_DEFAULTS });
export const DEFAULT_BUY = 1000;
export const SMALL_BLINDS = Object.freeze([5, 10, 25, 50, 100, 250, 500]);
export const GAMES = gamesOf;
export const PICK = 20_000, PICKED = 1200; // for the dealer to choose the game, and for everybody to read it
export const BOMBS = Object.freeze([0, 3, 5, 10]); // every so many hands
export const SEVENS = Object.freeze([0, 1, 2, 5, 10]); // big blinds from each player
export const NITS = Object.freeze([0, 1, 2, 3]); // wins needed to be safe
export const BOMB_ANTE = 2, NIT_PAYS = 5; // big blinds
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
  for (const k of Object.keys(DEFAULTS)) s[k] = has(k) ? patch[k] : current[k] ?? DEFAULTS[k];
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
  if (!GAMES.includes(s.game)) return fail("There is no such game.");
  if (typeof s.twice !== "boolean") return fail("That setting is either on or off.");
  if (!BOMBS.includes(s.bomb)) return fail("A bomb pot can come every 3, 5 or 10 hands, or never.");
  if (!SEVENS.includes(s.seven)) return fail("The 7-2 game can pay 1, 2, 5 or 10 big blinds, or nothing.");
  if (!NITS.includes(s.nit)) return fail("The nit game can ask for 1, 2 or 3 wins, or be off.");
  for (const [k, list] of Object.entries(TOUR)) if (!list.includes(s[k])) return fail("That tournament setting is not one of the choices.");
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
    bomb: false, redo: null, twice: null, bonus: null, nit: null, mode: null, mix: null, every: null, heat: null, choosing: null, lastGame: null, // mode: how the game of this hand came about; mix: {i, left}; every: {done: [games], of: how many there are}; heat: {id, n} who won the last n hands alone; choosing: {id, game}; redo: the button and blinds as they were before a bomb pot; twice: how many board cards both boards share
    bank: { in: 0, out: 0 }, // every chip ever bought and cashed out
    tour: null, scores: {}, // see poker-tour.js
    cashed: {}, // id -> {chips, bought, waits} of people who left, so that leaving wipes no loss and sells no chips
  };
}

export function setSettings(t, patch) {
  const clean = cleanSettings(patch, t.settings);
  if (!clean.ok) return clean;
  const now = clean.settings, set = (k) => now[k] !== t.settings[k];
  if (running(t) && ["smallBlind", "autoStart", ...Object.keys(TOUR)].some(set)) return fail("The tournament is on. This can be changed when it is over.");
  if (t.settings.tour && !running(t) && now.stack !== t.settings.stack && !t.tour) for (const p of t.players) if (p.prov) { t.bank.out += p.chips; p.chips = p.bought = now.stack; t.bank.in += p.chips; }
  t.settings = now;
  if (!now.tour) { // back to a normal table: tournament chips become a normal stack again
    const all = !!t.tour;
    t.tour = null;
    for (const p of t.players) if (all || p.prov) { p.prov = false; t.bank.out += p.chips; p.chips = p.bought = defaultBuy(now); t.bank.in += p.chips; p.waits = false; }
  }
  recheckStart(t);
  return done();
}

// ---- people

const seated = (t, id) => t.players.find((p) => p.id === id && !p.left);
const byId = (t, id) => t.players.find((p) => p.id === id);
const isLive = (p) => p.state === "in" || p.state === "allin";
const liveOnes = (t) => t.players.filter(isLive);
const open = (t) => t.players.filter((p) => p.state === "in");
/** In a tournament everybody who is still in is dealt in, also whoever is away: their blinds are paid and their hand is folded. */
const ready = (t) => t.players.filter((p) => !p.left && (running(t) ? p.chips > 0 && t.tour.in.includes(p.id) : !p.sittingOut && (p.chips > 0 || t.settings.tour)));
/** Hands follow one another by themselves. A tournament is started by the host, and then never waits. */
const flows = (t) => running(t) || (t.settings.autoStart && !t.settings.tour);
/** Waits for the big blind. Only while two others play on: a table never stops for this. */
const isWaiting = (t, p) => !running(t) && p.waits && !p.sittingOut && !p.left && !isLive(p) && p.chips > 0
  && t.players.filter((x) => !x.waits && !x.sittingOut && !x.left && (x.chips > 0 || isLive(x))).length >= 2;
const inPlay = (t) => t.phase !== "wait" && t.phase !== "pay"; // chips are at stake
/** Once nothing is left to decide, a hand plays on even if its owner walks away. */
const decided = (t) => t.faceUp || t.phase === "set" || t.phase === "showdown" || ((t.phase === "deal" || t.phase === "street") && open(t).length <= 1 && bettingOver(t));
/** Players clockwise, starting with the one after this spot. */
const after = (list, spot) => {
  const far = (p) => (p.spot - spot - 1 + SPOTS) % SPOTS;
  return [...list].sort((a, b) => far(a) - far(b));
};

const place = ({ id, spot }) => ({ id, spot });

const canStart = (t) => t.phase === "wait" && ready(t).length >= 2;
function recheckStart(t) {
  if (t.phase !== "wait") return;
  if (running(t) && t.tour.in.length < 2) finish(t);
  if (t.choosing) { if (canStart(t) && t.settings.game === "choice" && (!t.settings.tour || running(t))) return; t.choosing = null; t.deadline = null; }
  if (!(flows(t) && canStart(t))) t.deadline = null;
}

const blank = () => ({ state: null, places: null, bet: 0, total: 0, acted: false, shown: false, mucked: false, last: null, order: null });

export const defaultBuy = (settings) => Math.min(Math.max(DEFAULT_BUY, settings.minBuy), settings.maxBuy);

const MAX_CASHED = 200;
/** Somebody's chips leave the table with them. */
function cashOut(t, p) {
  t.bank.out += p.chips;
  if (running(t)) return out(t, p.id, t.tour.busts.find((b) => b.id === p.id)?.by ?? null); // whoever leaves a tournament is out of it, chips and all
  if (t.settings.tour) return; // tournament chips are worth nothing at a normal table
  t.cashed = { ...t.cashed, [p.id]: { chips: p.chips, bought: p.bought, waits: p.waits } };
  const ids = Object.keys(t.cashed);
  if (ids.length > MAX_CASHED) delete t.cashed[ids[0]];
}

/** now: only a tournament that is on needs it, to know whether one can still come in. */
export function addPlayer(t, id, spot, buyIn = defaultBuy(t.settings), now = null) {
  if (typeof id !== "string" || !id) return fail("That player is not valid.");
  if (seated(t, id)) return fail("You are already at the table.");
  if (byId(t, id)) return fail("Your last hand is still being played. Sit down when it is over.");
  if (!Number.isInteger(spot) || spot < 0 || spot >= SPOTS) return fail("There is no such seat.");
  if (t.players.some((p) => p.spot === spot)) return fail("That seat is taken.");
  if (t.settings.tour) { // the same chips for everybody; once it is on, for the first levels only
    const joins = running(t) && !t.tour.entries[id] && Number.isFinite(now) && stillOpen(t, now), chips = !running(t) || joins ? t.settings.stack : 0;
    t.players.push({ id, spot, chips, bought: chips, prov: true, sittingOut: false, waits: false, timeouts: 0, left: false, ...blank() });
    t.players.sort((a, b) => a.spot - b.spot);
    t.bank.in += chips;
    if (joins) enter(t, { id });
    return done();
  }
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
  if (running(t) && t.phase === "pay") { p.left = p.sittingOut = true; return done(); } // the hand is settled first: they may have just won it all
  const live = inPlay(t) && isLive(p);
  if (live && (p.state === "allin" || decided(t))) { // the hand plays on, and is cashed out when it ends
    p.left = true;
    p.sittingOut = true;
    if (t.phase === "set" && !p.order) { p.order = house(t, p); allSet(t, clock(ctx)); }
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

export function rebuy(t, id, amount, now = null) {
  const p = seated(t, id);
  if (!p) return fail("Sit down first.");
  if (t.settings.tour) {
    if (!running(t) || t.phase !== "pay" || !mayRebuy(t, p)) return fail("You cannot buy in again now.");
    p.chips = t.settings.stack; p.bought += p.chips; t.bank.in += p.chips;
    rebought(t, p);
    if (t.tour.held && !waiting(t)) { t.tour.held = false; t.deadline -= TIME.rebuy; } // everybody has decided
    return done();
  }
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
  if (!on && running(t) && !p.chips && !t.tour.entries[id] && Number.isFinite(ctx?.now) && stillOpen(t, ctx.now)) { // away at the start, back in time
    p.chips = p.bought = t.settings.stack; t.bank.in += p.chips;
    enter(t, p);
  }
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

function freshDeck(ctx, game) {
  if (typeof ctx.deck !== "function") throw new TypeError("ctx.deck must hand out a deck.");
  const { cards, proof = null } = ctx.deck(game);
  if (!Array.isArray(cards) || cards.length !== 52 || new Set(cards).size !== 52 || !cards.every((c) => ALL_CARDS.has(c))) throw new TypeError("That is not a full deck.");
  if (cards.slice(0, deckOf(game)).some((c) => Number(c.slice(0, -1)) < (KINDS[game]?.from ?? 2))) throw new TypeError("That is not the deck of this game.");
  if (proof && (proof.salts?.length !== 52 || proof.seals?.length !== 52 || typeof proof.root !== "string")) throw new TypeError("That deck is not sealed properly.");
  return { cards: [...cards], proof: proof && { salts: [...proof.salts], seals: [...proof.seals], root: proof.root } };
}

/** Where the board comes from: after the hands, one card is burned before each street. With several boards from the start
 *  nothing is burned: every flop in turn, then every turn card, then every river. */
const boardPlaces = (t, run) => {
  const from = t.dealt * holes(t), n = boardsIn(t.live?.game);
  if (n > 1) return [from + 3 * run, from + 3 * run + 1, from + 3 * run + 2, from + 3 * n + run, from + 4 * n + run];
  return [from + 1, from + 2, from + 3, from + 5, from + 7];
};
const holes = (t) => cardsIn(t.live?.game), kindOf = (t) => KINDS[t.live?.game] ?? KINDS.holdem;
/** The second board begins with what lay there when everybody was all in; the rest comes from below the first one. */
const placesOn = (t, run) => boardPlaces(t, run).map((i, k) => (run && t.twice != null && k >= t.twice ? i + 8 : i)).slice(0, t.board);
const boardCards = (t, run = 0) => (t.deck ? placesOn(t, run).map((i) => t.deck[i]) : []);
const runs = (t) => (boardsIn(t.live?.game) > 1 ? Array.from({ length: boardsIn(t.live.game) }, (_, i) => i) : t.twice == null ? [0] : [0, 1]);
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

/** Who will have the button in the next hand. Changes nothing. */
function nextDealer(t) {
  const { button, lastBig } = t;
  if (t.redo) Object.assign(t, { button: t.redo.button, lastBig: t.redo.lastBig });
  const { id } = lineUp(t).button;
  Object.assign(t, { button, lastBig });
  return id;
}

/** The next hand: which game it is comes first. In a mix every game is played for one round of the table. */
function begin(t, ctx) {
  const now = clock(ctx), mode = t.settings.game;
  if (mode === "choice" && !t.choosing) {
    t.choosing = { id: nextDealer(t), game: null };
    t.deadline = now + PICK;
    return;
  }
  let game = mode, mix = null;
  if (mode === "choice") game = t.choosing.game ?? t.lastGame ?? "holdem";
  if (mode === "mix") {
    const n = ready(t).length;
    mix = !t.mix ? { i: 0, left: n } : t.mix.left > 0 ? { ...t.mix } : { i: (t.mix.i + 1) % mainOf.length, left: n };
    mix.left--;
    game = mainOf[mix.i];
  }
  let every = null;
  if (mode === "every") { // each game once, those left out that the deck is too small for
    const fit = everyOf.filter((g) => fits(g, ready(t).length));
    let done = t.every?.done ?? [], left = fit.filter((g) => !done.includes(g));
    if (!left.length) { done = []; left = fit; }
    game = left[0];
    every = { done: [...done, game], of: done.length + left.length };
  }
  if (!fits(game, ready(t).length)) game = "holdem"; // more sat down than the deck is enough for
  const deck = freshDeck(ctx, game); // may throw, so before anything changes
  if (running(t) && every?.done.length === every?.of && every) t.tour.ending = true; // the last game: this hand decides it
  Object.assign(t, { choosing: null, mix, every, mode, lastGame: game });
  deal(t, now, deck, game);
}

/** Dealer's choice: the player who gets the button picks. */
export function choose(t, id, game, ctx) {
  const now = clock(ctx);
  if (!t.choosing) return fail("There is no game to pick now.");
  if (t.choosing.id !== id) return fail("The dealer picks the game.");
  if (t.choosing.game) return fail("The game is already picked.");
  if (!Object.hasOwn(KINDS, game)) return fail("There is no such game.");
  if (!fits(game, ready(t).length)) return fail(`${KINDS[game].name} is for up to ${KINDS[game].most} players.`);
  t.choosing.game = game;
  t.deadline = now + PICKED;
  return done();
}

function deal(t, now, { cards, proof }, game) {
  if (t.redo) { t.button = t.redo.button; t.lastBig = t.redo.lastBig; t.redo = null; }
  const before = { button: t.button, lastBig: t.lastBig };
  const { list, button, small, big } = lineUp(t);
  for (const p of t.players) p.waits = !list.includes(p) && (p.waits || p.sittingOut);
  for (const id of Object.keys(t.cashed ?? {})) t.cashed[id].waits = true;
  t.button = place(button);
  t.small = place(small);
  t.big = place(big);
  t.lastBig = t.big.id;
  t.live = { ...t.settings, game, ...(running(t) ? blindsAt(t, levelAt(t, now)) : null) };
  if (running(t)) t.tour.had = Object.fromEntries(list.map((p) => [p.id, p.chips]));
  t.hand++;
  t.bomb = t.live.bomb > 0 && t.hand % t.live.bomb === 0;
  if (t.bomb) t.redo = before;
  t.deck = cards;
  t.proof = proof;
  t.dealt = list.length;
  t.phase = "deal";
  t.street = "preflop";
  after(list, t.button.spot).forEach((p, i) => { p.state = "in"; p.places = Array.from({ length: holes(t) }, (_, k) => i + k * list.length); });
  if (t.bomb) {
    for (const p of list) put(p, t.live.bigBlind * BOMB_ANTE);
    t.level = t.live.bigBlind * BOMB_ANTE;
  } else {
    put(byId(t, t.small.id), t.live.smallBlind);
    put(byId(t, t.big.id), t.live.bigBlind);
    t.level = t.live.bigBlind; // a short blind changes nothing for the others
  }
  t.raiseBy = t.live.bigBlind;
  enterNit(t, list);
  t.deadline = now + list.length * holes(t) * TIME.card + TIME.land;
}

/** Moves chips from the stack to the front, as many as there are. */
function put(p, amount) {
  const n = Math.min(amount, p.chips);
  p.chips -= n;
  p.bet += n;
  p.total += n;
  if (!p.chips) p.state = "allin";
}

/** The host calls a tournament off. Whoever is still in is placed by the chips they have. */
export function endTour(t) {
  if (!running(t)) return fail("There is no tournament on.");
  if (t.phase !== "wait") { t.tour.ending = true; return done(); } // this hand is played to its end first
  finish(t);
  t.choosing = null; t.deadline = null;
  return done();
}

/** For tables that do not start by themselves, and for tournaments. */
export function start(t, ctx) {
  if (t.phase !== "wait") return fail("A hand is already being played.");
  if (!canStart(t)) return fail("Two players with chips are needed to start.");
  if (t.choosing) return fail("The dealer is picking the game.");
  if (t.settings.tour && !running(t)) {
    const now = clock(ctx), was = structuredClone(t);
    startTour(t, now, ready(t));
    try { begin(t, ctx); } catch (err) { Object.assign(t, was); throw err; }
    return done();
  }
  begin(t, ctx);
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
  const next = after(t.players.filter((p) => needsToAct(t, p)), spot)[0];
  t.turn = place(next);
  t.actionSeq++;
  t.deadline = running(t) && next.sittingOut ? now + TIME.away : t.live.turnTime ? now + t.live.turnTime * 1000 : running(t) ? now + 60_000 : null;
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
  if (open(t).length <= 1 && !t.faceUp) {
    t.faceUp = true;
    if (t.live.twice && t.street !== "river" && canTwice(t.live.game, t.dealt)) t.twice = t.board;
  }
  if (t.street === "river") return lastBet(t, now);
  t.aggressor = null;
  if (t.faceUp && !kindOf(t).set) for (const p of liveOnes(t)) p.shown = true;
  t.phase = "street";
  t.step = "gather";
  t.deadline = now + (bets ? TIME.gather : TIME.settle) + (t.faceUp ? TIME.runout : 0); // the last move is seen before the next card comes
}

function turnCards(t, now) {
  t.street = STREETS[STREETS.indexOf(t.street) + 1];
  t.board = { flop: 3, turn: 4, river: 5 }[t.street];
  t.step = "cards";
  t.deadline = now + TIME[t.street] + (boardsIn(t.live.game) - 1) * (t.street === "flop" ? TIME.boardFlop : TIME.boardCard);
}

function afterCards(t, now) {
  if (!t.faceUp) return giveTurn(t, t.button.spot, now);
  if (t.street === "river") return lastBet(t, now);
  t.step = "gather";
  t.deadline = now + TIME.runout;
}

// ---- laying out a hand, two cards a board

const lastBet = (t, now) => (kindOf(t).set ? startSet(t, now) : startShowdown(t, now));
const house = (t, p) => houseWay(cardsOf(t, p), runs(t).map((r) => boardCards(t, r)), kindOf(t).win === "majority");

function startSet(t, now) {
  t.phase = "set";
  t.step = null;
  t.turn = null;
  t.deadline = now + TIME.set;
  for (const p of liveOnes(t)) p.order = p.left ? house(t, p) : null;
  allSet(t, now);
}
function allSet(t, now) { if (liveOnes(t).every((p) => p.order)) startShowdown(t, now); }

/** These two for the first board, these two for the next. It counts once and nobody sees it before the showdown. */
export function layOut(t, id, order, ctx) {
  const now = clock(ctx), p = seated(t, id);
  if (!p) return fail("Sit down first.");
  if (t.phase !== "set" || !isLive(p)) return fail("There are no cards to lay out now.");
  if (p.order) return fail("Your cards are already laid out.");
  if (!isOrder(order, holes(t))) return fail("Every board needs two of your cards.");
  p.order = [...order];
  p.timeouts = 0;
  allSet(t, now);
  return done();
}
/** Who still has to. */
export const unset = (t) => (t.phase === "set" ? liveOnes(t).filter((p) => !p.order).map((p) => p.id) : []);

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

const pairOf = (t, p, run) => (kindOf(t).set ? p.order.slice(run * 2, run * 2 + 2).map((k) => t.deck[p.places[k]]) : cardsOf(t, p));
const handOf = (t, p, run = 0) => best(t, pairOf(t, p, run), boardCards(t, run));
const best = (t, own, board) => bestHand(kindOf(t), own, board);
/** Hi-Lo: the pot goes half to the best hand and half to the best low one. */
const isSplit = (t) => kindOf(t).low === "half";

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
  if (isSplit(t) || boardsIn(t.live.game) > 1) return true; // there are two ways to win, so everybody shows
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
  const all = runs(t), dealt = all.map((run) => new Map(liveOnes(t).map((p) => [p.id, handOf(t, p, run)])));
  if (boardsIn(t.live.game) > 1) return payBoards(t, now, dealt);
  const lows = isSplit(t) ? new Map(liveOnes(t).map((p) => [p.id, lowHand(cardsOf(t, p), boardCards(t))]).filter(([, low]) => low)) : new Map();
  t.results = pots(t).flatMap(({ amount, ids }, pot) => {
    const low = ids.filter((id) => lows.has(id));
    if (low.length && ids.length > 1) {
      const part = Math.floor(amount / UNIT / 2) * UNIT; // a spare unit goes with the best hand
      return [{ ...share(t, pot, amount - part, ids, dealt[0], null), half: "high" }, { ...share(t, pot, part, low, lows, null), half: "low" }];
    }
    const half = Math.floor(amount / UNIT / 2) * UNIT; // a spare unit goes with the first board
    return all.map((_, run) => share(t, pot, all.length < 2 ? amount : run ? half : amount - half, ids, dealt[run], all.length < 2 ? null : run));
  }).filter((r) => r.amount);
  finishPaying(t, now + payTime(t.results.length));
}

/** Several boards from the start. `step` says which rows are shown at the same moment. */
function payBoards(t, now, dealt) {
  const n = dealt.length, rows = [], cut = (amount) => { const units = amount / UNIT; return dealt.map((_, i) => (Math.floor(units / n) + (i < units % n ? 1 : 0)) * UNIT); }; // spare units go with the first boards
  const all = pots(t);
  if (kindOf(t).win !== "majority" || all[0].ids.length < 2) {
    all.forEach(({ amount, ids }, pot) => {
      if (ids.length < 2) return rows.push({ pot, run: null, step: 0, amount, winners: [{ id: ids[0], amount, name: null, best: [] }] });
      cut(amount).forEach((part, run) => { if (part) rows.push({ ...share(t, pot, part, ids, dealt[run], run), step: run }); });
    });
  } else {
    // One board after another is decided for everybody in the main pot. The chips move with the board that settles it.
    const ends = all.map(({ ids }) => {
      const won = {};
      for (let run = 0; run < n; run++) {
        const { winners } = share(t, 0, 0, ids, dealt[run], run);
        if (winners.length === 1 && (won[winners[0].id] = (won[winners[0].id] ?? 0) + 1) > n / 2) return { step: run, id: winners[0].id };
      }
      return { step: n - 1, id: null };
    });
    const last = Math.max(...ends.map((e) => e.step)); // a side pot may need the last board although the main pot does not
    for (let run = 0; run <= last; run++) rows.push({ ...share(t, 0, 0, all[0].ids, dealt[run], run), step: run, takes: true });
    all.forEach(({ amount, ids }, pot) => {
      const { step, id } = ends[pot];
      if (ids.length < 2) rows.push({ pot, run: null, step: 0, amount, winners: [{ id: ids[0], amount, name: null, best: [] }] });
      else if (id) rows.push({ pot, run: null, step, amount, winners: [{ id, amount, name: "two of the three boards", best: [] }] });
      else cut(amount).forEach((part, run) => { if (part) rows.push({ ...share(t, pot, part, ids, dealt[run], run), step }); });
    });
    rows.sort((a, b) => a.step - b.step);
  }
  t.results = rows;
  finishPaying(t, now + payTime(1 + Math.max(...rows.map((r) => r.step))));
}

function share(t, pot, amount, ids, hands, run) {
  const best = ids.reduce((a, id) => (hands.get(id).score > hands.get(a).score ? id : a));
  const winners = after(ids.filter((id) => hands.get(id).score === hands.get(best).score).map((id) => byId(t, id)), t.button.spot);
  const each = Math.floor(amount / UNIT / winners.length) * UNIT;
  const odd = (amount - each * winners.length) / UNIT; // spare units, one each, from the left of the button
  return { pot, run, amount, winners: winners.map((p, i) => ({ id: p.id, amount: each + (i < odd ? UNIT : 0), name: hands.get(p.id).name, best: [...hands.get(p.id).best] })) };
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
  t.results = [{ pot: 0, run: null, amount, winners: [{ id: p.id, amount, name: null, best: [] }] }];
  finishPaying(t, now + (bets ? TIME.gather : 0) + TIME.unseen + TIME.between);
}

function finishPaying(t, deadline) {
  gather(t);
  for (const r of t.results) for (const w of r.winners) byId(t, w.id).chips += w.amount;
  sideGames(t);
  t.phase = "pay";
  t.step = null;
  t.queue = [];
  t.deadline = deadline + (t.bonus?.length ?? 0) * TIME.bonus + (isMonster(t.results) ? TIME.monster : 0);
  const all = [...new Set(t.results.flatMap((r) => r.winners.map((w) => w.id)))], one = all.length === 1 ? all[0] : null;
  t.heat = one && { id: one, n: t.heat?.id === one ? t.heat.n + 1 : 1 };
  if (running(t)) knockouts(t);
}

/** Who lost their last chips in this hand, and to whom: the best paid winner of the last pot they could have won. */
function knockouts(t) {
  const all = pots(t);
  t.tour.busts = t.players.filter((p) => !p.chips && t.tour.in.includes(p.id)).map((p) => {
    const at = all.findLastIndex(({ ids }) => ids.includes(p.id)), rows = t.results.filter((r) => r.pot === Math.max(0, at) && !r.takes), sums = {};
    for (const r of rows) for (const w of r.winners) sums[w.id] = (sums[w.id] ?? 0) + w.amount;
    return { id: p.id, had: t.tour.had?.[p.id] ?? p.total, by: Object.keys(sums).filter((id) => id !== p.id).sort((a, b) => sums[b] - sums[a])[0] ?? null };
  });
  t.tour.held = waiting(t);
  if (t.tour.held) t.deadline += TIME.rebuy;
}

// ---- side games: paid after the pots, straight from one player to another

/** Everybody dealt in plays along. Who comes later joins as long as nobody has won yet, or else in the next round. */
function enterNit(t, list) {
  if (!t.live.nit) { t.nit = null; return; }
  if (!t.nit) t.nit = { need: t.live.nit, each: t.live.bigBlind * NIT_PAYS, wins: {} };
  if (Object.values(t.nit.wins).every((n) => !n)) for (const p of list) t.nit.wins[p.id] ??= 0;
}

function sideGames(t) {
  const main = t.results.filter((r) => r.pot === 0 && !r.takes), id = main[0].winners[0].id;
  const list = [], winner = main.every((r) => r.winners.length === 1 && r.winners[0].id === id) ? byId(t, id) : null;
  const pay = (from, to, amount) => {
    const n = Math.min(amount, from.chips);
    from.chips -= n; to.chips += n;
    return { from: from.id, to: to.id, amount: n };
  };
  if (winner && t.live.seven && holes(t) === 2 && !kindOf(t).low && !kindOf(t).wild && cardsOf(t, winner).map((c) => c.slice(0, -1)).sort().join() === "2,7") {
    const pays = t.players.filter((p) => p !== winner && p.places && !p.left).map((p) => pay(p, winner, t.live.seven * t.live.bigBlind)).filter((x) => x.amount);
    if (pays.length) { winner.shown = true; list.push({ kind: "seven", id: winner.id, pays }); }
  }
  if (t.nit) {
    if (winner && Object.hasOwn(t.nit.wins, winner.id)) t.nit.wins[winner.id]++;
    const here = t.players.filter((p) => !p.left && (!running(t) || t.tour.in.includes(p.id)) && Object.hasOwn(t.nit.wins, p.id)), behind = here.filter((p) => t.nit.wins[p.id] < t.nit.need);
    if (here.length < 2 || !behind.length) t.nit = null;
    else if (behind.length === 1) {
      const [nit] = behind, others = after(here.filter((p) => p !== nit), nit.spot), units = Math.floor(Math.min(nit.chips, t.nit.each * others.length) / UNIT);
      const pays = others.map((p, i) => pay(nit, p, (Math.floor(units / others.length) + (i < units % others.length ? 1 : 0)) * UNIT)).filter((x) => x.amount);
      list.push({ kind: "nit", id: nit.id, pays });
      t.nit = null;
    }
  }
  t.bonus = list.length ? list : null;
}

/** Clears the table for the next hand. */
function clear(t) {
  for (const p of t.players) if (p.left) cashOut(t, p);
  t.players = t.players.filter((p) => !p.left);
  for (const p of t.players) Object.assign(p, blank());
  Object.assign(t, {
    phase: "wait", step: null, street: null, deadline: null, live: null, dead: [], small: null, big: null, deck: null, proof: null, dealt: 0, board: 0,
    level: 0, raiseBy: 0, turn: null, aggressor: null, lastAct: null, faceUp: false, queue: [], results: null, returned: null, bomb: false, twice: null, bonus: null,
  });
}

// ---- the clock

/** When tick is next needed: null for never, 0 for right away (two players have just become ready). */
export function nextDeadline(t) {
  if (t.phase !== "wait") return t.deadline;
  if (t.choosing) return !canStart(t) ? null : ready(t).some((p) => p.id === t.choosing.id) ? t.deadline : 0;
  return flows(t) && canStart(t) ? t.deadline ?? 0 : null;
}

/** Does the one thing that is due, if anything is. Returns whether the table changed. */
export function tick(t, ctx) {
  const now = clock(ctx);
  const due = nextDeadline(t);
  if (due === null || now < due) return false;
  switch (t.phase) {
    case "wait":
      if (t.deadline === null) t.deadline = now + TIME.between;
      else begin(t, ctx);
      break;
    case "deal": if (t.bomb) endStreet(t, now); else giveTurn(t, t.big.spot, now); break;
    case "bet": timeOut(t, now); break;
    case "street": if (t.step === "gather") turnCards(t, now); else afterCards(t, now); break;
    case "set": for (const p of liveOnes(t)) p.order ??= house(t, p); startShowdown(t, now); break;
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
  const was = structuredClone(t);
  try { if (running(t)) settle(t); clear(t); if (flows(t) && ready(t).length >= 2) begin(t, ctx); } catch (err) { Object.assign(t, was); throw err; } // a broken deck changes nothing
}

// ---- what one person may see

const NAMES = { J: "Jack", Q: "Queen", K: "King", A: "Ace" };
/** Cards before the flop are too few for the hand ranker. */
function pairName(cards) {
  const all = cards.map((c) => c.slice(0, -1)).sort((x, y) => RANKS.indexOf(y) - RANKS.indexOf(x));
  const pair = all.find((x, i) => x === all[i + 1]), a = pair ?? all[0];
  if (pair) return `Pair of ${NAMES[a] ? NAMES[a] + "s" : a + "s"}`;
  return `${NAMES[a] ?? a} high`;
}

/** What every two of somebody's cards make on every board, for laying them out: {"0-3": ["Pair of Kings", ...]}. */
function pairNames(t, p) {
  const own = cardsOf(t, p), boards = runs(t).map((r) => boardCards(t, r)), out = {};
  for (let a = 0; a < own.length - 1; a++) for (let b = a + 1; b < own.length; b++) out[`${a}-${b}`] = boards.map((board) => best(t, [own[a], own[b]], board).name);
  return out;
}

/** Fields are listed one by one, so nothing new in the table is ever sent by accident. */
export function viewFor(t, viewerId, now4 = t.deadline ?? 0) {
  const me = seated(t, viewerId);
  const board = boardCards(t);
  const here = (x) => (x && byId(t, x.id) ? x.id : null);
  const seen = []; // places in the deck this person may look at
  const kind = kindOf(t), many = t.live ? boardsIn(t.live.game) : 1;
  const players = t.players.map((p) => {
    const mine = p === me;
    const visible = !!p.places && (mine || p.shown);
    // Pirate: the last card dealt lies face up. Blind: everybody sees the last cards but their owner, who is shown them once the hand is over.
    const last = (k, n) => k >= p.places.length - (n ?? 0), over = p.shown || t.phase === "pay";
    const open = (k) => (mine ? over || !last(k, kind.blind) : p.shown || (last(k, kind.up) || (!!me?.places && last(k, kind.blind)))); // whoever only watches sees no blind card: it might be the player's own second window
    const lies = visible || (isLive(p) && !p.mucked);
    if (lies) p.places.forEach((i, k) => { if (open(k)) seen.push(i); });
    const name = visible && (p.shown || (isLive(p) && !(kind.blind && !over))) && !kind.set; // the name of a hand would tell what is in it
    return {
      id: p.id, spot: p.spot, chips: p.chips, bet: p.bet, total: p.total,
      state: p.state ?? (p.sittingOut || !p.chips ? "out" : "waiting"),
      sittingOut: p.sittingOut, left: p.left, bought: p.bought,
      cards: lies ? p.places.map((i, k) => (open(k) ? t.deck[i] : null)) : null,
      order: p.order && (p.shown || mine) ? [...p.order] : null, ready: t.phase === "set" && isLive(p) ? !!p.order : null,
      shown: p.shown,
      handName: !name ? null : board.length ? handOf(t, p).name : pairName(cardsOf(t, p)),
      handName2: !name ? null : isSplit(t) && board.length ? lowHand(cardsOf(t, p), board)?.name ?? null : board.length && (many === 2 || (t.twice != null && board.length > t.twice)) ? handOf(t, p, 1).name : null,
      last: p.last, waiting: isWaiting(t, p) ? "bigBlind" : null,
    };
  });
  if (t.deck) for (const run of runs(t)) for (const i of placesOn(t, run)) if (!seen.includes(i)) seen.push(i);
  const now = t.live ?? (running(t) ? { ...t.settings, ...blindsAt(t, levelAt(t, now4)) } : t.settings);
  const changed = !!t.live && Object.keys(now).some((k) => !(running(t) && /Blind/.test(k)) && (k === "game" ? t.mode ?? now.game : now[k]) !== t.settings[k]);
  const betting = t.phase === "deal" || t.phase === "bet" || t.phase === "street";
  return {
    hand: t.hand, phase: t.phase, street: t.street, actionSeq: t.actionSeq,
    settings: { ...now }, nextSettings: changed ? { ...t.settings } : null,
    button: here(t.button), buttonSpot: t.button?.spot ?? null, blinds: t.bomb ? { small: null, big: null } : { small: here(t.small), big: here(t.big) },
    mode: t.live ? t.mode ?? now.game : t.settings.game, choosing: t.choosing ? { id: t.choosing.id, game: t.choosing.game, deadline: t.deadline, players: ready(t).length } : null,
    every: t.live && t.every ? { i: t.every.done.length, of: t.every.of } : null,
    heat: t.heat && here(t.heat) ? { ...t.heat } : null,
    bomb: !!t.bomb, // Several boards from the start look like a board run twice that shares no card.
    boards: many, twice: many > 1 ? 0 : t.twice ?? null, board2: t.twice == null && many < 2 ? null : boardCards(t, 1), board3: many > 2 ? boardCards(t, 2) : null,
    setting: t.phase === "set" ? { deadline: t.deadline, names: me && isLive(me) && !me.order ? pairNames(t, me) : null } : null,
    bonus: t.bonus && t.bonus.map(({ kind, id, pays }) => ({ kind, id, pays: pays.map(({ from, to, amount }) => ({ from, to, amount })) })),
    nit: t.nit ? { need: t.nit.need, each: t.nit.each, wins: Object.fromEntries(players.filter((p) => Object.hasOwn(t.nit.wins, p.id)).map((p) => [p.id, t.nit.wins[p.id]])) } : null,
    board, pots: inPlay(t) ? pots(t) : [],
    toCall: betting ? t.level : 0, minTo: betting ? t.level + t.raiseBy : 0,
    turn: t.phase === "bet" ? { id: t.turn.id, deadline: t.deadline } : null,
    lastAct: t.lastAct && { ...t.lastAct },
    players,
    can: me ? choices(t, me.id) : null,
    canShow: canShow(t, me),
    tour: tourView(t, me, now4),
    canRebuy: !!me && !t.settings.tour && t.settings.rebuy && !(inPlay(t) && isLive(me)) && me.chips + UNIT <= t.settings.maxBuy,
    canStart: canStart(t) && !flows(t) && !t.choosing,
    results: t.results && t.results.map((r) => ({ pot: r.pot, run: r.run ?? null, half: r.half ?? null, step: r.step ?? null, takes: !!r.takes, amount: r.amount, winners: r.winners.map((w) => ({ id: w.id, amount: w.amount, name: w.name, best: [...w.best] })) })),
    returned: t.returned && { ...t.returned },
    proof: t.proof && { root: t.proof.root, seals: [...t.proof.seals], seen: seen.map((place) => ({ place, card: t.deck[place], salt: t.proof.salts[place] })) },
    deadline: t.deadline,
  };
}
