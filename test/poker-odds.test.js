import test from "node:test";
import assert from "node:assert/strict";
import { odds, percent } from "../public/poker/odds.js";
import { rank } from "../src/poker-hands.js";
const near = (x, y) => assert.ok(Math.abs(x - y) < 0.0006, `${x} is not ${y}`);

test("known match-ups before the flop come out right", () => {
  const t = Date.now(), [aa, kk] = odds([["AS", "AH"], ["KD", "KC"]]);
  console.log("two hands before the flop:", Date.now() - t, "ms", aa, kk);
  near(aa.win + kk.win + aa.tie, 1); near(aa.win, 0.81065); near(aa.tie, 0.00382); // the same count with the game's own scorer over all 1,712,304 boards
});
test("the same as the game's own scorer, on every board that can come", () => {
  const all = [..."SHDC"].flatMap((s) => ["A", "K", "Q", "J", "10", 9, 8, 7, 6, 5, 4, 3, 2].map((r) => r + s));
  let seed = 5; const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 60; round++) {
    const d = [...all]; for (let i = d.length - 1; i; i--) { const j = rnd(i + 1); [d[i], d[j]] = [d[j], d[i]]; }
    const n = 2 + rnd(5), hands = Array.from({ length: n }, () => d.splice(0, 2)), board = d.splice(0, [3, 4, 4, 5][round % 4]);
    const win = Array(n).fill(0), tie = Array(n).fill(0); let boards = 0;
    const count = (b) => { const s = hands.map((h) => rank([...h, ...b]).score), top = Math.max(...s), w = s.flatMap((x, i) => (x === top ? [i] : [])); for (const i of w) (w.length > 1 ? tie : win)[i]++; boards++; };
    const go = (b, from) => { if (b.length === 5) return count(b); for (let i = from; i < d.length; i++) go([...b, d[i]], i + 1); };
    go(board, 0);
    assert.deepEqual(odds(hands, board), hands.map((_, i) => ({ win: win[i] / boards, tie: tie[i] / boards })), JSON.stringify([hands, board]));
  }
});
test("every hand scores in the same order as the game's own scorer", () => {
  const all = [..."SHDC"].flatMap((s) => ["A", "K", "Q", "J", "10", 9, 8, 7, 6, 5, 4, 3, 2].map((r) => r + s));
  let seed = 11; const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let k = 0; k < 60000; k++) {
    const d = [...all], take = () => d.splice(rnd(d.length), 1)[0], hands = [[take(), take()], [take(), take()]], board = Array.from({ length: 5 }, take);
    const [a, b] = hands.map((h) => rank([...h, ...board]).score), [x, y] = odds(hands, board);
    assert.equal(Math.sign(a - b), Math.sign(x.win - y.win), JSON.stringify([hands, board]));
    if (a === b) assert.equal(x.tie, 1);
  }
});
test("a share is never called certain before it is", () => {
  assert.deepEqual([0, 0.004, 0.5, 0.996, 1].map(percent), ["0%", "<1%", "50%", ">99%", "100%"]);
});

// ---- Omaha and two boards, against the game's own scorer
const DECK = [..."SHDC"].flatMap((s) => ["A", "K", "Q", "J", "10", 9, 8, 7, 6, 5, 4, 3, 2].map((r) => r + s));
const mixer = (seed) => { const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n; return { rnd, deck: () => { const d = [...DECK]; for (let i = d.length - 1; i; i--) { const j = rnd(i + 1); [d[i], d[j]] = [d[j], d[i]]; } return d; } }; };
/** The best of exactly two of the hand with exactly three of the board, the slow way. */
function omahaScore(own, board) {
  let top = 0;
  for (let a = 0; a < 3; a++) for (let b = a + 1; b < 4; b++) for (let i = 0; i < 3; i++) for (let j = i + 1; j < 4; j++) for (let k = j + 1; k < 5; k++) top = Math.max(top, rank([own[a], own[b], board[i], board[j], board[k]]).score);
  return top;
}
const plain = (own, board) => (own.length === 4 ? omahaScore(own, board) : rank([...own, ...board]).score);
/** [win, tie] of every player on one finished board. */
const settle = (hands, board) => { const s = hands.map((h) => plain(h, board)), top = Math.max(...s), many = s.filter((x) => x === top).length; return s.map((x) => [+(x === top && many === 1), +(x === top && many > 1)]); };
const same = (a, b, what) => a.forEach((x, i) => { for (const k of ["win", "tie"]) assert.ok(Math.abs(x[k] - b[i][k]) < 1e-9, `${what}: ${k} of ${i} is ${x[k]}, not ${b[i][k]}`); });

test("Omaha from the flop on: the same as every board counted with the game's own scorer", () => {
  const { rnd, deck } = mixer(23);
  for (let round = 0; round < 40; round++) {
    const d = deck(), n = 2 + rnd(5), hands = Array.from({ length: n }, () => d.splice(0, 4)), board = d.splice(0, [4, 5, 4, 3][round % 4]), sums = hands.map(() => ({ win: 0, tie: 0 }));
    let boards = 0;
    const go = (b, from) => { if (b.length === 5) { settle(hands, b).forEach(([w, t], i) => { sums[i].win += w; sums[i].tie += t; }); return void boards++; } for (let i = from; i < d.length; i++) go([...b, d[i]], i + 1); };
    go(board, 0);
    same(odds(hands, board), sums.map((s) => ({ win: s.win / boards, tie: s.tie / boards })), JSON.stringify([hands, board]));
  }
});
test("Omaha: 20,000 finished boards score in the order of the game's own scorer", () => {
  const { deck, rnd } = mixer(77);
  for (let k = 0; k < 20000; k++) {
    const d = deck(), s = "SHDC"[rnd(4)]; if (k % 2) d.sort((a, b) => (b.endsWith(s) - a.endsWith(s)) * (rnd(3) ? 1 : 0)); // many flushes
    const hands = [d.splice(rnd(9), 4), d.splice(rnd(9), 4)], board = d.splice(rnd(6), 5);
    assert.deepEqual(odds(hands, board).map((x) => [x.win, x.tie]), settle(hands, board), JSON.stringify([hands, board]));
  }
});
/** Time this process really worked, in ms: a busy computer does not make it longer. */
const cpu = () => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };
test("Omaha before the flop: every board is counted, quickly, and agrees with a large sample", () => {
  const { deck } = mixer(5), hands = [["AS", "AH", "KS", "KH"], ["8D", "7D", "6C", "5C"]];
  let slow = 0;
  for (const n of [2, 3, 5, 8]) { const d = deck(), t = cpu(), list = odds(Array.from({ length: n }, () => d.splice(0, 4))), ms = cpu() - t; slow = Math.max(slow, ms); assert.ok(list.reduce((x, p) => x + p.win, 0) <= 1 + 1e-9); console.log(`Omaha before the flop, ${n} hands: ${ms.toFixed(0)} ms`); }
  assert.ok(slow < 1500, slow + " ms");
  const got = odds(hands), N = 12000; let win = 0, tie = 0;
  for (let k = 0; k < N; k++) { const [[w, t]] = settle(hands, deck().filter((c) => !hands.flat().includes(c)).slice(0, 5)); win += w; tie += t; }
  assert.ok(Math.abs(got[0].win - win / N) < 0.02 && Math.abs(got[0].tie - tie / N) < 0.01, JSON.stringify([got[0], win / N]));
  assert.deepEqual(odds(hands), got);
});
test("two boards: the average over every way both can come out of one deck", () => {
  const { rnd, deck } = mixer(41);
  for (let round = 0; round < 24; round++) {
    const omaha = round % 2, d = deck(), n = 2 + rnd(3), hands = Array.from({ length: n }, () => d.splice(0, omaha ? 4 : 2)), shared = d.splice(0, [3, 4][round >> 1 & 1]);
    // the river of both, or the river of both after two different turns
    const board = shared.length === 4 ? shared : [...shared, d.pop()], board2 = shared.length === 4 ? [...shared] : [...shared, d.pop()], sums = hands.map(() => ({ win: 0, tie: 0 }));
    let ways = 0;
    for (const a of d) for (const b of d) if (a !== b) { for (const s of [settle(hands, [...board, a]), settle(hands, [...board2, b])]) s.forEach(([w, t], i) => { sums[i].win += w / 2; sums[i].tie += t / 2; }); ways++; }
    same(odds(hands, board, { board2 }), sums.map((s) => ({ win: s.win / ways, tie: s.tie / ways })), JSON.stringify([hands, board, board2]));
  }
  const one = [["AS", "AH"], ["KD", "KC"]];
  assert.deepEqual(odds(one, ["2S", "3D", "9C", "JH", "4C"], { board2: ["2S", "3D", "9C", "KH", "4H"] }), [{ win: 0.5, tie: 0 }, { win: 0.5, tie: 0 }]);
});
test("cards given twice or hands of the wrong size are refused", () => {
  assert.throws(() => odds([["AS", "AH"], ["AS", "KC"]]), /twice/);
  assert.throws(() => odds([["AS", "AH"], ["KD", "KC"]], ["2S", "3S", "4S"], { board2: ["2S", "3S", "KD"] }), /twice/);
  assert.throws(() => odds([["AS", "AH", "2D", "3D"], ["KD", "KC"]]), /4 cards/);
});
