// The poker deck: an even shuffle, and seals that catch every change and give nothing away.
//
// About the statistics. A random shuffle can look odd by pure luck, so every limit is set
// 5.5 standard deviations out, both sides: an honest shuffle crosses one less than once in 25
// million runs, and there are about a dozen, so the file fails by chance less than once in a
// million runs. Bad shuffles are run through the same limits to show they still catch a cheat.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { freshCards, newDeck, openCard, places, shuffled } from "../src/poker-fair.js";
import { checkHand, watchHand } from "../public/poker/fair.js";

const Z = 5.5;
const chiAt = (df, z) => df * (1 - 2 / (9 * df) + z * Math.sqrt(2 / (9 * df))) ** 3; // Wilson-Hilferty
const sha = (text) => createHash("sha256").update(text).digest("hex");
const sorted = (a) => [...a].sort();
const entry = (d, i) => ({ card: d.cards[i], ...openCard(d.proof, i) });
/** Seals 52 cards the way the contract says, so that tests can seal a crooked deck. */
function seal(cards, salts = cards.map(() => randomBytes(16).toString("hex"))) {
  const seals = cards.map((c, i) => sha(`${i}|${c}|${salts[i]}`));
  return { cards, proof: { salts, seals, root: sha(seals.join("")) } };
}
/** What a page sees at the end of a hand: its own seat, some shown seats, the board. */
function pageView(d, players, seats, boardCount = 5) {
  const p = places(players);
  const seen = [...seats.flatMap((s) => p.hands[s]), ...p.board.slice(0, boardCount)].map((i) => entry(d, i));
  return { seen, dealt: { players, hands: seats.map((seat) => ({ seat, cards: p.hands[seat].map((i) => d.cards[i]) })), board: p.board.slice(0, boardCount).map((i) => d.cards[i]) } };
}

// ---- the deck ----

test("a deck is the 52 cards, each once, sealed the way the contract says", () => {
  for (let k = 0; k < 200; k++) {
    const { cards, proof } = newDeck();
    assert.equal(cards.length, 52);
    assert.deepEqual(sorted(cards), sorted(freshCards()));
    for (const c of cards) assert.match(c, /^(A|[2-9]|10|J|Q|K)[SHDC]$/);
    assert.deepEqual(Object.keys(proof).sort(), ["root", "salts", "seals"]);
    assert.deepEqual(proof.seals, cards.map((c, i) => sha(i + "|" + c + "|" + proof.salts[i])));
    assert.equal(proof.root, sha(proof.seals.join("")));
  }
  assert.ok(freshCards().includes("KS") && freshCards().includes("10H"));
});

test("the shuffle is Fisher-Yates from node:crypto, never Math.random", () => {
  const asked = [], real = Math.random;
  Math.random = () => { throw new Error("Math.random was used"); };
  try { shuffled((n) => { asked.push(n); return randomInt(n); }); newDeck(); } finally { Math.random = real; }
  assert.deepEqual(asked, Array.from({ length: 51 }, (_, i) => 52 - i));
  assert.deepEqual(shuffled((n) => n - 1), freshCards());
  assert.doesNotMatch(readFileSync(new URL("../src/poker-fair.js", import.meta.url), "utf8"), /Math\.random/);
});

test("the dealing order: two cards each, burn, flop, burn, turn, burn, river, nothing twice", () => {
  assert.deepEqual(places(2), { hands: [[0, 2], [1, 3]], board: [5, 6, 7, 9, 11], burned: [4, 8, 10] });
  assert.deepEqual(places(8).board, [17, 18, 19, 21, 23]);
  for (let n = 2; n <= 8; n++) {
    const p = places(n), all = [...p.hands.flat(), ...p.board, ...p.burned].sort((a, b) => a - b);
    assert.deepEqual(all, Array.from({ length: 2 * n + 8 }, (_, i) => i));
  }
  for (const bad of [1, 9, 0, 2.5, "4", null, undefined]) assert.throws(() => places(bad), RangeError);
});

// ---- the shuffle, measured ----

const DECKS = 25_000;
const factory = new Map(freshCards().map((c, i) => [c, i]));
const rankOf = (c) => c.slice(0, -1), suitOf = (c) => c.at(-1);

function measure(shuffle, decks = DECKS) {
  const place = new Uint32Array(52 * 52), sums = {}, squares = {};
  const add = (k, x) => { sums[k] = (sums[k] ?? 0) + x; squares[k] = (squares[k] ?? 0) + x * x; };
  let before = null;
  for (let s = 0; s < decks; s++) {
    const d = shuffle();
    let next = 0, rank = 0, suit = 0, home = 0, again = 0, pairs = 0, suited = 0;
    for (let i = 0; i < 52; i++) {
      const id = factory.get(d[i]);
      place[id * 52 + i]++;
      if (id === i) home++;
      if (before && before[i] === d[i]) again++;
      if (i === 51) break;
      if (factory.get(d[i + 1]) === id + 1) next++;
      if (rankOf(d[i]) === rankOf(d[i + 1])) rank++;
      if (suitOf(d[i]) === suitOf(d[i + 1])) suit++;
    }
    for (let p = 0; p < 6; p++) { // a table of six
      if (rankOf(d[p]) === rankOf(d[p + 6])) pairs++;
      if (suitOf(d[p]) === suitOf(d[p + 6])) suited++;
    }
    const flop = new Set([13, 14, 15].map((i) => suitOf(d[i])));
    add("next", next); add("rank", rank); add("suit", suit); add("home", home); add("pairs", pairs); add("suited", suited); add("oneSuit", flop.size === 1 ? 1 : 0);
    if (before) add("again", again); else add("again", 1);
    before = d;
  }
  const E = decks / 52, col = (i) => { let x = 0; for (let id = 0; id < 52; id++) x += (place[id * 52 + i] - E) ** 2 / E; return { value: x, df: 51 }; };
  let all = 0;
  for (const x of place) all += (x - E) ** 2 / E;
  const z = (k, mean) => (sums[k] / decks - mean) / (Math.sqrt((squares[k] / decks - (sums[k] / decks) ** 2) / decks) || 1e-9);
  return {
    position: { value: all * 51 / 52, df: 51 * 51 },
    first: col(0),
    z: {
      "factory neighbours still together": z("next", 51 / 52),
      "same rank side by side": z("rank", 3),
      "same suit side by side": z("suit", 12),
      "card left in its factory place": z("home", 1),
      "card in the same place as last hand": z("again", 1),
      "pocket pairs (six players)": z("pairs", 6 / 17),
      "two of one suit in the hand": z("suited", 24 / 17),
      "flop all one suit": z("oneSuit", (12 / 51) * (11 / 50)),
    },
  };
}
const outside = ({ value, df }) => value > chiAt(df, Z) || value < chiAt(df, -Z);
const show = ({ value, df }) => `${value.toFixed(0)} (honest range ${Math.max(0, chiAt(df, -Z)).toFixed(0)} to ${chiAt(df, Z).toFixed(0)})`;

test(`${DECKS} shuffles: every card is as likely in every place, and poker hands come as often as they should`, (t) => {
  const m = measure(() => shuffled());
  t.diagnostic(`card by place: ${show(m.position)}; first card dealt: ${show(m.first)}`);
  assert.ok(!outside(m.position) && !outside(m.first));
  for (const [name, z] of Object.entries(m.z)) {
    t.diagnostic(`${name}: ${z.toFixed(2)} standard errors from exact (limit ${Z})`);
    assert.ok(Math.abs(z) < Z, `${name}: ${z}`);
  }
});

test("the same limits catch bad shuffles", () => {
  const sloppy = measure(() => { const c = freshCards(); for (let i = 0; i < 52; i++) { const j = randomInt(52); [c[i], c[j]] = [c[j], c[i]]; } return c; });
  assert.ok(outside(sloppy.position)); // the classic mistake: swap every place with any place
  const lazy = measure(() => { const c = shuffled(), i = c.indexOf("AS"); if (i > 40) [c[i], c[0]] = [c[0], c[i]]; return c; }, 10_000);
  assert.ok(outside(lazy.first)); // the ace of spades helped to the first player now and then
  let last = freshCards(); // the old deck with a few swaps instead of a new shuffle
  const stale = measure(() => { last = [...last]; for (let k = 0; k < 40; k++) { const i = randomInt(52), j = randomInt(52); [last[i], last[j]] = [last[j], last[i]]; } return last; }, 5000);
  assert.ok(stale.z["card in the same place as last hand"] > Z);
});

// ---- what a seal gives away ----

test("salts are 16 fresh random bytes each and opening one card tells nothing about another", () => {
  const seenSalts = new Set(), ones = new Uint32Array(128);
  const N = 400;
  for (let k = 0; k < N; k++) for (const s of newDeck().proof.salts) {
    assert.match(s, /^[0-9a-f]{32}$/);
    assert.ok(!seenSalts.has(s));
    seenSalts.add(s);
    const bits = Buffer.from(s, "hex");
    for (let b = 0; b < 128; b++) ones[b] += (bits[b >> 3] >> (b & 7)) & 1;
  }
  // Every one of the 128 bits is a fair coin: 128 limits at 6.5 deviations, one in 10^8 runs.
  const n = N * 52;
  for (const x of ones) assert.ok(Math.abs(x - n / 2) / Math.sqrt(n / 4) < 6.5);

  const d = newDeck(), other = 1, got = openCard(d.proof, 0);
  assert.deepEqual(got, { place: 0, salt: d.proof.salts[0] }); // the place and its own salt, nothing else
  // Somebody holding every opened salt still cannot find a sealed card by trying all 52.
  const known = d.proof.salts.filter((_, i) => i !== other);
  const guesses = ["", ...known, sha(known.join("")).slice(0, 32)];
  for (const c of freshCards()) for (const s of guesses) for (const i of [0, other]) assert.notEqual(sha(`${i}|${c}|${s}`), d.proof.seals[other]);
  // The same trick against a table that forgot the salts finds every card, so the test means something.
  const naked = seal(d.cards, d.cards.map(() => ""));
  assert.equal(freshCards().find((c) => sha(`${other}|${c}|`) === naked.proof.seals[other]), d.cards[other]);
  // The same deck sealed twice shows 52 different seals: seals cannot be compared between hands.
  const again = seal(d.cards);
  assert.ok(again.proof.seals.every((s) => !d.proof.seals.includes(s)));
});

test("openCard refuses a place that does not exist and a deck without seals", () => {
  const { proof } = newDeck();
  for (const i of [-1, 52, 1.5, "0", null, undefined, NaN, "length", "seals"]) assert.throws(() => openCard(proof, i), RangeError);
  for (const p of [null, undefined, {}, { salts: [] }, { salts: ["zz"] }]) assert.throws(() => openCard(p, 0), TypeError);
  const deck = JSON.stringify(Array.from({ length: 52 }, (_, i) => openCard(proof, i)));
  assert.ok(!deck.includes(proof.root) && !deck.includes(proof.seals[3]));
});

// ---- the page's check ----

test("an honest hand checks out for every size of table, with and without Web Crypto", async () => {
  for (let players = 2; players <= 8; players++) for (const count of [0, 3, 4, 5]) for (const subtle of [webcrypto.subtle, null, { digest: async () => { throw new Error("blocked"); } }]) {
    const d = newDeck(), { seen, dealt } = pageView(d, players, [randomInt(players)], count);
    const out = await checkHand(d.proof.seals, d.proof.root, seen, dealt, subtle);
    assert.deepEqual({ ok: out.ok, checked: out.checked }, { ok: true, checked: 2 + count }, out.reason);
    assert.equal((await checkHand(d.proof.seals, d.proof.root, seen, null, subtle)).ok, true); // the short form in the contract
  }
  const d = newDeck();
  const all = pageView(d, 8, [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal((await checkHand(d.proof.seals, d.proof.root, all.seen, all.dealt)).checked, 21);
  const part = pageView(d, 3, [1, 2]);
  part.dealt.hands[1].cards[0] = null; // one card of another player still hidden
  part.seen.splice(2, 1);
  assert.equal((await checkHand(d.proof.seals, d.proof.root, part.seen, part.dealt)).ok, true);
  const empty = await checkHand(d.proof.seals, d.proof.root, []);
  assert.deepEqual([empty.ok, empty.checked], [true, 0]);
});

const flip = (hex) => { const i = randomInt(hex.length); return hex.slice(0, i) + ((parseInt(hex[i], 16) + 1 + randomInt(15)) % 16).toString(16) + hex.slice(i + 1); };
/** Ways to cheat after the seals went out. Each gets { d, seals, root, seen, dealt, k } and changes what the page is sent. */
const CHEATS = {
  "another card in its place": [/does not match its seal/, (v) => { v.seen[v.k].card = v.d.cards[40]; }],
  "another card with that card's own salt": [/does not match its seal/, (v) => { v.seen[v.k] = { ...entry(v.d, 40), place: v.seen[v.k].place }; }],
  "two cards changing places": [/does not match its seal/, (v) => { const a = v.seen[0], b = v.seen[1]; [a.card, b.card] = [b.card, a.card]; }],
  "a later card opened honestly but dealt as this one": [/did not come from its place/, (v) => { const e = entry(v.d, 40), was = v.seen[v.k].card; v.seen[v.k] = e; const swap = (list) => list.forEach((c, i) => { if (c === was) list[i] = e.card; }); swap(v.dealt.board); v.dealt.hands.forEach((h) => swap(h.cards)); }],
  "the turn and the river the other way round": [/did not come from its place/, (v) => { const b = v.dealt.board; [b[3], b[4]] = [b[4], b[3]]; }],
  "a burned card opened": [/was burned/, (v) => { v.seen.push(entry(v.d, 2 * v.dealt.players + [0, 4, 6][v.k % 3])); }],
  "a card from the rest of the deck opened": [/never dealt/, (v) => { v.seen.push(entry(v.d, 2 * v.dealt.players + 8 + v.k)); }],
  "somebody's folded card opened": [/is not on the table/, (v) => { v.seen.push(entry(v.d, v.dealt.hands[0].seat === 0 ? 1 : 0)); }],
  "a card without its proof": [/without its proof/, (v) => { v.seen.splice(v.k, 1); }],
  "another salt": [/does not match its seal/, (v) => { v.seen[v.k].salt = flip(v.seen[v.k].salt); }],
  "one seal changed": [/do not match the seal of the whole deck/, (v) => { v.seals[randomInt(52)] = flip(v.seals[0]); }],
  "another root": [/do not match the seal of the whole deck/, (v) => { v.root = flip(v.root); }],
  "a whole new deck, sealed properly": [/does not match its seal/, (v) => { const e = newDeck(); v.seen = pageView(e, v.dealt.players, [v.dealt.hands[0].seat]).seen; }],
};

test("every way of cheating after the seals went out is caught, for the right reason", async (t) => {
  let tried = 0;
  for (const [name, [why, cheat]] of Object.entries(CHEATS)) for (let i = 0; i < 60; i++) {
    const players = 2 + (i % 7), d = newDeck();
    const v = { d, seals: [...d.proof.seals], root: d.proof.root, ...pageView(d, players, [randomInt(players)]), k: i % 7 };
    cheat(v);
    const out = await checkHand(v.seals, v.root, v.seen, v.dealt, i % 2 ? null : webcrypto.subtle);
    assert.equal(out.ok, false, name);
    assert.match(out.reason, why, name);
    tried++;
  }
  t.diagnostic(`${tried} crooked hands, all caught`);
});

test("a crooked deck sealed honestly is caught as soon as the page sees both halves of the trick", async () => {
  const cards = shuffled();
  cards[5] = cards[0]; // one card in two places
  const d = seal(cards);
  const both = await checkHand(d.proof.seals, d.proof.root, [entry(d, 0), entry(d, 5)]);
  assert.equal(both.ok, false);
  assert.match(both.reason, /shown twice/);
  const joker = shuffled();
  joker[0] = "1S";
  const j = seal(joker);
  assert.match((await checkHand(j.proof.seals, j.proof.root, [entry(j, 0)])).reason, /not a card/);
  // One secret for the whole deck would open every card at once: refused.
  const lazy = seal(shuffled(), new Array(52).fill(randomBytes(16).toString("hex")));
  assert.match((await checkHand(lazy.proof.seals, lazy.proof.root, [entry(lazy, 0), entry(lazy, 1)])).reason, /same secret/);
  // A short salt could be guessed by trying them all: refused although the seal fits.
  const short = seal(shuffled(), Array.from({ length: 52 }, (_, i) => i.toString(16).padStart(4, "0")));
  const s = await checkHand(short.proof.seals, short.proof.root, [{ place: 0, card: short.cards[0], salt: "0000" }]);
  assert.match(s.reason, /without its proof/);
  // The place is inside the hash: the same card and salt at place 1 is another seal than at 11.
  const e = newDeck();
  assert.equal((await checkHand(e.proof.seals, e.proof.root, [{ ...entry(e, 1), place: 11 }])).ok, false);
});

test("the seal text cannot be read in two ways", async () => {
  // A lazy check would accept "KS|ab" as a card, or "1" for 1, and one seal could mean two things.
  const d = newDeck(), good = entry(d, 1), ok = async (e) => (await checkHand(d.proof.seals, d.proof.root, [e])).ok;
  assert.equal(await ok(good), true);
  for (const e of [
    { ...good, place: "1" }, { ...good, place: 1.5 }, { ...good, place: -1 }, { ...good, place: 52 }, { ...good, card: [good.card] }, { ...good, salt: [good.salt] },
    { ...good, card: `${good.card}|${good.salt.slice(0, 2)}`, salt: good.salt.slice(2) }, { ...good, salt: good.salt.toUpperCase() + " " }, { ...good, card: good.card + "\n" }, { ...good, salt: good.salt + "\n" },
    null, undefined, 5, {}, "KS",
  ]) assert.equal(await ok(e), false, JSON.stringify(e));
});

test("junk never throws and never passes", async () => {
  const d = newDeck(), { seals, root } = d.proof, one = [entry(d, 0)];
  const same = [...seals]; same[9] = same[8];
  for (const args of [[], [null, null, null], [seals, root], [seals, root, "KS"], [seals, null, one], [seals.slice(1), root, one], [[...seals, seals[0]], root, one], [same, sha(same.join("")), one], [seals.map(() => 7), root, one], [{ length: 52 }, root, one], ["x".repeat(52), root, one],
    [seals, root, one, 5], [seals, root, one, {}], [seals, root, one, { players: 9 }], [seals, root, one, { players: 2, hands: [null] }], [seals, root, one, { players: 2, hands: [{ seat: 2, cards: [null, null] }] }], [seals, root, one, { players: 2, hands: 5 }], [seals, root, one, { players: 2, board: ["KS", {}, null] }], [seals, root, one, { players: 2, hands: [{ seat: 0, cards: [d.cards[0], null] }, { seat: 0, cards: [d.cards[0], null] }] }]]) {
    const out = await checkHand(...args);
    assert.equal(out.ok, false);
    assert.equal(typeof out.reason, "string");
    assert.equal(typeof out.checked, "number");
  }
});

// ---- from message to message ----

test("the page keeps the first seals and notices when the story changes", async () => {
  const d = newDeck(), e = newDeck(), at = (deck, ...i) => i.map((x) => entry(deck, x));
  const w = watchHand();
  assert.equal((await w.check()).ok, false); // nothing yet
  w.note(1, d.proof, []);
  w.note(1, d.proof, at(d, 0, 2));
  w.note(1, null, at(d, 0, 2)); // a later message may leave the seals out
  w.note(1, d.proof, at(d, 0, 2, 5, 6, 7));
  const dealt = { players: 2, hands: [{ seat: 0, cards: [d.cards[0], d.cards[2]] }], board: [d.cards[5], d.cards[6], d.cards[7]] };
  assert.deepEqual(await w.check(dealt).then((o) => [o.ok, o.checked]), [true, 5]);
  // A new deck in the middle of the hand, honest in itself: only the kept seals give it away.
  w.note(1, e.proof, []);
  assert.match((await w.check()).reason, /changed after the deal/);
  w.note(2, e.proof, at(e, 0, 2)); // the next hand starts clean
  assert.deepEqual([w.hand, (await w.check()).ok], [2, true]);
  // Seals made up after the cards were out.
  const late = watchHand();
  late.note(1, null, at(d, 0));
  assert.equal((await late.check()).ok, false);
  late.note(1, d.proof, at(d, 0));
  assert.match((await late.check()).reason, /only after the first cards/);
  // A card this page had seen turning into another one.
  const turn = watchHand();
  turn.note(1, d.proof, at(d, 0));
  turn.note(1, d.proof, [{ ...entry(d, 0), card: d.cards[9] }]);
  assert.match((await turn.check()).reason, /already seen was changed/);
  // Changing the list afterwards does not change what was kept.
  const keep = watchHand(), seals = [...d.proof.seals];
  keep.note(1, { seals, root: d.proof.root }, at(d, 0));
  seals[0] = seals[1];
  assert.equal((await keep.check()).ok, true);
});

test("the page's file fits a strict content policy", () => {
  const src = readFileSync(new URL("../public/poker/fair.js", import.meta.url), "utf8");
  for (const banned of [/\beval\s*\(/, /new\s+Function/, /\bimport\s*\(/, /\brequire\s*\(/, /https?:/, /\bdata:/, /\bblob:/, /document\./, /innerHTML/, /setTimeout/, /Math\.random/]) assert.doesNotMatch(src, banned);
  assert.deepEqual([...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1]), ["../blackjack/fair.js"]); // same site, already tested on its own
});
