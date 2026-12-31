// What counts as a big bet and a great hand: the table and the words on it have to agree.
/** At least ten big blinds, and at least half of what lay on the table before it. */
export function bigBet(prev, view, put) {
  const bb = view.settings?.bigBlind ?? 10, before = (prev?.players ?? []).reduce((n, p) => n + p.total, 0);
  return put >= bb * 10 && put * 2 >= before;
}
export const isGreat = (name) => /^(five of a kind|royal flush|straight flush|four of a kind|full house|flush)\b/i.test(name ?? "");
/** Four of a kind or better, by one player in one pot: its five cards leave the table for a moment. */
export const isMonster = (results) => results?.length === 1 && results[0].winners.length === 1 && /^(five of a kind|royal flush|straight flush|four of a kind)\b/i.test(results[0].winners[0].name ?? "");
