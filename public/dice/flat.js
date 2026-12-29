// The table without WebGL: the same places from layout.js, drawn with plain elements and seen straight from above.
import { h, patch } from "../vdom.js";
import { TIMES } from "./rules.js";

/** One die face. Used on this table, in the bar and in the help. */
export const face = (v, cls = "", props = {}) => h("svg", { class: "die " + cls + (v === 1 ? " one" : ""), viewBox: "0 0 60 60", "aria-hidden": "true", ...props }, h("use", { href: "#d" + v }));

export function createFlat(root, { now = Date.now } = {}) {
  let L = null, view = null, timers = [];
  function draw() {
    if (!L || !view) return patch(root, []);
    const px = (n) => Math.round(n) + "px", kids = [], t = now(), e = t - view.phaseAt, r = view.reveal, z = L.z, wide = L.width;
    kids.push(h("div", { key: "rail", class: "rail", style: { left: px(z.l + (z.r - z.l - wide) / 2 + 2), top: px(z.t), width: px(wide - 4), height: px(z.b - z.t + (L.tall ? 40 : 0)) } }, h("i", { class: "cloth" })));
    const open = r && (view.phase === "over" || e >= TIMES.call + 300);
    for (const p of view.players) {
      const s = L.seats.get(p.id), cupped = view.phase === "lobby" || p.state === "in" || (r && p.hand);
      if (!s || !cupped) continue;
      const lifted = s.me ? ["bid", "reveal", "over"].includes(view.phase) || (view.phase === "roll" && e >= 2450) : open;
      if (!lifted || s.me) { const at = s.me && lifted ? s.aside : s; kids.push(h("i", { key: "c" + p.id, class: "cup" + (view.phase === "roll" && e < TIMES.slam ? " shaking" : ""), style: { left: px(at.x - s.d / 2), top: px(at.y - s.d / 2), width: px(s.d), height: px(s.d) } }, h("b"))); }
      if (!lifted || !p.hand) continue;
      const hits = new Map((r?.steps ?? []).filter((x) => x.id === p.id).map((x) => [x.i, x.at])), told = r && (view.phase === "over" || t >= r.verdictAt), n = p.hand.length, size = s.open;
      const order = s.me ? p.hand.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]) : p.hand.map((v, i) => [v, i]), top = Math.ceil(n / 2);
      order.forEach(([v, i], k) => {
        const row = s.me || n < 3 ? 0 : k < top ? -0.5 : 0.5, many = s.me || n < 3 ? n : k < top ? top : n - top, at = s.me || n < 3 || k < top ? k : k - top;
        const x = (s.me ? s.row.x : s.x) + (at - (many - 1) / 2) * size * 1.26, y = (s.me ? s.row.y : s.y) + row * size * 1.26, hit = hits.has(i) && (view.phase === "over" || t >= hits.get(i));
        kids.push(face(v, "lies" + (hit ? " hit" : told ? " rest" : ""), { key: "d" + p.id + i, style: { left: px(x - size / 2), top: px(y - size / 2), width: px(size), height: px(size) } }));
      });
    }
    patch(root, kids);
  }
  /** Draws again at each moment something changes. */
  function plan() {
    timers.forEach(clearTimeout); timers = [];
    if (!view) return;
    const at = view.phase === "roll" ? [TIMES.slam, 2450].map((x) => view.phaseAt + x) : view.phase === "reveal" ? [view.phaseAt + TIMES.call + 300, ...view.reveal.steps.map((s) => s.at), view.reveal.verdictAt] : [];
    for (const x of at) if (x > now()) timers.push(setTimeout(draw, x - now() + 15));
  }
  return {
    flat: true,
    sync(v) { view = v; draw(); plan(); },
    place(w, hh, l) { L = l; draw(); },
    knock() {},
    look: () => ({ dice: [], cups: [], busy: false }),
    dispose() { timers.forEach(clearTimeout); },
  };
}
