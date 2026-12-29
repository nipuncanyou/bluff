// Liar's Dice: the rules. State in, state out; the clock and the dice come from outside (ctx.now, ctx.roll).
//
// phase  "lobby"   nobody plays yet
//        "roll"    cups are shaken and slammed; everybody may see their own dice
//        "bid"     one player after the other raises the bid or calls
//        "reveal"  somebody called: all cups are up and the dice are counted
//        "over"    one player is left
//
// A player's state: "in" has dice, "out" has none left, "wait" sat down during a game and plays the next one.
// Somebody who leaves in the middle of a round is marked `left`: their dice stay under their cup until the round
// ends, because every bid so far was about them too. They take no more turns and are gone from the next roll on.
import { TIMES, canRaise, legal, matches, schedule } from "../public/dice/rules.js";

export const SPOTS = 8;
const DEFAULTS = { ones: true, dice: 5, turnTime: 30, exact: false };
const ALLOWED = { ones: [true, false], dice: [3, 4, 5], turnTime: [15, 30, 60, 0], exact: [true, false] };
const fail = (error) => ({ ok: false, error });
const OK = { ok: true };

/** The settings with this change, or an error. Unknown names and values are refused. */
export function cleanSettings(patch, base = DEFAULTS) {
  if (patch === null || typeof patch !== "object" || Array.isArray(patch)) return fail("Those settings are not valid.");
  const settings = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (!Object.hasOwn(ALLOWED, k) || !ALLOWED[k].includes(v)) return fail("Those settings are not valid.");
    settings[k] = v;
  }
  return Object.entries(ALLOWED).every(([k, list]) => list.includes(settings[k])) ? { ok: true, settings } : fail("Those settings are not valid.");
}

export function createTable({ settings = {} } = {}) {
  return {
    settings: cleanSettings(settings).settings ?? { ...DEFAULTS }, nextSettings: null,
    phase: "lobby", game: 0, round: 0, seq: 0, phaseAt: 0, endsAt: null,
    players: [], // {id, spot, state, dice, hand, place, left}
    turn: null, // {id, at, deadline}
    bids: [], // this round, oldest first: {id, count, face}
    reveal: null, proof: null, winner: null, change: null, // change: what the last round did to somebody's dice
  };
}

export const running = (t) => ["roll", "bid", "reveal"].includes(t.phase);
const find = (t, id) => t.players.find((p) => p.id === id);
/** Has a cup in this round, also if they have left the table since. */
const held = (t) => t.players.filter((p) => p.state === "in");
/** Still playing for the win. */
const alive = (t) => t.players.filter((p) => p.state === "in" && !p.left);
const total = (t) => held(t).reduce((n, p) => n + p.dice, 0);
/** Everybody else going round from this spot, nearest first. */
const after = (list, spot) => list.filter((p) => p.spot !== spot).sort((a, b) => ((a.spot - spot + SPOTS) % SPOTS) - ((b.spot - spot + SPOTS) % SPOTS));

// ---- seats ----
export function addPlayer(t, id, spot) {
  if (find(t, id)) return fail("You already have a seat.");
  if (!Number.isInteger(spot) || spot < 0 || spot >= SPOTS || t.players.some((p) => p.spot === spot)) return fail("That chair is taken.");
  t.players.push({ id, spot, state: "wait", dice: 0, hand: null, place: null, left: false });
  t.players.sort((a, b) => a.spot - b.spot);
  return OK;
}

/** Somebody gets up. In the middle of a round their dice stay until it is over. */
export function removePlayer(t, id, ctx) {
  const p = find(t, id);
  if (!p || p.left) return fail("That player is not at the table.");
  if (!running(t) || p.state !== "in") { t.players = t.players.filter((x) => x !== p); return OK; }
  p.left = true;
  p.place = alive(t).length + 1;
  if (t.phase === "reveal") return OK; // the count goes on; what follows is decided when it ends
  if (alive(t).length < 2) { finish(t, ctx); return OK; }
  if (t.turn?.id === id) giveTurn(t, after(alive(t), p.spot)[0].id, ctx);
  return OK;
}

export function setSettings(t, patch) {
  const out = cleanSettings(patch, t.nextSettings ?? t.settings);
  if (!out.ok) return out;
  if (running(t)) t.nextSettings = out.settings; else { t.settings = out.settings; t.nextSettings = null; }
  return OK;
}

// ---- a game ----
export const canStart = (t) => !running(t) && t.players.filter((p) => !p.left).length > 1;

export function start(t, ctx) {
  if (running(t)) return fail("A game is already running.");
  if (!canStart(t)) return fail("You need at least 2 players.");
  if (t.nextSettings) { t.settings = t.nextSettings; t.nextSettings = null; }
  t.players = t.players.filter((p) => !p.left);
  for (const p of t.players) Object.assign(p, { state: "in", dice: t.settings.dice, hand: null, place: null });
  Object.assign(t, { game: t.game + 1, round: 0, winner: null, change: null });
  rollAll(t, t.players[ctx.pick(t.players.length)].id, ctx);
  return OK;
}

/** Stops a game without a winner. Nobody's dice are shown. */
export function stop(t) {
  t.players = t.players.filter((p) => !p.left);
  for (const p of t.players) Object.assign(p, { state: "wait", dice: 0, hand: null, place: null });
  Object.assign(t, { phase: "lobby", seq: t.seq + 1, endsAt: null, turn: null, bids: [], reveal: null, proof: null, winner: null, change: null });
  if (t.nextSettings) { t.settings = t.nextSettings; t.nextSettings = null; }
}

function rollAll(t, first, ctx) {
  t.players = t.players.filter((p) => !p.left);
  t.round++;
  const { cups, proof } = ctx.roll(`${t.game}.${t.round}`, held(t).map((p) => ({ id: p.id, n: p.dice })));
  for (const p of t.players) p.hand = null;
  for (const c of cups) find(t, c.id).hand = [...c.dice];
  Object.assign(t, { phase: "roll", seq: t.seq + 1, phaseAt: ctx.now, endsAt: ctx.now + TIMES.roll, turn: { id: first, at: null, deadline: null }, bids: [], reveal: null, proof: { ...proof, cups } });
}

function giveTurn(t, id, ctx) {
  t.seq++;
  const on = t.phase === "bid";
  t.turn = { id, at: on ? ctx.now : null, deadline: on && t.settings.turnTime ? ctx.now + t.settings.turnTime * 1000 : null };
}

function finish(t, ctx) {
  const [won] = alive(t);
  if (!won) return stop(t);
  won.place = 1;
  t.players = t.players.filter((p) => !p.left);
  Object.assign(t, { phase: "over", seq: t.seq + 1, phaseAt: ctx.now, endsAt: null, turn: null, winner: won.id });
}

// ---- a move ----
/** What this player may do now, or null. */
export function choices(t, id) {
  if (t.phase !== "bid" || t.turn?.id !== id) return null;
  const last = t.bids.at(-1) ?? null, p = find(t, id);
  return { bid: canRaise(last, total(t)), liar: !!last, exact: !!last && t.settings.exact && p.dice < t.settings.dice };
}

export function act(t, id, move, ctx) {
  const can = choices(t, id);
  if (!can) return fail("It is not your turn.");
  const last = t.bids.at(-1) ?? null;
  if (move?.move === "bid") {
    const bid = { count: move.count, face: move.face };
    if (!legal(bid, last, total(t))) return fail("That bid is not higher than the last one.");
    t.bids.push({ id, ...bid });
    giveTurn(t, after(alive(t), find(t, id).spot)[0].id, ctx);
    return OK;
  }
  if (move?.move === "liar" || move?.move === "exact") {
    if (!can[move.move]) return fail(!last ? "There is no bid to call yet." : !t.settings.exact ? "This table does not play exact." : "You still have all your dice, so there is none to win back.");
    lift(t, id, move.move, last, ctx);
    return OK;
  }
  return fail("That move is not valid.");
}

/** All cups go up. Everything about the result is settled here; the dice change hands when the count has been shown. */
function lift(t, caller, kind, bid, ctx) {
  const from = find(t, bid.id), order = [...after(held(t), from.spot), from]; // the bidder's own dice are counted last
  const found = order.flatMap((p) => p.hand.flatMap((die, i) => (matches(die, bid.face, t.settings.ones) ? [{ id: p.id, i }] : [])));
  const count = found.length, when = schedule(count, bid.count);
  const right = kind === "exact" ? count === bid.count : count < bid.count; // was the caller right
  t.reveal = {
    kind, caller, bidder: bid.id, bid: { count: bid.count, face: bid.face }, count, right,
    loser: kind === "exact" ? (right ? null : caller) : right ? bid.id : caller, gains: kind === "exact" && right ? caller : null,
    steps: found.map((s, k) => ({ ...s, at: ctx.now + when.counted[k] })), verdictAt: ctx.now + when.verdict,
  };
  Object.assign(t, { phase: "reveal", seq: t.seq + 1, phaseAt: ctx.now, endsAt: ctx.now + when.end, turn: null });
}

/** The count has been shown: one die goes, or comes back, and the next round begins. */
function settle(t, ctx) {
  const { loser, gains, caller } = t.reveal, p = find(t, loser ?? gains);
  t.change = { round: t.round, id: p.id, by: loser ? -1 : 1 };
  p.dice += t.change.by;
  if (p.dice === 0) { if (!p.left) p.place = alive(t).length; p.state = "out"; }
  if (alive(t).length < 2) return finish(t, ctx);
  // The loser starts, or whoever was right with "exact". If they are out or gone, the next player still in does.
  const first = find(t, loser ?? caller), on = first.state === "in" && !first.left ? first : after(alive(t), first.spot)[0];
  rollAll(t, on.id, ctx);
}

// ---- the clock ----
/** Engine time of the next thing that happens by itself, or null. */
export const nextDeadline = (t) => (t.phase === "bid" ? t.turn.deadline : running(t) ? t.endsAt : null);

/** The move made for somebody whose time is up: ctx.auto's if it is allowed, otherwise the plainest one there is. */
export function playFor(t, id, ctx) {
  let move = null;
  try { move = ctx.auto?.(viewFor(t, id), id); } catch { /* the plain one, then */ }
  if (move && act(t, id, move, ctx).ok) return OK;
  if (choices(t, id)?.liar) return act(t, id, { move: "liar" }, ctx);
  return act(t, id, { move: "bid", count: 1, face: Math.max(...find(t, id).hand) }, ctx);
}

/** Does what is due now, one thing at a time. */
export function tick(t, ctx) {
  const due = nextDeadline(t);
  if (due === null || ctx.now < due) return OK;
  if (t.phase === "roll") { t.phase = "bid"; t.phaseAt = ctx.now; t.endsAt = null; giveTurn(t, t.turn.id, ctx); return OK; }
  if (t.phase === "reveal") { settle(t, ctx); return OK; }
  return playFor(t, t.turn.id, ctx);
}

// ---- what a player may see ----
/** The whole table as this viewer may see it. Nobody else's dice are in it before the cups are up. */
export function viewFor(t, id) {
  const open = !!t.reveal; // set only while and after all cups are up
  const { label, seal, salt, cups } = t.proof ?? {};
  return {
    phase: t.phase, game: t.game, round: t.round, seq: t.seq, phaseAt: t.phaseAt, endsAt: t.endsAt,
    settings: { ...t.settings }, nextSettings: t.nextSettings && { ...t.nextSettings }, total: running(t) ? total(t) : 0,
    players: t.players.map((p) => ({ id: p.id, spot: p.spot, state: p.state, dice: p.dice, place: p.place, left: p.left, hand: p.hand && (open || p.id === id) ? [...p.hand] : null })),
    turn: t.turn && { ...t.turn }, bids: t.bids.map((b) => ({ ...b })), can: choices(t, id), canStart: canStart(t),
    reveal: t.reveal && structuredClone(t.reveal), winner: t.winner, change: t.change && { ...t.change },
    proof: t.proof && { label, seal, ...(open ? { salt, cups: structuredClone(cups) } : {}) },
  };
}
