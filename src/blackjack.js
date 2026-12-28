// Blackjack rules. Pure: state in, state out. The clock and the dice come from outside.
// One endless table: bet, deal, play, dealer, pay, bet. Play chips only.
export const START = 1000;
export const STEP = 10; // smallest chip, and every bet is a multiple of it
export const MAX_BET = 5000;
export const SPOTS = 6;
const DECKS = 6;
const RESHUFFLE = 110; // cards left when the shoe is shuffled again
export const TIME = { bet: 15_000, ready: 700, card: 230, land: 1000, turn: 25_000, hole: 1700, draw: 1050, think: 900, pay: 5200 };

const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
export const rankOf = (c) => c.slice(0, -2);
const points = (c) => { const r = rankOf(c); return r === "A" ? 1 : Math.min(10, Number(r) || 10); };

/** Best total, and whether an ace is still counted as 11. */
export function score(cards) {
  const low = cards.reduce((n, c) => n + points(c), 0);
  const soft = low <= 11 && cards.some((c) => rankOf(c) === "A");
  return { total: soft ? low + 10 : low, soft };
}
const natural = (cards) => cards.length === 2 && score(cards).total === 21;
/** 21 on two cards after a split is just 21. */
const isBlackjack = (p, h) => p.hands.length === 1 && natural(h.cards);

export function newShoe(rng) {
  const shoe = [];
  for (let d = 0; d < DECKS; d++) for (const s of "SHDC") for (const r of RANKS) shoe.push(r + s + d);
  for (let i = shoe.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shoe[i], shoe[j]] = [shoe[j], shoe[i]];
  }
  return shoe;
}

export const createTable = ({ rng }) => ({ phase: "bet", round: 0, shoe: newShoe(rng), shuffled: false, dealer: [], players: [], turn: null, deadline: null });

export function addPlayer(g, id, spot) {
  g.players.push({ id, spot, chips: START, refills: 0, bet: 0, last: 0, hands: [] });
  g.players.sort((a, b) => a.spot - b.spot); // the dealer goes round in this order
}

const find = (g, id) => g.players.find((p) => p.id === id);
const inRound = (g) => g.players.filter((p) => p.hands.length);
const fail = (error) => ({ ok: false, error });
const done = { ok: true };

/** here: ids of everybody the table should wait for. */
export function planBets(g, { now, here }) {
  if (g.phase !== "bet") return;
  if (!g.players.some((p) => p.bet)) { g.deadline = null; return; }
  g.deadline ??= now + TIME.bet;
  const waiting = g.players.some((p) => here.has(p.id) && !p.bet && p.chips >= STEP);
  if (!waiting) g.deadline = Math.min(g.deadline, now + TIME.ready);
}

export function placeBet(g, id, amount) {
  const p = find(g, id);
  if (!p) return fail("Sit down first.");
  if (g.phase !== "bet") return fail("Wait for the next hand.");
  if (!Number.isInteger(amount) || amount < 0 || amount % STEP) return fail("That bet is not valid.");
  if (amount > p.chips) return fail("You do not have that many chips.");
  if (amount > MAX_BET) return fail(`The most you can bet is ${MAX_BET}.`);
  p.bet = amount;
  return done;
}

export function refill(g, id) {
  const p = find(g, id);
  if (!p) return fail("Sit down first.");
  if (g.phase !== "bet" || p.bet || p.chips >= STEP) return fail("You still have chips.");
  p.chips += START;
  p.refills++;
  return done;
}

function deal(g, now) {
  g.round++;
  const list = g.players.filter((p) => p.bet);
  for (const p of list) {
    p.chips -= p.bet;
    p.last = p.bet;
    p.hands = [{ cards: [], bet: p.bet, over: false, result: null, paid: 0 }];
  }
  g.dealer = [];
  for (let i = 0; i < 2; i++) {
    for (const p of list) p.hands[0].cards.push(g.shoe.pop());
    g.dealer.push(g.shoe.pop());
  }
  g.phase = "deal";
  g.shuffled = false;
  g.deadline = now + (list.length + 1) * 2 * TIME.card + TIME.land;
}

/** Hands the turn to the next open hand, or to the dealer. */
function next(g, now, wait = TIME.think) {
  for (const p of g.players) {
    const h = p.hands.findIndex((x) => !x.over);
    if (h < 0) continue;
    g.turn = { id: p.id, h };
    g.phase = "play";
    g.deadline = now + TIME.turn;
    return;
  }
  g.turn = null;
  g.phase = "wait"; // the last card is still landing
  g.deadline = now + wait;
}

function settle(g, now) {
  const house = score(g.dealer).total;
  const houseBj = natural(g.dealer);
  for (const p of inRound(g)) for (const h of p.hands) {
    const mine = score(h.cards).total;
    const bj = isBlackjack(p, h);
    h.result = mine > 21 ? "bust" : bj && !houseBj ? "blackjack" : houseBj && !bj ? "lose" : house > 21 || mine > house ? "win" : mine === house ? "push" : "lose";
    h.paid = { bust: 0, lose: 0, push: h.bet, win: h.bet * 2, blackjack: h.bet * 2.5 }[h.result];
    p.chips += h.paid;
  }
  g.phase = "pay";
  g.deadline = now + TIME.pay;
}

export const nextDeadline = (g) => g.deadline;

export function tick(g, { now, rng }) {
  if (g.deadline === null || now < g.deadline) return;
  switch (g.phase) {
    case "bet": return deal(g, now);
    case "deal": {
      // The dealer looks at the hole card first, so nobody doubles into a blackjack.
      const bj = natural(g.dealer);
      for (const p of inRound(g)) if (bj || natural(p.hands[0].cards)) p.hands[0].over = true;
      return next(g, now, 300);
    }
    case "play": return void act(g, g.turn.id, "stand", { now });
    case "wait": g.phase = "dealer"; g.deadline = now + TIME.hole; return;
    case "dealer": {
      const open = inRound(g).some((p) => p.hands.some((h) => score(h.cards).total <= 21 && !isBlackjack(p, h)));
      if (open && score(g.dealer).total < 17) { g.dealer.push(g.shoe.pop()); g.deadline = now + TIME.draw; return; }
      return settle(g, now);
    }
    case "pay": return reset(g, rng);
  }
}

function reset(g, rng) {
  for (const p of g.players) { p.bet = 0; p.hands = []; }
  g.dealer = [];
  g.turn = null;
  g.phase = "bet";
  g.deadline = null;
  if (g.shoe.length < RESHUFFLE) { g.shoe = newShoe(rng); g.shuffled = true; }
}

export function choices(g, id) {
  if (g.phase !== "play" || g.turn?.id !== id) return { hit: false, stand: false, double: false, split: false };
  const p = find(g, id);
  const h = p.hands[g.turn.h];
  const two = h.cards.length === 2 && p.chips >= h.bet;
  return { hit: true, stand: true, double: two, split: two && p.hands.length === 1 && points(h.cards[0]) === points(h.cards[1]) };
}

export function act(g, id, move, { now }) {
  if (!["hit", "stand", "double", "split"].includes(move)) return fail("That move is not valid.");
  if (g.phase !== "play" || g.turn.id !== id) return fail("It is not your turn.");
  if (!choices(g, id)[move]) return fail(move === "split" ? "You cannot split that hand." : "You cannot double that hand.");
  const p = find(g, id);
  const h = p.hands[g.turn.h];
  if (move === "stand") h.over = true;
  if (move === "hit") h.cards.push(g.shoe.pop());
  if (move === "double") { p.chips -= h.bet; h.bet *= 2; h.cards.push(g.shoe.pop()); h.over = true; }
  if (move === "split") {
    p.chips -= h.bet;
    const aces = rankOf(h.cards[0]) === "A";
    p.hands = h.cards.map((c) => ({ cards: [c, g.shoe.pop()], bet: h.bet, over: aces, result: null, paid: 0 }));
  }
  for (const x of p.hands) if (score(x.cards).total >= 21) x.over = true;
  if (p.hands[g.turn.h].over) next(g, now, move === "stand" ? 250 : TIME.think);
  else g.deadline = now + TIME.turn;
  return done;
}

export function removePlayer(g, id, { now, rng }) {
  const turn = g.turn?.id === id;
  g.players = g.players.filter((p) => p.id !== id);
  if (g.phase !== "bet" && !inRound(g).length) reset(g, rng);
  else if (turn) next(g, now, 250);
}

/** What one person may see: never the shoe, and the hole card only once it is turned. */
export function viewFor(g, id) {
  const hidden = ["deal", "play", "wait"].includes(g.phase);
  return {
    phase: g.phase, round: g.round, turn: g.turn, deadline: g.deadline, shuffled: g.shuffled,
    dealer: hidden ? g.dealer.map((c, i) => (i ? null : c)) : g.dealer,
    players: g.players,
    can: choices(g, id),
  };
}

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
export const botBet = (p, rng) => Math.min(p.chips - (p.chips % STEP), [20, 50, 50, 100, 100, 150, 200][Math.floor(rng() * 7)]);
