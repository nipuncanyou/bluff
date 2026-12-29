// The roll, and the proof that no die was changed after it.
//
// Every round has a secret of its own: 32 bytes from the system's random source. Before anybody sees a die the
// table is sent the seal of the whole roll:
//
//   seal = sha256(label + "|" + "id:dice" for every cup, joined with "," + "|" + salt)
//
// label is "game.round", so a roll cannot be used twice. The salt makes the seal impossible to guess from. All cups
// are lifted at the end of a round, and only then do the salt and the whole roll go out, so anybody can work the seal
// out again. If a round is broken off without a reveal its salt is never sent.
import { createHash, randomBytes, randomInt } from "node:crypto";

export const sealText = (label, cups, salt) => `${label}|${cups.map((c) => `${c.id}:${c.dice.join("")}`).join(",")}|${salt}`;

/**
 * Rolls every cup. `wants` is [{id, n}]. Each die is one whole number of its own from the system's random source, so
 * all six faces are exactly as likely. `pick(6)` must give 0 to 5; it is only ever replaced in tests.
 */
export function rollCups(label, wants, pick = randomInt) {
  const cups = wants.map(({ id, n }) => ({ id, dice: Array.from({ length: n }, () => pick(6) + 1) }));
  const salt = randomBytes(32).toString("hex");
  return { cups, proof: { label, salt, seal: createHash("sha256").update(sealText(label, cups, salt)).digest("hex") } };
}
