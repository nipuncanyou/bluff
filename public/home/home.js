// The front page: every game on its own stage, and a way to a friend's table.
import { h, patch } from "../vdom.js";
import { PIPS } from "../pips.js";
import { CARDS, TABLE } from "./stills.js";
import { POKER, BOARD } from "./poker-stills.js";

/* Every game on the site. A new game is one more entry here, and its stage in style.css under its id.
   table: where its tables live. page: its own front page. art: what its stage shows. */
const GAMES = [
  { id: "bluff", name: "Bluff", page: "/bluff", table: "/r/", players: "2 to 10 players", line: "Put cards face down, say what they are, and call the liars.", art: bluffArt },
  { id: "blackjack", name: "Blackjack", page: "/blackjack", table: "/b/", players: "1 to 6 players", line: "Beat the dealer with your friends at one table.", art: blackjackArt },
  { id: "poker", name: "Poker", page: "/poker", table: "/p/", players: "2 to 8 players", line: "Texas Hold'em. Bet, bluff and take the pot.", art: pokerArt },
];
const ID = /^[a-hjkmnp-z2-9]{8}$/; // what a table code looks like

const root = document.getElementById("app"), live = document.getElementById("live");
const S = { creating: null, take: {}, note: null, joining: false, wrong: "" };

/* Bluff: three cards go down as three Kings. They are turned over, and one is not a King. */
const suit = (s) => h("svg", { class: "suit", "aria-hidden": "true" }, h("use", { href: `#suit-${s}` }));
const index = (r, s, foot) => h("span", { class: "index" + (foot ? " foot-index" : "") }, h("b", null, r), suit(s));
function face(r, s, tag) {
  const middle = PIPS[r]
    ? h("span", { class: "pips" }, PIPS[r].map(([x, y]) => h("svg", { class: "suit" + (y > 50 ? " down" : ""), "aria-hidden": "true", style: { left: x + "%", top: y + "%" } }, h("use", { href: `#suit-${s}` }))))
    : h("img", { class: "court", src: `/cards/${r}${s}.svg`, alt: "", draggable: "false" });
  return h("span", { class: "card" + (s === "H" || s === "D" ? " red" : "") }, index(r, s), middle, index(r, s, true), tag ? h("b", { class: "tag" }, tag) : null);
}
function bluffArt() {
  const turn = (r, s, at, tag) => h("span", { class: "slot " + (tag ? "fake" : "honest") }, h("span", { class: "turn", style: { "--at": at + "ms" } }, face(r, s, tag), h("i", { class: "back" })));
  return [
    h("span", { class: "word" }, "BLUFF"),
    h("span", { class: "claim" }, "\u201C3 Kings\u201D"),
    h("span", { class: "trio" }, turn("K", "S", 600), turn("K", "H", 820), turn("7", "D", 1040, "Not a King")),
  ];
}

/* Blackjack: the real table, and an Ace and a King dealt onto it from the shoe. */
function blackjackArt() {
  const pair = [CARDS[0], CARDS[2]], right = pair[1].x + pair[1].w;
  const at = (i) => 250 + i * 300;
  return [
    h("span", { class: "word" }, "BLACKJACK"),
    h("span", { class: "pic" }, h("span", { class: "plate", style: { "--ratio": String(TABLE.ratio) } },
      h("img", { class: "felt", src: TABLE.src, alt: "", draggable: "false" }),
      CARDS.map((c, i) => h("img", { key: i, class: "dealt", src: c.src, alt: "", draggable: "false", style: {
        left: c.x + "%", top: c.y + "%", width: c.w + "%", height: c.h + "%",
        "--dx": c.dx + "%", "--dy": c.dy + "%", "--slide": c.slide + "%", "--at": at(i) + "ms", "--then": at(i + 2) + 120 + "ms" } })),
      h("span", { class: "pill", style: { left: right + "%", top: pair[0].y + pair[0].h / 2 + "%" } }, h("b", null, "21"), " Blackjack"),
      h("span", { class: "shout" }, h("strong", null, "Blackjack"), h("span", null, "+" + (TABLE.bet * 1.5).toLocaleString("en-US"))))),
  ];
}

/* Poker: the board is dealt one card at a time, and the last one makes the hand. */
function pokerArt() {
  const at = [300, 460, 620, 1250, 2050], end = BOARD[4];
  return [
    h("span", { class: "word" }, "POKER"),
    h("span", { class: "pic" }, h("span", { class: "plate", style: { "--ratio": String(POKER.ratio) } },
      h("img", { class: "felt", src: POKER.src, alt: "", draggable: "false" }),
      BOARD.map((c, i) => h("img", { key: i, class: "board" + (i === 4 ? " river" : ""), src: c.src, alt: "", draggable: "false", style: { left: c.x + "%", top: c.y + "%", width: c.w + "%", height: c.h + "%", "--at": at[i] + "ms" } })),
      h("span", { class: "made", style: { top: end.y + "%" } }, "Royal flush"))),
  ];
}

const again = (g) => () => { S.take[g.id] = (S.take[g.id] || 0) + 1; render(); };
const stage = (g) => h("section", { key: g.id, class: "stage " + g.id, "aria-labelledby": "name-" + g.id },
  h("h2", { id: "name-" + g.id, class: "sr" }, g.name),
  h("button", { type: "button", class: "art", "aria-label": `Play the ${g.name} opening again`, onclick: again(g) },
    h("span", { key: "take" + (S.take[g.id] || 0), class: "scene" }, g.art())),
  h("div", { class: "dock" },
    h("p", { class: "line" }, g.line),
    h("button", { type: "button", class: "btn solid big", disabled: !!S.creating, onclick: () => create(g) }, S.creating === g.id ? "Creating" : `Create a ${g.name} table`),
    h("p", { class: "meta" }, h("span", null, g.players), h("a", { href: g.page }, `Go to ${g.name}`)),
    S.note?.id === g.id ? h("p", { class: "note", role: "alert" }, S.note.text) : null));

const view = () => [
  h("header", { key: "top", class: "top" }, h("h1", null, "Card table"), h("p", null, "Card games with friends. Play chips only, no sign-up.")),
  h("main", { key: "stages", class: "stages" }, GAMES.map(stage)),
  h("form", { key: "join", class: "join", novalidate: true, onsubmit: join },
    h("label", { for: "code" }, "Joining a friend? Paste their link or table code."),
    h("div", { class: "field" },
      h("input", { id: "code", name: "code", type: "text", autocomplete: "off", autocapitalize: "none", spellcheck: "false", maxlength: "200", placeholder: "Link or code",
        "aria-invalid": S.wrong ? "true" : null, "aria-describedby": S.wrong ? "wrong" : null, oninput: () => { if (S.wrong) { S.wrong = ""; render(); } } }),
      h("button", { type: "submit", class: "btn solid", disabled: S.joining }, S.joining ? "Looking" : "Join")),
    S.wrong ? h("p", { id: "wrong", class: "wrong", role: "alert" }, S.wrong) : null),
];
const render = () => patch(root, view());

async function create(g) {
  if (S.creating) return;
  S.creating = g.id; S.note = null; render();
  try {
    const res = await fetch("/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ game: g.id }) });
    const made = await res.json().catch(() => ({}));
    if (!res.ok || !ID.test(made.id)) throw new Error(made.error || "");
    location.href = g.table + made.id;
  } catch (e) {
    S.creating = null;
    S.note = { id: g.id, text: e.message && e.message !== "Failed to fetch" ? e.message : "Could not create a table. Try again." };
    live.textContent = S.note.text;
    render();
  }
}
// Coming back with the browser's back button must not leave the buttons switched off.
addEventListener("pageshow", (e) => { if (e.persisted) { S.creating = null; S.joining = false; render(); } });

/** A table code out of what was typed or pasted: the code itself, or one of this site's own table links.
 *  A link wins over a bare code, so "Come play https://here/r/abcd2345" works. Null for anything else. */
export function codeFrom(text, host = location.host) {
  const words = text.trim().split(/\s+/).slice(0, 40);
  const linked = (word) => {
    let url;
    try { url = new URL(/^https?:\/\//i.test(word) ? word : "https://" + word); } catch { return null; }
    if (url.host !== host || url.username || url.password) return null;
    const path = GAMES.map((g) => g.table).find((t) => url.pathname.startsWith(t));
    const id = path ? url.pathname.slice(path.length).replace(/\/$/, "") : "";
    return ID.test(id) ? id : null;
  };
  return words.map(linked).find(Boolean) ?? words.map((w) => w.toLowerCase()).find((w) => ID.test(w)) ?? null;
}

async function join(e) {
  e.preventDefault();
  if (S.joining) return;
  const input = document.getElementById("code");
  const fail = (text) => { S.joining = false; S.wrong = text; render(); input.focus(); };
  if (!input.value.trim()) return fail("Paste a table link or code first.");
  const id = codeFrom(input.value);
  if (!id) return fail("That is not a table link or code from this site.");
  S.joining = true; S.wrong = ""; render();
  try {
    const res = await fetch("/api/rooms/" + id);
    if (res.status === 404) return fail("That table is gone, or the code is wrong.");
    const found = res.ok ? await res.json() : null, g = GAMES.find((x) => x.id === found?.game);
    if (!g) return fail("Could not open that table. Try again.");
    location.href = g.table + id;
  } catch { fail("Could not reach the tables. Try again."); }
}

render();
