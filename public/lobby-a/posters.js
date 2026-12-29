// The poster graphics. Each is one idea made of real card faces.
import { h } from "/vdom.js";
import { PIPS } from "/pips.js";

const suit = (s, up = "", at) => h("svg", { class: "suit " + up, "aria-hidden": "true", style: at || {} }, h("use", { href: `#suit-${s}` }));
const court = (code) => h("img", { class: "court", src: `/cards/${code}.svg`, alt: "", draggable: "false" });
const split = (code) => [code.slice(0, -1), code.slice(-1)];
const warm = (s) => (s === "H" || s === "D" ? " warm" : "");
const index = (r, s, more = "") => h("span", { class: "index " + more }, h("b", null, r), suit(s));

function face(code) {
  const [r, s] = split(code);
  return h("span", { class: "card" + warm(s) + (r === "A" ? " ace" : "") }, index(r, s),
    PIPS[r] ? h("span", { class: "pips" }, PIPS[r].map(([x, y]) => suit(s, y > 50 ? "down" : "", { left: x + "%", top: y + "%" }))) : court(code),
    index(r, s, "foot"));
}

/* A tall strip of a card: its corner, then its figure or its suit down the middle. */
function step(code, i) {
  const [r, s] = split(code);
  return h("span", { class: "step" + (warm(s) ? "" : " cold"), style: { "--i": String(i) } }, index(r, s),
    PIPS[r] ? h("span", { class: "run" }, Array.from({ length: Math.min(8, r === "A" ? 1 : Number(r)) }, () => suit(s))) : court(code));
}

const ART = {
  /* One card, cut across: a King at the top, something else at the bottom. */
  cut: (top, bottom) => h("span", { class: "cut" }, h("span", { class: "half high" }, face(top)), h("span", { class: "half low" }, face(bottom))),
  /* An Ace with a King printed inside it: the two cards that make 21, in one mark. */
  inside: (king) => h("span", { class: "inside" }, court(king)),
  /* A hand that climbs, card by card. */
  stairs: (...hand) => h("span", { class: "stairs" }, hand.map((c, i) => step(c, i))),
  /* One card, far too big for the paper. */
  giant: (card) => h("span", { class: "giant" }, face(card)),
};
export const poster = ([kind, ...cards]) => ART[kind](...cards);
