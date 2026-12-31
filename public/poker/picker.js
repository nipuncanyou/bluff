// Choosing a kind of poker: four short lists, and on every game a small picture of what is dealt.
import { h } from "../vdom.js";
import { GROUPS, KINDS, MODES, boardsIn, fits } from "./games.js";

/** Your cards, those lying open in white, those you may not see as an outline, over the boards they are played on. */
export function dealt(k) {
  const kind = KINDS[k], up = kind.up ?? 0, blind = kind.blind ?? 0;
  return h("span", { class: "dealt", "aria-hidden": "true" },
    h("span", { class: "own" }, Array.from({ length: kind.cards }, (_, i) => h("i", { key: i, class: i >= kind.cards - up ? "up" : i >= kind.cards - blind ? "blind" : null }))),
    h("span", { class: "rows" }, Array.from({ length: boardsIn(k) }, (_, i) => h("span", { key: i }, Array.from({ length: 5 }, (_, j) => h("i", { key: j }))))));
}
export const groupOf = (k) => Math.max(0, GROUPS.findIndex((g) => g.games.includes(k)));
/** tab: which list is open. modes: also offers dealer's choice and the mix. */
export function gamePicker({ tab, onTab, current = null, players = 0, onPick, modes = false, doKey = null }) {
  const one = (k) => {
    const kind = KINDS[k] ?? MODES[k], ok = !KINDS[k] || fits(k, players);
    return h("button", { key: k, type: "button", class: "game" + (current === k ? " on" : ""), "aria-pressed": current ? String(current === k) : null, disabled: !ok, onclick: () => onPick(k), "data-do": doKey ? doKey(k) : null, "data-game": k },
      KINDS[k] ? dealt(k) : null, h("b", null, kind.name), h("small", null, ok ? kind.line : `Up to ${kind.most} players.`));
  };
  return h("div", { key: "picker", class: "picker" },
    h("div", { key: "tabs", class: "tabs", role: "group", "aria-label": "Kinds of poker" }, GROUPS.map((g, i) => h("button", { key: i, type: "button", class: "tab" + (i === tab ? " on" : ""), "aria-pressed": String(i === tab), onclick: () => onTab(i) }, g.name))),
    h("div", { key: "list" + tab, class: "games", role: "group", "aria-label": GROUPS[tab].name }, [...GROUPS[tab].games, ...(modes && !tab ? Object.keys(MODES) : [])].map(one)));
}
