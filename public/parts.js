import { h } from "./vdom.js";
import { S, act, wide, mySeat, playing } from "./state.js";
import { rankOf, suitOf, rankName, REACTIONS } from "./words.js";

const SUIT = { S: "Spades", H: "Hearts", D: "Diamonds", C: "Clubs" };

export const suitIcon = (s) => h("svg", { class: "suit", "aria-hidden": "true" }, h("use", { href: `#suit-${s}` }));
export const cardLabel = (id) => `${rankName(rankOf(id))} of ${SUIT[suitOf(id)]}`;
const red = (id) => (suitOf(id) === "H" || suitOf(id) === "D" ? " red" : "");

// Pip places in percent of the face, as printed on a normal deck.
const L = 0, M = 50, R = 100;
const PIPS = {
  A: [[M, 50]],
  2: [[M, 0], [M, 100]],
  3: [[M, 0], [M, 50], [M, 100]],
  4: [[L, 0], [R, 0], [L, 100], [R, 100]],
  5: [[L, 0], [R, 0], [M, 50], [L, 100], [R, 100]],
  6: [[L, 0], [R, 0], [L, 50], [R, 50], [L, 100], [R, 100]],
  7: [[L, 0], [R, 0], [M, 25], [L, 50], [R, 50], [L, 100], [R, 100]],
  8: [[L, 0], [R, 0], [M, 25], [L, 50], [R, 50], [M, 75], [L, 100], [R, 100]],
  9: [[L, 0], [R, 0], [L, 33.3], [R, 33.3], [M, 50], [L, 66.7], [R, 66.7], [L, 100], [R, 100]],
  10: [[L, 0], [R, 0], [M, 16.7], [L, 33.3], [R, 33.3], [L, 66.7], [R, 66.7], [M, 83.3], [L, 100], [R, 100]],
};

const index = (id, cls = "") => h("span", { class: "index" + cls }, h("b", null, rankOf(id)), suitIcon(suitOf(id)));

export const cardFace = (id) => {
  const r = rankOf(id);
  const s = suitOf(id);
  return [
    index(id),
    PIPS[r]
      ? h("span", { class: "pips" + (r === "A" ? " ace" : "") }, PIPS[r].map(([x, y]) =>
          h("svg", { class: "suit", "aria-hidden": "true", style: { left: x + "%", top: y + "%", transform: `translate(-50%,-50%)${y > 50 ? " rotate(180deg)" : ""}` } },
            h("use", { href: `#suit-${s}` }))))
      : h("img", { class: "court", src: `/cards/${r}${s}.svg`, alt: "", draggable: "false" }),
    index(id, " foot-index"),
  ];
};

export const card = (id, key) =>
  h("span", { key: key || id, class: "card" + red(id), role: "img", "aria-label": cardLabel(id) }, cardFace(id));

/** A card that starts face down and turns over after `at` milliseconds. */
export const turned = (id, at) => h("span", { key: "t" + id, class: "turn", style: { "--at": `${at}ms` } },
  card(id), h("i", { class: "back", "aria-hidden": "true" }));

/** peek: another card of the same rank lies on top, so only the top strip shows. */
export const handCard = (id, on, peek, back, style) =>
  h("button", {
    key: id, type: "button", class: "card" + red(id) + (peek ? " peek" : "") + (back ? " got" : "") + (on ? " on" : ""), style,
    "aria-pressed": String(on), "aria-label": cardLabel(id), onclick: () => act.toggle(id),
  }, peek ? index(id) : cardFace(id));

export const btn = (label, onclick, cls = "", props = {}) =>
  h("button", { type: "button", class: "btn " + cls, onclick, ...props }, label);

// Destructive actions need a second tap on the same button.
export const confirmBtn = (key, label, again, run, cls = "", props) =>
  btn(S.confirm === key ? again : label, () => {
    if (S.confirm === key) { act.confirm(null); run(); } else act.confirm(key);
  }, cls + (S.confirm === key ? " sure" : ""), props);

export const copyBtn = (cls) => btn(S.copied ? "Link copied" : "Copy link", act.copy, cls);

const THEMES = [["red", "Red"], ["green", "Green"], ["white", "White"]];
export const themes = (label) => h("fieldset", { class: "setting themes", key: "themes" },
  h("legend", null, label),
  h("div", { class: "choice" }, THEMES.map(([v, text]) =>
    h("label", { key: v },
      h("input", { type: "radio", name: "theme", value: v, checked: S.theme === v, onchange: () => act.theme(v) }),
      h("span", null, h("i", { class: "chip " + v, "aria-hidden": "true" }), text)))));

export function topbar(copy = true) {
  return h("header", { class: "bar" },
    h("span", { class: "mark" }, "BLUFF"),
    h("div", { class: "tools" },
      playing() && mySeat() ? btn("React", act.words, "flat", { "aria-expanded": String(S.words) }) : copy ? copyBtn("flat copy") : null,
      wide.matches ? null : btn(["Chat", S.unread ? h("b", { class: "num" }, S.unread) : null],
        () => act.open("chat"), "flat", { "aria-label": S.unread ? `Chat, ${S.unread} unread` : "Chat" }),
      wide.matches ? null : btn("Menu", () => act.open("game"), "flat")));
}

/** The picture on somebody's seat, if they put one there. */
export const photoOf = (id) => {
  const key = S.room.seats.find((s) => s.id === id)?.photo;
  return key ? h("img", { key: "ph" + key, class: "photo", src: `/photo/${S.room.id}/${key}`, alt: "" }) : null;
};

/** One tap says it and closes the row. */
export const wordRow = () => h("div", { class: "words-row", key: "words", role: "group", "aria-label": "Reactions" },
  REACTIONS.map((w, k) => h("button", { key: k, type: "button", onclick: () => act.react(k) }, w)));

export const sitForm = (label) => S.barred ? h("p", { class: "note" }, "The host removed you. You can watch.") :
  h("form", { class: "sit", onsubmit: (e) => { e.preventDefault(); act.sit(e.target.elements.name.value); } },
    h("label", { for: "name" }, label),
    h("div", { class: "field" },
      h("input", {
        id: "name", name: "name", maxlength: 16, autocomplete: "nickname", placeholder: "Your name",
        spellcheck: "false", enterkeyhint: "go",
        init: (el) => { el.value = S.name; if (matchMedia("(hover: hover)").matches) setTimeout(() => el.focus()); },
      }),
      h("button", { type: "submit", class: "btn solid" }, "Sit down")));
