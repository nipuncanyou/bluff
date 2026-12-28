import { h } from "./vdom.js";
import { S, act, wide } from "./state.js";
import { rankOf, suitOf, rankName } from "./words.js";

const SUIT = { S: "Spades", H: "Hearts", D: "Diamonds", C: "Clubs" };

export const suitIcon = (s) => h("svg", { class: "suit", "aria-hidden": "true" }, h("use", { href: `#suit-${s}` }));
export const cardLabel = (id) => `${rankName(rankOf(id))} of ${SUIT[suitOf(id)]}`;
const red = (id) => (suitOf(id) === "H" || suitOf(id) === "D" ? " red" : "");

export const cardFace = (id) => [
  h("span", { class: "index" }, h("b", null, rankOf(id)), suitIcon(suitOf(id))),
  h("span", { class: "pip" }, suitIcon(suitOf(id))),
];

export const card = (id, key) =>
  h("span", { key: key || id, class: "card" + red(id), role: "img", "aria-label": cardLabel(id) }, cardFace(id));

export const handCard = (id, on, covered, style) =>
  h("button", {
    key: id, type: "button", class: "card" + red(id) + (on ? " on" : ""), style,
    "aria-pressed": String(on), "aria-label": cardLabel(id), onclick: () => act.toggle(id),
  }, covered ? cardFace(id)[0] : cardFace(id));

export const btn = (label, onclick, cls = "", props = {}) =>
  h("button", { type: "button", class: "btn " + cls, onclick, ...props }, label);

// Destructive actions need a second tap on the same button.
export const confirmBtn = (key, label, again, run, cls = "") =>
  btn(S.confirm === key ? again : label, () => {
    if (S.confirm === key) { act.confirm(null); run(); } else act.confirm(key);
  }, cls + (S.confirm === key ? " sure" : ""));

export const copyBtn = (cls) => btn(S.copied ? "Link copied" : "Copy link", act.copy, cls);

export function topbar() {
  return h("header", { class: "bar" },
    h("span", { class: "mark" }, "BLUFF"),
    h("div", { class: "tools" },
      copyBtn("flat copy"),
      wide.matches ? null : btn(["Chat", S.unread ? h("b", { class: "num" }, S.unread) : null],
        () => act.open("chat"), "flat", { "aria-label": S.unread ? `Chat, ${S.unread} unread` : "Chat" }),
      wide.matches ? null : btn("Menu", () => act.open("game"), "flat")));
}

export const sitForm = (label) =>
  h("form", { class: "sit", onsubmit: (e) => { e.preventDefault(); act.sit(e.target.elements.name.value); } },
    h("label", { for: "name" }, label),
    h("div", { class: "field" },
      h("input", {
        id: "name", name: "name", maxlength: 16, autocomplete: "nickname", placeholder: "Your name",
        spellcheck: "false", enterkeyhint: "go",
        init: (el) => { el.value = S.name; if (matchMedia("(hover: hover)").matches) setTimeout(() => el.focus()); },
      }),
      h("button", { type: "submit", class: "btn solid" }, "Sit down")));
