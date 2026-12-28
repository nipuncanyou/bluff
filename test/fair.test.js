// The shoe: right cards, honest shuffle, and a seal that catches every change.
//
// About the statistics. A random shuffle can look odd by pure luck, so every limit below is
// set far out: each one is crossed by an honest shuffle less than once in ten million runs
// (5.5 standard deviations, both sides), and there are about a dozen of them, so the whole
// file fails by chance less than once in a million runs. Two deliberately bad shuffles are
// run through the same limits to show the limits are still tight enough to catch a cheat.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { RANKS, SUITS, checkShoe, freshCards, makeShoe, sealShoe, wholeDecks } from "../src/fair.js";
import { check, digest, sha256 } from "../public/blackjack/fair.js";

const Z = 5.5; // one side: 1.9 in 100 million
/** Chi-square value that many standard deviations out (Wilson-Hilferty; very close for df over 100). */
const chiAt = (df, z) => df * (1 - 2 / (9 * df) + z * Math.sqrt(2 / (9 * df))) ** 3;
const nodeHash = (text) => createHash("sha256").update(text).digest("hex");
const rankOf = (c) => c.slice(0, -2);
const suitOf = (c) => c.at(-2);
const tenValue = (c) => ["10", "J", "Q", "K"].includes(rankOf(c));

// ---- the cards ----

test("a shoe holds every card of its decks once, with ids like KS0 and 10H3", () => {
  for (const decks of [1, 2, 4, 6, 8]) {
    const shoe = makeShoe(decks);
    assert.equal(shoe.length, 52 * decks);
    assert.equal(new Set(shoe).size, shoe.length);
    assert.deepEqual([...shoe].sort(), freshCards(decks).sort());
    for (const c of shoe) assert.match(c, /^(A|[2-9]|10|J|Q|K)[SHDC]\d$/);
    for (const r of RANKS) for (const s of SUITS) assert.equal(shoe.filter((c) => c.slice(0, -1) === r + s).length, decks);
    assert.ok(wholeDecks(shoe));
  }
  assert.ok(makeShoe(4).includes("KS0") && makeShoe(4).includes("10H3"));
  for (const bad of [0, 9, 2.5, "4", null, undefined, -1]) assert.throws(() => makeShoe(bad), RangeError);
});

test("the shuffle is Fisher-Yates: one whole number per swap, never Math.random", () => {
  const asked = [];
  const real = Math.random;
  Math.random = () => { throw new Error("Math.random was used"); };
  try {
    const shoe = makeShoe(4, (n) => { asked.push(n); return randomInt(n); });
    assert.equal(shoe.length, 208);
    makeShoe(6); // the real source, with Math.random still forbidden
    sealShoe(shoe);
  } finally { Math.random = real; }
  assert.deepEqual(asked, Array.from({ length: 207 }, (_, i) => 208 - i));
  // With the picks fixed, the order is fixed: nothing else feeds the shuffle.
  assert.deepEqual(makeShoe(2, () => 0), makeShoe(2, () => 0));
  assert.deepEqual(makeShoe(2, (n) => n - 1), freshCards(2)); // "swap with itself" every time changes nothing
});

// ---- the shuffle, measured ----

const DECKS = 4;
const N = 52 * DECKS;
const SHOES = 20_000;
const factory = new Map(freshCards(DECKS).map((c, i) => [c, i]));

/** Shuffles many shoes and counts everything the tests below look at. */
function measure(shuffle, shoes = SHOES) {
  const place = new Uint32Array(N * N); // [card][position]
  const sums = {}, squares = {};
  const add = (k, x) => { sums[k] = (sums[k] ?? 0) + x; squares[k] = (squares[k] ?? 0) + x * x; };
  for (let s = 0; s < shoes; s++) {
    const shoe = shuffle();
    let next = 0, rank = 0, suit = 0, face = 0, tenAce = 0, home = 0;
    for (let i = 0; i < N; i++) {
      const c = shoe[i], id = factory.get(c);
      place[id * N + i]++;
      if (id === i) home++;
      if (i === N - 1) break;
      const d = shoe[i + 1];
      if (factory.get(d) === id + 1) next++;
      if (rankOf(c) === rankOf(d)) rank++;
      if (suitOf(c) === suitOf(d)) suit++;
      if (c.slice(0, -1) === d.slice(0, -1)) face++;
      if (tenValue(c) && rankOf(d) === "A") tenAce++;
    }
    add("next", next); add("rank", rank); add("suit", suit); add("face", face); add("tenAce", tenAce); add("home", home);
  }
  const E = shoes / N;
  let all = 0, first = 0, last = 0;
  for (let id = 0; id < N; id++) {
    for (let i = 0; i < N; i++) all += (place[id * N + i] - E) ** 2 / E;
    first += (place[id * N] - E) ** 2 / E;
    last += (place[id * N + N - 1] - E) ** 2 / E;
  }
  // How far each average is from its exact value, in standard errors.
  const z = (k, mean) => (sums[k] / shoes - mean) / Math.sqrt((squares[k] / shoes - (sums[k] / shoes) ** 2) / shoes);
  return {
    // A card-by-position table from true shuffles is (n/(n-1)) times a chi-square with (n-1)^2 freedoms.
    position: { value: all * (N - 1) / N, df: (N - 1) ** 2 },
    first: { value: first, df: N - 1 },
    last: { value: last, df: N - 1 },
    z: {
      "factory neighbours still together": z("next", (N - 1) / N),
      "same rank side by side": z("rank", 4 * DECKS - 1),
      "same suit side by side": z("suit", 13 * DECKS - 1),
      "same card from two decks side by side": z("face", DECKS - 1),
      "ten followed by ace": z("tenAce", (16 * DECKS * 4 * DECKS) / N),
      "card left in its factory place": z("home", 1),
    },
  };
}
const outside = ({ value, df }) => value > chiAt(df, Z) || value < chiAt(df, -Z);
const show = ({ value, df }) => `${value.toFixed(0)} (honest range ${chiAt(df, -Z).toFixed(0)} to ${chiAt(df, Z).toFixed(0)})`;

let honest;
test(`${SHOES} shuffles of ${DECKS} decks: every card is as likely in every position`, (t) => {
  honest = measure(() => makeShoe(DECKS));
  t.diagnostic(`card by position, ${N * N} cells: ${show(honest.position)}`);
  assert.ok(!outside(honest.position), show(honest.position));
});

test("the first card out, and the last, are spread evenly over all cards", (t) => {
  t.diagnostic(`first card: ${show(honest.first)}; last card: ${show(honest.last)}`);
  assert.ok(!outside(honest.first), show(honest.first));
  assert.ok(!outside(honest.last), show(honest.last));
});

test("cards next to each other are no more alike than chance", (t) => {
  for (const [name, z] of Object.entries(honest.z)) {
    t.diagnostic(`${name}: ${z.toFixed(2)} standard errors from exact (limit ${Z})`);
    assert.ok(Math.abs(z) < Z, `${name}: ${z}`);
  }
});

test("the same limits catch a shuffle that is only slightly wrong", (t) => {
  // The classic mistake: swap every place with any place. It looks random to the eye.
  const sloppy = measure(() => {
    const c = freshCards(DECKS);
    for (let i = 0; i < N; i++) { const j = randomInt(N); [c[i], c[j]] = [c[j], c[i]]; }
    return c;
  });
  t.diagnostic(`sloppy shuffle, card by position: ${show(sloppy.position)}`);
  assert.ok(sloppy.position.value > 1.5 * chiAt(sloppy.position.df, Z));
  // A cut without a shuffle: every card is equally likely anywhere, yet neighbours never part.
  const cut = measure(() => { const c = freshCards(DECKS), k = randomInt(N); return [...c.slice(k), ...c.slice(0, k)]; }, 2000);
  assert.ok(!outside(cut.first));
  assert.ok(Math.abs(cut.z["factory neighbours still together"]) > 100);
  // A shuffle where the last 10 cards are never shuffled in.
  const lazy = measure(() => { const c = makeShoe(DECKS), f = freshCards(DECKS).slice(-10); return [...c.filter((x) => !f.includes(x)), ...f]; }, 2000);
  assert.ok(outside(lazy.last) && outside(lazy.position));
});

// ---- the seal ----

test("a sealed shoe checks out, and the seal gives nothing away", () => {
  const cards = makeShoe(4);
  const a = sealShoe(cards), b = sealShoe(cards);
  assert.match(a.seal, /^[0-9a-f]{64}$/);
  assert.match(a.salt, /^[0-9a-f]{64}$/);
  assert.equal(a.seal, nodeHash(`${a.salt}|${cards.join(",")}`));
  assert.notEqual(a.salt, b.salt);
  assert.notEqual(a.seal, b.seal); // same cards, different seal: the seal cannot be looked up
  assert.ok(checkShoe({ ...a, cards }));
  for (const junk of [undefined, null, {}, { ...a }, { ...a, cards: "KS0" }, { seal: 1, salt: 2, cards }, { ...a, cards: [] }]) assert.equal(checkShoe(junk), false);
});

/** Ten ways to cheat with a shoe after it was sealed. Each returns what the table would publish. */
const CHEATS = {
  "two cards swapped": (p) => { const c = [...p.cards], i = randomInt(c.length); let j = randomInt(c.length - 1); if (j >= i) j++; [c[i], c[j]] = [c[j], c[i]]; return { ...p, cards: c }; },
  "one card moved": (p) => { const c = [...p.cards], i = randomInt(c.length); const [x] = c.splice(i, 1); let j = randomInt(c.length); if (j >= i) j++; c.splice(Math.min(j, c.length), 0, x); return same(c, p.cards) ? CHEATS["two cards swapped"](p) : { ...p, cards: c }; },
  "one card turned into another": (p) => { const c = [...p.cards], i = randomInt(c.length); let j = randomInt(c.length - 1); if (j >= i) j++; c[i] = c[j]; return { ...p, cards: c }; },
  "a small card made a ten": (p) => { const c = [...p.cards], i = c.findIndex((x) => /^[2-6]/.test(x)); c[i] = "K" + c[i].slice(-2); return { ...p, cards: c }; },
  "a card taken out": (p) => { const c = [...p.cards]; c.splice(randomInt(c.length), 1); return { ...p, cards: c }; },
  "a card added": (p) => { const c = [...p.cards]; c.splice(randomInt(c.length + 1), 0, c[randomInt(c.length)]); return { ...p, cards: c }; },
  "the part not yet dealt shuffled again": (p) => { for (;;) { const c = [...p.cards.slice(0, p.used), ...shuffled(p.cards.slice(p.used))]; if (!same(c, p.cards)) return { ...p, cards: c }; } },
  "a whole other shoe": (p) => ({ ...p, cards: makeShoe(p.cards.length / 52) }),
  "another salt": (p) => ({ ...p, salt: flip(p.salt) }),
  "another seal": (p) => ({ ...p, seal: flip(p.seal) }),
};
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const shuffled = (c) => { c = [...c]; for (let i = c.length - 1; i > 0; i--) { const j = randomInt(i + 1); [c[i], c[j]] = [c[j], c[i]]; } return c; };
const flip = (hex) => { const i = randomInt(64), d = ((parseInt(hex[i], 16) + 1 + randomInt(15)) % 16).toString(16); return hex.slice(0, i) + d + hex.slice(i + 1); };
const publish = (decks = 2) => { const cards = makeShoe(decks); return { shoeNo: 1, ...sealShoe(cards), cards, used: 20 + randomInt(cards.length - 60) }; };

test("every changed shoe is caught, by the server's check and by the page's", async (t) => {
  const EACH = 2000;
  let tried = 0, caughtServer = 0, caughtPage = 0;
  for (const [name, cheat] of Object.entries(CHEATS)) {
    for (let i = 0; i < EACH; i++) {
      const honestShoe = publish([2, 4, 6, 8][i % 4]);
      const forged = cheat(honestShoe);
      assert.ok(!same(forged.cards, honestShoe.cards) || forged.salt !== honestShoe.salt || forged.seal !== honestShoe.seal, name);
      tried++;
      if (!checkShoe(forged)) caughtServer++;
      // The page, half the time on its own arithmetic and half the time with Web Crypto.
      const out = await check(forged, [], honestShoe.seal, i % 2 ? null : webcrypto.subtle);
      if (!out.ok && out.reason) caughtPage++;
    }
  }
  t.diagnostic(`${tried} forged shoes: server check caught ${caughtServer}, page check caught ${caughtPage}`);
  assert.equal(caughtServer, tried);
  assert.equal(caughtPage, tried);
});

test("a shoe sealed again after the change is caught by the seal shown before the first bet", async () => {
  const honestShoe = publish(4);
  const cards = [...honestShoe.cards];
  [cards[3], cards[150]] = [cards[150], cards[3]];
  const again = { ...honestShoe, cards, ...sealShoe(cards) };
  assert.ok(checkShoe(again)); // on its own it looks fine: only the earlier seal gives it away
  assert.equal((await check(again, [], null)).ok, true);
  const out = await check(again, [], honestShoe.seal);
  assert.equal(out.ok, false);
  assert.match(out.reason, /seal is not the one shown/);
  assert.equal((await check(again, [], { seal: again.seal, decks: 6 })).ok, false);
  assert.equal((await check(again, [], { seal: again.seal, decks: 4 })).ok, true);
});

test("a stacked shoe is caught even when its seal is honest", async () => {
  // Sealed before the first bet, never changed, but short of aces and long on fives.
  const cards = makeShoe(4).map((c) => (c === "AS0" ? "5S0" : c));
  const p = { shoeNo: 1, ...sealShoe(cards), cards, used: 100 };
  assert.equal(checkShoe(p), false);
  const out = await check(p, [], p.seal);
  assert.equal(out.ok, false);
  assert.match(out.reason, /twice/);
  for (const wrong of [makeShoe(4).slice(1), [...makeShoe(4), "KS4"], makeShoe(4).map((c) => (c === "KS0" ? "KS9" : c)), makeShoe(2).map((c) => (c === "KS1" ? "KS3" : c)), makeShoe(4).map((c) => (c === "KS0" ? "1S0" : c))]) {
    const q = { ...sealShoe(wrong), cards: wrong, used: 10 };
    assert.equal(checkShoe(q), false);
    assert.equal((await check(q, [], q.seal)).ok, false);
  }
});

test("the page compares the shoe with the cards it saw", async () => {
  const p = publish(4);
  p.used = 60;
  const dealt = p.cards.slice(0, 60);
  const ok = async (seen) => (await check(p, seen, p.seal)).ok;
  const full = await check(p, dealt, p.seal);
  assert.deepEqual({ ok: full.ok, decks: full.decks, used: full.used, matched: full.matched }, { ok: true, decks: 4, used: 60, matched: 60 });
  // Round by round, with the dealer's hidden card seen last in its round.
  const rounds = [[dealt[0], dealt[1], dealt[2], dealt[4], dealt[5], dealt[3]], [dealt[6], dealt[9], dealt[8], dealt[7]], dealt[10], [dealt[20], dealt[19]]];
  assert.ok(await ok(rounds));
  assert.ok(await ok([])); // somebody who only watched the last hand, or nothing at all
  assert.ok(await ok([dealt[59]]));
  const fails = async (seen, why) => { const out = await check(p, seen, p.seal); assert.equal(out.ok, false, why.source); assert.match(out.reason, why); };
  await fails([p.cards[60]], /never dealt/); // the table claims a card you saw stayed in the shoe
  await fails([dealt[5], dealt[2]], /out of order/);
  await fails([[dealt[0], dealt[7]], [dealt[5], dealt[9]]], /out of order/); // rounds overlap
  await fails([dealt[1], dealt[1]], /twice/);
  await fails([[dealt[1], dealt[2]], [dealt[2]]], /twice/);
  await fails(["KS9"], /not in this shoe/);
  await fails([null], /not in this shoe/);
  await fails("KS0", /could not be read/);
  for (const used of [-1, 209, 1.5, "60", undefined]) assert.equal((await check({ ...p, used }, [], p.seal)).ok, false);
  for (const junk of [null, undefined, 5, "x", {}, { seal: p.seal }, { ...p, cards: null }, { ...p, salt: "zz" }]) {
    const out = await check(junk, dealt, p.seal);
    assert.equal(out.ok, false);
    assert.equal(typeof out.reason, "string");
  }
});

// ---- the page's own SHA-256 ----

test("the page's SHA-256 gives the same answer as node:crypto and Web Crypto", async () => {
  assert.equal(sha256(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.equal(sha256("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  let n = 0;
  for (let len = 0; len <= 300; len++) {
    const text = randomBytes(len).toString("latin1").replace(/[\x80-\xff]/g, "k"); // one byte each: every length around the block edges
    assert.equal(sha256(text), nodeHash(text), `length ${len}`);
    n++;
  }
  for (let i = 0; i < 300; i++) {
    const text = randomBytes(randomInt(2000)).toString(i % 2 ? "base64" : "utf8"); // odd characters included
    assert.equal(sha256(text), nodeHash(text));
    n++;
  }
  for (const text of ["€ and ♠ and 𝄞", "x".repeat(70_000), "é".repeat(31) + "|"]) { assert.equal(sha256(text), nodeHash(text)); n++; }
  for (const decks of [2, 4, 6, 8]) for (let i = 0; i < 50; i++) {
    const cards = makeShoe(decks), { seal, salt } = sealShoe(cards), text = `${salt}|${cards.join(",")}`;
    assert.equal(sha256(text), seal);
    assert.equal(await digest(text, webcrypto.subtle), seal);
    assert.equal(await digest(text, null), seal);
    assert.equal(await digest(text, { digest: async () => { throw new Error("blocked"); } }), seal); // a broken Web Crypto falls back
    n += 4;
  }
  assert.ok(n > 1000);
});

test("the page's file fits a strict content policy", () => {
  const src = readFileSync(new URL("../public/blackjack/fair.js", import.meta.url), "utf8");
  for (const banned of [/\beval\s*\(/, /new\s+Function/, /\bimport\b/, /\brequire\s*\(/, /https?:/, /\bdata:/, /\bblob:/, /document\./, /innerHTML/, /setTimeout\s*\(\s*["'`]/, /Math\.random/]) assert.doesNotMatch(src, banned);
  const server = readFileSync(new URL("../src/fair.js", import.meta.url), "utf8");
  assert.doesNotMatch(server, /Math\.random/);
});
