import test from "node:test";
import assert from "node:assert/strict";
import { why } from "../public/poker/read.js";

test("a result says what it beat", () => {
  assert.equal(why("Flush, Ace high", "Pair of 9s"), "Flush beats pair of 9s");
  assert.equal(why("Pair of Kings", "Ace high"), "Pair of Kings beats Ace high");
  assert.equal(why("Pair of Kings", "Pair of 9s"), "Pair of Kings beats pair of 9s");
  assert.equal(why("Two pair, Kings and 7s", "Two pair, Queens and 9s"), "Kings and 7s beat Queens and 9s");
  assert.equal(why("Straight, Ace high", "Straight, 9 high"), "Ace high beats 9 high");
  assert.equal(why("Straight flush, 9 high", "Straight, 9 high"), "Straight flush beats straight");
  assert.equal(why("Pair of Kings", "Pair of Kings"), "Same hand, higher side card");
});
