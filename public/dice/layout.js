// Where everything lies, in pixels. Both tables, the 3D one and the simple one, and the name plates use these places.
// A seat is one block: the cup (which leans up the screen a little, seen from the front) and its plate right under it.
export const PACK = 3.9; // a cup is this many dice wide
export const LEAN = 0.3; // and this much of its width stands up above its foot on the screen
const clamp = (lo, v, hi) => Math.max(lo, Math.min(hi, v));

// Others round the table, clockwise from your left. Upright screens: [column 0 to 1, row]. Wide ones: [column, how far down 0 to 1].
const TL = [0, 0], T = [0.5, 0], TR = [1, 0], ML = [0, 1], MR = [1, 1], LL = [0, 2], LR = [1, 2];
const TALL = [[], [T], [TL, TR], [TL, T, TR], [ML, TL, TR, MR], [ML, TL, T, TR, MR], [LL, ML, TL, TR, MR, LR], [LL, ML, TL, T, TR, MR, LR]];
const WIDE = [[], [[0.5, 0]], [[0.25, 0], [0.75, 0]], [[0.04, 0.55], [0.5, 0], [0.96, 0.55]], [[0.02, 0.6], [0.3, 0], [0.7, 0], [0.98, 0.6]], [[0.02, 0.68], [0.17, 0], [0.5, 0], [0.83, 0], [0.98, 0.68]],
  [[0.02, 0.9], [0.05, 0], [0.35, 0], [0.65, 0], [0.95, 0], [0.98, 0.9]], [[0.02, 0.9], [0.03, 0], [0.265, 0], [0.5, 0], [0.735, 0], [0.97, 0], [0.98, 0.9]]];

/** players: in seat order. you: who is looking, or null. z: the part of the screen that belongs to the table, {l, t, r, b}. */
export function layout(players, you, z) {
  const W = z.r - z.l, H = z.b - z.t, tall = W < H * 1.15, at = Math.max(0, players.findIndex((p) => p.id === you));
  const order = [...players.slice(at), ...players.slice(0, at)], mine = order[0]?.id === you, others = order.slice(1), n = others.length;
  const big = W >= 640 && H >= 420, slots = (tall ? TALL : WIDE)[n] ?? [], rows = tall ? 1 + Math.max(0, ...slots.map((s) => s[1])) : 1;
  const short = !big && (H < 420 || rows > 2); // one line on a plate instead of two
  const plate = { w: big ? 150 : Math.min(118, Math.floor((W - 12) / 3), tall || n < 7 ? 999 : Math.floor((W * 0.235 - 5) / 1.24)), h: big ? 50 : short ? 24 : 40, short };
  const width = tall ? W : Math.min(W, H * 2.3), left = z.l + (W - width) / 2, cx = z.l + W / 2, gap = tall ? clamp(4, H * 0.012, 14) : clamp(2, H * 0.012, 14);
  // Your own dice lie in a row in front of you, the cup beside them.
  const die = tall ? Math.min(58, W * 0.099, H * (H < 420 ? 0.082 : 0.07)) : Math.min(50, H * 0.08), own = die * PACK, full = tall ? (rows > 2 ? 0.74 : H < 420 ? 0.86 : 1.16) : H < 420 ? 0.92 : 1.16, ownH = own * full; // where room is short the bar covers the foot of your cup
  const free = H - ownH - 8;
  const top = slots.filter((s) => s[1] === 0).length;
  let d = tall ? Math.min(plate.w * 1.02, 128, (free / (rows === 1 ? 2.1 : rows) - plate.h - gap) / (1 + LEAN))
    : Math.min(130, (H * (n < 3 ? 0.4 : 0.375) - plate.h - gap) / (1 + LEAN), width / Math.max(3, top) * 0.86);
  d = Math.max(34, d);
  const block = d * (1 + LEAN) + plate.h, seats = new Map(), side = (x) => (x < 0.34 ? -1 : x > 0.66 ? 1 : 0);
  const put = (id, x, y, s, w = d) => seats.set(id, { id, x, y: y + w * (LEAN + 0.5), d: w, die: w / PACK, open: Math.min(w / PACK * 1.36, plate.w / 4.05), side: s, plate: { x, y: y + w * (1 + LEAN) + plate.h / 2, ...plate } });
  others.forEach((p, i) => {
    const [px, low] = slots[i], py = !tall && H < 420 ? Math.min(low, 0.72) : low, half = Math.max(plate.w, d) / 2 + (big ? 14 : 3), x = left + half + px * (width - half * 2);
    // Rows of an upright table share the height that is left; on a wide one the sides reach down to the edge.
    const y = tall ? z.t + 2 + py * (rows > 1 ? Math.min((free - rows * block) / rows + block, block * 1.5) : 0) + (rows === 1 ? clamp(0, H * 0.02, 20) : 0) : z.t + 2 + py * (H - block - 6);
    put(p.id, x, y, side(px));
  });
  if (mine) {
    const y = z.b - ownH + own * 0.64, row = die * 1.24 * 5, all = row + own, x0 = Math.max(z.l + 8, cx - all / 2);
    seats.set(you, { id: you, me: true, x: cx, y, d: own, die, open: die, side: 0, row: { x: x0 + row / 2, y: Math.min(y + own * 0.06, z.b - die * 0.85) }, aside: { x: x0 + row + own * 0.55, y } });
  } else if (order[0]) put(order[0].id, cx, z.b - block - 2, 0);
  // The free middle: the bid is told there.
  const ends = [...seats.values()].filter((s) => !s.me), upper = ends.filter((s) => s.y < z.t + (tall ? H / 2 : d * 1.6) && Math.abs(s.x - cx) < (tall && rows > 1 ? plate.w * 0.6 : W)).map((s) => s.plate.y + plate.h / 2);
  const bottom = mine ? z.b - ownH : z.b - block - 2, mt = Math.max(z.t, ...(upper.length ? upper : [z.t])) + 4, sides = ends.filter((s) => s.plate.y + plate.h / 2 > mt + 6 && s.y - s.d * 0.8 < bottom && s.x !== cx);
  const half = Math.min(W / 2 - 8, 330, ...sides.map((s) => Math.abs(s.x - cx) - Math.max(plate.w, d) / 2 - 5));
  return { tall, seats, plate, width, left, z, mid: { x: cx, y: (mt + bottom) / 2, w: half * 2, h: bottom - mt } };
}
