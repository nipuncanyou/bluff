// Where everything on the table is, in pixels. Both tables (3D and simple) and the labels use the same places, so
// nothing can stand in the way of anything else on one of them only.
const clamp = (lo, v, hi) => Math.max(lo, Math.min(hi, v));
export const FAN = 0.62; // how far the next open card lies from the last, in card widths
const WIDE = 0.717; // width of a card for its height
export const handWidth = (h, step = FAN) => h * WIDE * (1 + 2 * step);

// Others sit clockwise from your left. Upright: [column 0 left, 1 middle, 2 right, row from the top].
const TALL = [[], [[1, 0]], [[0, 0], [2, 0]], [[0, 1], [1, 0], [2, 1]], [[0, 1], [0, 0], [2, 0], [2, 1]], [[0, 1], [0, 0], [1, 0], [2, 0], [2, 1]], [[0, 2], [0, 1], [0, 0], [2, 0], [2, 1], [2, 2]], [[0, 2], [0, 1], [0, 0], [1, 0], [2, 0], [2, 1], [2, 2]]];
// Wide: how far across and how far down, 0 to 1.
const FLAT = [[], [[0.5, 0]], [[0.16, 0], [0.84, 0]], [[0, 0.42], [0.5, 0], [1, 0.42]], [[0, 0.5], [0.22, 0], [0.78, 0], [1, 0.5]], [[0, 0.5], [0.16, 0], [0.5, 0], [0.84, 0], [1, 0.5]], [[0, 0.92], [0, 0.38], [0.25, 0], [0.75, 0], [1, 0.38], [1, 0.92]], [[0, 0.92], [0, 0.38], [0.18, 0], [0.5, 0], [0.82, 0], [1, 0.38], [1, 0.92]]];

/**
 * zone: the free part of the screen {l, t, r, b}. others: ids clockwise from your left. mine: you hold a seat.
 * Every place is a middle: {x, y}, with w and h where a size matters.
 */
export function plan(zone, others, mine) {
  const { l, t, r, b } = zone, w = r - l, H = b - t, cx = (l + r) / 2, tall = w / H < 1.15, n = others.length;
  const roomy = H >= 420 && w >= 690, small = tall ? H < 420 : H < 420;
  const P = { w: roomy ? 164 : tall ? Math.min(118, Math.floor((w - 12) / 3)) : 112, h: roomy ? 72 : small ? 48 : 58 };
  const under = mine ? (small ? 24 : 32) : 4; // the name of your hand
  let own = mine ? clamp(74, H * (tall ? 0.235 : 0.27), 176) : 0;
  own = Math.min(own, (w - 24) / (WIDE * (1 + 2 * FAN)));
  const top = b - under - own, places = tall ? TALL[n] : FLAT[n], rows = tall ? Math.max(1, ...places.map((p) => p[1] + 1)) : 1;
  const pitch = tall ? Math.min((top - t - 4) / rows, P.h + 92) : 0, centre = tall ? 142 : small ? 116 : 190;
  const shown = Math.max(30, Math.min(P.w * (roomy ? 1.22 : 1) / (WIDE * (1 + 2 * FAN)), tall ? pitch - P.h - 5 : Math.min(n > 5 ? ((H - P.h) * 0.54 - P.h - 10) / 2 : H * 0.5 - P.h - 6, top - t - centre - P.h)));
  const seats = new Map(), least = P.w / 2, room = (H - P.h);
  others.forEach((id, i) => {
    const [px, py] = places[i], x = tall ? [l + least, cx, r - least][px] : l + least + px * (w - P.w), up = !tall && py > 0.7;
    const y = tall ? t + 2 + py * pitch : t + 2 + py * (room - 4), side = Math.sign(Math.round(x - cx)), cw = handWidth(shown), edge = tall ? 2 : py > 0 ? (small ? 50 : 84) : 10, cardX = Math.max(l + cw / 2 + edge, Math.min(r - cw / 2 - edge, x));
    seats.set(id, { x, y: y + P.h / 2, side, card: { x: cardX, y: up ? y - 3 - shown / 2 : y + P.h + 3 + shown / 2, w: cw, h: shown }, bet: { x: cardX - side * (handWidth(shown) / 2 + 8), y: up ? y - shown / 2 : y + P.h + shown / 2 } });
  });
  // The middle starts between the plates of the top row where they leave room, or else under them.
  const inner = [...seats.values()].filter((s) => s.y < t + P.h).map((s) => Math.abs(s.x - cx)), gap = inner.length ? Math.min(...inner) * 2 - P.w - 8 : w, tight = gap < (tall ? 60 : 100), aside = small && !tall;
  const middleTop = tight ? t + P.h + shown + 6 : t + (tall && rows > 1 || !tall && !roomy ? 4 : 14);
  const rule = small ? 34 : roomy ? 52 : 44, pot = roomy ? 42 : small ? 28 : 34, free = Math.max(40, top - middleTop - rule - pot - (small ? 8 : 22)), wide = tall ? w - 2 * P.w - 12 : Math.min(320, tight ? w * 0.4 : gap);
  const pack = aside ? clamp(26, free * 0.9, 60) : clamp(26, Math.min(free * 0.42, tall ? wide / 1.6 : 100), roomy ? 100 : 74), chip = aside ? clamp(11, pack * 0.3, 18) : clamp(12, free * 0.165, roomy ? 40 : 28);
  const all = rule + pack + (aside ? 0 : chip * 3.1) + pot + 14, y0 = middleTop + Math.max(0, (top - middleTop - all) * 0.45);
  const px = aside ? cx - 48 : cx, py = y0 + rule + 4 + pack / 2; // on a phone on its side the pack and the chips share one row
  return {
    tall, small, roomy, P, zone, seats, shown, hidden: shown * 0.84,
    mine: mine ? { x: cx, y: b - under - own / 2, w: handWidth(own), h: own, bet: { x: cx, y: top + own * 0.3 } } : null,
    name: { x: cx, y: b - under / 2 + 1 },
    rule: { x: cx, y: y0 + rule / 2, w: wide }, pack: { x: px, y: py, h: pack }, joker: { x: px + pack * 0.42, y: py, h: pack },
    packAside: { x: px - pack * 0.42, y: py, h: pack }, chip, heap: aside ? { x: cx + 48, y: py } : { x: cx, y: y0 + rule + pack + 9 + chip * 1.45 }, pot: { x: cx, y: Math.min(y0 + all - pot / 2, top - pot / 2 - 3), w: wide },
  };
}

/** The others, clockwise from the left of whoever looks. A watcher sits nowhere, so everybody is somebody else. */
export function around(players, you) {
  const list = [...players].sort((a, b) => a.spot - b.spot), at = list.findIndex((p) => p.id === you);
  return at < 0 ? list.map((p) => p.id) : [...list.slice(at + 1), ...list.slice(0, at)].map((p) => p.id);
}
/** One word for how somebody's cards lie: none, blind (untouched), seen (picked up) or open (faces up for this page). */
export function lie(p, you) {
  if (!p.cards || (p.state !== "in" && p.state !== "allin")) return "none";
  if (p.cards[0]) return p.id === you && !p.shown ? "seen" : "open";
  return p.seen ? "seen" : "blind";
}
