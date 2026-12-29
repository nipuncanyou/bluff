// Every game on the wall, in order. A new game is one more entry: the wall, the poster sizes and the join form follow.
//   page: its own front page.  table: where its tables live.  ink: red, black, green or white.
//   em: how wide its name sets, in ems, in wide and in narrow capitals. test/lobby-a.mjs prints the right numbers when they are off.
//   art: which graphic from posters.js, and the cards it is made of. "giant" works for any game with one card.
export const GAMES = [
  { id: "bluff", name: "Bluff", page: "/bluff", table: "/r/", players: "2 to 10", line: "Lie about your cards. Catch the liars.", ink: "red", em: [4.14, 2.17], art: ["cut", "KS", "7D"] },
  { id: "blackjack", name: "Blackjack", page: "/blackjack", table: "/b/", players: "1 to 6", line: "Get to 21. Beat the dealer.", ink: "black", em: [7.82, 4.4], art: ["inside", "KH"] },
  { id: "poker", name: "Poker", page: "/poker", table: "/p/", players: "2 to 8", line: "Texas Hold'em. Win the pot.", ink: "green", em: [4.52, 2.48], art: ["stairs", "10H", "JH", "QH", "KH", "AH"] },
];
