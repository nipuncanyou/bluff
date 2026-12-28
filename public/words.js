export const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const ONE = { A: "Ace", 2: "Two", 3: "Three", 4: "Four", 5: "Five", 6: "Six", 7: "Seven", 8: "Eight", 9: "Nine", 10: "Ten", J: "Jack", Q: "Queen", K: "King" };

export const REACTIONS = ["Liar", "Trust me", "No way", "Too easy", "Hurry up", "Ouch"];

export const rankOf = (card) => card.slice(0, -2);
export const suitOf = (card) => card.at(-2);
export const rankName = (rank, n = 1) => (n === 1 ? ONE[rank] : rank === "6" ? "Sixes" : ONE[rank] + "s");
export const claim = (n, rank) => `${n} ${rankName(rank, n)}`;
export const cards = (n) => `${n} ${n === 1 ? "card" : "cards"}`;

export function place(n) {
  const t = n % 100;
  const end = t > 10 && t < 14 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th";
  return n + end;
}
