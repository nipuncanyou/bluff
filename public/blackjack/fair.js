// The page's own check of a finished shoe. It trusts nothing the table says: it works the
// hash out again, counts the cards, and compares them with what this page saw on the felt.
//
//   check(last, seen, shown) -> Promise<{ ok, reason, decks, used, matched }>
//
// last   what the table published when the shoe ended: { shoeNo, seal, salt, cards, used }.
//        cards is the whole shoe in the order it was dealt; used is how many were dealt.
// seen   the cards this page saw from that shoe, oldest first. Each entry is a card id
//        ("KS0") or a list of ids that belong to one round (["KS0", "7H2", ...]). Rounds must
//        come out of the shoe one after another; inside a round the order is free, because
//        the dealer's hidden card is dealt early and seen late. Leave it out and only the
//        hash and the card count are checked.
// shown  the seal this page was shown before the first bet of that shoe (a string, or
//        { seal, decks }). Without it nothing proves the seal was not swapped afterwards.
//
// No inline code, no eval, nothing from other sites. Web Crypto is used where the browser
// has it; on plain http it does not, so a small SHA-256 written out below does the same job.

const CARD = /^(A|[2-9]|10|J|Q|K)[SHDC][0-7]$/;
const HEX64 = /^[0-9a-f]{64}$/;

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** SHA-256 of a text (as UTF-8), in hex. Plain arithmetic, no browser help. */
export function sha256(text) {
  const data = new TextEncoder().encode(text);
  const size = (data.length + 9 + 63) & ~63;
  const bytes = new Uint8Array(size);
  bytes.set(data);
  bytes[data.length] = 0x80;
  const view = new DataView(bytes.buffer);
  view.setUint32(size - 8, Math.floor(data.length / 0x20000000));
  view.setUint32(size - 4, (data.length << 3) >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rot = (x, n) => (x >>> n) | (x << (32 - n));
  for (let at = 0; at < size; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(at + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15], b = w[i - 2];
      w[i] = (w[i - 16] + (rot(a, 7) ^ rot(a, 18) ^ (a >>> 3)) + w[i - 7] + (rot(b, 17) ^ rot(b, 19) ^ (b >>> 10))) | 0;
    }
    let [a, b, c, d, e, f, g, k] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (k + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      k = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += k;
  }
  let hex = "";
  for (const x of h) hex += x.toString(16).padStart(8, "0");
  return hex;
}

/** The same hash with Web Crypto when there is one. `subtle` is only ever passed in tests. */
export async function digest(text, subtle = globalThis.crypto?.subtle) {
  if (!subtle) return sha256(text);
  try {
    const out = new Uint8Array(await subtle.digest("SHA-256", new TextEncoder().encode(text)));
    let hex = "";
    for (const b of out) hex += b.toString(16).padStart(2, "0");
    return hex;
  } catch {
    return sha256(text);
  }
}

const bad = (reason, more = {}) => ({ ok: false, reason, ...more });

/** Checks a finished shoe. Never throws: anything odd is an answer with ok false. */
export async function check(last, seen = [], shown = null, subtle = globalThis.crypto?.subtle) {
  try {
    const want = typeof shown === "string" ? { seal: shown } : shown ?? {};
    if (last === null || typeof last !== "object") return bad("The table has not published this shoe yet.");
    const { seal, salt, cards, used } = last;
    if (typeof seal !== "string" || !HEX64.test(seal) || typeof salt !== "string" || !HEX64.test(salt) || !Array.isArray(cards)) {
      return bad("What the table published is not complete.");
    }
    if (want.seal != null && want.seal !== seal) return bad("The seal is not the one shown before the first bet.");

    // The right cards: whole decks, every card once.
    const decks = cards.length / 52;
    if (!cards.length || !Number.isInteger(decks) || decks > 8) return bad(`A shoe holds whole decks. This one has ${cards.length} cards.`);
    if (want.decks != null && want.decks !== decks) return bad(`The table said ${want.decks} decks. This shoe has ${decks}.`);
    const place = new Map();
    for (let i = 0; i < cards.length; i++) {
      const c = cards[i];
      if (typeof c !== "string" || !CARD.test(c) || Number(c.at(-1)) >= decks) return bad(`Card ${i + 1} of the shoe is not a real card.`);
      if (place.has(c)) return bad(`${c} is in the shoe twice.`);
      place.set(c, i);
    }
    // 52 x decks different real cards with deck digits under `decks` is every card, once.

    if (!Number.isInteger(used) || used < 0 || used > cards.length) return bad("The count of cards dealt is not possible.");

    if ((await digest(`${salt}|${cards.join(",")}`, subtle)) !== seal) return bad("The cards do not match the seal. This shoe was changed after it was sealed.");

    // What this page saw: every card inside the dealt part, none twice, rounds in shoe order.
    if (!Array.isArray(seen)) return bad("The list of cards this page saw could not be read.");
    const met = new Set();
    let floor = -1; // the last place used by an earlier entry
    for (const entry of seen) {
      const group = Array.isArray(entry) ? entry : [entry];
      let top = floor;
      for (const c of group) {
        const at = place.get(c);
        if (at === undefined) return bad(`You were shown ${String(c)}, which is not in this shoe.`);
        if (met.has(c)) return bad(`You were shown ${c} twice.`);
        if (at >= used) return bad(`You were shown ${c}, but the table says it was never dealt.`);
        if (at <= floor) return bad(`${c} came out of order: the shoe has it earlier than cards you saw before it.`);
        met.add(c);
        if (at > top) top = at;
      }
      floor = top;
    }
    return { ok: true, reason: met.size ? `The seal fits, all ${cards.length} cards are there, and the ${met.size} you saw came out in the sealed order.` : `The seal fits and all ${cards.length} cards are there.`, decks, used, matched: met.size };
  } catch {
    return bad("The check could not be finished.");
  }
}
