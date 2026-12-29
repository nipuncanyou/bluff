// A real all-in on the real server: both players see the same win chances, and they change with every street.
//   node test/poker-odds-play.mjs [url]
import { setup, watch } from "./ui-kit.mjs";
const k = await setup(), base = process.argv[2]?.startsWith("http") ? process.argv[2] : k.base, bad = [], t0 = Date.now();
const { id } = await (await fetch(base + "/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"game":"poker"}' })).json();
const open = async (name, width, height) => {
  const p = await (await k.browser.newContext({ viewport: { width, height }, isMobile: width < 1000, hasTouch: width < 1000 })).newPage(); p.logs = watch(p); p.seen = [];
  await p.goto(`${base}/p/${id}`); await p.waitForFunction(() => window.__scene, null, { timeout: 60000 }); await p.fill("#name", name); await p.click(".sit .go"); await p.waitForSelector(".head"); return p;
};
const a = await open("Nia", 1280, 800), b = await open("Dev", 390, 844);
const read = (p) => p.evaluate(() => { const own = document.querySelector(".handname strong")?.textContent, other = document.querySelector(".tag i:is(.line-odds, .line-ahead)")?.textContent; return own && other ? [own, other] : null; });
let shots = 0, over = false;
while (Date.now() - t0 < 100000 && !over) {
  for (const p of [a, b]) {
    // All in is asked first, and the yes counts only once it could be read.
    if (await p.locator("#ask-all:enabled").count()) { await p.click("#ask-all", { timeout: 500 }).catch(() => {}); await p.waitForTimeout(400); await p.click("#do-raise", { timeout: 500 }).catch(() => {}); }
    else if (await p.locator("#do-call:enabled").count()) await p.click("#do-call", { timeout: 500 }).catch(() => {});
    else if (await p.locator("#do-deal:enabled").count()) await p.click("#do-deal", { timeout: 500 }).catch(() => {});
    const x = await read(p), key = JSON.stringify(x);
    if (x && key !== p.seen.at(-1)) { p.seen.push(key); await p.screenshot({ path: `test/shots/odds-${p === a ? "laptop" : "phone"}-${shots++}.png` }); }
  }
  over = a.seen.length > 1 && await a.locator(".tag.won, .handname.won").count() > 0;
  await a.waitForTimeout(120);
}
console.log("laptop saw", a.seen.join(" "), "\nphone saw ", b.seen.join(" "));
if (a.seen.length < 2) bad.push("no chances, or they never changed");
const flip = new Set(b.seen.map((s) => JSON.stringify(JSON.parse(s).reverse())));
if (!a.seen.some((s) => flip.has(s))) bad.push("the two players were told different things");
if (await a.locator(".line-odds, .line-ahead, .handname strong").count()) bad.push("a chance still stands after the hand was won");
bad.push(...a.logs, ...b.logs);
console.log(bad.length ? "FAULTS " + bad.join(" | ") : "Everything works"); await k.done?.(); process.exit(bad.length ? 1 : 0);
