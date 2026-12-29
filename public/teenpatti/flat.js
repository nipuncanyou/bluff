// The table without 3D: the same calls as scene.js, drawn with plain elements in the same places.
import { h, patch } from "../vdom.js";
import { cardFace } from "../poker/flat.js";
import { FAN, around, lie, plan } from "./layout.js";

export function createFlat(root, { onFrame = () => {}, sound = () => {} }) {
  let R = null, view = null, you = null, G = null, lift = 0, before = null;
  const px = (n) => Math.round(n) + "px";
  function arrange() { if (R && view) G = plan(R, around(view.players, you), view.players.some((p) => p.id === you)); }
  function draw() {
    if (!G) return patch(root, []);
    const { l, t, r, b } = R, kids = [], inset = G.tall ? 8 : 26, y = t + G.P.h * 0.45, tall = b - y - 8, round = Math.min(r - l - inset * 2, tall) * 0.36;
    kids.push(h("div", { key: "rail", class: "rail", style: { left: px(l + inset), top: px(y), width: px(r - l - inset * 2), height: px(tall), "border-radius": px(round) } }, h("div", { class: "felt", style: { inset: "10px", "border-radius": px(round - 10) } })));
    const card = (id, key, x, yy, height, cls = "", turn = 0) => {
      const style = { left: px(x - height * 0.36), top: px(yy - height / 2), ...(turn ? { rotate: turn + "deg" } : {}) };
      kids.push(id ? cardFace(id, height, "on-table " + cls, { key, style }) : h("span", { key, class: "fc back on-table " + cls, style: { "--h": height + "px", ...style } }));
    };
    const joker = view.settings.variation === "joker", pack = joker ? G.packAside : G.pack;
    card(null, "pack", pack.x, pack.y, pack.h);
    if (view.joker) card(view.joker, "joker" + view.hand, G.joker.x, G.joker.y, G.joker.h);
    if (view.pot) for (let i = 0; i < 3; i++) kids.push(h("svg", { key: "chip" + i, class: "pile c" + i, style: { left: px(G.heap.x + (i - 1) * G.chip * 0.8 - G.chip * 0.7), top: px(G.heap.y - G.chip * 0.7 + (i % 2) * 5), width: px(G.chip * 1.4), height: px(G.chip * 1.4) } }, h("use", { href: "#chip" })));
    for (const p of view.players) {
      const mode = lie(p, you), own = p.id === you, c = own ? G.mine : G.seats.get(p.id)?.card;
      if (mode === "none" || !c) continue;
      const open = mode === "open" || (own && mode === "seen"), height = own || open ? c.h : G.hidden, step = height * 0.717 * (open ? FAN : mode === "seen" ? 0.4 : own ? 0.34 : 0.2);
      for (let i = 0; i < 3; i++) card(open ? p.cards[i] : null, p.id + i, c.x + (i - 1) * step, c.y - (own && mode === "blind" ? lift * 14 : 0) + (mode === "seen" && !own ? Math.abs(i - 1) * 3 : 0), height, "", mode === "seen" && !own ? (i - 1) * 9 : 0);
    }
    patch(root, kids);
  }
  return {
    flat: true, idle: () => true, settled: () => true, stats: () => ({}), finish() {}, plan: () => G,
    sync(v, me) {
      view = v; you = me; lift = 0;
      arrange(); draw();
      if (before && before.hand !== v.hand) sound("deal");
      else if (before && v.pot > before.pot) sound("chip");
      else if (before && JSON.stringify(v.players.map((p) => p.cards)) !== before.cards) sound("flip");
      before = { hand: v.hand, pot: v.pot, cards: JSON.stringify(v.players.map((p) => p.cards)) };
      onFrame();
    },
    peek(k) { lift = k; draw(); },
    resize(w, hh, top, bottom) { R = { l: 4, t: top, r: w - 4, b: hh - bottom }; arrange(); draw(); },
  };
}
