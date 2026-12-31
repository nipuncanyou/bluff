// The kinds of poker this table deals. Used by the server and by the page, so both always mean the same.
export const KINDS = Object.freeze({
  holdem: { name: "Hold'em", cards: 2, line: "Two cards each.", how: "You get two cards of your own. Up to five more are shared in the middle. Your best five of those seven are your hand, and the best hand takes the pot." },
  omaha: { name: "Omaha", cards: 4, line: "Four cards each. Your hand uses exactly two of them.", how: "You get four cards of your own. Five more are shared in the middle. Your hand is exactly two of yours with three of the middle, and the best hand takes the pot." },
  short: { name: "Short deck", cards: 2, line: "No 2s, 3s, 4s or 5s. A flush beats a full house.", how: "Hold'em without the 2s, 3s, 4s and 5s, so big hands come more often. A flush beats a full house, and Ace, 6, 7, 8, 9 is a straight." },
  pineapple: { name: "Pineapple", cards: 3, line: "Three cards each. Your hand uses two of them at most.", how: "You get three cards of your own and keep them all. Up to five more are shared in the middle. Your hand can use two of yours at most, and the best hand takes the pot." },
});
export const MODES = Object.freeze({
  mix: { name: "Mix", line: "All four games in turn. A new one each round of the table." },
  choice: { name: "Dealer's choice", line: "Whoever has the dealer button picks the game for that hand." },
});
export const kindsOf = Object.freeze(Object.keys(KINDS)), gamesOf = Object.freeze([...kindsOf, ...Object.keys(MODES)]);
export const gameName = (g) => (KINDS[g] ?? MODES[g] ?? KINDS.holdem).name;
/** Cards of your own. */
export const cardsIn = (g) => KINDS[g]?.cards ?? 2;
