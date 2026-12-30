// The page's own check of a Bluff deal. Before a game the table sends a seal: a code only this order of the deck can
// make. The order itself comes out when the game is over, because until then it would tell everybody who holds what.
// This page keeps the seal and the hand it began with, and compares both with that order. It trusts its own memory.
import { load, save } from "./store.js";
import { check } from "./blackjack/fair.js";

let book = null, key = "", done = "";
export let result = null; // { no, ok, reason, early, mine }
const keep = () => save(key, JSON.stringify(book));

/** The seal comes by itself, before any message that holds a card. */
export function sealed(roomId, m) { key = "deal." + roomId; book = { no: m.no, seal: m.seal, early: true, start: null }; keep(); }

/** Every new state of the table. Calls again() when a check has finished. */
export function watch(room, again) {
  const f = room.fair, g = room.game;
  if (!f || !g) return;
  key = "deal." + room.id;
  if (!book) try { book = JSON.parse(load(key) || "null"); } catch { /* start again */ }
  if (book?.no !== room.gameNo) { book = { no: room.gameNo, seal: f.seal, early: false, start: null }; keep(); }
  if (f.seal !== book.seal && !book.swapped) { book.swapped = true; keep(); }
  if (book.early && !book.start && g.phase === "turn" && !g.plays.length) {
    const ids = g.players.map((p) => p.id), first = ids.indexOf(g.leaderId);
    book.start = { hand: g.hand, seat: g.hand ? (ids.indexOf(room.youId) - first + ids.length) % ids.length : null, players: ids.length };
    keep();
  }
  const id = room.id + "." + room.gameNo;
  if (f.last && done !== id) { done = id; verify(f.last, { ...book }, g.decks).then((r) => { result = r; again(r); }); }
}

export async function verify(last, mine, decks, subtle) {
  const say = (ok, reason) => ({ no: mine.no, ok, reason, early: !!mine.early, mine: !!mine.start?.hand });
  if (mine.swapped) return say(false, "The seal was changed after the deal.");
  const out = await check({ ...last, used: last.cards?.length }, [], { seal: mine.seal, decks }, subtle);
  if (!out.ok) return say(false, out.reason);
  const { hand, seat, players } = mine.start ?? {};
  if (hand) {
    const due = last.cards.filter((_, i) => i % players === seat);
    if (due.length !== hand.length || due.some((c) => !hand.includes(c))) return say(false, "The hand you were dealt is not the one in the sealed deck.");
  }
  return say(true, "");
}

export const code = () => book?.seal ?? null;
export function verdict() {
  if (!result) return "The first check runs when a game is over.";
  if (!result.ok) return `Game ${result.no} did not pass. ${result.reason}`;
  return !result.early ? `Game ${result.no}: the deck matches its seal. You came after the deal, so this page did not have the seal beforehand.`
    : result.mine ? `Game ${result.no}: the deck matches the seal from before the deal, and your first hand came from its right places.` : `Game ${result.no}: the deck matches the seal from before the deal.`;
}
