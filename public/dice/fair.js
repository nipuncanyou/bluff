// The page's own check of a finished round. It trusts nothing the table says: it works the seal out again from the
// dice that were shown and the secret of the round, and compares it with the seal it was given before anybody saw a die.
//
//   checkRoll(roll, seal, own) -> Promise<{ ok, reason, dice }>
//
// roll   what the table opened with the cups: { label, salt, cups: [{ id, dice }] }
// seal   the seal as this page got it when the round began, never a copy that came along with the dice
// own    { id, dice } as this page saw them under its own cup, or null for somebody who only watched
//
// What this proves: no die was changed after the roll. What it cannot prove is that the roll itself was left to chance.
import { digest } from "../blackjack/fair.js";

export async function checkRoll(roll, seal, own = null) {
  const bad = (reason) => ({ ok: false, reason, dice: 0 });
  try {
    const { label, salt, cups } = roll ?? {};
    if (typeof seal !== "string" || !/^[0-9a-f]{64}$/.test(seal)) return bad("This page has no seal from the start of the round.");
    if (typeof label !== "string" || typeof salt !== "string" || !/^[0-9a-f]{64}$/.test(salt)) return bad("The secret of the round is missing.");
    if (!Array.isArray(cups) || !cups.every((c) => typeof c?.id === "string" && Array.isArray(c.dice) && c.dice.length && c.dice.every((d) => Number.isInteger(d) && d >= 1 && d <= 6))) return bad("The dice could not be read.");
    if ((await digest(`${label}|${cups.map((c) => `${c.id}:${c.dice.join("")}`).join(",")}|${salt}`)) !== seal) return bad("The dice do not match the seal from before the first bid.");
    if (own && cups.find((c) => c.id === own.id)?.dice.join("") !== own.dice.join("")) return bad("Your own dice are not the ones you saw under your cup.");
    return { ok: true, reason: "", dice: cups.reduce((n, c) => n + c.dice.length, 0) };
  } catch { return bad("The check could not be finished."); }
}
