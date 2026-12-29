/* Every game on the site, in the order it is dealt. A new game is one more entry.
   suit: ink, red or green, the colour of its card. art: its own face; without one the card
   shows a pip for every seat, so a new game looks finished before anyone draws for it.
   table: where its tables live. page: its own front page. */
export const GAMES = [
  { id: "bluff", name: "Bluff", suit: "red", art: "/lobby-c/bluff.svg", kind: "Lying game", seats: [2, 10], page: "/bluff", table: "/r/",
    how: ["Lay cards face down and say what they are. You may lie.", "Think it is a lie? Call it. Whoever is wrong takes the pile.", "First to run out of cards wins."] },
  { id: "blackjack", name: "Blackjack", suit: "ink", art: "/lobby-c/blackjack.svg", kind: "Beat the dealer", seats: [1, 6], page: "/blackjack", table: "/b/",
    how: ["Get closer to 21 than the dealer.", "Take cards one by one. Go over 21 and you lose.", "An ace with a ten or a face card pays 3 to 2."] },
  { id: "poker", name: "Poker", suit: "green", art: "/lobby-c/poker.svg", kind: "Texas Hold'em", seats: [2, 8], page: "/poker", table: "/p/",
    how: ["Two cards are yours. Five on the table are for everyone.", "Bet, raise or fold as they come out.", "Best five cards take the pot. So does scaring everyone off."] },
];
