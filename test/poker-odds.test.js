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
