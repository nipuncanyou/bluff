// What the bots remember: only what everybody saw, and it has to help them.
import test from "node:test";
import assert from "node:assert/strict";
import { act, addPlayer, createTable, nextDeadline, tick, viewFor } from "../src/poker.js";
import { botMove } from "../src/poker-bots.js";
import { aboutBots, mindOf, newMinds, readOf, restoreMinds, watch } from "../src/poker-minds.js";
import { CARDS, seeded } from "./poker-bots-league.mjs";
import { HABITS, play } from "./poker-learn.mjs";

const BOTS = new Map([["Bot Kabir", "Bot Kabir"], ["Bot Mira", "Bot Mira"]]);
/** Plays hands with one friend and two bots. spoil may change the views the bots remember from. */
function table(hands, habit, seed, spoil = (v) => v) {
  const rng = seeded(seed), t = createTable(), mem = newMinds(), ctx = { now: 0, deck: () => { const d = [...CARDS]; for (let i = 51; i; i--) { const j = Math.floor(rng() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; } return { cards: d, proof: null }; } };
  addPlayer(t, "friend", 0); [...BOTS.keys()].forEach((x, i) => addPlayer(t, x, i + 1));
  let view = viewFor(t, null), said = 0;
  while (t.hand <= hands) {
    const id = t.phase === "bet" && t.turn.id;
    if (id) { const v = viewFor(t, id); v.players.forEach((p) => { p.name = p.id; }); assert.ok(act(t, id, id === "friend" ? HABITS[habit](v, id, rng) : botMove(v, id, rng, mem), ctx).ok); }
    else { if (t.phase === "wait" || t.phase === "pay") for (const p of t.players) p.chips = 1000; ctx.now = nextDeadline(t); tick(t, ctx); }
    const next = viewFor(t, null);
    if (watch(mem, spoil(view), spoil(next), !!id, BOTS)) said++;
    view = next;
  }
  return { mem, said };
}

test("habits are noticed: who folds, who never does, who bluffs", () => {
  const folder = readOf(table(120, "folds to bets", 1).mem, "friend"), caller = readOf(table(120, "never folds", 2).mem, "friend"), bluffer = readOf(table(120, "always bluffs", 3).mem, "friend"), rock = readOf(table(120, "bets only the best", 4).mem, "friend");
  assert.ok(folder.gave > 0.5 && caller.gave < 0.12, JSON.stringify([folder, caller]));
  assert.ok(bluffer.bet > 0.75 && rock.bet < 0.25, JSON.stringify([bluffer, rock]));
});

test("remembering wins more than not remembering, against every habit", () => {
  for (const [habit, more] of [["folds to bets", 15], ["never folds", 60], ["always bluffs", 50]]) {
    const plain = play(habit, 7000, { memory: false, seed: 5 }), wise = play(habit, 7000, { seed: 5 });
    assert.ok(wise.rate - plain.rate > more, `${habit}: ${plain.rate.toFixed(0)} without, ${wise.rate.toFixed(0)} with`);
  }
});

test("hidden cards never reach the memory: covering or changing them changes nothing", () => {
  const plain = table(60, "never folds", 7).mem;
  const spoiled = table(60, "never folds", 7, (v) => ({ ...v, get deck() { throw new Error("looked at the deck"); }, players: v.players.map((p) => (p.shown ? p : { ...p, get cards() { throw new Error("looked at hidden cards"); } })) })).mem;
  assert.deepEqual(spoiled, plain);
});

test("moods: a hot head tilts after a lost pot, a calm one hardly, and it passes", () => {
  const mem = newMinds(), p = (id, total, state = "in") => ({ id, total, state, chips: 0, bet: 0, shown: true, handName: "Two pair, Kings and 9s" });
  const v = (phase, hand, more = {}) => ({ phase, hand, street: "river", settings: { bigBlind: 10 }, players: [p("friend", 800), p("Bot Kabir", 800), p("Bot Mira", 800)], toCall: 0, ...more });
  watch(mem, v("wait", 0), v("deal", 1), false, BOTS);
  const said = watch(mem, v("showdown", 1), v("pay", 1, { results: [{ winners: [{ id: "friend", amount: 2400 }] }] }), false, BOTS);
  assert.equal(said.why, "beat");
  const hot = mindOf(mem, "Bot Kabir", "Bot Kabir"), cool = mindOf(mem, "Bot Mira", "Bot Mira");
  assert.ok(hot.mood.tilt > 0.8 && cool.mood.tilt < 0.15 && hot.who.loose > 1.3 && hot.grudge("friend") > 0.4);
  assert.match(aboutBots(mem, BOTS, "friend")[0].mood, /tilt/);
  for (let h = 2; h < 16; h++) { watch(mem, v("wait", h - 1), v("deal", h), false, BOTS); watch(mem, v("bet", h), v("pay", h, { results: [], players: v("pay", h).players.map((x) => ({ ...x, total: 0 })) }), false, BOTS); }
  assert.ok(mem.moods["Bot Kabir"].tilt < 0.15, "it calms down");
});

test("what is saved comes back the same, and rubbish is forgotten", () => {
  const { mem } = table(40, "always bluffs", 9), back = restoreMinds(JSON.parse(JSON.stringify(mem)));
  assert.deepEqual([back.people, back.moods], [mem.people, mem.moods]);
  for (const bad of [null, 4, [], { people: 3 }, { people: { a: null }, moods: { b: { tilt: "x", grudge: [1] } } }, { people: { a: { hands: -5, gave: Infinity } } }]) assert.ok(Number.isFinite(mindOf(restoreMinds(bad), "b", "Bot Dev").who.loose + readOf(restoreMinds(bad), "a").gave));
});
