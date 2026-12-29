// Teen Patti. Pure: state in, state out. The clock and the cards come from outside (ctx = {now, deck}).
// wait -> deal -> play <-> side -> show -> pay -> next hand. Play chips only.
//
// Every action is checked in full before anything changes, so a refusal leaves the table exactly as it was.
//
// The rules this table plays by, where houses differ:
// * The stake is what a blind player pays. Blind: 1 or 2 times the stake. Seen: 2 or 4 times. The higher bet doubles the stake.
// * Blind means blind: until somebody looks, nobody is sent their cards, not even the player who holds them.
// * Side show: the asker pays a normal seen bet and asks the player before them who is still in. That one has to be seen
//   and not all in, and there must be more than two hands left. A tie packs the asker. No answer in time means no.
// * Show: only when two players are left who can still bet. All hands left are opened, also those of players who are all in.
//   Paid at the normal bet. If hands tie, whoever paid for the show loses.
// * Pot limit: a bet that brings the pot to the limit or past it opens every hand. Ties then share the pot.
// * Too few chips: nobody is pushed out for having less. Whoever cannot pay the normal bet (or the boot) puts in all they
//   have and stays in until the end. They can win from every other player at most what they put in themselves; the rest is
//   a side pot between the others. Once at most one player can still bet and has nothing left to answer, all hands are
//   opened, and ties share.
import { VARIATIONS, beats, isWild, rankHand } from "./teenpatti-hands.js";

export const UNIT = 5; // smallest chip, and every amount is a multiple of it
export const SPOTS = 8;
/** Milliseconds between two cards of the deal: more players, a little quicker. The page uses the same number. */
export const dealGap = (players) => Math.max(135, Math.min(260, Math.round(3600 / (players * 3))));
export const TIME = { boot: 1500, land: 1000, joker: 2300, last: 1100, show: 2300, compare: 6500, pay: 5600, unseen: 3600, potsShown: 3, between: 1300, look: 12000 };
export const DEFAULTS = Object.freeze({ variation: "classic", boot: 10, potLimit: 200, turnTime: 30, buyIn: 1000 });
export const BOOTS = Object.freeze([5, 10, 25, 50, 100, 250, 500]);
export const POT_LIMITS = Object.freeze([50, 100, 200, 500, 0]); // times the boot, 0 for none
export const TURN_TIMES = Object.freeze([15, 30, 60, 0]);
const LEAST = 10, MOST = 1000; // a buy-in, in boots

const fail = (error) => ({ ok: false, error });
const done = () => ({ ok: true });
const isAmount = (n) => Number.isSafeInteger(n) && n > 0 && n % UNIT === 0;
const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
function clock(ctx) {
  if (!Number.isFinite(ctx?.now)) throw new TypeError("ctx.now must be a time.");
  return ctx.now;
}

// ---- settings

export function cleanSettings(patch, current = DEFAULTS) {
  if (patch === null || typeof patch !== "object" || Array.isArray(patch)) return fail("Those settings are not valid.");
  const has = (k) => Object.hasOwn(patch, k);
  if (Object.keys(patch).some((k) => !Object.hasOwn(DEFAULTS, k))) return fail("There is no such setting.");
  const s = {};
  for (const k of Object.keys(DEFAULTS)) s[k] = has(k) ? patch[k] : current[k];
  if (!VARIATIONS.includes(s.variation)) return fail("There is no such variation.");
  if (!BOOTS.includes(s.boot)) return fail(`The boot can be ${BOOTS.slice(0, -1).join(", ")} or ${BOOTS.at(-1)}.`);
  if (!POT_LIMITS.includes(s.potLimit)) return fail("The pot limit can be 50, 100, 200 or 500 boots, or none.");
  if (!TURN_TIMES.includes(s.turnTime)) return fail("The time for a turn can be 15, 30 or 60 seconds, or no limit.");
  if (!isAmount(s.buyIn)) return fail(`The buy-in must be a whole multiple of ${UNIT}.`);
  if (!has("buyIn")) s.buyIn = Math.min(Math.max(s.buyIn, s.boot * LEAST), s.boot * MOST); // moved just enough to suit a new boot
  if (s.buyIn < s.boot * LEAST) return fail(`The buy-in must be at least ${s.boot * LEAST}, which is ${LEAST} boots.`);
  if (s.buyIn > s.boot * MOST) return fail(`The buy-in can be at most ${s.boot * MOST}, which is ${MOST} boots.`);
  return { ok: true, settings: s };
}

export function createTable({ settings = {} } = {}) {
  const clean = cleanSettings(settings);
  if (!clean.ok) throw new TypeError(clean.error);
  return {
    settings: clean.settings, // what the host asked for: used from the next hand on
    live: null, // the settings this hand is played with
    phase: "wait", hand: 0, actionSeq: 0, deadline: null,
    players: [], // sorted by spot
    dead: [], // {id, total}: chips of people who packed and left the table during this hand
    dealer: null, // {id, spot}
    deck: null, proof: null, dealt: 0, joker: false, // joker: the drawn card is on the table
    stake: 0, turn: null, side: null, // side: {asker, target, spot, step: "ask" | "compare", loser}
    payer: null, reason: null, // who paid for the show, and why hands are opened: "show", "limit", "allin"
    lastAct: null, queue: [], results: null, returned: [],
    bank: { in: 0, out: 0 }, // every chip ever bought and cashed out
    cashed: {}, // id -> {chips, bought} of people who left: they come back with the same chips
  };
}

export function setSettings(t, patch) {
  const clean = cleanSettings(patch, t.settings);
  if (!clean.ok) return clean;
  t.settings = clean.settings;
  return done();
}

// ---- people

const seated = (t, id) => t.players.find((p) => p.id === id && !p.left);
const byId = (t, id) => t.players.find((p) => p.id === id);
const isLive = (p) => p.state === "in" || p.state === "allin";
const liveOnes = (t) => t.players.filter(isLive);
const open = (t) => t.players.filter((p) => p.state === "in"); // still in, and with chips to bet
const ready = (t) => t.players.filter((p) => !p.sittingOut && !p.left && p.chips > 0);
const inPlay = (t) => t.phase !== "wait" && t.phase !== "pay"; // chips are at stake
/** Players clockwise, starting with the one after this spot. */
const after = (list, spot) => {
  const far = (p) => (p.spot - spot - 1 + SPOTS) % SPOTS;
  return [...list].sort((a, b) => far(a) - far(b));
};
const place = ({ id, spot }) => ({ id, spot });
const blank = () => ({ state: null, places: null, seen: false, total: 0, owes: false, shown: false, last: null });

const MAX_CASHED = 200;
function cashOut(t, p) {
  t.bank.out += p.chips;
  t.cashed = { ...t.cashed, [p.id]: { chips: p.chips, bought: p.bought } };
  const ids = Object.keys(t.cashed);
  if (ids.length > MAX_CASHED) delete t.cashed[ids[0]];
}

export function addPlayer(t, id, spot) {
  if (typeof id !== "string" || !id) return fail("That player is not valid.");
  if (seated(t, id)) return fail("You are already at the table.");
  if (byId(t, id)) return fail("Your last hand is still being played. Sit down when it is over.");
  if (!Number.isInteger(spot) || spot < 0 || spot >= SPOTS) return fail("There is no such seat.");
  if (t.players.some((p) => p.spot === spot)) return fail("That seat is taken.");
  const old = t.cashed[id], chips = old?.chips || t.settings.buyIn;
  if (old) delete t.cashed[id];
  // chips - bought stays what this person has won or lost so far.
  t.players.push({ id, spot, chips, bought: chips + (old ? old.bought - old.chips : 0), sittingOut: false, timeouts: 0, left: false, ...blank() });
  t.players.sort((a, b) => a.spot - b.spot);
  t.bank.in += chips;
  return done();
}

export function removePlayer(t, id, ctx) {
  const p = seated(t, id);
  if (!p) return fail("You are not at this table.");
  if (inPlay(t) && isLive(p) && (p.state === "allin" || t.phase === "show")) { // nothing left to decide: their hand plays on and is cashed out at the end
    p.left = true;
    p.sittingOut = true;
    return done();
  }
  const live = inPlay(t) && isLive(p), now = live ? clock(ctx) : 0;
  if (inPlay(t) && p.total) t.dead.push({ id: p.id, total: p.total });
  cashOut(t, p);
  t.players.splice(t.players.indexOf(p), 1);
  if (live) afterPack(t, now);
  return done();
}

/** Buys a stack back up to the table's buy-in, between hands or once packed. */
export function rebuy(t, id) {
  const p = seated(t, id);
  if (!p) return fail("Sit down first.");
  if (inPlay(t) && isLive(p)) return fail("You can buy chips when this hand is over.");
  const amount = t.settings.buyIn - p.chips;
  if (amount <= 0) return fail(`You already have ${t.settings.buyIn} or more, which is the buy-in.`);
  p.chips += amount;
  p.bought += amount;
  t.bank.in += amount;
  return done();
}

export function sitOut(t, id, on, ctx) {
  const p = seated(t, id);
  if (!p) return fail("Sit down first.");
  if (typeof on !== "boolean") return fail("That choice is not valid.");
  if (on && inPlay(t) && p.state === "in" && t.phase !== "show") {
    const now = clock(ctx);
    p.sittingOut = true;
    pack(t, p);
    afterPack(t, now);
  } else p.sittingOut = on;
  p.timeouts = 0;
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

const cardsOf = (t, p) => p.places.map((i) => t.deck[i]);
/** The card drawn for the Joker variation: the next one after the hands. */
const jokerPlace = (t) => t.dealt * 3;
const jokerCard = (t) => (t.joker ? t.deck[jokerPlace(t)] : null);
const handOf = (t, p) => rankHand(cardsOf(t, p), t.live.variation, jokerCard(t));

function deal(t, now, { cards, proof }) {
  const list = ready(t);
  t.dealer = place(after(list, t.dealer?.spot ?? -1)[0]);
  t.live = { ...t.settings };
  Object.assign(t, { hand: t.hand + 1, deck: cards, proof, dealt: list.length, joker: t.live.variation === "joker", phase: "deal", stake: t.live.boot });
  after(list, t.dealer.spot).forEach((p, i) => { p.state = "in"; p.places = [0, 1, 2].map((r) => i + r * list.length); put(p, t.live.boot); });
  t.deadline = now + TIME.boot + list.length * 3 * dealGap(list.length) + TIME.land + (t.joker ? TIME.joker : 0);
}

/** Moves chips from a stack into the pot, as many as there are. */
function put(p, amount) {
  const n = Math.min(amount, p.chips);
  p.chips -= n;
  p.total += n;
  if (!p.chips) p.state = "allin";
  return n;
}
const potOf = (t) => sum(t.players, (p) => p.total) + sum(t.dead, (d) => d.total);
const limitOf = (s) => (s.potLimit ? s.potLimit * s.boot : null);

// ---- betting

function giveTurn(t, spot, now) {
  t.turn = null;
  t.side = null;
  const can = open(t), limit = limitOf(t.live);
  if (liveOnes(t).length === 1) return winUnseen(t, now);
  if (limit && potOf(t) >= limit) return openHands(t, now, "limit");
  if (!can.length || (can.length === 1 && !can[0].owes)) return openHands(t, now, "allin");
  t.phase = "play";
  t.turn = place(after(can, spot)[0]);
  t.actionSeq++;
  t.deadline = t.live.turnTime ? now + t.live.turnTime * 1000 : null;
}

/** What a player may do on their turn, and what each thing costs. Null for everybody else. */
export function choices(t, id) {
  const p = seated(t, id);
  if (!p) return null;
  if (t.phase === "side") return t.side.step === "ask" && t.side.target === id ? { answer: t.side.asker } : null;
  if (t.phase !== "play" || t.turn?.id !== id) return null;
  const cost = t.stake * (p.seen ? 2 : 1), can = open(t), live = liveOnes(t), alone = can.length === 1;
  const before = after(live, p.spot).at(-2); // the last one round is the player themselves
  const showing = can.length <= 2 && (alone || p.chips >= cost); // all in for less already opens the hands
  return {
    bet: alone ? null : Math.min(cost, p.chips),
    double: !alone && p.chips >= cost * 2 ? cost * 2 : null,
    show: showing ? Math.min(cost, p.chips) : null,
    side: !showing && live.length > 2 && p.seen && p.chips > cost && before.seen && before.state === "in" ? { id: before.id, cost } : null,
    allIn: p.chips <= cost,
  };
}

const MOVES = ["pack", "bet", "double", "show", "side"];
export function act(t, id, action, ctx) {
  const now = clock(ctx), { move, amount } = action ?? {};
  const p = seated(t, id);
  if (!p) return fail("Sit down first.");
  if (move === "accept" || move === "decline") return answer(t, id, move === "accept", now);
  if (!MOVES.includes(move)) return fail("That move is not valid.");
  const can = choices(t, id);
  if (!can || can.answer) return fail("It is not your turn.");
  const price = move === "side" ? can.side?.cost : can[move];
  if (move !== "pack") {
    if (!price) return fail({ bet: "You can only pack or ask for the show.", double: "You do not have enough chips for that.", show: "A show is only possible when two players are left.", side: "A side show is not possible now." }[move]);
    if (amount !== price) return fail(`That costs ${price} now.`); // the price on the button is the price that is paid
  }
  p.timeouts = 0;
  if (move === "pack") { pack(t, p); afterPack(t, now); return done(); }
  const full = price >= t.stake * (p.seen ? 2 : 1);
  put(p, price);
  if (move === "double") t.stake *= 2;
  p.owes = false;
  if (full) for (const x of open(t)) if (x !== p) x.owes = true;
  p.last = { move, amount: price };
  t.lastAct = { id, move, amount: price, blind: !p.seen, allIn: p.state === "allin" };
  if (move === "show") { t.payer = id; openHands(t, now, "show"); return done(); }
  const limit = limitOf(t.live);
  if (move === "side" && !(limit && potOf(t) >= limit)) {
    Object.assign(t, { phase: "side", turn: null, side: { asker: id, target: can.side.id, spot: p.spot, step: "ask", loser: null }, deadline: t.live.turnTime ? now + t.live.turnTime * 1000 : null });
    t.actionSeq++;
    return done();
  }
  giveTurn(t, p.spot, now);
  return done();
}

function answer(t, id, yes, now) {
  if (t.phase !== "side" || t.side.step !== "ask" || t.side.target !== id) return fail("Nobody has asked you for a side show.");
  const { asker, target, spot } = t.side;
  byId(t, id).timeouts = 0;
  t.lastAct = { id, move: yes ? "accept" : "decline", amount: 0, blind: false, allIn: false };
  if (!yes) { giveTurn(t, spot, now); return done(); }
  const won = beats(handOf(t, byId(t, asker)), handOf(t, byId(t, target)), t.live.variation) > 0;
  Object.assign(t.side, { step: "compare", loser: won ? target : asker });
  t.actionSeq++;
  t.deadline = now + TIME.compare;
  return done();
}

function pack(t, p, move = "pack") {
  p.state = "packed";
  p.owes = false;
  p.last = { move, amount: 0 };
  t.lastAct = { id: p.id, move, amount: 0, blind: !p.seen, allIn: false };
}

/** Somebody has just packed or left, perhaps out of turn. */
function afterPack(t, now) {
  if (liveOnes(t).length === 1) return winUnseen(t, now);
  if (t.phase === "side") {
    const { asker, target, spot } = t.side;
    if (byId(t, asker)?.state !== "in" || byId(t, target)?.state !== "in") giveTurn(t, spot, now);
    return;
  }
  if (t.phase !== "play") return;
  const can = open(t), p = byId(t, t.turn.id);
  if (p?.state === "in" && (can.length > 1 || p.owes)) return; // still thinking, on the same clock
  giveTurn(t, t.turn.spot, now);
}

/** Looking at your own cards, at any time while you hold them, or once the hand is over. */
export function look(t, id, ctx) {
  const p = seated(t, id);
  if (!p) return fail("Sit down first.");
  if (!canLook(t, p)) return fail(p.seen ? "You have already looked." : "You have no cards to look at.");
  p.seen = true;
  if (t.phase === "play" && t.turn.id === id) { // the price has just doubled, so what was on the buttons no longer counts
    t.actionSeq++;
    if (t.deadline !== null) t.deadline = Math.max(t.deadline, clock(ctx) + Math.min(TIME.look, t.live.turnTime * 1000));
  }
  return done();
}
const canLook = (t, p) => !!p && !p.left && !!p.places && !p.seen && !p.shown && (isLive(p) || t.phase === "pay") && t.phase !== "wait";

const canShow = (t, p) => t.phase === "pay" && !!p && !p.left && isLive(p) && !p.shown;
export function show(t, id) {
  const p = seated(t, id);
  if (!p) return fail("Sit down first.");
  if (t.phase !== "pay") return fail("You can show your cards when the hand is over.");
  if (!canShow(t, p)) return fail(p.shown ? "Your cards are already shown." : "You have no cards to show.");
  p.shown = p.seen = true;
  return done();
}

// ---- pots and the end of a hand

/**
 * {pots: [{amount, ids}], back: [{id, amount}]}. Only a player who is all in is limited to what they put in themselves:
 * paying half for playing blind is part of the game and limits nobody.
 */
function splitPots(t) {
  const live = liveOnes(t), can = open(t), all = [...t.players.filter((p) => p.total), ...t.dead], pots = [], back = [];
  const part = (x, from, to) => Math.max(0, Math.min(x.total, to) - from);
  let from = 0;
  const add = (to) => {
    const ids = live.filter((p) => p.state === "in" || p.total >= to).map((p) => p.id);
    let amount = sum(all, (x) => part(x, from, to));
    if (ids.length === 1 && live.length > 1) { // chips nobody could match were never at risk
      const own = part(byId(t, ids[0]), from, to);
      if (own) back.push({ id: ids[0], amount: own });
      amount -= own;
    }
    if (amount && pots.length && pots.at(-1).ids.join() === ids.join()) pots.at(-1).amount += amount;
    else if (amount) pots.push({ amount, ids });
    from = to;
  };
  for (const level of [...new Set(live.filter((p) => p.state === "allin").map((p) => p.total))].sort((a, b) => a - b)) add(level);
  if (can.length) add(Infinity);
  else for (const x of all) if (x.total > from) back.push({ id: x.id, amount: x.total - from }); // more than anybody still in put in
  return { pots, back };
}

/** Every hand left is turned up, one after another; whoever paid to see the other goes last. */
function openHands(t, now, reason) {
  const list = after(liveOnes(t), t.dealer.spot);
  t.queue = [...list.filter((p) => p.id !== t.payer), ...list.filter((p) => p.id === t.payer)].map((p) => p.id);
  Object.assign(t, { phase: "show", reason, turn: null, side: null, deadline: now + TIME.last });
}

function showNext(t, now) {
  const p = byId(t, t.queue.shift());
  if (!p) return payOut(t, now);
  p.shown = true;
  t.deadline = now + TIME.show;
}

function payOut(t, now) {
  const { pots, back } = splitPots(t), v = t.live.variation;
  const hands = new Map(liveOnes(t).map((p) => [p.id, handOf(t, p)]));
  t.results = pots.map(({ amount, ids }, pot) => {
    const best = ids.reduce((a, id) => (beats(hands.get(id), hands.get(a), v) > 0 ? id : a));
    let won = ids.filter((id) => beats(hands.get(id), hands.get(best), v) === 0);
    const paid = won.length > 1 && won.includes(t.payer);
    if (paid) won = won.filter((id) => id !== t.payer);
    const rest = ids.filter((id) => !won.includes(id)), next = rest.length ? rest.reduce((a, id) => (beats(hands.get(id), hands.get(a), v) > 0 ? id : a)) : null;
    const winners = after(won.map((id) => byId(t, id)), t.dealer.spot), each = Math.floor(amount / UNIT / winners.length) * UNIT, odd = (amount - each * winners.length) / UNIT;
    const brief = (id) => ({ id, name: hands.get(id).name, detail: hands.get(id).detail });
    return { pot, amount, winners: winners.map((p, i) => ({ ...brief(p.id), amount: each + (i < odd ? UNIT : 0) })), beat: next && brief(next), tie: paid ? "payer" : winners.length > 1 ? "split" : null };
  });
  finish(t, back, now + TIME.pay * Math.min(TIME.potsShown, Math.max(1, pots.length)) + TIME.between);
}

/** Everybody else packed: no cards are shown. */
function winUnseen(t, now) {
  const { pots, back } = splitPots(t), [p] = liveOnes(t);
  t.reason = "packed";
  t.results = pots.map(({ amount }, pot) => ({ pot, amount, winners: [{ id: p.id, name: null, detail: null, amount }], beat: null, tie: null }));
  finish(t, back, now + TIME.unseen + TIME.between);
}

function finish(t, back, deadline) {
  for (const { id, amount } of back) {
    const p = byId(t, id);
    if (p) p.chips += amount;
    else { t.bank.out += amount; if (t.cashed[id]) t.cashed[id].chips += amount; } // they have left: it is theirs all the same
  }
  for (const r of t.results) for (const w of r.winners) byId(t, w.id).chips += w.amount;
  Object.assign(t, { phase: "pay", turn: null, side: null, queue: [], returned: back, deadline });
}

function clear(t) {
  for (const p of t.players) if (p.left) cashOut(t, p);
  t.players = t.players.filter((p) => !p.left);
  for (const p of t.players) Object.assign(p, blank());
  Object.assign(t, { phase: "wait", deadline: null, live: null, dead: [], deck: null, proof: null, dealt: 0, joker: false, stake: 0, turn: null, side: null, payer: null, reason: null, lastAct: null, queue: [], results: null, returned: [] });
}

// ---- the clock

/** When tick is next needed: null for never, 0 for right away (two players have just become ready). */
export function nextDeadline(t) {
  if (t.phase !== "wait") return t.deadline;
  return ready(t).length >= 2 ? t.deadline ?? 0 : null;
}

/** Does the one thing that is due, if anything is. Returns whether the table changed. */
export function tick(t, ctx) {
  const now = clock(ctx), due = nextDeadline(t);
  if (due === null || now < due) return false;
  switch (t.phase) {
    case "wait":
      if (t.deadline === null) t.deadline = now + TIME.between;
      else deal(t, now, freshDeck(ctx));
      break;
    case "deal": giveTurn(t, t.dealer.spot, now); break;
    case "play": timeOut(t, now); break;
    case "side":
      if (t.side.step === "ask") answer(t, t.side.target, false, now);
      else { const { loser, spot } = t.side; pack(t, byId(t, loser), "sidepack"); giveTurn(t, spot, now); }
      break;
    case "show": showNext(t, now); break;
    case "pay": {
      const fresh = ready(t).length >= 2 ? freshDeck(ctx) : null; // before anything changes
      clear(t);
      if (fresh) deal(t, now, fresh);
      break;
    }
    default: throw new Error(`Unknown phase ${t.phase}`);
  }
  return true;
}

function timeOut(t, now) {
  const p = byId(t, t.turn.id), away = ++p.timeouts >= 2;
  pack(t, p);
  afterPack(t, now);
  if (away) p.sittingOut = true;
}

// ---- what one person may see

/** Fields are listed one by one, so nothing new in the table is ever sent by accident. */
export function viewFor(t, viewerId) {
  const me = seated(t, viewerId), here = (id) => (id && byId(t, id) ? id : null), seen = [], joker = jokerCard(t), v = t.live?.variation;
  const pair = t.side?.step === "compare" && me && [t.side.asker, t.side.target].includes(me.id);
  const players = t.players.map((p) => {
    const visible = !!p.places && (p.shown || (p === me && p.seen) || (pair && [t.side.asker, t.side.target].includes(p.id)));
    if (visible) seen.push(...p.places);
    const hand = visible ? handOf(t, p) : null;
    return {
      id: p.id, spot: p.spot, chips: p.chips, total: p.total,
      state: p.state ?? (p.sittingOut || !p.chips ? "out" : "waiting"),
      seen: p.seen, sittingOut: p.sittingOut, left: p.left, bought: p.bought,
      cards: visible ? cardsOf(t, p) : isLive(p) ? [null, null, null] : null,
      shown: p.shown,
      hand: hand && { name: hand.name, detail: hand.detail, kind: hand.kind, as: [...hand.as], wild: [...hand.wild] },
      last: p.last && { ...p.last },
    };
  });
  if (t.joker) seen.push(jokerPlace(t));
  const now = t.live ?? t.settings, changed = Object.keys(now).some((k) => now[k] !== t.settings[k]);
  const asked = t.side?.step === "ask";
  return {
    game: "teenpatti", hand: t.hand, phase: t.phase, actionSeq: t.actionSeq,
    settings: { ...now }, nextSettings: changed ? { ...t.settings } : null, limit: limitOf(now),
    dealer: here(t.dealer?.id), dealerSpot: t.dealer?.spot ?? null, dealt: t.dealt,
    joker, wildRank: v === "joker" && joker ? joker.slice(0, -1) : null,
    pot: inPlay(t) ? potOf(t) : 0, pots: inPlay(t) ? splitPots(t).pots.map((p) => ({ amount: p.amount, ids: [...p.ids] })) : [], stake: t.stake,
    turn: t.phase === "play" ? { id: t.turn.id, deadline: t.deadline } : asked ? { id: t.side.target, deadline: t.deadline } : null,
    side: t.side && { asker: here(t.side.asker), target: here(t.side.target), step: t.side.step, loser: pair ? t.side.loser : null },
    lastAct: t.lastAct && { ...t.lastAct }, payer: here(t.payer), reason: t.reason,
    players,
    can: me ? choices(t, me.id) : null,
    canLook: canLook(t, me), canShow: canShow(t, me),
    canRebuy: !!me && !(inPlay(t) && isLive(me)) && me.chips < t.settings.buyIn,
    results: t.results && t.results.map((r) => ({ pot: r.pot, amount: r.amount, winners: r.winners.map((w) => ({ ...w })), beat: r.beat && { ...r.beat }, tie: r.tie })),
    returned: t.returned.map((r) => ({ ...r })),
    proof: t.proof && { root: t.proof.root, seals: [...t.proof.seals], seen: seen.map((at) => ({ place: at, card: t.deck[at], salt: t.proof.salts[at] })) },
    deadline: t.deadline,
  };
}
export { isWild };
