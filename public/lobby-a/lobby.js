// The games page as a wall of posters: pick a game and its table opens, or paste a friend's link.
import { h, patch } from "/vdom.js";
import { GAMES } from "./games.js";
import { poster } from "./posters.js";

const ID = /^[a-hjkmnp-z2-9]{8}$/; // what a table code looks like
const root = document.getElementById("app"), live = document.getElementById("live");
const S = { creating: null, note: null, joining: false, wrong: "" };

/** How the wall is hung, for any number of games. A sheet is wide (two columns) or narrow (one).
 *  two: a phone, two columns, the first sheet wide. four: a big screen, one wide and two narrow in turn. No row has a hole. */
export function hang(n) {
  const two = Array.from({ length: n }, (_, i) => i === 0 || (n % 2 === 0 && i === n - 1));
  const four = [], rest = n % 3, full = rest === 1 ? n - 4 : n - rest;
  for (let i = 0; i < Math.max(0, full); i += 3) four.push(...((i / 3) % 2 ? [false, false, true] : [true, false, false]));
  while (four.length < n) four.push(true);
  return four.map((wide, i) => (two[i] ? "p-wide" : "p-narrow") + (wide ? " d-wide" : " d-narrow"));
}
const PLACE = hang(GAMES.length);

const sheet = (g, i) => h("section", { key: g.id, class: `sheet ${g.ink} ${PLACE[i]}`, "aria-labelledby": "name-" + g.id, style: { "--n": String(i), "--em-wide": String(g.em[0]), "--em-narrow": String(g.em[1]) } },
  h("div", { class: "paper" },
    h("h2", { id: "name-" + g.id }, g.name),
    h("div", { class: "facts" }, h("p", { class: "players" }, h("b", null, g.players), " players"), h("p", { class: "line" }, g.line, " ", h("a", { class: "about", href: g.page, "aria-label": "About " + g.name }, "About"))),
    h("div", { class: "art", "aria-hidden": "true" }, poster(g.art)),
    h("div", { class: "foot-of" },
      S.note?.id === g.id ? h("p", { class: "note", role: "alert" }, S.note.text) : null,
      h("button", { type: "button", class: "create", "aria-label": `Create a ${g.name} table`, disabled: !!S.creating, onclick: () => create(g) }, S.creating === g.id ? "Opening" : "Create table"))));

const view = () => [
  h("header", { key: "top", class: "top" }, h("h1", null, "Card table"), h("p", null, "Play chips only. No sign-up.")),
  h("main", { key: "wall", class: "wall" }, GAMES.map(sheet)),
  h("form", { key: "join", class: "join", novalidate: true, onsubmit: join },
    h("label", { for: "code" }, "Got a link?"),
    h("input", { id: "code", name: "code", type: "text", autocomplete: "off", autocapitalize: "none", spellcheck: "false", maxlength: "200", enterkeyhint: "go", placeholder: "Link or code",
      "aria-invalid": S.wrong ? "true" : null, "aria-describedby": S.wrong ? "wrong" : null, oninput: () => { if (S.wrong) { S.wrong = ""; render(); } } }),
    h("button", { type: "submit", disabled: S.joining }, S.joining ? "Looking" : "Join"),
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
    S.note = { id: g.id, text: e instanceof TypeError || !e.message ? "Could not create a table. Try again." : e.message };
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
  S.joining = true; S.wrong = ""; live.textContent = "Looking for that table"; render();
  try {
    const res = await fetch("/api/rooms/" + id);
    if (res.status === 404) return fail("That table is gone, or the code is wrong.");
    const found = res.ok ? await res.json() : null, g = GAMES.find((x) => x.id === found?.game);
    if (!g) return fail("Could not open that table. Try again.");
    location.href = g.table + id;
  } catch { fail("Could not reach the tables. Try again."); }
}

render();
