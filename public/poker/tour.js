// What a tournament shows: the clock in the bar, the list of places, the end of it, and the ready-made kinds to choose from.
// The rules are on the server, in src/poker-tour.js.
import { h } from "../vdom.js";

export const nth = (n) => n + (n % 100 > 3 && n % 100 < 21 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");
const PLACES = ["1st", "2nd", "3rd"], SPLIT = { 1: [1], 2: [0.65, 0.35], 3: [0.5, 0.3, 0.2] };
const money = (n) => Number(n).toLocaleString("en-US");

/** One tap sets all of it; every line can be changed afterwards. */
export const READY = [
  { name: "Every game", text: "A new game each hand, 30 in all with up to 6 players. Most chips after the last one wins.", wide: true, set: { game: "every", stack: 5000, levelTime: 10, rebuys: 3, late: 4, bounty: 0, paid: 3 } },
  { name: "Quick", text: "2 min levels", set: { stack: 1000, levelTime: 2, rebuys: 0, late: 1, bounty: 0, paid: 1 } },
  { name: "Normal", text: "5 min levels", set: { stack: 1500, levelTime: 5, rebuys: 0, late: 2, bounty: 0, paid: 2 } },
  { name: "Deep", text: "10 min levels", set: { stack: 5000, levelTime: 10, rebuys: 1, late: 3, bounty: 0, paid: 3 } },
  { name: "Knockout", text: "Points per head", set: { stack: 1500, levelTime: 3, rebuys: 1, late: 2, bounty: 50, paid: 1 } },
];
export const isReady = (set, r) => Object.entries(set).every(([k, v]) => r[k] === v);
/** What the places win with this many entries, in one line. */
export function prizeLine(r, n) {
  if (n < 2) return "Every entry adds 100 points.";
  const pool = Math.round(n * (100 - r.bounty)), split = SPLIT[Math.min(r.paid, n)], list = split.map((x) => Math.floor(pool * x));
  list[0] += pool - list.reduce((a, b) => a + b, 0);
  return `With ${n} players: ${[...(pool ? list.map((x, i) => `${PLACES[i]} ${money(x)}`) : []), ...(r.bounty ? [`each knockout ${r.bounty}`] : [])].join(", ")} points.`;
}

// ---- the clock ----
let skew = () => 0;
const left = (until) => { const s = Math.max(0, Math.ceil((until - Date.now() - skew()) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
export function startClock(getSkew) {
  skew = getSkew;
  setInterval(() => { for (const el of document.querySelectorAll("[data-until]")) { const t = left(Number(el.dataset.until)); if (el.firstChild && el.firstChild.data !== t) el.firstChild.data = t; } }, 500);
}
const until = (at) => h("span", { key: "until", class: "until", "data-until": String(at) }, left(at));
export function tourLine(t, narrow) {
  if (!t.on) return t.over ? ["Tournament over"] : ["Tournament"];
  return [t.next ? [`${money(t.next.smallBlind)} / ${money(t.next.bigBlind)} in `, until(t.nextAt)] : "Last level", narrow ? null : `, ${t.left} of ${t.left + t.out.length} left`];
}

// ---- the end ----
/** Read from the bottom up, one place after another, the winner last. */
export function podium(t, you) {
  const list = t.over.slice(0, 5), mine = t.over.find((x) => x.id === you), rows = mine && !list.includes(mine) ? [...list.slice(0, 4), mine] : list;
  return h("section", { key: "podium", class: "podium", "data-kind": "podium", "aria-label": "Tournament result" },
    h("h2", null, "Final places"),
    h("ol", null, rows.map((x, i) => h("li", { key: x.id, class: `p${x.place}${x.id === you ? " you" : ""}`, style: { "--wait": `${(rows.length - 1 - i) * 700 + 300}ms` } },
      h("i", null, String(x.place)), h("b", null, t.names[x.id] ?? "Somebody"), x.kos ? h("small", null, `${x.kos} out`) : null, h("strong", null, x.points ? money(x.points) : "0")))),
    h("p", null, "Points. Play chips have no money value."));
}
/** Everybody's place, and what this table has played so far. */
export function standings(t, g, you) {
  const chips = (id) => g.players.find((p) => p.id === id)?.chips ?? 0, name = (id) => t.names[id] ?? "Somebody";
  const table = Object.entries(t.scores).sort((a, b) => b[1].points - a[1].points || b[1].wins - a[1].wins);
  const line = (key, place, id, right, small) => h("li", { key, class: id === you ? "you" : null }, h("i", { class: "place" }, place), h("b", null, name(id), small ? h("small", null, small) : null), h("span", null, right));
  return [
    t.on || t.over ? h("ol", { key: "places", class: "places" },
      (t.over ? t.over.map((x) => line(x.id, String(x.place), x.id, `${money(x.points)} points`, x.kos ? `Knocked out ${x.kos}` : null))
        : [...[...t.in].sort((a, b) => chips(b) - chips(a)).map((id) => line(id, "", id, money(chips(id)), t.kos[id] ? `Knocked out ${t.kos[id]}` : null)),
          ...[...t.out].reverse().map((o) => line(o.id, String(o.place), o.id, "Out", o.by ? `By ${name(o.by)}` : null))])) : null,
    t.on && t.prizes.length ? h("p", { key: "prizes" }, `${t.prizes.map((x, i) => `${PLACES[i]} ${money(x)}`).join(", ")} points.`) : null,
    table.length ? [h("h3", { key: "h" }, "All tournaments at this table"), h("ol", { key: "table", class: "places" }, table.map(([id, s], i) => line(id, String(i + 1), id, `${money(s.points)} points`, `${s.wins} won of ${s.played}`)))] : null,
  ];
}
/** What changed since the last hand, said on the cloth when the next one begins. */
export function news(old, g, nameOf) {
  const was = old?.tour, now = g.tour, list = [];
  if (g.heat?.n > 2 && g.hand !== old?.hand && g.phase === "deal") list.push(`${nameOf(g.heat.id)} ${nameOf(g.heat.id) === "You" ? "have" : "has"} won ${g.heat.n} in a row`);
  if (!was?.on || !now) return list;
  if (now.on && g.hand !== old.hand && old.hand && g.settings.smallBlind > old.settings.smallBlind) list.push(`Blinds are now ${money(g.settings.smallBlind)} / ${money(g.settings.bigBlind)}`);
  if (now.on && now.ending && !was.ending) list.push("Last hand: most chips wins");
  if (now.on) for (const o of now.out.slice(was.out.length)) list.push(`${now.names[o.id]} is out, ${nth(o.place)}`);
  return list;
}
