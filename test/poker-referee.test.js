// The referee's hand-worked examples, and a short run of random tables through the engine.
// The long run is by hand: node test/poker-referee.mjs src/poker.js --tables 2000
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { examples, playTable } from "./poker-referee.mjs";

const engine = new URL("../src/poker.js", import.meta.url);

test("the referee agrees with the hands worked out on paper", () => {
  assert.ok(examples() >= 36);
});

test("the engine and the referee agree on random tables, to the last chip", { skip: !existsSync(engine) && "no engine here yet" }, async (t) => {
  const E = await import(engine.href), seed = Date.now() % 1e6;
  let hands = 0, actions = 0;
  for (let i = 0; i < 12; i++) {
    try {
      const seen = playTable(E, `${seed}:${i}`);
      hands += seen.hands; actions += seen.actions;
    } catch (e) { assert.fail(`${e.kind}: ${e.message}\nplay again: node test/poker-referee.mjs src/poker.js --only ${seed}:${i}\n${e.story?.join("\n")}`); }
  }
  t.diagnostic(`seed ${seed}: ${hands} hands, ${actions} actions, no difference`);
});
