// The table without WebGL: the same calls as scene.js, drawn with plain elements. It is a real table,
// only seen straight from above. Nothing here decides anything about the game.
import { h, patch } from "../vdom.js";


const suit = (s) => h("svg", { class: "suit", "aria-hidden": "true" }, h("use", { href: `#suit-${s}` }));
const RED = new Set(["H", "D"]);
const COURT = new Set(["J", "Q", "K"]);

/** One card face, used on this table and in the help lists. Sizes come from the height, `--h`. */
export function cardFace(id, height, cls = "", props = {}) {
  const r = id.slice(0, -1), s = id.at(-1);
  return h("span", { class: `fc${RED.has(s) ? " red" : ""}${height < 60 ? " small" : ""} ${cls}`, ...props, style: { "--h": height + "px", ...props.style } },
    h("b", null, r), suit(s), height >= 60 ? (COURT.has(r) ? h("img", { src: `/cards/${r}${s}.svg`, alt: "", draggable: "false" }) : h("span", { class: "bigpip" }, suit(s))) : null);
}
const back = (height, cls = "", props = {}) => h("span", { class: "fc back " + cls, ...props, style: { "--h": height + "px", ...props.style } });

// Places round the rail, clockwise from your left, for one to seven others. x and y run 0 to 1.
const TALL = {
  LL: [0, 2], ML: [0, 1], TL: [0, 0], T: [0.5, 0], TR: [1, 0], MR: [1, 1], LR: [1, 2],
};
const TALL_BY = [[], ["T"], ["TL", "TR"], ["ML", "T", "MR"], ["ML", "TL", "TR", "MR"], ["ML", "TL", "T", "TR", "MR"], ["LL", "ML", "TL", "TR", "MR", "LR"], ["LL", "ML", "TL", "T", "TR", "MR", "LR"]];
const WIDE_BY = [[], [[0.5, 0]], [[0.14, 0.1], [0.86, 0.1]], [[0, 0.44], [0.5, 0], [1, 0.44]], [[0, 0.5], [0.24, 0], [0.76, 0], [1, 0.5]], [[0, 0.55], [0.14, 0.06], [0.5, 0], [0.86, 0.06], [1, 0.55]], [[0.05, 0.84], [0, 0.38], [0.27, 0], [0.73, 0], [1, 0.38], [0.95, 0.84]], [[0.05, 0.84], [0, 0.4], [0.18, 0.02], [0.5, 0], [0.82, 0.02], [1, 0.4], [0.95, 0.84]]];
const clamp = (lo, v, hi) => Math.max(lo, Math.min(hi, v));

export function createFlat(root, { onFrame, sound }) {
  let R = null, view = null, you = null, seats = new Map(), G = null, before = null;

  function layout() {
    if (!R || !view) return;
    const list = [...view.players].sort((a, b) => a.spot - b.spot);
    const at = Math.max(0, list.findIndex((p) => p.id === you));
    const order = [...list.slice(at), ...list.slice(0, at)], others = order.slice(1);
    let { x, y, w, h: H } = R;
    const tall = w < H * 1.15;
    if (!tall) { const most = H * 1.95; if (w > most) { x += (w - most) / 2; w = most; } }
    const u = clamp(0.8, tall ? Math.min(w / 375, H / 480) : Math.min(w / 760, H / 420), 1.7);
    const css = getComputedStyle(document.documentElement), tagH = parseFloat(css.getPropertyValue("--tall")) || 38;
    const tight = tall && H < 320; // while the form to sit down takes half of a small phone
    const seatCard = tight ? 22 : Math.round(clamp(28, 38 * u, 64)), board = tight ? 50 : Math.round(clamp(54, Math.min(tall ? 84 * u : 86 * u, (w - 40) / 5 / 0.72), 132));
    let mine = Math.round(clamp(72, (tall ? 112 : 96) * u, 156));
    const bw = parseFloat(css.getPropertyValue("--plate")) || 112, block = seatCard + tagH, bet = tight ? 18 : 22;
    seats = new Map();
    let low = y + H - mine - 34, // under your cards stands the name of your hand
      mid = x + w / 2;
    // Rows of a tall table: the top seats, the seats above the board, the board, the seats beside your own cards.
    const threeRows = others.length === 6 || others.length === 7, twoRows = others.length >= 3;
    const boardY = tall ? clamp(y + (others.length === 3 ? 1.4 : twoRows ? 2 : 1) * (block + bet) + board / 2 + 6, y + H * (threeRows ? 0.52 : 0.47), y + H - 34 - 60 - 8 - board / 2) : clamp(y + block + bet + board / 2 + 24, y + H * 0.46, low - 46 - board / 2);
    // On a small screen your cards give way to the shared ones, never the other way round.
    const over = boardY + board / 2 + 8 - low;
    if (over > 0) { mine = Math.max(60, mine - over); low = y + H - mine - 34; }
    const rows = [y + 2, boardY - board / 2 - bet - block - 6 - (tall ? clamp(0, (boardY - board / 2 - 2 * (block + bet) - y) / 3, 40) : 0), y + H - block - (tight ? 0 : 32)];
    if (tall && !twoRows) rows[0] += clamp(0, H * 0.04, 30);
    others.forEach((p, i) => {
      let sx, top, up;
      if (tall) { const [px, r] = TALL[TALL_BY[others.length][i]]; sx = x + bw / 2 + px * (w - bw); top = rows[r]; up = r === 2; if (r === 0 && px !== 0.5 && others.length === 7 && H > 480) top += 14; }
      else { const [px, py] = WIDE_BY[others.length][i]; sx = x + bw / 2 + px * (w - bw); top = y + 2 + py * (H - block - 8); up = py > 0.7; }
      const cy = top + seatCard + tagH / 2;
      const side = sx < mid - w * 0.2 ? -1 : sx > mid + w * 0.2 ? 1 : 0;
      const b = tall ? { x: sx, y: up ? top - bet / 2 - 2 : top + block + bet / 2 + 1 }
        : H < 330 && !side ? { x: sx + seatCard * 0.72 + 36, y: top + seatCard * 0.35 } // a low table has the pot right under the top seat
        : up ? { x: sx, y: top - bet / 2 - 2 } : side && WIDE_BY[others.length][i][1] > 0.3 ? { x: sx - side * (bw / 2 + 44), y: cy } : { x: sx, y: top + block + bet / 2 + 3 };
      seats.set(p.id, { x: sx, y: cy, edge: side < 0 ? "left" : side > 0 ? "right" : "top", card: seatCard, cardY: top + seatCard / 2 + 2, tuck: seatCard * 0.3, bet: b, side });
    });
    if (order[0] && order[0].id !== you) seats.set(order[0].id, { x: mid, y: y + H - tagH / 2, edge: "bottom", card: seatCard, cardY: y + H - tagH - seatCard / 2, side: 0, bet: { x: mid, y: y + H - block - 14 } });
    else if (order[0]) seats.set(order[0].id, { x: mid, y: low + mine + 18, edge: "bottom", card: mine, cardY: low + mine / 2, me: true, bet: { x: mid, y: low - 18 } });
    const inset = tall ? 0.1 * w : 0.06 * w;
    G = { board, boardY, mid, tall, mine, oval: { x: x + inset * (tall ? 0.5 : 0.7), y: y + (tall ? 18 : 22), w: w - inset * (tall ? 1 : 1.4), h: H - (tall ? 24 : 34) } };
  }

  function draw() {
    if (!G || !view) return patch(root, []);
    const o = G.oval, rail = clamp(8, o.w * 0.022, 20), kids = [];
    const px = (n) => Math.round(n) + "px";
    kids.push(h("div", { key: "rail", class: "rail", style: { left: px(o.x), top: px(o.y), width: px(o.w), height: px(o.h), "border-radius": px(Math.min(o.w, o.h) / 2) } },
      h("div", { class: "felt", style: { inset: px(rail), "border-radius": px(Math.min(o.w, o.h) / 2 - rail) } }, h("i", { class: "ring", style: { "border-radius": px(Math.min(o.w, o.h) / 2 - rail * 2) } }))));
    const best = new Set(view.results?.flatMap((r) => r.winners.flatMap((x) => x.best ?? [])) ?? []);
    const cls = (c) => (best.size ? (best.has(c) ? "best" : "rest") : "");
    const bw = G.board * 0.72, gap = clamp(4, bw * 0.09, 10), full = bw * 5 + gap * 4;
    for (let i = 0; i < 5; i++) {
      const c = view.board[i], left = G.mid - full / 2 + i * (bw + gap), style = { left: px(left), top: px(G.boardY - G.board / 2) };
      if (!c) kids.push(h("i", { key: "slot" + i, class: "slot", style: { ...style, width: px(bw), height: px(G.board) } }));
      else kids.push(cardFace(c, G.board, "on-table " + cls(c), { key: c, style }));
    }
    for (const p of view.players) {
      const s = seats.get(p.id);
      if (!s) continue;
      if (p.cards) {
        const step = s.me ? s.card * 0.74 : s.card * (p.cards[0] ? 0.74 : 0.42), cw = s.card * 0.72, left = s.x - (step + cw) / 2, y = s.cardY - s.card / 2 + (p.cards[0] ? 0 : s.tuck ?? 0); // unseen cards are tucked behind the plate, shown ones stand clear of it
        p.cards.forEach((c, i) => {
          const style = { left: px(left + i * step), top: px(y) };
          kids.push(c ? cardFace(c, s.card, "on-table " + (s.me ? "mine " : "") + (p.state === "folded" ? "gone " : "") + (p.shown || s.me ? cls(c) : ""), { key: p.id + i + c, style }) : back(s.card, "on-table", { key: p.id + i, style }));
        });
      }
    }
    patch(root, kids);
  }

  return {
    flat: true, tall: () => !!G?.tall, idle: () => true, landed: () => true, stats: () => ({}),
    sync(v, me) {
      view = v; you = me;
      layout(); draw();
      if (before && sound) {
        if (v.board.length > before.board.length) sound("flip");
        else if (v.hand !== before.hand && v.players.some((p) => p.cards)) sound("deal");
        else if (v.players.some((p) => p.bet > (before.players.find((q) => q.id === p.id)?.bet ?? 0))) sound("chip");
      }
      before = { board: v.board, hand: v.hand, players: v.players };
      onFrame();
    },
    resize(w, hh, top, bottom, x = 0) { R = { x: x + 6, y: top + 4, w: w - 12, h: hh - top - bottom - 8 }; layout(); draw(); },
    where: (id) => seats.get(id) ?? null,
    whereBet: (id) => seats.get(id)?.bet ?? null,
    whereBoard: () => (G ? { x: G.mid, y: G.boardY, w: G.board * 0.72 * 5 + 30, h: G.board + 4 } : null),
    wherePot: (i = 0) => (G ? { x: G.mid, y: G.boardY + G.board / 2 + 16 + i * 24 } : null),
    whereCards: (id) => { const s = seats.get(id); return s && { x: s.x, y: s.cardY, w: s.card * 1.36, h: s.card }; },
  };
}

