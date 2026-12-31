// What counts as a big bet and a great hand: the table and the words on it have to agree.
/** At least ten big blinds, and at least half of what lay on the table before it. */
export function bigBet(prev, view, put) {
  const bb = view.settings?.bigBlind ?? 10, before = (prev?.players ?? []).reduce((n, p) => n + p.total, 0);
  return put >= bb * 10 && put * 2 >= before;
}
export const isGreat = (name) => /^(five of a kind|royal flush|straight flush|four of a kind|full house|flush)\b/i.test(name ?? "");
