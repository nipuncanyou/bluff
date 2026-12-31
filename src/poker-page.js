// What the Poker page shows between its title and its footer. Every number comes from the game's own code.
import { GROUPS, KINDS, MODES, boardsIn, cardsIn, kindsOf } from "../public/poker/games.js";
import { READY } from "../public/poker/tour.js";
import { DEFAULTS, SPOTS } from "./poker.js";
import { STEPS } from "./poker-tour.js";

const num = (n) => n.toLocaleString("en-US"), esc = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const D = DEFAULTS, blinds = (k) => `${num(D.smallBlind * k)} / ${num(D.bigBlind * k)}`, times = (n) => (n ? `${n} time${n > 1 ? "s" : ""} each` : "No"), EVERY = READY.find((r) => r.set.game === "every").set;
const places = (n) => (n > 1 ? `First ${n} places` : "Winner only");
/** What the table is opened with: the lines of the summary, for each way to play. */
const tourLines = (s) => [["Starting chips", num(s.stack)], ["Blinds", `${blinds(1)}, up every ${s.levelTime} min`], ["Joining late", s.late ? `First ${s.late} levels` : "No"], ["Buying in again", times(s.rebuys)], ["Prizes", `Points, ${places(s.paid).toLowerCase()}`]];
const LINES = { cash: [["Blinds", blinds(1)], ["Buy-in", `${num(D.minBuy)} to ${num(D.maxBuy)} chips`], ["Time to act", `${D.turnTime} seconds`]], tour: tourLines(D), every: tourLines(EVERY) };

const row = (k) => {
  const g = KINDS[k] ?? MODES[k], kind = !!KINDS[k];
  return `<label><input type="radio" name="kind" value="${k}" data-name="${esc(g.name)}" data-most="${g.most ?? SPOTS}"${k === "holdem" ? " checked" : ""}><span><span class="what"><strong>${esc(g.name)}</strong> <small>${esc(g.line)}</small></span><span class="n">${kind ? cardsIn(k) : "Varies"}</span><span class="n b">${kind ? boardsIn(k) : "Varies"}</span><span class="n">2 to ${g.most ?? SPOTS}</span></span></label>`;
};
const list = `<section class="lobby-games" aria-labelledby="pick"><div class="pickhead"><h2 id="pick">Choose the game</h2>
<fieldset id="ways"><legend>Format</legend>
<label><input type="radio" name="way" value="cash" checked><span>Cash game</span></label><label><input type="radio" name="way" value="tour"><span>Tournament</span></label></fieldset>
</div>
<div class="tabs" role="group" aria-label="Kinds of poker" hidden>${GROUPS.map((g, i) => `<button type="button" data-tab="${i}" aria-pressed="${!i}">${esc(g.name)}</button>`).join("")}</div>
<div class="cols" aria-hidden="true"><span>Game</span><span class="n">Cards</span><span class="n b">Boards</span><span class="n">Players</span></div>
<div id="kinds" role="radiogroup" aria-labelledby="pick">
${GROUPS.map((g, i) => `<div class="group" data-group="${i}"><h3>${esc(g.name)}</h3>${[...g.games, ...(i ? [] : Object.keys(MODES))].map(row).join("\n")}</div>`).join("\n")}
</div></section>`;

const ticket = (join) => `<aside class="ticket" aria-labelledby="yours"><h2 id="yours">Your table</h2>
<dl><div><dt>Format</dt><dd id="t-way">Cash game</dd></div><div><dt>Game</dt><dd id="t-game">Hold'em</dd></div><div><dt>Players</dt><dd id="t-most">2 to ${SPOTS}</dd></div></dl>
${Object.entries(LINES).map(([k, l]) => `<dl data-lines="${k}"${k === "cash" ? "" : " hidden"}>${l.map(([t, d]) => `<div><dt>${t}</dt><dd>${esc(d)}</dd></div>`).join("")}</dl>`).join("\n")}
<div class="go"><p id="picked" aria-hidden="true"><b>Hold'em</b> <span>Cash game</span></p><button type="button" id="create" class="solid" data-every="${esc(JSON.stringify(EVERY))}">Create a table</button></div>
<p class="small">You get a private link to send. The host can change all of this at the table.</p>
${join}</aside>`;

const HANDS = [
  ["Royal flush", "The five highest cards of one suit", "AS KS QS JS 10S", 5], ["Straight flush", "Five in a row of one suit", "9H 8H 7H 6H 5H", 5], ["Four of a kind", "All four of one rank", "QS QH QD QC 7D", 4],
  ["Full house", "Three of one rank and two of another", "JC JD JH 4S 4D", 5], ["Flush", "Five of one suit, in any order", "KD JD 8D 6D 3D", 5], ["Straight", "Five in a row. An ace is high or low", "10C 9D 8S 7H 6C", 5],
  ["Three of a kind", "Three of one rank", "8S 8D 8C KH 5D", 3], ["Two pair", "Two cards of one rank and two of another", "AH AC 9S 9D 6H", 4], ["Pair", "Two of one rank", "10S 10D KC 7S 4H", 2], ["High card", "None of the above: the highest card counts", "AD JC 8H 5S 2C", 1],
];
const SHAPES = {
  S: "M12 1.8C16.4 7 22 10.2 22 14.6c0 2.7-2 4.5-4.3 4.5-1.9 0-3.5-1-4.6-2.7.2 2.7 1 4.5 2.7 5.8H8.2c1.7-1.3 2.5-3.1 2.7-5.8-1.1 1.7-2.7 2.7-4.6 2.7C4 19.1 2 17.3 2 14.6 2 10.2 7.6 7 12 1.8z",
  H: "M12 21.5C5.2 15.8 2 12 2 8.1 2 5 4.3 2.8 7 2.8c2.200 0 4 1.300 5 3.400 1-2.100 2.800-3.400 5-3.400 2.700 0 5 2.200 5 5.300 0 3.900-3.200 7.700-10 13.400z", D: "M12 1.5 20.5 12 12 22.5 3.5 12z",
  C: "M12 1.8a4.9 4.9 0 0 1 4.3 7.25a4.9 4.9 0 1 1-2.9 7.85c.2 2.3 1 4 2.8 5.3H7.8c1.8-1.3 2.6-3 2.8-5.3a4.9 4.9 0 1 1-2.9-7.85A4.9 4.9 0 0 1 12 1.8z",
};
const card = (c, on) => `<i class="${"HD".includes(c.at(-1)) ? "red" : "ink"}${on ? "" : " rest"}"><b>${c.slice(0, -1)}</b><svg viewBox="0 0 24 24"><use href="#s-${c.at(-1)}"/></svg></i>`;
const ranks = `<section class="ranks"><h2>Hand rankings</h2><p class="small">From best to worst. Cards that only break a tie are lighter. In Short deck a flush beats a full house, and in Lowball the order is turned around.</p>
<svg width="0" height="0" aria-hidden="true">${Object.entries(SHAPES).map(([k, d]) => `<symbol id="s-${k}" viewBox="0 0 24 24"><path d="${d}"/></symbol>`).join("")}</svg>
<ol>${HANDS.map(([name, line, cards, n]) => `<li><span><strong>${name}</strong> <small>${line}</small></span><span class="five" aria-hidden="true">${cards.split(" ").map((c, i) => card(c, i < n)).join("")}</span></li>`).join("")}</ol></section>`;

const RULES = [
  "A raise is at least as big as the last bet or raise, unless it is all in.",
  "Chips that nobody can match go back to whoever bet them.",
  "If your time runs out you check when that is possible, and fold when it is not. After the second time in a row you sit out until you come back.",
  "At the showdown the last player to bet or raise shows first. A hand that is already beaten stays face down, unless its player wants to show it.",
  "Equal hands split the pot. A chip that cannot be split goes to the first winner to the left of the button.",
  "Nobody can be removed in the middle of a hand to win their chips: the hand is played to its end first.",
];
const LEVELS = 10, clock = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
const schedule = `<section class="levels"><h2>Tournament blinds</h2><p class="small">With ${D.levelTime} minutes for each level. The host can choose from 1 to 15. After level ${LEVELS} they keep going up.</p>
<table><thead><tr><th scope="col">Level</th><th scope="col">Small blind</th><th scope="col">Big blind</th><th scope="col">Starts at</th></tr></thead><tbody>${STEPS.slice(0, LEVELS).map((s, i) => `<tr><td>${i + 1}</td><td>${num(D.smallBlind * s)}</td><td>${num(D.bigBlind * s)}</td><td>${clock(i * D.levelTime)}</td></tr>`).join("")}</tbody></table></section>`;

/** g: { how, facts }, join: the form for a code. */
export const pokerPage = (g, join) => `
<section class="band"><div><h1>Poker</h1>
<p class="lead">${kindsOf.length} kinds of poker at a private table for you and your friends. Cash games and tournaments, play chips only.</p></div><img src="/site/poker-band.webp" width="1120" height="502" alt="A poker table in play"></section>
<div class="lobby">${list}
${ticket(join)}</div>
${ranks}
<div class="two"><section><h2>How a hand is played</h2><ol>${g.how.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></section>
<section><h2>House rules</h2><ol>${RULES.map((x) => `<li>${x}</li>`).join("")}</ol></section></div>
<div class="two">${schedule}
<section class="facts"><h2>Options for the host</h2><dl>${g.facts.map(([t, d]) => `<div><dt>${esc(t)}</dt><dd>${esc(d)}</dd></div>`).join("")}</dl></section></div>`;
