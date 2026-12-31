// Tournaments at one table. Pure, like poker.js, which calls this at a few moments: before a hand, after one, and when
// somebody comes or goes. Everybody starts with the same chips, the blinds go up by the clock, and whoever has none left
// is out. The last one with chips wins. Prizes are points on a list, nothing that can be bought or cashed in.
//
// t.tour = null, or
//   { at, in: [ids still playing], out: [{id, by, chips}] first one out first, entries: {id: how many times they bought in},
//     kos: {id: heads taken}, heads: {id: points for them}, busts: [{id, had, by}] of the hand just played, over: null | [places] }
// t.scores = {id: {wins, played, points}} over all tournaments of this table.

export const STEPS = Object.freeze([1, 2, 3, 4, 6, 10, 15, 20, 30, 40, 60, 100, 150, 200, 300, 400, 600, 1000, 1500, 2000]); // times the first small blind
export const STACKS = Object.freeze([500, 1000, 1500, 2000, 3000, 5000, 10000]);
export const LEVELS = Object.freeze([1, 2, 3, 5, 8, 10, 15]); // minutes
export const REBUYS = Object.freeze([0, 1, 2, 3]); // for each player
export const LATES = Object.freeze([0, 1, 2, 3, 4]); // levels in which somebody new can still come in
export const BOUNTIES = Object.freeze([0, 25, 50, 100]); // percent of every entry that is on the player's head
export const PAIDS = Object.freeze([1, 2, 3]); // places that win something
export const ENTRY = 100; // points one entry adds to the prizes
const SPLIT = { 1: [1], 2: [0.65, 0.35], 3: [0.5, 0.3, 0.2] };

/** Settings of a tournament, and what they may be. */
export const TOUR = Object.freeze({
  tour: [false, true], stack: STACKS, levelTime: LEVELS, rebuys: REBUYS, late: LATES, bounty: BOUNTIES, paid: PAIDS,
});
export const TOUR_DEFAULTS = Object.freeze({ tour: false, stack: 1500, levelTime: 5, rebuys: 0, late: 2, bounty: 0, paid: 2 });

export const running = (t) => !!t.tour && !t.tour.over;
export const levelAt = (t, now) => Math.min(STEPS.length - 1, Math.floor((now - t.tour.at) / (t.settings.levelTime * 60_000)));
export function blindsAt(t, level) { const s = t.settings.smallBlind * STEPS[Math.min(level, STEPS.length - 1)]; return { smallBlind: s, bigBlind: s * 2 }; }
/** Somebody new can come in for the first few levels. */
export const stillOpen = (t, now) => running(t) && !t.tour.ending && levelAt(t, now) < t.settings.late;

const setChips = (t, p, n) => { t.bank.out += p.chips; t.bank.in += n; p.chips = n; p.bought = n; };
export function startTour(t, now, list) {
  t.tour = { at: now, in: list.map((p) => p.id), out: [], entries: Object.fromEntries(list.map((p) => [p.id, 1])), kos: {}, heads: {}, busts: [], ending: false, over: null };
  t.cashed = {};
  t.lastBig = null; t.redo = null; t.nit = null; t.mix = null; t.every = null;
  for (const p of t.players) { setChips(t, p, list.includes(p) ? t.settings.stack : 0); p.waits = false; p.timeouts = 0; }
}
export function enter(t, p) { t.tour.in.push(p.id); t.tour.entries[p.id] = (t.tour.entries[p.id] ?? 0) + 1; }
/** Buying in again has only its own setting: so many times each, at any point before the last hand. */
export const mayRebuy = (t, p) => running(t) && !t.tour.ending && !p.left && !p.chips && t.tour.in.includes(p.id) && t.tour.entries[p.id] <= t.settings.rebuys;

/** Somebody is out. `by` took their last chips, or nobody did: they left. */
export function out(t, id, by = null, chips = 0) {
  const T = t.tour, i = T.in.indexOf(id);
  if (i < 0) return;
  T.in.splice(i, 1);
  T.out.push({ id, by, chips });
  headOf(t, id, by);
}
/** The points on a head go to whoever took it. Buying in again puts new ones on it. */
function headOf(t, id, by) {
  if (!by || by === id) return;
  t.tour.kos[by] = (t.tour.kos[by] ?? 0) + 1;
  if (t.settings.bounty) t.tour.heads[by] = (t.tour.heads[by] ?? 0) + ENTRY * t.settings.bounty / 100;
}
export const rebought = (t, p) => { const b = t.tour.busts.find((x) => x.id === p.id); headOf(t, p.id, b?.by); t.tour.busts = t.tour.busts.filter((x) => x !== b); t.tour.entries[p.id]++; };
/** Somebody who just lost everything still has to decide. */
export const waiting = (t) => t.players.some((p) => mayRebuy(t, p));

export function money(t) {
  const n = Object.values(t.tour.entries).reduce((a, b) => a + b, 0), heads = n * ENTRY * t.settings.bounty / 100, pool = n * ENTRY - heads, split = SPLIT[Math.min(t.settings.paid, Object.keys(t.tour.entries).length)];
  const prizes = split.map((x) => Math.floor(pool * x)); prizes[0] += pool - prizes.reduce((a, b) => a + b, 0);
  return { entries: n, all: n * ENTRY, pool, prizes: pool ? prizes : [] };
}
/** After a hand: whoever has no chips and did not buy in again is out, the shortest stack before the hand first. Then whoever
 *  left with chips, and never the last one: they won. True when it is over. */
export function settle(t) {
  const T = t.tour;
  for (const b of [...T.busts].sort((x, y) => x.had - y.had)) if (!t.players.find((p) => p.id === b.id)?.chips) out(t, b.id, b.by);
  T.busts = [];
  const gone = T.in.map((id) => t.players.find((p) => p.id === id)).filter((p) => p?.left).sort((x, y) => x.chips - y.chips);
  for (const p of gone) if (T.in.length > 1) out(t, p.id);
  if (T.in.length > 1 && !T.ending) return false;
  finish(t);
  return true;
}
/** One is left, or the rest is settled by the chips they have now. */
export function finish(t) {
  const T = t.tour, chips = (id) => t.players.find((p) => p.id === id)?.chips ?? 0;
  for (const id of [...T.in].sort((a, b) => chips(a) - chips(b)).slice(0, -1)) out(t, id, null, chips(id));
  const { prizes } = money(t), order = [...T.in, ...[...T.out].reverse().map((o) => o.id)];
  // Heads nobody took, of those who left and of the winner, are the winner's.
  const free = Object.values(T.entries).reduce((a, b) => a + b, 0) * ENTRY * t.settings.bounty / 100 - Object.values(T.heads).reduce((a, b) => a + b, 0);
  T.over = order.map((id, i) => ({ id, place: i + 1, kos: T.kos[id] ?? 0, points: (prizes[i] ?? 0) + (T.heads[id] ?? 0) + (i ? 0 : free) }));
  t.scores ??= {};
  for (const { id, place, points } of T.over) { const s = t.scores[id] ??= { wins: 0, played: 0, points: 0 }; s.played++; s.points += points; if (place === 1) s.wins++; }
}

/** What everybody may see. */
export function tourView(t, me, now) {
  if (!t.settings.tour && !t.tour) return null;
  const T = t.tour, sum = T && money(t), level = running(t) ? levelAt(t, now) : 0;
  return {
    on: running(t), level: level + 1, blinds: blindsAt(t, level), next: level < STEPS.length - 1 ? blindsAt(t, level + 1) : null, nextAt: running(t) && level < STEPS.length - 1 ? T.at + (level + 1) * t.settings.levelTime * 60_000 : null,
    left: T ? T.in.length : 0, entries: sum?.entries ?? 0, points: sum?.all ?? 0, prizes: sum?.prizes ?? [], in: T ? [...T.in] : [],
    kos: { ...T?.kos }, out: (T?.out ?? []).map(({ id, by }, i, l) => ({ id, by, place: T.in.length + l.length - i })), over: T?.over ? T.over.map((x) => ({ ...x })) : null,
    ending: running(t) && !!T.ending, open: !!T && stillOpen(t, now), rebuy: !!me && !!T && mayRebuy(t, me) && t.phase === "pay", scores: Object.fromEntries(Object.entries(t.scores ?? {}).map(([k, v]) => [k, { ...v }])),
  };
}
