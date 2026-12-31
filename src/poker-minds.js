// What the poker bots remember, and how they feel about it.
//
// A bot notices only what everybody at the table saw: who bet, who folded, and cards that were turned over at the end.
// Everything here is fed the view a stranger gets, so folded or hidden cards can never reach it.
//
//   const mem = newMinds()
//   watch(mem, before, after, acted, bots)   two views in a row; acted: a player has just moved
//   mindOf(mem, botId, name)                 what botMove needs: { who, reads(id) }
//   aboutBots(mem, bots, viewerId)           plain words for the page: character, mood, and what the bots think of you
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// loose: how many hands it plays. bold: how often it bets a good one. bluff: how often it bets a poor one. sly: how often it
// hides a great one. sticky: how unwilling it is to fold to a bet. temper: how hard a lost pot hits it. keen: how fast it
// learns. chatty: how often it says something.
const CHARACTERS = {
  "Bot Asha": ["Patient", "Plays few hands, and means every bet.", { loose: 0.8, bold: 0.82, bluff: 0.45, sly: 0.1, sticky: 0.95, temper: 0.15, keen: 1, chatty: 0.15 }],
  "Bot Dev": ["Wild", "Bets and raises a lot. Hard to put on a hand.", { loose: 1.3, bold: 0.9, bluff: 1.6, sly: 0.06, sticky: 1.05, temper: 0.5, keen: 0.6, chatty: 0.6 }],
  "Bot Mira": ["Student", "Calm. Watches everybody and learns fast.", { loose: 0.98, bold: 0.76, bluff: 0.95, sly: 0.15, sticky: 1, temper: 0.05, keen: 2, chatty: 0.1 }],
  "Bot Kabir": ["Hot head", "Good until a big pot is lost. Then it chases.", { loose: 1.02, bold: 0.8, bluff: 1, sly: 0.1, sticky: 1, temper: 1, keen: 0.8, chatty: 0.7 }],
  "Bot Tara": ["Curious", "Hates to fold. Wants to see what you have.", { loose: 1.15, bold: 0.64, bluff: 0.5, sly: 0.12, sticky: 1.18, temper: 0.3, keen: 0.8, chatty: 0.4 }],
  "Bot Rohan": ["Showman", "Loves a bluff, most of all after winning.", { loose: 1.1, bold: 0.78, bluff: 1.45, sly: 0.1, sticky: 1, temper: 0.45, keen: 0.9, chatty: 0.8 }],
  "Bot Leela": ["Trapper", "Checks the best hands and lets you bet.", { loose: 0.92, bold: 0.7, bluff: 0.7, sly: 0.38, sticky: 1.04, temper: 0.1, keen: 1.2, chatty: 0.15 }],
  "Bot Arjun": ["Gambler", "Gets bored of folding, then plays anything.", { loose: 1.12, bold: 0.74, bluff: 1.1, sly: 0.12, sticky: 1.08, temper: 0.55, keen: 0.7, chatty: 0.5 }],
  "Bot Zoya": ["Shark", "Few mistakes. Finds your weak spot and leans on it.", { loose: 0.96, bold: 0.86, bluff: 1.05, sly: 0.16, sticky: 1, temper: 0.12, keen: 1.6, chatty: 0.25 }],
  "Bot Neel": ["Careful", "Folds to big bets, until it has had enough.", { loose: 0.86, bold: 0.68, bluff: 0.6, sly: 0.14, sticky: 0.86, temper: 0.35, keen: 1, chatty: 0.3 }],
};
/** Any other name gets a character of its own, worked out from the name, so it never changes. */
export function personality(name) {
  const known = CHARACTERS[name];
  if (known) return { ...known[2] };
  let h = 2166136261;
  for (const c of String(name)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  const roll = () => { h = Math.imul(h ^ (h >>> 15), 2246822519) + 0x6d2b79f5 | 0; return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32; };
  return { loose: 0.85 + roll() * 0.35, bold: 0.6 + roll() * 0.3, bluff: 0.6 + roll() * 0.7, sly: 0.08 + roll() * 0.17, sticky: 0.94 + roll() * 0.14, temper: roll() * 0.6, keen: 0.7 + roll() * 0.8, chatty: 0.2 + roll() * 0.4 };
}

// ---- memory

const KEEP = 60; // people remembered at one table
const FADE = 0.985; // each hand, what was seen before counts a little less, so a player who changes is noticed
// hands: dealt in. played, raised: put chips in, or raised, before the flop. faced, gave: met a bet later on, and folded to it.
// free, bet: could have bet later on, and did. opened, air: bet or raised and then had to show, and how much of that was a weak hand.
const COUNTS = ["hands", "played", "raised", "faced", "gave", "free", "bet", "opened", "air"];
const note = () => Object.fromEntries(COUNTS.map((k) => [k, 0]));
const calm = () => ({ tilt: 0, high: 0, bored: 0, grudge: {} });

export const newMinds = () => ({ people: {}, moods: {}, hand: null });
/** Read back from a file: anything that does not look right is forgotten, never trusted. */
export function restoreMinds(x) {
  const mem = newMinds(), num = (v, hi) => (Number.isFinite(v) ? clamp(v, 0, hi) : 0), all = (o) => (o && typeof o === "object" && !Array.isArray(o) ? Object.entries(o).slice(0, KEEP) : []);
  for (const [id, p] of all(x?.people)) mem.people[id] = Object.fromEntries(COUNTS.map((k) => [k, num(p?.[k], 1e4)]));
  for (const [id, m] of all(x?.moods)) mem.moods[id] = { tilt: num(m?.tilt, 1), high: num(m?.high, 1), bored: num(m?.bored, 1), grudge: Object.fromEntries(all(m?.grudge).map(([k, v]) => [k, num(v, 1)])) };
  return mem;
}

const isIn = (p) => p.state === "in" || p.state === "allin";
const total = (v) => v.players.reduce((n, p) => n + p.total, 0);

/** Takes in one step of the game. a and b are views nobody in particular sees, before and after it. */
export function watch(mem, a, b, acted, bots) {
  if (b.phase === "deal" && a.hand !== b.hand) begin(mem, b, bots);
  const h = mem.hand;
  if (!h || h.n !== b.hand) return null;
  if (acted && b.lastAct) sawMove(mem, h, a, b.lastAct);
  if (b.phase !== "pay") { h.pot = Math.max(h.pot, total(b)); return null; }
  if (a.phase === "pay") return null;
  const said = finish(mem, h, b, bots);
  mem.hand = null;
  return said;
}

function begin(mem, v, bots) {
  const dealt = v.players.filter(isIn);
  mem.hand = { n: v.hand, pot: 0, seen: {}, pushed: {}, late: {} };
  for (const { id } of dealt) {
    const p = (mem.people[id] ??= note());
    for (const k of COUNTS) p[k] *= FADE;
    p.hands++;
  }
  const ids = Object.keys(mem.people), here = new Set(v.players.map((p) => p.id));
  for (const id of ids) if (ids.length > KEEP && !here.has(id)) { delete mem.people[id]; ids.length--; }
  for (const id of Object.keys(mem.moods)) if (!bots.has(id)) delete mem.moods[id];
  for (const id of bots.keys()) {
    const m = (mem.moods[id] ??= calm());
    m.tilt *= 0.84; m.high *= 0.8;
    for (const k of Object.keys(m.grudge)) if ((m.grudge[k] *= 0.9) < 0.05) delete m.grudge[k];
  }
}

function sawMove(mem, h, a, { id, move, allIn }) {
  const p = mem.people[id], was = a.players.find((x) => x.id === id);
  if (!p || !was) return;
  const push = move === "bet" || move === "raise", owes = a.toCall > was.bet;
  if (push) h.pushed[id] = a.street;
  if (a.street === "preflop") {
    const s = (h.seen[id] ??= {});
    if (!s.played && (push || move === "call")) { s.played = true; p.played++; }
    if (!s.raised && push) { s.raised = true; p.raised++; }
    return;
  }
  h.late[id] = true;
  if (owes) { p.faced++; if (move === "fold") p.gave++; } else { p.free++; if (push) p.bet++; }
  if (allIn && push) h.shove = id;
}

/** Nothing but a high card, told from its name: a bet with that was a bluff, or a draw that missed. */
const isAir = (name) => / high$/.test(name) && !name.includes(",");

function finish(mem, h, v, bots) {
  const big = v.settings.bigBlind, won = new Map();
  for (const r of v.results ?? []) for (const w of r.winners) won.set(w.id, (won.get(w.id) ?? 0) + w.amount);
  const open = v.players.filter((p) => p.shown && p.handName && isIn(p));
  for (const p of open) if (h.pushed[p.id] && h.pushed[p.id] !== "preflop" && mem.people[p.id]) {
    mem.people[p.id].opened++;
    if (isAir(p.handName)) mem.people[p.id].air++;
  }
  let said = null;
  for (const [id, name] of bots) {
    const p = v.players.find((x) => x.id === id), m = (mem.moods[id] ??= calm()), who = personality(name);
    if (!p || !p.state || !h.seen) continue;
    const got = won.get(id) ?? 0, net = got - p.total, size = clamp(Math.abs(net) / (60 * big), 0, 1);
    const winner = [...won.keys()].find((x) => x !== id);
    if (net < 0 && size > 0.12) {
      const strong = isIn(p) && p.handName && !/^Pair| high$/.test(p.handName.split(",")[0]); // a good hand that lost hurts more
      m.tilt = clamp(m.tilt + who.temper * (0.25 + size) * (strong ? 1.4 : 1), 0, 1);
      m.high = 0;
      if (winner) m.grudge[winner] = clamp((m.grudge[winner] ?? 0) + 0.25 + size * 0.5, 0, 1);
      if (size > 0.4) said ??= { id, name, why: strong ? "beat" : "lost" };
    } else if (net > 0 && size > 0.12) {
      m.high = clamp(m.high + 0.3 + size * 0.5, 0, 1); m.tilt *= 0.4;
      if (size > 0.4) said ??= { id, name, why: isIn(p) && !p.shown ? "stole" : "won" };
    }
    m.bored = h.seen[id]?.played ? 0 : clamp(m.bored + 0.09, 0, 1);
  }
  return said;
}

// ---- what a bot makes of it

/** What is usual, and how many sightings it takes before a bot half believes something else. */
const USUAL = { played: [0.42, 9], raised: [0.17, 10], gave: [0.42, 5], bet: [0.4, 7], air: [0.25, 3] }, OF = { played: "hands", raised: "hands", gave: "faced", bet: "free", air: "opened" };
const guess = (p, k, keen) => { const [usual, need] = USUAL[k], n = p?.[OF[k]] ?? 0, w = need / keen; return ((p?.[k] ?? 0) + usual * w) / (n + w); };
export function readOf(mem, id, keen = 1) {
  const p = mem?.people[id];
  return { played: guess(p, "played", keen), raised: guess(p, "raised", keen), gave: guess(p, "gave", keen), bet: guess(p, "bet", keen), air: guess(p, "air", keen) };
}

/** The bot's character as it is right now, and what it believes about each of the others. */
export function mindOf(mem, id, name) {
  const base = personality(name), m = mem?.moods[id] ?? calm();
  // Tilted: more hands, more bluffs, fewer folds. In high spirits: braver. Bored: anything looks playable.
  const who = {
    ...base,
    loose: base.loose * (1 + 0.45 * m.tilt + 0.12 * m.high + 0.3 * Math.max(0, m.bored - 0.5) * (name === "Bot Arjun" ? 2 : 1)),
    bluff: base.bluff * (1 + 0.8 * m.tilt + (name === "Bot Rohan" ? 0.8 : 0.3) * m.high),
    bold: clamp(base.bold + 0.12 * m.tilt + 0.05 * m.high, 0, 0.97),
    sticky: base.sticky * (1 + 0.12 * m.tilt),
    sly: base.sly * (1 - 0.7 * m.tilt),
  };
  return { who, mood: m, reads: (other) => readOf(mem, other, base.keen), grudge: (other) => m.grudge[other] ?? 0 };
}

// ---- in plain words

function moodText(m) {
  if (m.tilt > 0.35) return "On tilt after losing a big pot";
  if (m.high > 0.35) return "Feeling lucky after a big win";
  if (m.bored > 0.72) return "Bored of folding";
  return "Calm";
}
/** Only what really moves the bot's choices, in the order it matters. */
function readText(mem, id, keen, grudge) {
  const p = mem.people[id], r = readOf(mem, id, keen);
  if (!p || p.hands < 3) return "Has not seen enough of you yet";
  if (grudge > 0.4) return "Wants its chips back from you";
  const odd = [
    [r.gave - 0.42, "You fold to bets a lot, so it bluffs you more"], [0.42 - r.gave, "You call a lot, so it bluffs you less"],
    [(r.bet - 0.4) * 0.8, "You bet a lot, so it calls you more"], [(0.4 - r.bet) * 0.8, "You bet rarely, so it believes you"],
    [(r.raised - 0.17) * 1.1, "You raise a lot of hands, so it plays back"], [(0.42 - r.played) * 0.7, "You play few hands, so it respects your raises"],
  ].sort((a, b) => b[0] - a[0])[0];
  return odd[0] > 0.07 ? odd[1] : "Has found no pattern in you yet";
}
export function aboutBots(mem, bots, viewer) {
  return [...bots].map(([id, name]) => {
    const [style, line] = CHARACTERS[name] ?? ["Its own", "Plays its own way."], m = mem.moods[id] ?? calm();
    return { id, style, line, mood: moodText(m), read: viewer ? readText(mem, viewer, personality(name).keen, m.grudge[viewer] ?? 0) : null };
  });
}
