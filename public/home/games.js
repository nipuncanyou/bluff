// Every game in the launcher, in the order of the strip. A new game is one more line here and five pictures
// (test/home-check.mjs stills): <art>-tall, <art>-tall-last, <art>-wide, <art>-wide-last and <art>-tile.
//   table: where its tables live.   page: its own front page.   kind and players: what a first-timer must know.
//   ground: the colour under its picture.   from: where the last card, or the last chips, come from.
export const GAMES = [
  { id: "bluff", name: "Bluff", page: "/bluff", table: "/r/", kind: "Lie about your cards", players: "2 to 10 players", art: "bluff", ground: "#C4161C", from: "translate(70%, 34%) rotate(38deg)" },
  { id: "blackjack", name: "Blackjack", page: "/blackjack", table: "/b/", kind: "Get closer to 21 than the dealer", players: "1 to 6 players", art: "blackjack", ground: "#17593F", from: "translate(74%, -46%) rotate(44deg)" },
  { id: "poker", name: "Poker", page: "/poker", table: "/p/", kind: "Texas Hold'em", players: "2 to 8 players", art: "poker", ground: "#0A0807", from: "translate(96%, 3%)" },
  { id: "teenpatti", name: "Teen Patti", page: "/teenpatti", table: "/t/", kind: "Three cards, blind or seen", players: "2 to 8 players", art: "teenpatti", ground: "#5A1626", from: "translate(70%, 30%) rotate(38deg)" },
  { id: "dice", name: "Liar's Dice", page: "/dice", table: "/d/", kind: "Bid on dice you cannot see", players: "2 to 8 players", art: "dice", ground: "#3B3C45", from: "translate(64%, 42%)" },
];
