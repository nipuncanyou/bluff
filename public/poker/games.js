// The kinds of poker this table deals. Used by the server and by the page, so both always mean the same.
//   cards  of your own.   use  how many of them your hand takes: [fewest, most]
//   from   the lowest card in the deck (2 if not given).   flush  a flush beats a full house
//   wild   2s stand for any card.   low  "only": the lowest hand wins, "half": the lowest gets half the pot
//   most   players the deck is enough for.   more  not one of the four in the mix
//   boards how many boards lie on the table (1 if not given).   up  how many of your cards lie face up for everybody
//   blind  how many of your cards everybody sees except you, until the hand is over
//   set    no card is used twice: each board gets two cards of your own, chosen by you after the last card
//   win    with three boards, "majority": whoever takes two of them takes the whole pot. Otherwise every board pays its part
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
  triple: { name: "3 Board Majority", cards: 6, use: [0, 2], boards: 3, set: true, win: "majority", most: 6, more: true, line: "Two cards for each board, none used twice. Win two boards to take it all.", how: "You get six cards, and three boards are dealt. After the last card you give each board two of your cards, so no card is used twice. Each pair plays its own board like Hold'em. Whoever wins two of the three boards takes the whole pot. A tied board counts for nobody, and if nobody wins two, each board pays a third." },
  triplesplit: { name: "3 Board Split", cards: 6, use: [0, 2], boards: 3, set: true, win: "split", most: 6, more: true, line: "Two cards for each board, none used twice. Each board pays a third.", how: "You get six cards, and three boards are dealt. After the last card you give each board two of your cards, so no card is used twice. Each pair plays its own board like Hold'em, and each board pays a third of the pot." },
  twoboards: { name: "2 Board Split", cards: 4, use: [0, 2], boards: 2, set: true, win: "split", more: true, line: "Two cards for each board, none used twice. Each board pays half.", how: "You get four cards, and two boards are dealt. After the last card you give each board two of your cards, so no card is used twice. Each pair plays its own board like Hold'em, and each board pays half the pot." },
  doubleholdem: { name: "Double Hold'em", cards: 2, use: [0, 2], boards: 2, win: "split", more: true, line: "Two boards at once. Your two cards play both. Each pays half.", how: "Hold'em with two boards from the first card on. Your two cards play both boards, and each board pays half the pot." },
  doubleomaha: { name: "Double Omaha", cards: 4, use: [2, 2], boards: 2, win: "split", more: true, line: "Two boards at once. Exactly two of your cards on each. Each pays half.", how: "Omaha with two boards from the first card on. On each board your hand is exactly two of your four cards with three of that board. You may use the same two on both. Each board pays half the pot." },
  tripleholdem: { name: "Triple Hold'em", cards: 2, use: [0, 2], boards: 3, win: "majority", more: true, line: "Three boards at once. Your two cards play all three. Win two to take it all.", how: "Hold'em with three boards from the first card on. Your two cards play all of them. Whoever wins two of the three boards takes the whole pot. A tied board counts for nobody, and if nobody wins two, each board pays a third." },
  doubleomaha5: { name: "Double Five-card Omaha", cards: 5, use: [2, 2], boards: 2, win: "split", more: true, line: "Two boards, five cards each. Exactly two of yours on each. Each pays half.", how: "Five-card Omaha with two boards from the first card on. On each board your hand is exactly two of your five cards with three of that board, and each board pays half the pot." },
  pirateomaha: { name: "Pirate Omaha", cards: 4, use: [2, 2], up: 2, more: true, line: "Omaha with two of your four cards face up for everybody.", how: "Omaha with half of your hand open: two of your cards are dealt face down and two face up for the whole table. Your hand is exactly two of your four cards with three of the middle." },
  pirate: { name: "Pirate", cards: 2, use: [0, 2], up: 1, more: true, line: "One of your cards lies face up for everybody to see.", how: "Hold'em with one eye open: your first card is dealt face down and only you see it, your second is dealt face up for the whole table. Everything else is Hold'em." },
  blindman: { name: "Blind Man's Bluff", cards: 2, use: [0, 2], blind: 2, more: true, line: "Everybody sees your cards except you.", how: "Hold'em the wrong way round: you see the cards of all the others, and your own stay face down until the end. Watch how people bet against you: they know what you hold, and you do not." },
  halfblind: { name: "Half Blind", cards: 2, use: [0, 2], blind: 1, more: true, line: "You see one of your cards. Everybody else sees the other one.", how: "Hold'em with one card only you see, and one that everybody sees except you. It is turned over for you when the hand is over." },
  doublepirate: { name: "Double Pirate", cards: 2, use: [0, 2], up: 1, boards: 2, win: "split", more: true, line: "One card face up, and two boards. Each pays half.", how: "Pirate with two boards from the first card on. One of your two cards lies open for everybody, and both cards play on both boards. The best hand on each board takes half of the pot." },
  doubleshort: { name: "Double Short Deck", cards: 2, use: [0, 2], from: 6, flush: true, boards: 2, win: "split", more: true, line: "Short deck on two boards. A-6-7-8-9 is a straight. Each board pays half.", how: "Hold'em without the 2s, 3s, 4s and 5s, with two boards from the first card on. Your two cards play both, and the best hand on each board takes half of the pot. A flush beats a full house, and A-6-7-8-9 is a straight." },
  doublewild: { name: "Double Deuces", cards: 2, use: [0, 2], wild: true, boards: 2, win: "split", more: true, line: "Every 2 can be any card, and there are two boards. Each pays half.", how: "Deuces wild with two boards from the first card on. Your two cards play both, and the best hand on each board takes half of the pot. Five of a kind beats everything." },
  wildpineapple: { name: "Wild Pineapple", cards: 3, use: [0, 2], wild: true, more: true, line: "Three cards each, use two at most. Every 2 can be any card.", how: "Pineapple where each 2, yours or in the middle, stands for whatever card helps your hand most. Your hand uses two of your three cards at most. Five of a kind beats everything." },
  lowpineapple: { name: "Lowball Pineapple", cards: 3, use: [0, 2], low: "only", more: true, line: "Three cards each, use two at most. The worst hand wins.", how: "Pineapple upside down: the lowest five cards take the pot. Pairs, straights and flushes count against you, and an Ace is always high. Your hand uses two of your three cards at most." },
});
export const MODES = Object.freeze({
  mix: { name: "Mix", line: "Hold'em, Omaha, Short deck and Pineapple in turn." },
  choice: { name: "Dealer's choice", line: "Whoever has the dealer button picks the game for that hand." },
  every: { name: "Every game", line: "A new game each hand, 30 in all with up to 6 players. A tournament ends after the last one." },
});
/** The four everybody knows. The mix goes through these. */
export const mainOf = Object.freeze(Object.keys(KINDS).filter((k) => !KINDS[k].more)), moreOf = Object.freeze(Object.keys(KINDS).filter((k) => KINDS[k].more));
/** How the games are laid out wherever one is picked. */
export const GROUPS = Object.freeze([
  { name: "Classics", games: mainOf },
  { name: "Party", games: ["blindman", "halfblind", "pirate", "pirateomaha", "doublepirate"] },
  { name: "Boards", games: ["triple", "triplesplit", "twoboards", "doubleholdem", "tripleholdem", "doubleomaha", "doubleomaha5", "doubleshort", "doublewild"] },
  { name: "Hold'em", games: ["superholdem", "greek", "royal", "wild", "wildpineapple", "lowball", "lowpineapple"] },
  { name: "Omaha", games: ["omaha5", "omaha6", "hilo", "bigo", "shortomaha"] },
]);
/** Every game, one after another: the order they are laid out in. */
export const everyOf = Object.freeze(GROUPS.flatMap((g) => g.games));
export const boardsIn = (g) => KINDS[g]?.boards ?? 1;
export const kindsOf = Object.freeze(Object.keys(KINDS)), gamesOf = Object.freeze([...kindsOf, ...Object.keys(MODES)]);
export const gameName = (g) => (KINDS[g] ?? MODES[g] ?? KINDS.holdem).name;
/** Cards of your own. */
export const cardsIn = (g) => KINDS[g]?.cards ?? 2;
/** How many cards the deck of this game has. */
export const deckOf = (g) => (15 - (KINDS[g]?.from ?? 2)) * 4;
/** Whether the deck is enough for this many players. */
export const fits = (g, players) => players <= (KINDS[g]?.most ?? 8);
/** A second board needs eight more cards. A pot that is already split is not split again. */
export const canTwice = (g, players) => KINDS[g]?.low !== "half" && boardsIn(g) < 2 && players * cardsIn(g) + 16 <= deckOf(g);
