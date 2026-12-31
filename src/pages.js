// The pages around the tables: the front page, one page for every game, and how the cards are dealt.
// Plain HTML from the server, so they are there at once. Everything they say has to be true of the games as they are.
import { createHash } from "node:crypto";
import { GROUPS, KINDS, MODES, boardsIn, kindsOf } from "../public/poker/games.js";

const GAMES = [
  { id: "poker", name: "Poker", line: "Hold'em, Omaha and more", players: "2 to 8 players", table: "/p/",
    intro: "No-limit Hold'em, Omaha and more at a private table, as a cash game or a tournament. You choose the blinds, the chips and the time for each turn.",
    how: ["Everybody gets two cards that only they can see. Other games deal up to six.", "Five cards are opened in the middle: three, then one, then one. There is a round of betting before each and after the last.", "On your turn you fold, check or call, or raise. All in is always one of the buttons.", "Whoever is left at the end with the best five cards takes the pot. In Omaha you use exactly two of your own."],
    facts: [["Blinds", "5 and 10 to start with, set by the host"], ["Buy-in", "200 to 2,000 chips, set by the host"], ["Time to act", "30 seconds, set by the host"], ["Tournaments", "Starting chips, blind levels, joining late, buying in again, knockouts and prize places, all set by the host"], ["Games", `${kindsOf.length} kinds of poker, or a new one every hand`], ["Extras", "Run it twice, bomb pots, the 7-2 game and the nit game, all off until the host turns them on"], ["All in", "When everybody is all in the hands are opened and each one's exact chance is shown"]] },
  { id: "blackjack", name: "Blackjack", line: "Everybody against the dealer", players: "1 to 6 players", table: "/b/",
    intro: "Sit at one table with your friends and play against the dealer. Or be the dealer yourself.",
    how: ["Put a bet down before the deal. You can play up to three hands at once.", "Get closer to 21 than the dealer without going over. Picture cards count 10, an ace counts 1 or 11.", "Hit for another card, stand to stop, double for one card and twice the bet, or split a pair.", "The dealer draws to 17. A blackjack pays 3 to 2."],
    facts: [["Decks", "4 to start with, set by the host and shown on the table"], ["Bets", "10 to 1,000 chips, set by the host"], ["Side bets", "Pairs and 21+3"], ["Insurance", "Offered when the dealer shows an ace, pays 2 to 1"], ["Dealer", "The house, or any player who wants to hold the bank"]] },
  { id: "bluff", name: "Bluff", line: "Also called Cheat", players: "2 to 10 players", table: "/r/",
    intro: "Get rid of your cards before anybody else. You say what you are putting down, and it does not have to be true.",
    how: ["The leader puts cards face down and names a rank, true or not.", "Everyone after that adds cards and claims the same rank, or passes.", "Call bluff on the last play and its cards are turned over.", "If it was a lie, the liar takes the pile. If it was true, the caller does."],
    facts: [["Decks", "1 to 3, chosen by the number of players"], ["Who can call", "Anyone, or only the next player"], ["Time to call", "3 seconds, set by the host"], ["The game ends", "With one player left, or when the first is out"]] },
  { id: "teenpatti", name: "Teen Patti", line: "Three cards, blind or seen", players: "2 to 8 players", table: "/t/",
    intro: "The Indian three-card game, with blind play, side shows and four variations.",
    how: ["Everybody pays the boot into the pot and gets three cards, face down.", "Play blind and bets are cheap. Look at your cards and every bet costs double.", "On your turn: pack, bet or double. The next player has to match.", "If you and the player before you have both looked, you can ask for a side show.", "When two are left, one pays for a show. The better hand takes the pot."],
    facts: [["Variations", "Classic, Muflis, AK47 and Joker"], ["Boot", "10 chips to start with, set by the host"], ["Buy-in", "1,000 chips to start with, set by the host"], ["Pot limit", "Set by the host, or none"]] },
  { id: "dice", name: "Liar's Dice", line: "Bid on dice you cannot see", players: "2 to 8 players", table: "/d/",
    intro: "Everybody rolls under a cup and sees only their own dice. Be the last one with dice left.",
    how: ["Say how many dice of one face you think lie under all the cups together.", "Each bid must be higher than the last: more dice, or as many of a higher face.", "If you do not believe a bid, call it. All cups go up and the dice are counted.", "If the bid was right the caller loses a die. If not, the bidder does."],
    facts: [["Dice", "5 each to start with, or 3 or 4"], ["Ones", "Wild, unless the host turns that off"], ["Exact", "An extra call for a bid that is exactly right, off until the host turns it on"], ["Time to act", "30 seconds, set by the host"]] },
];
export const PAGES = new Set(["/", "/fair", ...GAMES.map((g) => "/" + g.id)]);

const esc = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const picture = (g, sizes, first) => `<img src="/site/${g.id}.webp" srcset="/site/${g.id}-small.webp 720w, /site/${g.id}.webp 1440w" sizes="${sizes}" width="1440" height="900" alt="A ${g.name} table in play"${first ? "" : ' loading="lazy"'}>`;

function shell({ path, title, about, main, game }) {
  const link = (href, text) => `<a href="${href}"${href === path ? ' aria-current="page"' : ""}>${esc(text)}</a>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(about)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Card Table">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(about)}">
<meta property="og:image" content="https://bluff-table-0447.onrender.com/home/og.jpg">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#FFFFFF">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/archivo-latin-standard-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/site/style.css">
</head>
<body${game ? ` data-game="${game}"` : ""}>
<a class="skip" href="#main">Skip to the page</a>
<header class="top"><div class="wrap">
<a class="logo" href="/"><img src="/site/logo.svg" width="32" height="32" alt=""> Card Table</a>
<nav aria-label="Games">${GAMES.map((g) => link("/" + g.id, g.name)).join("")}</nav>
<a class="fair" href="/fair"${path === "/fair" ? ' aria-current="page"' : ""}>Fair play</a>
</div></header>
<main id="main" class="wrap">
${main}
</main>
<footer><div class="wrap">
<p class="logo"><img src="/site/logo.svg" width="32" height="32" alt=""> Card Table</p>
<nav aria-label="All pages">${GAMES.map((g) => link("/" + g.id, g.name)).join("")}${link("/fair", "How the cards are dealt")}</nav>
<p>Free, with play chips only. Chips cannot be bought, sold or cashed in.</p>
</div></footer>
<p id="say" role="alert" hidden></p>
<script type="module" src="/site/site.js"></script>
</body>
</html>
`;
}

const joinForm = `<form id="join" novalidate>
<label for="code">Got a link or a table code?</label>
<div><input id="code" name="code" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Paste it here"><button type="submit" class="line">Join table</button></div>
</form>`;

const home = () => shell({ path: "/", title: "Card Table: card games with friends", about: "Poker, Blackjack, Bluff, Teen Patti and Liar's Dice at a private table. Open a link, type a name, sit down.", main: `
<section class="hello">
<div><h1>Card games with your friends</h1>
<p class="lead">Pick a game, send your friends the link, and play. No sign-up and nothing to install.</p></div>
${joinForm}
</section>
<ul class="games">
${GAMES.map((g, i) => `<li><a href="/${g.id}">${picture(g, i < 2 ? "(min-width: 900px) 560px, (min-width: 640px) 50vw, 100vw" : "(min-width: 900px) 370px, (min-width: 640px) 50vw, 100vw", i < 2)}<span><strong>${esc(g.name)}</strong> <span>${esc(g.line)}</span> <small>${g.players}</small></span></a></li>`).join("\n")}
</ul>
<section class="facts"><h2>Good to know</h2><dl>
<div><dt>Price</dt><dd>Free. There is nothing to buy.</dd></div>
<div><dt>Chips</dt><dd>For play only. They are never worth money.</dd></div>
<div><dt>Tables</dt><dd>Private. Only people with the link can find yours, and it closes after a day without players.</dd></div>
<div><dt>Devices</dt><dd>Any phone, tablet or laptop with a browser.</dd></div>
<div><dt>Not enough players?</dt><dd>Add bots. They are always named Bot. Each has its own character, and it gets to know how you play.</dd></div>
<div><dt>The shuffle</dt><dd>Sealed before every deal and checked by your own browser. <a href="/fair">How the cards are dealt</a></dd></div>
</dl></section>` });

const drawn = (k) => (KINDS[k] ? `<span class="dealt" aria-hidden="true"><span class="own">${Array.from({ length: KINDS[k].cards }, (_, i) => (i >= KINDS[k].cards - (KINDS[k].up ?? 0) ? '<i class="up"></i>' : i >= KINDS[k].cards - (KINDS[k].blind ?? 0) ? '<i class="blind"></i>' : "<i></i>")).join("")}</span><span class="rows">${`<span>${"<i></i>".repeat(5)}</span>`.repeat(boardsIn(k))}</span></span>` : "");
const kindChoice = (k) => `<label><input type="radio" name="kind" value="${k}"${k === "holdem" ? " checked" : ""}><span>${drawn(k)}<strong>${esc((KINDS[k] ?? MODES[k]).name)}</strong> <small>${esc((KINDS[k] ?? MODES[k]).line)}${KINDS[k]?.most ? ` Up to ${KINDS[k].most} players.` : ""}</small></span></label>`;
const KIND_PICKER = `<fieldset class="choose" id="ways"><legend>Play as</legend>
<label><input type="radio" name="way" value="cash" checked><span><strong>Cash game</strong> <small>Buy in and leave when you like.</small></span></label>
<label><input type="radio" name="way" value="tour"><span><strong>Tournament</strong> <small>Same chips for all. Blinds go up until one is left.</small></span></label>
</fieldset>
<fieldset class="choose" id="kinds"><legend>Choose your game</legend>
${[...GROUPS[0].games, ...Object.keys(MODES)].map(kindChoice).join("\n")}
${GROUPS.slice(1).map((g) => `<details><summary>${esc(g.name)}<small>${g.games.length} games</small></summary><div>
${g.games.map(kindChoice).join("\n")}
</div></details>`).join("\n")}
</fieldset>
<p class="small">You can change it at the table before a tournament or between hands.</p>
`;
const gamePage = (g) => shell({ path: "/" + g.id, game: g.id, title: `${g.name} with friends: Card Table`, about: `${g.intro} ${g.players}. Free, no sign-up.`, main: `
<section class="play">
<div><h1>${esc(g.name)}</h1>
<p class="lead">${esc(g.intro)}</p>
<p class="players">${g.players}</p>
${g.id === "poker" ? KIND_PICKER : ""}<button type="button" id="create" class="solid">Create a table</button>
<p class="small">You get a link to send to your friends.</p>
${joinForm}</div>
<figure>${picture(g, "(min-width: 900px) 700px, 100vw", true)}<figcaption>A ${esc(g.name)} table in play</figcaption></figure>
</section>
<div class="two">
<section><h2>How to play</h2><ol>${g.how.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></section>
<section class="facts"><h2>At the table</h2><dl>${g.facts.map(([t, d]) => `<div><dt>${esc(t)}</dt><dd>${esc(d)}</dd></div>`).join("")}</dl></section>
</div>` });

const fair = () => shell({ path: "/fair", title: "How the cards are dealt: Card Table", about: "How the shuffle works, how your own browser checks it, and what that check cannot show.", main: `
<article class="text">
<h1>How the cards are dealt</h1>
<p class="lead">Every deck is shuffled fresh by the server's secure random source, the kind used to make passwords. The shuffle does not know who you are, what you hold or who is winning.</p>
<h2>Sealed before the deal</h2>
<p>Before you see a card, the table sends your browser a code made from the shuffled cards. Change one card and the code no longer fits. Your browser keeps it and does the check itself.</p>
<dl>
<div><dt>Poker, Teen Patti</dt><dd>Each of the 52 cards has its own code. After every hand your browser checks each card you saw: that it is the sealed one, and that it came from its right place in the deck. Folded hands stay secret.</dd></div>
<div><dt>Blackjack</dt><dd>The whole shoe has one code. When the shoe ends its full order is published and checked against every card you saw.</dd></div>
<div><dt>Bluff</dt><dd>The whole deck has one code. When the game is over the full order is published and checked against the hand you were dealt.</dd></div>
<div><dt>Liar's Dice</dt><dd>Every roll has one code, checked when the cups go up.</dd></div>
</dl>
<p>Open the menu at any table to see the last result. If a check ever fails, the table tells you at once.</p>
<h2>The same for everybody</h2>
<p>The host gets the same cards and the same view as any player. Bots are always named Bot, and they decide from what a player in their seat would see. In Poker they also remember how each person at the table has been playing, only from what everybody could see, and only at that table. Nobody can buy anything here.</p>
<h2>What a check cannot show</h2>
<p>It shows that nothing was changed after the shuffle. It cannot show that the shuffle itself was random. The server also has to know the cards, because it deals them.</p>
<h2>Bad luck is real</h2>
<p>A hand that wins 80 times in 100 still loses the other 20. In a long evening you will see it happen more than once.</p>
</article>` });

const ready = (html) => ({ html, tag: `"${createHash("sha256").update(html).digest("base64url").slice(0, 16)}"` });
const made = new Map([["/", home()], ["/fair", fair()], ...GAMES.map((g) => ["/" + g.id, gamePage(g)])].map(([p, html]) => [p, ready(html)]));
/** The page at a path, as { html, tag }, or null. */
export const pageFor = (path) => made.get(path === "/" ? "/" : path.replace(/\/$/, "")) ?? null;
