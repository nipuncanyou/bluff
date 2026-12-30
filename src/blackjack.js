// Blackjack rules. Pure: state in, state out. The clock comes from outside, and so can the shoe (tests).
// One endless table: bet, deal, play, dealer, pay, bet. Play chips only.
// The dealer is the house, or one of the players with their own chips as the bank.
import { makeShoe, sealShoe } from "./fair.js";

export const STEP = 10; // smallest chip, and every bet is a multiple of it
export const SPOTS = 6;
export const HANDS = 3; // the most hands one person can start a round with; each can be split once
export const BUY = 1000; // the buy-in when none is named, pulled inside the table's limits
// bet..pay are in step with public/blackjack/scene.js. dealer: how long a player dealer gets for each
// step before the timer does it. away: the same for a turn with no time limit whose player is not here.
export const TIME = { bet: 15_000, ready: 1000, card: 360, land: 1700, turn: 25_000, hole: 2700, draw: 2100, think: 1700, stand: 900, peek: 700, bust: 2900, pay: 8000, side: 4200, sideLost: 2600, insure: 12_000, dealer: 6000, away: 20_000 };
export const DEFAULTS = Object.freeze({ decks: 4, minBuy: 500, maxBuy: 5000, minBet: 10, maxBet: 1000, rebuy: true, turnTime: 25, playerDealer: true, hands: HANDS, sideBets: true });

const PHASES = ["bet", "deal", "side", "insure", "play", "wait", "dealer", "pay"];
const MOVES = ["hit", "stand", "double", "split"];
const TOP = 100_000;
const BOOK = 300; // how many people who left the table are remembered
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isText = (v) => typeof v === "string";
const whole = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const tens = (n) => Math.floor(n / STEP) * STEP;
const fail = (error) => ({ ok: false, error });
const done = { ok: true };

// ---- cards ----
export const rankOf = (c) => /^(10|[2-9AJQK])/.exec(c)?.[1] ?? "";
const points = (c) => { const r = rankOf(c); return r === "A" ? 1 : Math.min(10, Number(r) || 10); };

/** Best total, and whether an ace is still counted as 11. */
export function score(cards) {
  const low = cards.reduce((n, c) => n + points(c), 0);
  const soft = low <= 11 && cards.some((c) => rankOf(c) === "A");
  return { total: soft ? low + 10 : low, soft };
}
const natural = (cards) => cards.length === 2 && score(cards).total === 21;
const isSplit = (p, h) => p.hands.some((x) => x !== h && x.box === h.box);
/** 21 on two cards after a split is just 21. */
const isBlackjack = (p, h) => !isSplit(p, h) && natural(h.cards);

// ---- side bets ----
// Both are decided by cards everybody can see once the deal is done: a player's first two, and the dealer's open card.
// The house always pays them, also when a player deals, so nobody's bank can be emptied by a 100 to 1 shot.
// What they pay follows the number of decks, so that the house keeps less than 4 percent at every table (test/blackjack-extras.test.js).
const PAIRS = { 2: [45, 12, 6], 4: [30, 12, 6], 6: [27, 12, 6], 8: [26, 12, 6] };
const THREES = { 2: [100, 40, 30, 11, 6], 4: [100, 40, 30, 11, 5], 6: [100, 50, 30, 10, 5], 8: [100, 40, 30, 10, 5] };
export const PAIR_NAMES = ["perfect", "coloured", "mixed"];
export const THREE_NAMES = ["suited", "straightflush", "trips", "straight", "flush"];
export const sidePays = (decks) => ({ pair: PAIRS[decks], three: THREES[decks] });
const suitOf = (c) => c.at(-2);
const red = (c) => "HD".includes(suitOf(c));
export function pairHit([a, b]) {
  if (rankOf(a) !== rankOf(b)) return null;
  return suitOf(a) === suitOf(b) ? "perfect" : red(a) === red(b) ? "coloured" : "mixed";
}
export function threeHit(cards) {
  const n = cards.map((c) => ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"].indexOf(rankOf(c)) + 1).sort((x, y) => x - y);
  const suited = cards.every((c) => suitOf(c) === suitOf(cards[0]));
  if (n[0] === n[2]) return suited ? "suited" : "trips";
  const run = (n[1] === n[0] + 1 && n[2] === n[1] + 1) || (n[0] === 1 && n[1] === 12 && n[2] === 13);
  return run ? (suited ? "straightflush" : "straight") : suited ? "flush" : null;
}

// ---- settings ----
function settingsError(s) {
  const amount = (v, low) => Number.isInteger(v) && v % STEP === 0 && v >= low && v <= TOP;
  if (![2, 4, 6, 8].includes(s.decks)) return "Pick 2, 4, 6 or 8 decks.";
  if (!amount(s.minBuy, 100)) return "The smallest buy-in must be between 100 and 100,000, in tens.";
  if (!amount(s.maxBuy, 100)) return "The biggest buy-in must be between 100 and 100,000, in tens.";
  if (s.minBuy > s.maxBuy) return "The smallest buy-in cannot be more than the biggest.";
  if (!amount(s.minBet, 10)) return "The smallest bet must be 10 or more, in tens.";
  if (!amount(s.maxBet, 10)) return "The biggest bet must be 10 or more, in tens.";
  if (s.minBet > s.maxBet) return "The smallest bet cannot be more than the biggest.";
  if (s.maxBet > s.maxBuy) return "The biggest bet cannot be more than the biggest buy-in.";
  if (typeof s.rebuy !== "boolean") return "Buying more chips is either on or off.";
  if (![15, 25, 40, 0].includes(s.turnTime)) return "Turn time can be 15, 25 or 40 seconds, or no limit.";
  if (typeof s.playerDealer !== "boolean") return "A player as dealer is either allowed or not.";
  if (![1, 2, 3].includes(s.hands)) return "Players can play 1, 2 or 3 hands.";
  if (typeof s.sideBets !== "boolean") return "Side bets are either on or off.";
  return null;
}
const pick = (base, from) => {
  const s = { ...base };
  for (const k of Object.keys(DEFAULTS)) if (Object.hasOwn(from, k)) s[k] = from[k];
  return s;
};

/** A host's change. Refused whole, with a plain sentence, if anything in it is wrong. */
export function patchSettings(current, patch) {
  if (!isObject(patch)) return fail("Those settings are not valid.");
  const settings = pick(current, patch);
  const error = settingsError(settings);
  if (error) return fail(error);
  return { ok: true, settings, same: Object.keys(DEFAULTS).every((k) => settings[k] === current[k]) };
}
/** Settings from anywhere (a saved table, the page that made the table): good ones are kept, anything else is the default. */
export function cleanSettings(raw) {
  const s = pick(DEFAULTS, isObject(raw) ? raw : {});
  return settingsError(s) ? { ...DEFAULTS } : s;
}
/** The buy-in somebody asked for, or the usual one. */
export function buyIn(s, raw) {
  if (raw === undefined || raw === null) return { ok: true, amount: Math.min(s.maxBuy, Math.max(s.minBuy, BUY)) };
  if (!Number.isInteger(raw) || raw % STEP || raw < s.minBuy || raw > s.maxBuy) return fail(`Buy in with ${s.minBuy} to ${s.maxBuy} chips, in tens.`);
  return { ok: true, amount: raw };
}

// ---- the shoe ----
/**
 * The most cards one round can ever use: every hand that is bet on splits, and every hand, the dealer's too,
 * is the longest the lowest cards of the whole shoe allow. A count only, so it shows nothing.
 */
export function worstCase(decks, bettors) {
  let budget = bettors * 40 + 16; // every card but the last: at most 20 a hand, 16 for the dealer
  let n = bettors * 2 + 1; // the last card of each hand
  for (let v = 1; v <= 10 && budget >= v; v++) {
    const take = Math.min(decks * (v === 10 ? 16 : 4), Math.floor(budget / v));
    n += take;
    budget -= take * v;
  }
  return n;
}
const left = (g) => g.shoe.cards.length - g.shoe.used;
const draw = (g) => g.shoe.cards[g.shoe.used++];
/** Cards that must be left for a hand to start: the worst case, and never less than a quarter of the shoe. */
const reserve = (shoe, bettors) => Math.max(worstCase(shoe.decks, bettors), Math.ceil(shoe.cards.length / 4));
/** How many hands the cards left can serve whatever happens. */
function room(g) {
  let n = 0;
  while (n < SPOTS * HANDS && worstCase(g.shoe.decks, n + 1) <= left(g)) n++;
  return n;
}

/** Seals a new shoe and makes the old one public: its salt and every card, in order. */
function openShoe(g, make = makeShoe) {
  const old = g.shoe;
  if (old) g.last = { shoeNo: old.no, seal: old.seal, salt: old.salt, cards: old.cards, used: old.used };
  const cards = [...make(g.settings.decks)];
  g.shoe = { no: (old?.no ?? 0) + 1, decks: g.settings.decks, cards, used: 0, ...sealShoe(cards) };
}

/** A new shoe when this one is too low for the people at the table, or has the wrong number of decks. Only before any bet. */
function fit(g, make) {
  if (g.phase !== "bet" || g.players.some((p) => p.bet)) return;
  // As many hands as people played last time, and room for one person to play more.
  const bettors = Math.max(1, g.players.filter((p) => p.id !== g.dealerId).reduce((n, p) => n + Math.min(p.boxes, g.settings.hands), 0)) + g.settings.hands - 1;
  if (g.shoe.decks === g.settings.decks && (!g.shoe.used || left(g) >= reserve(g.shoe, bettors))) return;
  openShoe(g, make);
  g.shuffled = true;
}

export function createTable({ settings, make } = {}) {
  const g = {
    v: 3, phase: "bet", round: 0, settings: cleanSettings(settings), next: null, shoe: null, last: null,
    shuffled: false, voided: false, dealer: [], dealerId: null, share: null, house: 0, players: [], book: {}, turn: null, deadline: null, ready: null, nudge: null,
  };
  openShoe(g, make);
  return g;
}

// ---- people ----
const find = (g, id) => g.players.find((p) => p.id === id);
/** Somebody still at the table. Whoever left in the middle of a hand stays in the list, marked gone, until it is paid. */
const seat = (g, id) => { const p = find(g, id); return p && !p.gone ? p : null; };
const inRound = (g) => g.players.filter((p) => p.hands.length);
const bank = (g) => (g.dealerId ? find(g, g.dealerId) ?? null : null);
const playing = (g) => !["bet", "pay"].includes(g.phase);

/**
 * Somebody sits down with chips. The table remembers by id what each person bought and took away,
 * so standing up and sitting down again hides nothing: up or down is chips + out - bought.
 */
export function addPlayer(g, id, spot, chips = buyIn(g.settings, null).amount, { make } = {}) {
  const was = g.book[id] ?? { bought: 0, out: 0 };
  delete g.book[id];
  // Where buying more is off, whoever comes back sits down with exactly the chips they left with.
  const back = !g.settings.rebuy && Number.isInteger(was.left);
  if (back) chips = was.left;
  g.players.push({ id, spot, chips, bought: was.bought + (back ? 0 : chips), out: was.out - (back ? chips : 0), bet: 0, last: 0, boxes: 1, pair: 0, three: 0, said: null, extras: [], hands: [] });
  g.players.sort((a, b) => a.spot - b.spot); // the dealer goes round in this order
  trim(g);
  fit(g, make);
}
/** Somebody walks away with their chips. */
function goes(g, p) {
  g.players = g.players.filter((x) => x !== p);
  g.book[p.id] = { bought: p.bought, out: p.out + p.chips, left: p.chips };
  const ids = Object.keys(g.book);
  if (ids.length > BOOK) delete g.book[ids[0]];
}
export const freeSpot = (g, order) => order.find((s) => !g.players.some((p) => p.spot === s));

// ---- a player bank ----
// What a player bank can cover is cut into equal shares, one for each player, so a fast
// connection gets no more of it than a slow one. Nobody's bet can use up somebody else's share.
/** The most a hand can still cost the bank. */
const owed = (p) => p.hands.reduce((n, h) => n + (h.result ? 0 : isBlackjack(p, h) ? h.bet * 1.5 : h.bet), 0);
/** Chips of a player bank that nothing on the table can claim. */
function spare(g) {
  const b = bank(g);
  if (!b) return Infinity;
  let n = b.chips;
  for (const p of g.players) if (p !== b) n -= playing(g) ? owed(p) : g.phase === "bet" ? p.bet * p.boxes * 1.5 : 0;
  return n;
}
/** The most all the hands of one person can be bet: what a bank of these chips covers for each of the other people at the table, at 3 to 2. */
function betShare(g, dealerId = g.dealerId) {
  const b = dealerId ? find(g, dealerId) : null;
  if (!b) return Infinity;
  return tens(b.chips / 1.5 / Math.max(1, g.players.filter((p) => p !== b && !p.gone).length));
}
/** Bets come down to the share when it shrinks (somebody sat down). Chips are only taken at the deal, so nothing is lost. */
function trim(g) {
  if (g.phase !== "bet") return;
  const share = betShare(g);
  for (const p of g.players) if (p.bet * p.boxes > share) {
    const each = tens(share / p.boxes);
    p.bet = each >= g.settings.minBet ? each : 0;
    p.pair = Math.min(p.pair, p.bet); p.three = Math.min(p.three, p.bet);
  }
}
/** Everything a bet costs: every hand, with its side bets. */
const cost = (p) => (p.bet ? (p.bet + p.pair + p.three) * p.boxes : 0);
/** Chips of this person on the table that are not settled yet. */
const staked = (p) => p.hands.reduce((n, h) => n + (h.result ? 0 : h.bet), 0) + p.extras.reduce((n, x) => n + (x.done ? 0 : x.pair + x.three) + (x.insDone ? 0 : x.ins), 0);
/** How many hands this person can play this round: what the cards left can serve, with one kept for everybody who has not bet. */
function mostHands(g, p) {
  const others = (idle) => g.players.reduce((n, x) => n + (x === p || x.id === g.dealerId ? 0 : x.bet ? x.boxes : idle), 0), n = room(g);
  return Math.min(g.settings.hands, Math.max(n - others(1), n - others(0) >= 1 ? 1 : 0));
}
/** The most this person may have as their bet on one hand right now. */
export function mostBet(g, id) {
  const p = seat(g, id);
  if (!p || g.phase !== "bet" || p.id === g.dealerId) return 0;
  if (!mostHands(g, p)) return 0;
  const most = Math.min(g.settings.maxBet, tens(p.chips), betShare(g));
  return most >= g.settings.minBet ? most : 0;
}
/** Each viewer's own figure: the biggest bet the bank covers for them, and in a hand what is left of their share for a double or a split. */
function coverLeft(g, id) {
  if (!bank(g)) return null;
  if (!playing(g)) return betShare(g);
  const p = find(g, id);
  return Math.max(0, g.share - (p && p.hands.length ? owed(p) : 0));
}
const mayTake = (g, p) => { const share = betShare(g, p.id); return g.players.every((x) => x === p || x.bet * x.boxes <= share); };
function mayDeal(g, id) {
  const p = seat(g, id);
  return !!p && g.phase === "bet" && g.settings.playerDealer && !g.dealerId && p.chips >= g.settings.minBet * 3 && mayTake(g, p);
}

/** A seated player takes the dealer's place, or gives it back to the house. Between hands only. */
export function setDealer(g, id, on) {
  const p = seat(g, id);
  if (!p) return fail("Sit down first.");
  if (typeof on !== "boolean") return fail("That message is not valid.");
  if (g.phase !== "bet") return fail("The dealer can change between hands.");
  if (!on) {
    if (g.dealerId !== id) return fail("You are not the dealer.");
    g.dealerId = null;
    return done;
  }
  if (!g.settings.playerDealer) return fail("This table does not let players deal.");
  if (g.dealerId) return fail(g.dealerId === id ? "You are the dealer already." : "Somebody is the dealer already.");
  if (p.chips < g.settings.minBet * 3) return fail(`You need ${g.settings.minBet * 3} chips to be the dealer.`);
  if (!mayTake(g, p)) return fail("Your chips cannot cover the bets on the table. Try again before the bets.");
  p.bet = 0;
  g.dealerId = id;
  return done;
}

/** The player dealer moves their part along. It changes when, never what. */
export function pressDeal(g, id, { now }) {
  if (!seat(g, id) || g.dealerId !== id) return fail("Only the dealer can do that.");
  if (!g.nudge) return fail("There is nothing to deal right now.");
  g.nudge = null;
  g.deadline = Math.min(g.deadline, Math.max(now, g.ready));
  return done;
}

// ---- betting ----
/**
 * Keeps the clocks right for who is here. here: ids of everybody the table should wait for.
 * Call it after every change, before anything is sent.
 */
export function planBets(g, { now, here }) {
  const d = bank(g);
  const dealerHere = !!d && !d.gone && here.has(d.id);
  if (g.phase === "bet") {
    if (!g.players.some((p) => p.bet)) { g.deadline = g.ready = g.nudge = null; return; }
    g.deadline ??= now + TIME.bet;
    g.ready ??= now + TIME.ready;
    const waiting = g.players.some((p) => here.has(p.id) && !p.bet && mostBet(g, p.id) >= g.settings.minBet);
    if (!waiting) g.deadline = Math.min(g.deadline, now + (dealerHere ? TIME.dealer : TIME.ready));
    g.nudge = dealerHere && g.deadline > Math.max(now, g.ready) ? "start" : null;
    return;
  }
  // Insurance waits for everybody who is here and can take it, and no longer.
  if (g.phase === "insure") {
    if (!g.players.some((p) => here.has(p.id) && !p.gone && insurance(g, p))) g.deadline = Math.min(g.deadline, now + TIME.peek);
    return;
  }
  // A player dealer who is not here sets no pace: the cards come when they are ready.
  if (g.nudge && !dealerHere) { g.nudge = null; g.deadline = Math.min(g.deadline, Math.max(now, g.ready)); }
  // No turn limit: wait for somebody who is here, but not for an empty chair.
  if (g.phase === "play" && !g.settings.turnTime) g.deadline = here.has(g.turn.id) ? null : g.deadline ?? now + TIME.away;
}

/** The same bet on 1 to 3 hands, and if wanted the same side bets beside each. */
export function placeBet(g, id, amount, { hands = 1, pair = 0, three = 0 } = {}) {
  const p = seat(g, id);
  if (!p) return fail("Sit down first.");
  if (g.phase !== "bet") return fail("Wait for the next hand.");
  if (p.id === g.dealerId) return fail("The dealer does not bet.");
  if (!Number.isInteger(amount) || amount < 0 || amount % STEP) return fail("That bet is not valid.");
  const s = g.settings;
  if (![hands, pair, three].every(Number.isInteger) || hands < 1 || pair < 0 || three < 0 || pair % STEP || three % STEP) return fail("That bet is not valid.");
  if (amount) {
    if (hands > s.hands) return fail(s.hands === 1 ? "This table plays one hand each." : `You can play up to ${s.hands} hands.`);
    if ((pair || three) && !s.sideBets) return fail("This table has no side bets.");
    if (pair > amount || three > amount) return fail("A side bet cannot be bigger than the bet on the hand.");
    if ((amount + pair + three) * hands > p.chips) return fail("You do not have that many chips.");
    if (amount < s.minBet) return fail(`The smallest bet is ${s.minBet}.`);
    if (amount > s.maxBet) return fail(`The most you can bet is ${s.maxBet}.`);
    const free = mostHands(g, p);
    if (!free) return fail("The shoe is nearly done. You are in from the next hand.");
    if (hands > free) return fail(`This shoe has cards for ${free} of your hands right now.`);
    const most = tens(betShare(g) / hands);
    if (amount > most) return fail(most >= s.minBet ? `The dealer's chips cover a bet of ${most} for each player${hands > 1 ? ", on each hand" : ""}.` : "The dealer's chips cannot cover a bet right now.");
  }
  p.bet = amount;
  if (amount) Object.assign(p, { boxes: hands, pair, three });
  return done;
}

/** More chips for somebody who cannot make the smallest bet. Between hands, if the table allows it. */
export function rebuy(g, id, amount) {
  const p = seat(g, id);
  if (!p) return fail("Sit down first.");
  const s = g.settings;
  if (!s.rebuy) return fail("This table does not let you buy more chips.");
  if (g.phase !== "bet") return fail("You can buy chips between hands.");
  if (p.chips >= s.minBet) return fail("You still have chips.");
  if (!Number.isInteger(amount) || amount % STEP || amount < s.minBuy || amount > s.maxBuy) return fail(`Buy ${s.minBuy} to ${s.maxBuy} chips, in tens.`);
  p.chips += amount;
  p.bought += amount;
  return done;
}

// ---- settings in play ----
/** The house takes over from a bank that is too small, or when players may not deal. */
function tidy(g, make) {
  const b = bank(g);
  if (g.dealerId && (!b || b.gone || !g.settings.playerDealer || b.chips < g.settings.minBet * 3)) g.dealerId = null;
  trim(g);
  fit(g, make);
}
function useSettings(g, s, make) {
  const decks = s.decks !== g.settings.decks;
  g.settings = s;
  g.next = null;
  // A new deck count means a new seal, and a seal comes before the bets.
  for (const p of g.players) if (p.bet && (decks || p.bet < s.minBet || p.bet > s.maxBet || p.boxes > s.hands || (!s.sideBets && p.pair + p.three))) p.bet = 0;
  for (const p of g.players) { p.boxes = Math.min(p.boxes, s.hands); if (!s.sideBets) p.pair = p.three = 0; }
  tidy(g, make);
}
/** The host changes the table. In force now if nobody is playing a hand, else from the next betting time. */
export function setSettings(g, patch, { make } = {}) {
  const out = patchSettings(g.next ?? g.settings, patch);
  if (!out.ok || out.same) return out;
  if (g.phase === "bet") useSettings(g, out.settings, make);
  else g.next = out.settings;
  return { ok: true, later: g.phase !== "bet" };
}

// ---- a round ----
const turnEnd = (g, now) => (g.settings.turnTime ? now + g.settings.turnTime * 1000 : null);

/** The dealer's next step. The house does it when the cards have landed. A player dealer may do it from then, and the timer does it a little later. */
function stage(g, at, kind) {
  const d = bank(g);
  g.ready = at;
  g.nudge = d && !d.gone ? kind : null;
  g.deadline = at + (g.nudge ? TIME.dealer : 0);
}

function deal(g, { now, make }) {
  const b = bank(g);
  if (b) b.bet = 0;
  trim(g); // every bet was checked when it was placed: this is the same sum once more, where it counts
  const list = g.players.filter((p) => p.bet && p !== b);
  const boxes = list.reduce((n, p) => n + p.boxes, 0);
  if (!list.length || left(g) < worstCase(g.shoe.decks, boxes)) {
    const short = list.length > 0;
    for (const p of g.players) p.bet = 0;
    g.deadline = g.ready = g.nudge = null;
    if (short) { openShoe(g, make); g.shuffled = true; } // bets are off, so the new seal still comes first
    return;
  }
  g.round++;
  for (const p of list) {
    p.chips -= cost(p);
    p.last = p.bet;
    p.said = null;
    p.hands = Array.from({ length: p.boxes }, (_, box) => ({ box, cards: [], bet: p.bet, over: false, result: null, paid: 0 }));
    p.extras = p.hands.map(() => ({ pair: p.pair, three: p.three, ins: 0, pairHit: null, threeHit: null, pairPaid: 0, threePaid: 0, insPaid: 0, done: !(p.pair + p.three), insDone: true }));
  }
  g.share = b ? Math.floor(b.chips / list.length) : null; // each hand's part of the bank, for doubles and splits
  g.dealer = [];
  for (let i = 0; i < 2; i++) {
    for (const p of list) for (const h of p.hands) h.cards.push(draw(g));
    g.dealer.push(draw(g));
  }
  g.phase = "deal";
  g.shuffled = false;
  g.ready = g.nudge = null;
  g.pace = Math.round(Math.max(200, Math.min(TIME.card, 6000 / (boxes * 2 + 2)))); // a full table is dealt a little quicker
  g.deadline = now + (boxes + 1) * 2 * g.pace + TIME.land;
}

/** Side bets are settled as soon as the cards they are about lie open, before anybody plays. */
function settleSides(g) {
  const pays = sidePays(g.shoe.decks);
  let any = false, hit = false;
  for (const p of inRound(g)) p.extras.forEach((x, i) => {
    if (x.done) return;
    any = x.done = true;
    const cards = p.hands[i].cards; // nobody has split yet
    if (x.pair) { x.pairHit = pairHit(cards); if (x.pairHit) x.pairPaid = x.pair * (1 + pays.pair[PAIR_NAMES.indexOf(x.pairHit)]); }
    if (x.three) { x.threeHit = threeHit([...cards, g.dealer[0]]); if (x.threeHit) x.threePaid = x.three * (1 + pays.three[THREE_NAMES.indexOf(x.threeHit)]); }
    const paid = x.pairPaid + x.threePaid;
    hit ||= paid > 0;
    p.chips += paid;
    g.house += x.pair + x.three - paid;
  });
  return any ? (hit ? "hit" : "lost") : null;
}

/** What insurance costs this person: half the bet on every hand. 0 when it is not theirs to take. */
function insurance(g, p) {
  if (g.phase !== "insure" || !p.hands.length || p.said !== null) return 0;
  const n = p.hands.reduce((sum, h) => sum + h.bet / 2, 0);
  return n <= p.chips ? n : 0;
}
/** Yes or no to insurance, for all of your hands at once. */
export function insure(g, id, yes) {
  const p = seat(g, id);
  if (typeof yes !== "boolean") return fail("That message is not valid.");
  if (g.phase !== "insure" || !p || !p.hands.length) return fail("There is no insurance to take right now.");
  if (p.said !== null) return fail("You have answered already.");
  if (yes) {
    const n = insurance(g, p);
    if (!n) return fail("You do not have the chips for insurance.");
    p.chips -= n;
    p.hands.forEach((h, i) => { p.extras[i].ins = h.bet / 2; p.extras[i].insDone = false; });
  }
  p.said = yes;
  return done;
}
/** Insurance pays 2 to 1. The bank that takes the bets pays it, and a lost bet always covers it. */
function settleInsurance(g, won) {
  const b = bank(g);
  for (const p of inRound(g)) for (const x of p.extras) {
    if (x.insDone) continue;
    x.insDone = true;
    x.insPaid = won ? x.ins * 3 : 0;
    p.chips += x.insPaid;
    if (b) b.chips += x.ins - x.insPaid; else g.house += x.ins - x.insPaid;
  }
}

/** The deal is done and the side bets are settled: insurance if the dealer shows an ace, else straight to the peek. */
function offer(g, now) {
  if (rankOf(g.dealer[0]) !== "A") return peek(g, now);
  g.phase = "insure";
  g.deadline = now + TIME.insure;
}
/** The dealer looks at the hole card first, so nobody doubles into a blackjack. */
function peek(g, now) {
  const bj = natural(g.dealer);
  if (!bj) settleInsurance(g, false);
  for (const p of inRound(g)) for (const h of p.hands) if (bj || natural(h.cards)) h.over = true;
  next(g, now, TIME.peek);
}

/** Why a move is refused, or null. */
function refusal(g, p, h, move) {
  if (move === "hit" || move === "stand") return null;
  const word = move === "split" ? "split" : "double";
  if (h.cards.length !== 2) return `You cannot ${word} that hand.`;
  if (move === "split" && (isSplit(p, h) || points(h.cards[0]) !== points(h.cards[1]))) return "You cannot split that hand.";
  if (p.chips < h.bet) return `You do not have the chips to ${word}.`;
  if (bank(g) && owed(p) + h.bet > g.share) return "The dealer's chips cannot cover that.";
  return null;
}

export function choices(g, id) {
  const p = find(g, id);
  if (g.phase !== "play" || !p || g.turn?.id !== id) return { hit: false, stand: false, double: false, split: false };
  const h = p.hands[g.turn.h];
  return { hit: true, stand: true, double: !refusal(g, p, h, "double"), split: !refusal(g, p, h, "split") };
}

/** Makes the move. False when the shoe had no card for it and the round was called off. */
function apply(g, p, i, move, now) {
  const h = p.hands[i];
  if (left(g) < (move === "stand" ? 0 : move === "split" ? 2 : 1)) { callOff(g, now); return false; }
  if (move === "stand") h.over = true;
  if (move === "hit") h.cards.push(draw(g));
  if (move === "double") { p.chips -= h.bet; h.bet *= 2; h.cards.push(draw(g)); h.over = true; }
  if (move === "split") {
    p.chips -= h.bet;
    const aces = rankOf(h.cards[0]) === "A";
    p.hands.splice(i, 1, ...h.cards.map((c) => ({ box: h.box, cards: [c, draw(g)], bet: h.bet, over: aces, result: null, paid: 0 })));
  }
  for (const x of p.hands) if (score(x.cards).total >= 21) x.over = true;
  return true;
}

/** Hands the turn to the next open hand, or to the dealer. */
function next(g, now, wait = TIME.think) {
  for (let i = 0; i < 500; i++) {
    const p = g.players.find((x) => x.hands.some((h) => !h.over));
    if (!p) break;
    g.turn = { id: p.id, h: p.hands.findIndex((h) => !h.over) };
    g.phase = "play";
    g.nudge = null;
    if (!p.gone) { g.deadline = turnEnd(g, now); return; }
    // Somebody who left: their hand is played by the book, from what everybody can see.
    if (!apply(g, p, g.turn.h, botMove(viewFor(g, p.id), p.id), now)) return;
  }
  g.turn = null;
  g.phase = "wait"; // the last card is still landing
  stage(g, now + wait, "turn");
}

const mustDraw = (g) => score(g.dealer).total < 17 && inRound(g).some((p) => p.hands.some((h) => score(h.cards).total <= 21 && !isBlackjack(p, h)));
function dealerNext(g, now, wait) {
  if (mustDraw(g)) return stage(g, now + wait, "draw");
  g.ready = g.deadline = now + wait;
  g.nudge = null;
}

function settle(g, now) {
  const house = score(g.dealer).total;
  const houseBj = natural(g.dealer);
  const b = bank(g);
  settleInsurance(g, houseBj);
  for (const p of inRound(g)) for (const h of p.hands) {
    const mine = score(h.cards).total;
    const bj = isBlackjack(p, h);
    h.result = mine > 21 ? "bust" : bj && !houseBj ? "blackjack" : houseBj && !bj ? "lose" : house > 21 || mine > house ? "win" : mine === house ? "push" : "lose";
    h.paid = { bust: 0, lose: 0, push: h.bet, win: h.bet * 2, blackjack: h.bet * 2.5 }[h.result];
    p.chips += h.paid;
    if (b) b.chips += h.bet - h.paid; // the bank takes the bet and pays the win: nothing is made, nothing is lost
    else g.house += h.bet - h.paid; // what the house has won at this table, for the books
  }
  g.turn = null;
  g.nudge = null;
  g.phase = "pay";
  g.deadline = now + TIME.pay;
}

/** The round cannot go on (no card left): every bet goes back as it was, to everybody. */
function callOff(g, now) {
  for (const p of inRound(g)) for (const x of p.extras) {
    if (!x.done) { x.done = true; x.pairPaid = x.pair; x.threePaid = x.three; p.chips += x.pair + x.three; }
    if (!x.insDone) { x.insDone = true; x.insPaid = x.ins; p.chips += x.ins; }
  }
  for (const p of inRound(g)) for (const h of p.hands) {
    if (h.result) continue;
    h.over = true;
    h.result = "push";
    h.paid = h.bet;
    p.chips += h.bet;
  }
  g.voided = true;
  g.turn = null;
  g.nudge = null;
  g.phase = "pay";
  g.deadline = now + TIME.pay;
}

function reset(g, { make } = {}) {
  for (const p of g.players.filter((x) => x.gone)) goes(g, p);
  for (const p of g.players) { p.bet = 0; p.hands = []; p.extras = []; p.said = null; }
  g.dealer = [];
  g.turn = null;
  g.phase = "bet";
  g.deadline = g.ready = g.nudge = null;
  g.voided = false;
  g.shuffled = false;
  g.share = null;
  if (g.next) useSettings(g, g.next, make);
  else tidy(g, make);
}

export const nextDeadline = (g) => g.deadline;

export function tick(g, ctx) {
  const { now } = ctx;
  if (g.deadline === null || now < g.deadline) return;
  g.nudge = null;
  switch (g.phase) {
    case "bet": return deal(g, ctx);
    case "deal": {
      const sides = settleSides(g);
      if (!sides) return offer(g, now);
      g.phase = "side";
      g.deadline = now + (sides === "hit" ? TIME.side : TIME.sideLost);
      return;
    }
    case "side": return offer(g, now);
    case "insure": return peek(g, now); // no answer is a no
    case "play": {
      const p = find(g, g.turn.id);
      p.hands[g.turn.h].over = true; // out of time is a stand
      return next(g, now, TIME.stand);
    }
    case "wait": g.phase = "dealer"; return dealerNext(g, now, TIME.hole);
    case "dealer":
      if (!mustDraw(g)) return settle(g, now);
      if (!left(g)) return callOff(g, now);
      g.dealer.push(draw(g));
      return dealerNext(g, now, TIME.draw);
    case "pay": return reset(g, ctx);
  }
}

export function act(g, id, move, { now }) {
  if (!MOVES.includes(move)) return fail("That move is not valid.");
  const p = seat(g, id);
  if (g.phase !== "play" || !p || g.turn.id !== id) return fail("It is not your turn.");
  const h = p.hands[g.turn.h];
  const error = refusal(g, p, h, move);
  if (error) return fail(error);
  if (!apply(g, p, g.turn.h, move, now)) return done;
  if (p.hands[g.turn.h].over) next(g, now, move === "stand" ? TIME.stand : score(h.cards).total > 21 ? TIME.bust : TIME.think); // a hand that went over is seen, and taken away, first
  else g.deadline = turnEnd(g, now);
  return done;
}

/** Nobody is left to watch: the round is played to its end at once. */
function runOut(g, ctx) {
  for (let i = 0; i < 200 && g.phase !== "bet" && g.deadline !== null; i++) tick(g, { ...ctx, now: g.deadline });
  if (g.phase === "bet") return;
  callOff(g, ctx.now);
  reset(g, ctx);
}

/**
 * Somebody leaves. Between hands they are simply gone. In a hand, their cards stay and are played by the book,
 * and a player dealer's chips stay as the bank until everybody is paid. Leaving wins nothing and costs nobody anything.
 */
export function removePlayer(g, id, ctx) {
  const p = seat(g, id);
  if (!p) return;
  if (playing(g) && (p.hands.length || g.dealerId === id)) {
    p.gone = true;
    if (g.nudge && g.dealerId === id) { g.nudge = null; g.deadline = Math.min(g.deadline, Math.max(ctx.now, g.ready)); }
    if (g.phase === "play" && g.turn.id === id) next(g, ctx.now, 250);
  } else {
    goes(g, p);
    if (g.dealerId === id) g.dealerId = null;
  }
  if (g.phase !== "bet" && !g.players.some((x) => !x.gone && (x.hands.length || x.id === g.dealerId))) runOut(g, ctx);
}

// ---- what is sent ----
/** What one person may see: never the shoe or its salt, and the hole card only once it is turned. */
export function viewFor(g, id) {
  const hidden = ["deal", "side", "insure", "play", "wait"].includes(g.phase);
  const me = seat(g, id);
  const s = g.shoe;
  return {
    phase: g.phase, round: g.round, turn: g.turn, deadline: g.deadline, shuffled: g.shuffled, voided: g.voided,
    dealer: hidden ? g.dealer.map((c, i) => (i ? null : c)) : g.dealer,
    dealerId: g.dealerId,
    players: g.players.map((p) => ({
      id: p.id, spot: p.spot, chips: p.chips, bought: p.bought, out: p.out, bet: p.bet, last: p.last, boxes: p.boxes, pair: p.pair, three: p.three, staked: g.phase === "bet" ? cost(p) : staked(p), said: p.said, gone: !!p.gone, ...(p.name ? { name: p.name } : {}),
      extras: p.extras.map((x) => ({ pair: x.pair, three: x.three, ins: x.ins, pairHit: x.pairHit, threeHit: x.threeHit, pairPaid: x.pairPaid, threePaid: x.threePaid, insPaid: x.insPaid, done: x.done, insDone: x.insDone })),
      hands: p.hands.map((h) => ({ box: h.box, split: isSplit(p, h), cards: h.cards, bet: h.bet, over: h.over, result: h.result, paid: h.paid })),
    })),
    settings: g.next ?? g.settings,
    decks: s.decks,
    pays: sidePays(s.decks),
    pace: g.pace ?? TIME.card,
    shoe: { left: left(g), total: s.cards.length },
    coverLeft: coverLeft(g, id),
    can: {
      ...choices(g, me ? id : null),
      deal: me && g.dealerId === id ? g.nudge : null,
      dealer: mayDeal(g, id),
      rebuy: !!me && g.phase === "bet" && g.settings.rebuy && me.chips < g.settings.minBet,
      bet: mostBet(g, id),
      hands: me && g.phase === "bet" && g.dealerId !== id ? mostHands(g, me) : 0,
      insure: me ? insurance(g, me) : 0,
    },
    fair: { seal: s.seal, shoeNo: s.no, last: g.last },
  };
}

// ---- saved tables ----
function sound(g) {
  if (!isObject(g) || g.v !== 3 || !PHASES.includes(g.phase)) return false;
  if (!isObject(g.settings) || settingsError(g.settings) || (g.next !== null && (!isObject(g.next) || settingsError(g.next)))) return false;
  const s = g.shoe;
  if (!isObject(s) || !Array.isArray(s.cards) || !s.cards.every((c) => isText(c) && rankOf(c)) || new Set(s.cards).size !== s.cards.length) return false;
  if (!Number.isInteger(s.used) || s.used < 0 || s.used > s.cards.length || !Number.isInteger(s.no) || !isText(s.seal) || !isText(s.salt) || ![2, 4, 6, 8].includes(s.decks)) return false;
  if (g.last !== null && !(isObject(g.last) && Array.isArray(g.last.cards) && isText(g.last.seal) && isText(g.last.salt))) return false;
  if (!Array.isArray(g.dealer) || !Array.isArray(g.players) || g.players.length > SPOTS * 2) return false;
  if (![g.deadline, g.ready, g.share].every((t) => t === null || Number.isFinite(t)) || !Number.isInteger(g.round) || !Number.isFinite(g.house)) return false;
  if (!isObject(g.book) || !Object.values(g.book).every((b) => isObject(b) && Number.isFinite(b.bought) && Number.isFinite(b.out) && (b.left === undefined || (Number.isInteger(b.left) && b.left >= 0 && b.left <= b.out)))) return false;
  const count = (v) => Number.isInteger(v) && v >= 0;
  const table = [...g.dealer];
  for (const p of g.players) {
    if (!isObject(p) || !isText(p.id) || !Number.isInteger(p.spot) || p.spot < 0 || p.spot >= SPOTS || !Array.isArray(p.hands)) return false;
    if (![p.chips, p.bought, p.out, p.bet, p.last, p.pair, p.three].every(count) || p.hands.length > HANDS * 2) return false;
    if (![1, 2, 3].includes(p.boxes) || ![null, true, false].includes(p.said) || !Array.isArray(p.extras) || (p.hands.length ? p.extras.length !== p.boxes : p.extras.length)) return false;
    for (const x of p.extras) if (!isObject(x) || ![x.pair, x.three, x.ins, x.pairPaid, x.threePaid, x.insPaid].every(count) || typeof x.done !== "boolean" || typeof x.insDone !== "boolean") return false;
    for (const h of p.hands) {
      if (!isObject(h) || !Number.isInteger(h.box) || !p.extras[h.box] || !Array.isArray(h.cards) || !h.cards.length || !count(h.bet) || !h.bet || typeof h.over !== "boolean" || !Number.isFinite(h.paid)) return false;
      table.push(...h.cards);
    }
  }
  if (new Set(g.players.map((p) => p.id)).size !== g.players.length || new Set(g.players.map((p) => p.spot)).size !== g.players.length) return false;
  if (g.dealerId !== null && !find(g, g.dealerId)) return false;
  if (g.nudge !== null && (!["start", "turn", "draw"].includes(g.nudge) || g.deadline === null || g.ready === null)) return false;
  if (g.phase === "bet") return !table.length && g.turn === null && !g.players.some((p) => p.gone);
  // Every card on the table is one this shoe has dealt, each once.
  if (g.dealer.length < 2 || new Set(table).size !== table.length) return false;
  const dealt = new Set(s.cards.slice(0, s.used));
  if (!table.every((c) => dealt.has(c))) return false;
  if (g.phase === "play") {
    const h = isObject(g.turn) ? find(g, g.turn.id)?.hands[g.turn.h] : null;
    if (!h || h.over) return false;
  } else if (g.turn !== null || g.deadline === null) return false;
  if (g.phase === "pay") return inRound(g).every((p) => p.hands.every((h) => isText(h.result)));
  if (bank(g) && !(g.share !== null && inRound(g).every((p) => owed(p) <= g.share) && spare(g) >= 0)) return false;
  return g.players.every((p) => p.hands.every((h) => h.result === null));
}

/**
 * A table from whatever was saved. A sound one is used as it is. From anything else (an older version,
 * a damaged file) the chips are kept, a hand that was not paid yet gives its bets back, and a new sealed shoe starts.
 */
export function restore(raw, { settings, make, force = false } = {}) {
  if (!force) { try { if (sound(raw)) return raw; } catch { /* not sound */ } }
  const g = createTable({ settings: isObject(raw) && isObject(raw.settings) ? raw.settings : settings, make });
  if (!isObject(raw)) return g;
  if (isObject(raw.shoe) && Array.isArray(raw.shoe.cards) && raw.shoe.cards.every(isText) && isText(raw.shoe.seal) && isText(raw.shoe.salt)) {
    // The shoe that was in play ends here, so it is made public like any other.
    g.shoe.no = whole(raw.shoe.no) + 1;
    g.last = { shoeNo: whole(raw.shoe.no), seal: raw.shoe.seal, salt: raw.shoe.salt, cards: raw.shoe.cards, used: Math.min(whole(raw.shoe.used), raw.shoe.cards.length) };
  }
  g.round = whole(raw.round);
  g.house = Number.isFinite(raw.house) ? raw.house : 0;
  const open = raw.phase !== "bet" && raw.phase !== "pay";
  for (const p of Array.isArray(raw.players) ? raw.players : []) {
    if (!isObject(p) || !isText(p.id) || p.gone || find(g, p.id)) continue;
    let chips = whole(p.chips);
    if (open && Array.isArray(p.hands)) for (const h of p.hands) if (isObject(h) && h.result == null) chips += whole(h.bet);
    if (open && Array.isArray(p.extras)) for (const x of p.extras) if (isObject(x)) chips += (x.done ? 0 : whole(x.pair) + whole(x.three)) + (x.insDone ? 0 : whole(x.ins));
    const spot = Number.isInteger(p.spot) && p.spot >= 0 && p.spot < SPOTS && !g.players.some((x) => x.spot === p.spot) ? p.spot : freeSpot(g, [0, 1, 2, 3, 4, 5]);
    if (spot === undefined) continue;
    const bought = Number.isFinite(p.bought) ? whole(p.bought) : BUY * (1 + whole(p.refills)); // the old version gave 1,000 at a time
    g.players.push({ id: p.id, spot, chips, bought, out: whole(p.out), bet: 0, last: whole(p.last), boxes: 1, pair: 0, three: 0, said: null, extras: [], hands: [] });
  }
  if (isObject(raw.book)) for (const [id, b] of Object.entries(raw.book).slice(-BOOK)) if (isObject(b) && !find(g, id)) g.book[id] = { bought: whole(b.bought), out: whole(b.out), ...(b.left === undefined ? {} : { left: Math.min(whole(b.left), whole(b.out)) }) };
  g.players.sort((a, b) => a.spot - b.spot);
  return g;
}

// ---- bots: they get a view, the same one a person at the table gets ----
/** Plain good play, without the finer points. */
export function botMove(view, id) {
  const p = view.players.find((x) => x.id === id);
  const h = p.hands[view.turn.h];
  const { total, soft } = score(h.cards);
  const up = points(view.dealer[0]) === 1 ? 11 : points(view.dealer[0]);
  const c = view.can;
  if (c.split) { const r = points(h.cards[0]); if (r === 1 || r === 8 || ([2, 3, 6, 7, 9].includes(r) && up <= 6)) return "split"; }
  if (c.double && !soft && (total === 11 || (total === 10 && up < 10) || (total === 9 && up >= 3 && up <= 6))) return "double";
  if (soft) return total <= 17 || (total === 18 && up >= 9) ? "hit" : "stand";
  if (total <= 11) return "hit";
  if (total >= 17) return "stand";
  return up <= 6 && !(total === 12 && up < 4) ? "stand" : "hit";
}
/** A bet inside the table's limits, or 0 when no bet is possible. */
export function botBet(view, rng) {
  const { minBet } = view.settings;
  if (view.can.bet < minBet) return 0;
  return Math.min(view.can.bet, minBet * [2, 5, 5, 10, 10, 15, 20][Math.floor(rng() * 7)]);
}
