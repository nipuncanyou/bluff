// The kinds of poker this table deals. Used by the server and by the page, so both always mean the same.
//   cards  of your own.   use  how many of them your hand takes: [fewest, most]
//   from   the lowest card in the deck (2 if not given).   flush  a flush beats a full house
//   wild   2s stand for any card.   low  "only": the lowest hand wins, "half": the lowest gets half the pot
//   most   players the deck is enough for.   more  listed under "More games"
export const KINDS = Object.freeze({
  holdem: { name: "Hold'em", cards: 2, use: [0, 2], line: "Two cards each.", how: "You get two cards of your own. Up to five more are shared in the middle. Your best five of those seven are your hand, and the best hand takes the pot." },
  omaha: { name: "Omaha", cards: 4, use: [2, 2], line: "Four cards each. Your hand uses exactly two of them.", how: "You get four cards of your own. Five more are shared in the middle. Your hand is exactly two of yours with three of the middle, and the best hand takes the pot." },
  short: { name: "Short deck", cards: 2, use: [0, 2], from: 6, flush: true, line: "No 2s to 5s. A flush beats a full house. A-6-7-8-9 is a straight.", how: "Hold'em without the 2s, 3s, 4s and 5s, so big hands come more often. A flush beats a full house, and Ace, 6, 7, 8, 9 is a straight." },
  pineapple: { name: "Pineapple", cards: 3, use: [0, 2], line: "Three cards each. Your hand uses two of them at most.", how: "You get three cards of your own and keep them all. Up to five more are shared in the middle. Your hand can use two of yours at most, and the best hand takes the pot." },
  omaha5: { name: "Five-card Omaha", cards: 5, use: [2, 2], more: true, line: "Five cards each. Your hand uses exactly two.", how: "Omaha with five cards of your own. Your hand is exactly two of yours with three of the middle, and the best hand takes the pot." },
  omaha6: { name: "Six-card Omaha", cards: 6, use: [2, 2], most: 7, more: true, line: "Six cards each. Your hand uses exactly two.", how: "Omaha with six cards of your own. Your hand is exactly two of yours with three of the middle, and the best hand takes the pot." },
  hilo: { name: "Omaha Hi-Lo", cards: 4, use: [2, 2], low: "half", more: true, line: "Best hand and best low hand split the pot.", how: "Omaha where the pot is split. Half goes to the best hand and half to the best low hand: five different cards from Ace to 8, where an Ace counts as 1 and straights and flushes do no harm. Each half uses exactly two of your cards, and they need not be the same two. If nobody has a low hand, the best hand takes it all." },
  bigo: { name: "Big O", cards: 5, use: [2, 2], low: "half", more: true, line: "Omaha Hi-Lo with five cards each.", how: "Omaha Hi-Lo with five cards of your own. Half the pot goes to the best hand and half to the best low hand: five different cards from Ace to 8, where an Ace counts as 1. Each half uses exactly two of your cards. If nobody has a low hand, the best hand takes it all." },
  shortomaha: { name: "Short-deck Omaha", cards: 4, use: [2, 2], from: 6, flush: true, most: 7, more: true, line: "Omaha without the 2s to 5s. A-6-7-8-9 is a straight.", how: "Omaha without the 2s, 3s, 4s and 5s. Your hand is exactly two of your four cards with three of the middle. A flush beats a full house, and Ace, 6, 7, 8, 9 is a straight." },
  superholdem: { name: "Super Hold'em", cards: 3, use: [0, 3], more: true, line: "Three cards each. Use any of them.", how: "You get three cards of your own. Your hand is the best five of all eight cards, so you may use all three of yours, or none." },
  greek: { name: "Greek Hold'em", cards: 2, use: [2, 2], more: true, line: "Two cards each. You must use both.", how: "Hold'em where both of your cards have to be in your hand, with exactly three of the middle." },
  royal: { name: "Royal Hold'em", cards: 2, use: [0, 2], from: 10, most: 6, more: true, line: "Only 10s up to Aces. Big hands every time.", how: "Hold'em with only the 10s, Jacks, Queens, Kings and Aces: twenty cards. The hands rank as they always do." },
  wild: { name: "Deuces wild", cards: 2, use: [0, 2], wild: true, more: true, line: "Every 2 can be any card.", how: "Hold'em where each 2, yours or in the middle, stands for whatever card helps your hand most. Five of a kind beats everything." },
  lowball: { name: "Lowball", cards: 2, use: [0, 2], low: "only", more: true, line: "The worst hand wins.", how: "Hold'em upside down: the lowest five cards take the pot. Pairs, straights and flushes count against you, and an Ace is always high. The best hand there is: 2, 3, 4, 5, 7." },
});
export const MODES = Object.freeze({
  mix: { name: "Mix", line: "Hold'em, Omaha, Short deck and Pineapple in turn." },
  choice: { name: "Dealer's choice", line: "Whoever has the dealer button picks the game for that hand." },
});
/** The four everybody knows. The mix goes through these. */
export const mainOf = Object.freeze(Object.keys(KINDS).filter((k) => !KINDS[k].more)), moreOf = Object.freeze(Object.keys(KINDS).filter((k) => KINDS[k].more));
export const kindsOf = Object.freeze(Object.keys(KINDS)), gamesOf = Object.freeze([...kindsOf, ...Object.keys(MODES)]);
export const gameName = (g) => (KINDS[g] ?? MODES[g] ?? KINDS.holdem).name;
/** Cards of your own. */
export const cardsIn = (g) => KINDS[g]?.cards ?? 2;
/** How many cards the deck of this game has. */
export const deckOf = (g) => (15 - (KINDS[g]?.from ?? 2)) * 4;
/** Whether the deck is enough for this many players. */
export const fits = (g, players) => players <= (KINDS[g]?.most ?? 8);
/** A second board needs eight more cards. A pot that is already split is not split again. */
export const canTwice = (g, players) => KINDS[g]?.low !== "half" && players * cardsIn(g) + 16 <= deckOf(g);
