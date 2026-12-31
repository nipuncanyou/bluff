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
const PAY = 4800; // how long the server gives each payment. Its own numbers: see TIME in src/poker.js
/** What is paid at the same moment, as lists of rows of view.results: the same rule as in scene.js. */
const turnsOf = (view) => { const rs = view.results ?? []; if (rs.some((r) => r.step != null)) return [...new Set(rs.map((r) => r.step))].sort().map((s) => rs.flatMap((r, i) => (r.step === s ? [i] : []))); const all = (view.results ?? []).map((_, i) => i); return view.twice == null || all.length < 4 ? all.map((i) => [i]) : [[0], [1], all.slice(2)]; };

export function createFlat(root, { onFrame, sound }) {
  let R = null, view = null, you = null, seats = new Map(), G = null, before = null, paid = null, timer = 0;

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
    // Omaha: four cards lie side by side as wide as the plate. Your own may overlap, down to the corner that names the card.
    const many = Math.max(...view.players.map((p) => p.cards?.length ?? 0)) - 1, four = many > 1;
    if (four) for (const s of seats.values()) {
      if (!s.me) { const c = Math.min(s.card, (bw + 8) / (0.74 * many + 0.72)); s.cardY += (s.card - c) / 2; s.card = c; s.step = 0.74; continue; }
      const lack = tall ? 0 : clamp(0, boardY + board / 2 + 28 - (s.cardY - s.card / 2), Math.max(0, s.card - 60)); // the pot has its place above them
      s.card -= lack; s.cardY += lack / 2;
      const near = [...seats.values()].filter((o) => !o.me && o.y + tagH / 2 > low - 4 && o.y - tagH / 2 - seatCard < low + mine), room = Math.min(w - 16, ...near.map((o) => 2 * (Math.abs(o.x - mid) - bw / 2 - 6)));
      s.step = clamp(0.3, (room / s.card - 0.72) / many, 0.74);
      if ((s.step * many + 0.72) * s.card > room) { const c = Math.max(60, room / (0.3 * many + 0.72)); s.cardY -= (s.card - c) / 2; s.card = c; s.step = clamp(0.2, (room / c - 0.72) / many, 0.74); }
    }
    // Run twice: nobody bets any more, so the two rows also take the room of the bets. Shared cards lie once, between them.
    let double = null;
    if (view.twice != null) {
      const top = boardY - board / 2 - bet + (tall ? 2 : 7), under = tall && threeRows ? rows[2] - 4 : low - 4, n = Math.max(2, view.boards ?? 1), high = (end) => Math.min(board, (Math.min(end, boardY + board / 2 + 60) - top - 6 * (n - 1)) / n);
      const beside = high(under - 32) < 44, size = high(beside ? under : under - 32); // with little height the pot stands beside the rows
      double = { h: size, y: Array.from({ length: n }, (_, i) => top + size / 2 + i * (size + 6)), pot: beside ? { x: mid + size * 1.8 + 46, y: top + size + 3 } : { x: mid, y: top + size * n + 6 * (n - 1) + 16 } };
    }
    G = { board, boardY, mid, tall, mine, double, oval: { x: x + inset * (tall ? 0.5 : 0.7), y: y + (tall ? 18 : 22), w: w - inset * (tall ? 1 : 1.4), h: H - (tall ? 24 : 34) } };
  }

  function draw() {
    if (!G || !view) return patch(root, []);
    const o = G.oval, rail = clamp(8, o.w * 0.022, 20), kids = [];
    const px = (n) => Math.round(n) + "px";
    kids.push(h("div", { key: "rail", class: "rail", style: { left: px(o.x), top: px(o.y), width: px(o.w), height: px(o.h), "border-radius": px(Math.min(o.w, o.h) / 2) } },
      h("div", { class: "felt", style: { inset: px(rail), "border-radius": px(Math.min(o.w, o.h) / 2 - rail) } }, h("i", { class: "ring", style: { "border-radius": px(Math.min(o.w, o.h) / 2 - rail * 2) } }))));
    // Run twice, the cards that win are marked for one payment at a time, as it is paid.
    const now = turn(), paying = view.results?.filter((r, i) => view.twice == null || turnsOf(view)[now]?.includes(i)) ?? [], bestOf = (list) => new Set(list.flatMap((r) => r.winners.flatMap((x) => x.best ?? [])));
    const best = bestOf(paying), mark = (set) => (c) => (best.size ? (set.has(c) ? "best" : "rest") : ""), cls = mark(best);
    const D = G.double, high = D?.h ?? G.board, bw = high * 0.72, gap = clamp(4, bw * 0.09, 10), full = bw * 5 + gap * 4;
    const place = (c, i, y, key, set) => {
      const style = { left: px(G.mid - full / 2 + i * (bw + gap)), top: px(y - high / 2) };
      if (!c) kids.push(h("i", { key: "slot" + key, class: "slot", style: { ...style, width: px(bw), height: px(high) } }));
      else kids.push(cardFace(c, high, "on-table " + mark(set)(c), { key: c, style }));
    };
    for (let i = 0; i < 5; i++) {
      if (!D) place(view.board[i], i, G.boardY, i, best);
      else if (i < view.twice) place(view.board[i], i, (D.y[0] + D.y.at(-1)) / 2, i, best);
      else for (const run of D.y.keys()) place([view.board, view.board2, view.board3][run]?.[i], i, D.y[run], i + run * 5, bestOf(paying.filter((r) => (r.run ?? 0) === run)));
    }
    for (const p of view.players) {
      const s = seats.get(p.id);
      if (!s) continue;
      if (p.cards) {
        const n = p.cards.length, up = p.cards.some(Boolean), step = s.card * (n > 2 ? (up ? s.step : 0.24) : s.me || up ? 0.74 : 0.42), cw = s.card * 0.72, left = s.x - (step * (n - 1) + cw) / 2, y = s.cardY - s.card / 2 + (up ? 0 : s.tuck ?? 0); // unseen cards are tucked behind the plate, shown ones stand clear of it
        (p.order ?? p.cards.map((_, k) => k)).forEach((k, i) => {
          const c = p.cards[k];
          const style = { left: px(left + i * step), top: px(y) };
          kids.push(c ? cardFace(c, s.card, "on-table " + (s.me ? "mine " : "") + (p.state === "folded" ? "gone " : "") + (p.shown || s.me ? cls(c) : ""), { key: p.id + i + c, style }) : back(s.card, "on-table", { key: p.id + i, style }));
        });
      }
    }
    patch(root, kids);
  }

  /** Which payment is on: they follow one another at the server's pace. */
  function turn() { return !view?.results || !paid ? 0 : Math.max(0, Math.min(turnsOf(view).length - 1, Math.floor((performance.now() - paid.at) / PAY))); }
  function stage() {
    if (!view?.results || !paid) return null;
    const all = turnsOf(view), end = Math.min(3, all.length) * PAY, past = performance.now() - paid.at;
    if (past < end) return { pots: all[turn()] };
    const bonus = Math.floor((past - end) / 4200);
    return view.bonus && bonus < view.bonus.length ? { bonus } : null;
  }
  const box = (y, high) => ({ x: G.mid, y, w: high * 0.72 * 5 + 30, h: high + 4 });
  return {
    flat: true, stage, tall: () => !!G?.tall, idle: () => true, landed: () => true, stats: () => ({}),
    sync(v, me) {
      const started = v.results && (!paid || paid.hand !== v.hand);
      view = v; you = me;
      if (!v.results) { paid = null; clearTimeout(timer); }
      else if (started) {
        paid = { hand: v.hand, at: performance.now() };
        const next = () => { clearTimeout(timer); if (turn() < turnsOf(view).length - 1) timer = setTimeout(() => { if (!paid) return; draw(); onFrame(); next(); }, paid.at + (turn() + 1) * PAY - performance.now() + 5); };
        if (v.twice != null) next();
      }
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
    /** The shared cards: both rows when the board is run twice, or one of them alone. */
    whereBoard: (row = null) => { const D = G?.double; return !G ? null : !D ? box(G.boardY, G.board) : D.y[row] != null ? box(D.y[row], D.h) : { ...box((D.y[0] + D.y.at(-1)) / 2, D.h), h: D.y.at(-1) - D.y[0] + D.h + 4 }; },
    whereBoard2: () => (G?.double ? box(G.double.y[1], G.double.h) : null),
    wherePot: (i = 0) => (G ? { x: G.double?.pot.x ?? G.mid, y: (G.double?.pot.y ?? G.boardY + G.board / 2 + 16) + i * 24 } : null),
    whereCards: (id) => { const s = seats.get(id); return s && { x: s.x, y: s.cardY, w: s.card * (s.step ? s.step * 3 + 0.72 : 1.36), h: s.card }; },
  };
}

