// Reading a result out loud: what beat what.
const low = (t) => t[0].toLowerCase() + t.slice(1);
const kind = (n) => (n.startsWith("Pair of") ? "Pair" : / high$/.test(n) && !n.includes(",") ? "High card" : n.split(",")[0]);
/** "Flush beats pair of 9s". The same kind of hand: only the part that differs. */
export function why(winner, loser) {
  if (winner === loser) return "Same hand, higher side card";
  const a = kind(winner), b = kind(loser), short = (n) => n.split(",")[0];
  if (a !== b) return `${short(winner)} beats ${low(short(loser)).replace(/^(ace|king|queen|jack) high/, (t) => t[0].toUpperCase() + t.slice(1))}`;
  const x = winner.split(", ")[1] ?? winner, y = loser.split(", ")[1] ?? loser;
  return a === "Pair" ? `${x} beats ${low(y)}` : / high$/.test(x) ? `${x} beats ${y}` : `${x} beat ${y}`;
}
