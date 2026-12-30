// The best move, against the published basic strategy for many decks: dealer stands on all 17s, double after a split.
import test from "node:test";
import assert from "node:assert/strict";
import { bestMove, worth } from "../public/blackjack/best.js";
const UP = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "A"], c = (r, s = "S0") => r + s;
const row = (a, b, can) => UP.map((u) => ({ hit: "H", stand: "S", double: "D", split: "P" })[bestMove([c(a), c(b, "H1")], c(u, "D2"), can)]).join("");
const all = { double: true, split: false }, pair = { double: true, split: true }, plain = { double: false, split: false };
test("hard hands", () => {
  const want = { "3 5": "HHHHHHHHHH", "4 5": "HDDDDHHHHH", "4 6": "DDDDDDDDHH", "5 6": "DDDDDDDDDH", "10 2": "HHSSSHHHHH", "10 3": "SSSSSHHHHH", "10 4": "SSSSSHHHHH", "10 5": "SSSSSHHHHH", "10 6": "SSSSSHHHHH", "10 7": "SSSSSSSSSS" };
  for (const [k, w] of Object.entries(want)) assert.equal(row(...k.split(" "), all), w, k);
});
// Two near-ties where many printed charts double: ace and 2 against a 5, ace and 4 against a 4. Counted with every rank equally
// likely, hitting is better there, by less than a hundredth of a bet.
test("hands with an ace", () => {
  const want = { "A 2": "HHHHDHHHHH", "A 3": "HHHDDHHHHH", "A 4": "HHHDDHHHHH", "A 5": "HHDDDHHHHH", "A 6": "HDDDDHHHHH", "A 7": "SDDDDSSHHH", "A 8": "SSSSSSSSSS", "A 9": "SSSSSSSSSS" };
  for (const [k, w] of Object.entries(want)) assert.equal(row(...k.split(" "), all), w, k);
});
test("pairs", () => {
  const want = { "2 2": "PPPPPPHHHH", "3 3": "PPPPPPHHHH", "4 4": "HHHPPHHHHH", "5 5": "DDDDDDDDHH", "6 6": "PPPPPHHHHH", "7 7": "PPPPPPHHHH", "8 8": "PPPPPPPPPP", "9 9": "PPPPPSPPSS", "10 K": "SSSSSSSSSS", "A A": "PPPPPPPPPP" };
  for (const [k, w] of Object.entries(want)) assert.equal(row(...k.split(" "), pair), w, k);
});
test("a move that is not allowed is never named", () => {
  assert.equal(bestMove(["5S0", "6S0"], "6H0", plain), "hit"); assert.equal(bestMove(["8S0", "8H0"], "6H0", plain), "stand");
  assert.deepEqual(Object.keys(worth(["8S0", "8H0"], "6H0", plain)), ["stand", "hit"]);
});
