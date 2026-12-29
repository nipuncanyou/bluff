import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { TIMES, bidText, chance, higher, least, legal, matches, schedule, suggest } from "../public/dice/rules.js";
import { checkRoll } from "../public/dice/fair.js";
import { act, addPlayer, choices, cleanSettings, createTable, nextDeadline, playFor, removePlayer, setSettings, start, stop, tick, viewFor } from "../src/dice.js";
import { botDelay, botMove } from "../src/dice-bots.js";
import { rollCups } from "../src/dice-fair.js";

/** A table with fixed dice: hands is a list of rounds, each a list of strings by player. */
function fixed(n, hands, settings = {}, first = 0) {
  const t = createTable({ settings }), left = [...hands];
  for (let i = 0; i < n; i++) assert.ok(addPlayer(t, "p" + i, i).ok);
  const ctx = {
    now: 1000, pick: () => first,
    roll(label, wants) {
      const row = left.shift();
      const cups = wants.map((w, i) => ({ id: w.id, dice: row ? [...row[i]].map(Number) : Array(w.n).fill(2) }));
      for (const [i, c] of cups.entries()) assert.equal(c.dice.length, wants[i].n, `round ${label}: ${c.id} needs ${wants[i].n} dice`);
      return { cups, proof: { label, seal: "s" + label, salt: "secret" + label } };
    },
  };
  assert.ok(start(t, ctx).ok);
  const on = (phase) => { while (t.phase !== phase) { ctx.now = nextDeadline(t); tick(t, ctx); if (t.phase === "over" && phase !== "over") throw new Error("the game ended"); } };
  on("bid");
  const bid = (i, count, face) => act(t, "p" + i, { move: "bid", count, face }, ctx);
  const call = (i, move = "liar") => act(t, "p" + i, { move }, ctx);
  return { t, ctx, on, bid, call, dice: () => t.players.map((p) => p.dice) };
}

test("a bid must raise the quantity, or keep it with a higher face", () => {
  const prev = { count: 3, face: 4 };
  for (const [c, f, ok] of [[3, 5, true], [3, 6, true], [3, 4, false], [3, 3, false], [4, 1, true], [4, 2, true], [2, 6, false], [11, 2, false], [10, 1, true], [3.5, 5, false], [4, 7, false], [4, 0, false], ["4", 5, false]]) assert.equal(legal({ count: c, face: f }, prev, 10), ok, `${c} x ${f}`);
  assert.ok(legal({ count: 1, face: 1 }, null, 2));
  assert.ok(!legal({ count: 0, face: 1 }, null, 2));
  for (let face = 1; face <= 6; face++) { assert.ok(higher({ count: least(prev, face), face }, prev)); assert.ok(!higher({ count: least(prev, face) - 1, face }, prev)); }
  assert.equal(bidText({ count: 4, face: 5 }), "four 5s"); assert.equal(bidText({ count: 1, face: 6 }), "one 6"); assert.equal(bidText({ count: 22, face: 2 }), "twenty-two 2s"); assert.equal(bidText({ count: 40, face: 1 }), "forty 1s");
});

test("ones: wild for every other face, and only real ones count for a bid on ones", () => {
  assert.ok(matches(1, 5, true)); assert.ok(!matches(1, 5, false)); assert.ok(matches(1, 1, true)); assert.ok(!matches(5, 1, true));
  // Three 5s with wild ones: 5, 1, 1 make it true.
  let g = fixed(2, [["51234", "12346"], ["22222", "2222"]]);
  assert.ok(g.bid(0, 3, 5).ok); assert.ok(g.call(1).ok);
  assert.equal(g.t.reveal.count, 3); assert.equal(g.t.reveal.right, false); assert.equal(g.t.reveal.loser, "p1");
  g.on("bid"); assert.deepEqual(g.dice(), [5, 4]); assert.equal(g.t.turn.id, "p1", "the loser starts");
  // The same dice without wild ones: only one 5, the bidder loses.
  g = fixed(2, [["51234", "12346"], ["2222", "22222"]], { ones: false });
  g.bid(0, 3, 5); g.call(1); assert.equal(g.t.reveal.count, 1); assert.equal(g.t.reveal.loser, "p0");
  g.on("bid"); assert.deepEqual(g.dice(), [4, 5]); assert.equal(g.t.turn.id, "p0");
  // A bid on ones is an ordinary bid on the lowest face, and nothing else counts for it.
  g = fixed(2, [["11666", "16666"]]);
  g.bid(0, 2, 6); assert.ok(!g.bid(1, 2, 1).ok); assert.ok(g.bid(1, 3, 1).ok); g.call(0); assert.equal(g.t.reveal.count, 3); assert.equal(g.t.reveal.loser, "p0");
});

test("turns, refusals, and nothing left to raise", () => {
  const g = fixed(3, [["22222", "33333", "44444"]]);
  assert.equal(g.call(0).ok, false, "nothing to call yet"); assert.equal(g.bid(1, 1, 2).ok, false, "not their turn");
  assert.deepEqual(choices(g.t, "p0"), { bid: true, liar: false, exact: false }); assert.equal(choices(g.t, "p1"), null);
  g.bid(0, 15, 5); assert.ok(g.bid(1, 15, 6).ok); assert.equal(g.t.turn.id, "p2");
  assert.deepEqual(choices(g.t, "p2"), { bid: false, liar: true, exact: false }); assert.equal(g.bid(2, 16, 1).ok, false);
  assert.equal(act(g.t, "p2", { move: "fold" }, g.ctx).ok, false); assert.equal(act(g.t, "p2", null, g.ctx).ok, false); assert.equal(g.call(2, "exact").ok, false, "exact is off");
});

test("the dice are counted round the table, the bidder's last, each at its own time", () => {
  const g = fixed(3, [["51111", "55234", "61235"]]);
  g.bid(0, 4, 5); g.bid(1, 5, 5); g.call(2);
  const r = g.t.reveal;
  assert.equal(r.count, 9); assert.deepEqual([...new Set(r.steps.map((s) => s.id))], ["p2", "p0", "p1"]);
  for (let i = 1; i < r.steps.length; i++) assert.ok(r.steps[i].at - r.steps[i - 1].at >= 400);
  assert.ok(r.verdictAt > r.steps.at(-1).at); assert.ok(g.t.endsAt >= r.verdictAt + TIMES.hold);
  for (let n = 0; n <= 40; n++) for (const b of [1, 7, 40]) { const s = schedule(n, b); assert.equal(s.counted.length, n); assert.ok(s.end < 32000, `${n} dice take ${s.end}`); }
});

test("a whole short game", () => {
  // Three dice each, two players; p1 always loses.
  const g = fixed(2, [["222", "333"], ["222", "33"], ["222", "3"]], { dice: 3 });
  g.bid(0, 1, 2); g.call(1); g.on("bid"); assert.deepEqual(g.dice(), [3, 2]);
  g.bid(1, 1, 4); g.call(0); g.on("bid"); assert.deepEqual(g.dice(), [3, 1]);
  g.bid(1, 1, 4); g.call(0); g.on("over");
  assert.equal(g.t.winner, "p0"); assert.deepEqual(g.t.players.map((p) => [p.state, p.dice, p.place]), [["in", 3, 1], ["out", 0, 2]]);
  assert.equal(nextDeadline(g.t), null); assert.ok(start(g.t, g.ctx).ok); assert.deepEqual(g.dice(), [3, 3]);
});

test("when the loser is out the next player still in starts", () => {
  const g = fixed(3, [["222", "333", "444"], ["222", "33", "444"], ["222", "3", "444"], ["222", "444"]], { dice: 3 });
  g.bid(0, 1, 2); g.call(1); g.on("bid");
  for (let i = 0; i < 2; i++) { g.bid(1, 1, 5); g.call(2); g.on("bid"); }
  assert.equal(g.t.players[1].state, "out"); assert.equal(g.t.players[1].place, 3); assert.equal(g.t.turn.id, "p2");
  g.bid(2, 1, 4); assert.equal(g.t.turn.id, "p0", "the player who is out is passed over");
});

test("exact, both ways", () => {
  let g = fixed(2, [["22334", "22556"], ["2233", "22556"], ["22334", "22556"]], { exact: true, ones: false });
  g.bid(0, 6, 2); g.call(1); g.on("bid"); assert.deepEqual(g.dice(), [4, 5]);
  g.bid(0, 3, 2); assert.equal(choices(g.t, "p1").exact, false); g.bid(1, 4, 2);
  assert.equal(choices(g.t, "p0").exact, true); assert.ok(g.call(0, "exact").ok);
  assert.deepEqual([g.t.reveal.right, g.t.reveal.gains, g.t.reveal.loser], [true, "p0", null]);
  g.on("bid"); assert.deepEqual(g.dice(), [5, 5]); assert.equal(g.t.turn.id, "p0");
  g = fixed(2, [["22334", "22556"], ["2233", "22556"], ["223", "22556"]], { exact: true, ones: false });
  g.bid(0, 6, 2); g.call(1); g.on("bid"); g.bid(0, 1, 2); g.bid(1, 3, 2); g.call(0, "exact");
  assert.deepEqual([g.t.reveal.right, g.t.reveal.loser], [false, "p0"]); g.on("bid"); assert.deepEqual(g.dice(), [3, 5]);
});

test("leaving in the middle of a round", () => {
  let g = fixed(3, [["22222", "33333", "44444"], ["22222", "4444"]]);
  g.bid(0, 4, 3); removePlayer(g.t, "p1", g.ctx);
  assert.equal(g.t.turn.id, "p2", "their turn passes on"); assert.equal(viewFor(g.t, null).total, 15, "the bid is still about the same dice");
  assert.equal(addPlayer(g.t, "p1", 5).ok, false, "not back in while the old dice lie there");
  g.call(2); assert.equal(g.t.reveal.count, 5); assert.equal(g.t.reveal.loser, "p2"); g.on("bid");
  assert.deepEqual(g.t.players.map((p) => p.id), ["p0", "p2"]); assert.deepEqual(g.dice(), [5, 4]);
  removePlayer(g.t, "p0", g.ctx); assert.equal(g.t.phase, "over"); assert.equal(g.t.winner, "p2");
  assert.equal(viewFor(g.t, null).players[0].hand, null, "a round broken off shows nobody's dice"); assert.equal(viewFor(g.t, "p2").proof.salt, undefined);
  // The bidder leaves and was lying: nobody else pays for it, the next player starts.
  g = fixed(3, [["22222", "33333", "44444"], ["33333", "44444"]]);
  g.bid(0, 9, 6); removePlayer(g.t, "p0", g.ctx); g.call(1); assert.equal(g.t.reveal.loser, "p0"); g.on("bid");
  assert.deepEqual(g.dice(), [5, 5]); assert.equal(g.t.turn.id, "p1");
  // Leaving while the dice are counted: the count is finished first.
  g = fixed(2, [["22222", "33333"]]); g.bid(0, 1, 2); g.call(1); removePlayer(g.t, "p1", g.ctx); assert.equal(g.t.phase, "reveal"); g.on("over"); assert.equal(g.t.winner, "p0");
  g = fixed(2, [["22222", "33333"]]); g.bid(0, 1, 2); g.call(1); removePlayer(g.t, "p1", g.ctx); removePlayer(g.t, "p0", g.ctx); g.ctx.now = nextDeadline(g.t); tick(g.t, g.ctx); assert.equal(g.t.phase, "lobby");
});

test("joining in the middle: a seat now, dice from the next game", () => {
  const g = fixed(2, [["22222", "33333"]]);
  assert.ok(addPlayer(g.t, "new", 5).ok); assert.equal(viewFor(g.t, "new").players[2].state, "wait"); assert.equal(viewFor(g.t, null).total, 10);
  g.bid(0, 1, 2); assert.equal(g.t.turn.id, "p1"); g.bid(1, 2, 2); assert.equal(g.t.turn.id, "p0", "no turn for somebody without dice");
  assert.equal(addPlayer(g.t, "x", 5).ok, false); assert.equal(addPlayer(g.t, "x", 8).ok, false);
  stop(g.t); assert.equal(g.t.phase, "lobby"); start(g.t, { ...g.ctx, pick: () => 2 }); assert.equal(g.t.players[2].dice, 5);
});

test("settings: only known ones, and in a game they wait for the next", () => {
  for (const bad of [null, [], { dice: 6 }, { dice: "5" }, { turnTime: 1 }, { ones: 1 }, { x: 1 }, { __proto__: null, constructor: 1 }]) assert.equal(cleanSettings(bad).ok, false);
  const g = fixed(2, [["22222", "33333"]]);
  assert.ok(setSettings(g.t, { dice: 3 }).ok); assert.equal(g.t.settings.dice, 5); stop(g.t); assert.equal(g.t.settings.dice, 3); assert.equal(g.t.nextSettings, null);
});

test("the clock: a turn that runs out is played, with or without a helper", () => {
  const g = fixed(2, [["22225", "33333"], ["22222", "33333"]]);
  assert.equal(g.t.turn.deadline, g.ctx.now + 30000); tick(g.t, g.ctx); assert.equal(g.t.bids.length, 0, "not before it is due");
  g.ctx.now += 30000; tick(g.t, g.ctx); assert.deepEqual(g.t.bids, [{ id: "p0", count: 1, face: 5 }]);
  playFor(g.t, "p1", { ...g.ctx, auto: () => ({ move: "bid", count: 1, face: 1 }) }); assert.equal(g.t.phase, "reveal", "a helper that asks for something wrong cannot stop the game");
  const free = fixed(2, [["22222", "33333"]], { turnTime: 0 }); assert.equal(nextDeadline(free.t), null);
});

test("the suggested bid is always one that can be made", () => {
  for (let i = 0; i < 4000; i++) {
    const n = 1 + (i % 5), total = n + 1 + Math.floor(Math.random() * 30), hand = Array.from({ length: n }, () => 1 + Math.floor(Math.random() * 6));
    const prev = Math.random() < 0.2 ? null : { count: 1 + Math.floor(Math.random() * total), face: 1 + Math.floor(Math.random() * 6) }, s = suggest(hand, prev, total, i % 2 === 0);
    if (prev && prev.count === total && prev.face === 6) assert.equal(s, null); else assert.ok(legal(s, prev, total), JSON.stringify([hand, prev, total, s]));
  }
  assert.ok(Math.abs(chance(1, 2, 5, false) - 11 / 36) < 1e-9); assert.ok(Math.abs(chance(1, 1, 5, true) - 1 / 3) < 1e-9); assert.equal(chance(3, 2, 5, true), 0); assert.equal(chance(0, 0, 5, true), 1);
});

test("the seal: fits the roll, breaks when anything is changed, and every die is fair", async () => {
  const { cups, proof } = rollCups("1.1", [{ id: "a", n: 5 }, { id: "b-_9", n: 2 }]);
  const roll = { label: proof.label, salt: proof.salt, seal: proof.seal, cups };
  assert.equal(createHash("sha256").update(`1.1|a:${cups[0].dice.join("")},b-_9:${cups[1].dice.join("")}|${proof.salt}`).digest("hex"), proof.seal);
  const own = { id: "a", dice: cups[0].dice };
  assert.ok((await checkRoll(roll, proof.seal, own)).ok);
  const turned = structuredClone(cups); turned[1].dice[0] = (turned[1].dice[0] % 6) + 1;
  assert.equal((await checkRoll({ ...roll, cups: turned }, proof.seal, own)).ok, false);
  assert.equal((await checkRoll({ ...roll, label: "1.2" }, proof.seal, own)).ok, false);
  assert.equal((await checkRoll(roll, "0".repeat(64), own)).ok, false, "a seal that was swapped later");
  assert.equal((await checkRoll(roll, proof.seal, { id: "a", dice: turned[1].dice })).ok, false, "other dice than the ones I saw");
  for (const junk of [null, {}, { ...roll, cups: null }, { ...roll, salt: 5 }]) assert.equal((await checkRoll(junk, proof.seal, null)).ok, false);
  const faces = Array(7).fill(0), n = 120000; for (const d of rollCups("x", [{ id: "a", n }]).cups[0].dice) faces[d]++;
  const chi = faces.slice(1).reduce((s, c) => s + (c - n / 6) ** 2 / (n / 6), 0); assert.ok(chi < 30, `chi-square ${chi}`); assert.equal(faces[0], 0);
  assert.notEqual(rollCups("1", [{ id: "a", n: 1 }]).proof.salt, rollCups("1", [{ id: "a", n: 1 }]).proof.salt);
});

test("bots: thousands of rounds of whole games, everybody coming and going, nothing leaks and no die appears from nowhere", () => {
  let seed = 7; const rng = () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32; };
  const pick = (n) => Math.floor(rng() * n), salts = new Set();
  let rounds = 0, games = 0, calls = 0, right = 0, exacts = 0, left = 0, id = 0;
  while (rounds < 6000) {
    const settings = { ones: rng() < 0.6, dice: 3 + pick(3), exact: rng() < 0.5, turnTime: 30 }, t = createTable({ settings });
    for (let i = 0, n = 2 + pick(7); i < n; i++) addPlayer(t, `q${id++}`, i);
    let truth = null, first = null;
    const ctx = { now: 0, pick, roll: (label, wants) => { const r = rollCups(label, wants, pick); truth = r; assert.ok(!salts.has(r.proof.salt)); salts.add(r.proof.salt); rounds++; first = true; return r; } };
    start(t, ctx); games++;
    let before = null, guard = 0;
    while (t.phase !== "over" && t.phase !== "lobby") {
      assert.ok(guard++ < 5000);
      // What each viewer is sent.
      const ids = [null, ...t.players.map((p) => p.id)], open = !!t.reveal;
      for (const v of ids) {
        const view = viewFor(t, v), text = JSON.stringify(view);
        assert.equal(text.includes(truth.proof.salt), open, "the secret goes out with the reveal and not before");
        for (const p of view.players) if (p.id !== v && !open) assert.equal(p.hand, null);
        if (!open) { assert.equal(view.proof.cups, undefined); assert.equal(view.reveal, null); }
        assert.equal(view.proof.seal, truth.proof.seal);
        for (const c of truth.cups) { const p = view.players.find((x) => x.id === c.id); if (p?.hand) assert.deepEqual(p.hand, c.dice, "dice never change"); }
      }
      // Dice on the table: only ever one less, one back, or a leaver's gone.
      const inPlay = t.players.filter((p) => p.state === "in"); for (const p of t.players) { assert.ok(p.dice >= 0 && p.dice <= settings.dice); assert.equal(p.state === "in", p.dice > 0); }
      if (first) { first = null; const now = new Map(inPlay.map((p) => [p.id, p.dice])); if (before) { let moved = 0; for (const [k, n] of before) if (now.has(k)) moved += Math.abs(now.get(k) - n); assert.ok(moved <= 1); for (const k of now.keys()) assert.ok(before.has(k)); } before = now; }
      if (rng() < 0.004) { const who = t.players[pick(t.players.length)]; if (!who.left) { removePlayer(t, who.id, ctx); left++; } continue; }
      if (rng() < 0.004 && t.players.length < 8) { const used = new Set(t.players.map((p) => p.spot)); addPlayer(t, `q${id++}`, [0, 1, 2, 3, 4, 5, 6, 7].find((s) => !used.has(s))); continue; }
      if (t.phase === "bid") {
        const who = t.turn.id, view = viewFor(t, who), move = botMove(view, who, rng), wait = botDelay(view, who, rng);
        assert.ok(wait > 500 && wait < 7000); assert.ok(t.players.some((p) => p.id === who && p.state === "in" && !p.left));
        const out = act(t, who, move, ctx); assert.ok(out.ok, JSON.stringify([move, out, view.bids.at(-1)]));
        if (move.move !== "bid") {
          calls++; if (t.reveal.right) right++; if (move.move === "exact") exacts++;
          const { bid, count } = t.reveal, all = truth.cups.flatMap((c) => c.dice); assert.equal(count, all.filter((d) => d === bid.face || (settings.ones && d === 1)).length);
        }
      } else { ctx.now = nextDeadline(t); tick(t, ctx); }
    }
    if (t.phase === "over") { assert.ok(t.players.some((p) => p.id === t.winner && p.place === 1 && p.dice > 0)); assert.equal(t.players.filter((p) => p.state === "in").length, 1); }
  }
  assert.ok(left > 50 && games > 150, `${games} games, ${left} left`); assert.ok(exacts > 5, `${exacts} exact calls`);
  assert.ok(right / calls > 0.4 && right / calls < 0.8, `bots are right in ${(right / calls * 100).toFixed(0)}% of ${calls} calls`);
});

test("bots beat somebody who bids and calls without looking", () => {
  let won = 0; const games = 300;
  for (let g = 0; g < games; g++) {
    const t = createTable({ settings: { dice: 3 } }), ctx = { now: 0, pick: (n) => Math.floor(Math.random() * n), roll: (l, w) => rollCups(l, w) };
    addPlayer(t, "bot", 0); addPlayer(t, "blind", 1); start(t, ctx);
    while (t.phase !== "over") {
      if (t.phase !== "bid") { ctx.now = nextDeadline(t); tick(t, ctx); continue; }
      const id = t.turn.id, last = t.bids.at(-1) ?? null;
      if (id === "bot") act(t, id, botMove(viewFor(t, id), id, Math.random), ctx);
      else if (last && (Math.random() < 0.35 || (last.count === viewFor(t, null).total && last.face === 6))) act(t, id, { move: "liar" }, ctx);
      else act(t, id, { move: "bid", ...suggest([3], last, viewFor(t, null).total, true) }, ctx);
    }
    if (t.winner === "bot") won++;
  }
  assert.ok(won / games > 0.62, `the bot won ${won} of ${games}`);
});

test("a bot decides from its own dice and the bids: other dice in the state change nothing", () => {
  const make = (other) => { const t = createTable(); addPlayer(t, "bot", 0); addPlayer(t, "x", 1); const ctx = { now: 0, pick: () => 0, roll: (label, w) => ({ cups: w.map((c) => ({ id: c.id, dice: c.id === "bot" ? [2, 2, 5, 6, 1] : other })), proof: { label, seal: "s", salt: "t" } }) }; start(t, ctx); ctx.now = 9999; tick(t, ctx); return botMove(viewFor(t, "bot"), "bot", () => 0.4); };
  assert.deepEqual(make([1, 1, 1, 1, 1]), make([3, 3, 4, 4, 4]));
});
