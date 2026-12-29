// The poster wall (public/lobby-a) on real screens: house rules, layout for 3, 4, 5 and 9 games, creating and joining for real, keyboard, reduced motion.
// node test/lobby-a.mjs [look|use] [width]      Pictures go to test/shots/lobby-a-*.png
import { setup, watch } from "./ui-kit.mjs";
import { readFile } from "node:fs/promises";
const k = await setup(), part = process.argv[2], URL_A = k.base + "/lobby-a/index.html";
let failed = 0, widths = {};
const check = (ok, what) => { console.log(ok ? "ok  " : "FAIL", what); if (!ok) failed++; };
const SIZES = [[320, 568], [375, 812], [812, 375], [768, 1024], [1440, 900]];

// Stand-ins for games that do not exist yet, only ever served inside this test.
const LATER = [
  { id: "x1", name: "Rummy", page: "/x", table: "/x1/", players: "2 to 6", line: "Sets and runs. Go out first.", ink: "white", em: [4, 2.4], art: ["giant", "QD"] },
  { id: "x2", name: "Hearts", page: "/x", table: "/x2/", players: "4", line: "Dodge every heart.", ink: "red", em: [4, 2.4], art: ["giant", "QS"] },
  { id: "x3", name: "Go Fish", page: "/x", table: "/x3/", players: "2 to 6", line: "Ask for it. Collect four.", ink: "green", em: [4, 2.4], art: ["giant", "9C"] },
  { id: "x4", name: "Snap", page: "/x", table: "/x4/", players: "2 to 8", line: "Same card? Hit it first.", ink: "black", em: [4, 2.4], art: ["cut", "JC", "JD"] },
  { id: "x5", name: "Spades", page: "/x", table: "/x5/", players: "4", line: "Bid your tricks. Make them.", ink: "white", em: [4, 2.4], art: ["giant", "KS"] },
  { id: "x6", name: "Crazy Eights", page: "/x", table: "/x6/", players: "2 to 7", line: "Match it or draw.", ink: "red", em: [4, 2.4], art: ["giant", "8S"] },
];
// Name widths belong with the data, so stand-ins are measured with the same rule that checks the real ones.
const measure = (page, names) => page.evaluate((names) => names.map((n) => [["125%", "-.035em"], ["62%", "-.01em"]].map(([w, l]) => {
  const el = document.createElement("span"); el.textContent = n.toUpperCase();
  el.setAttribute("class", "probe"); Object.assign(el.style, { position: "absolute", whiteSpace: "nowrap", fontSize: "100px", fontWeight: "900", fontStretch: w, letterSpacing: l });
  document.body.append(el); const got = el.getBoundingClientRect().width / 100; el.remove(); return +(got + parseFloat(l) * -1).toFixed(2);
})), names);

const open = async (w, h, { games = 3, ...opts } = {}) => {
  const phone = w < 1000, ctx = await k.browser.newContext({ viewport: { width: w, height: h }, isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1, ...opts });
  const page = await ctx.newPage();
  page.problems = watch(page);
  if (games > 3) {
    const more = LATER.slice(0, games - 3).map((g) => ({ ...g, em: widths[g.name] }));
    const real = await readFile(new URL("../public/lobby-a/games.js", import.meta.url), "utf8");
    await page.route("**/lobby-a/games.js", (r) => r.fulfill({ contentType: "text/javascript", body: real + `\nGAMES.push(...${JSON.stringify(more)});` }));
  }
  await page.goto(URL_A); await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth));
  return page;
};
const still = (page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));

const audit = (page) => page.evaluate(() => {
  const bad = [], name = (el) => `${el.tagName.toLowerCase()}.${el.getAttribute("class") || ""}`, box = (el) => el.getBoundingClientRect();
  const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  for (const el of document.querySelectorAll("body, body *")) {
    if (el.closest(".sprite")) continue;
    const s = getComputedStyle(el), b = box(el), own = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
    if (s.boxShadow !== "none" || s.textShadow !== "none") bad.push(name(el) + " shadow");
    if (/gradient/.test(s.backgroundImage)) bad.push(name(el) + " gradient");
    if (s.filter !== "none" || s.backdropFilter !== "none") bad.push(name(el) + " filter");
    if (parseFloat(s.borderTopLeftRadius)) bad.push(name(el) + " radius");
    if (!s.fontFamily.startsWith('"Archivo Variable"')) bad.push(name(el) + " font");
    if (el.closest(".art, .sr")) continue;
    if (own && parseFloat(s.fontSize) < 13) bad.push(name(el) + " small text");
    if (el.matches("button, input") && (b.height < 44 || b.width < 44)) bad.push(`${name(el)} ${Math.round(b.width)}x${Math.round(b.height)} too small to tap`);
    if (b.right > innerWidth + 1 || b.left < -1) bad.push(name(el) + " off screen");
    if (own && el.scrollWidth > el.clientWidth + 1 && s.display !== "inline" && !el.matches("h2")) bad.push(`text cut: ${el.textContent}`);
  }
  if (/[\u2014\u{1F300}-\u{1FAFF}\u2660-\u2667]/u.test(document.body.innerText)) bad.push("banned character");
  if (document.documentElement.scrollWidth > innerWidth) bad.push("sideways page scroll");
  const pairs = (list, where) => list.forEach((a, i) => list.slice(i + 1).forEach((b) => { if (hit(box(a), box(b))) bad.push(`${where}: ${name(a)} overlaps ${name(b)}`); }));
  pairs([...document.querySelectorAll(".top, .sheet")], "wall");
  if (getComputedStyle(document.querySelector(".join")).position !== "fixed") pairs([...document.querySelectorAll(".top, .join, .sheet")], "wall");
  pairs([...document.querySelectorAll(".join > *")], "join");
  // No hole in the wall: the sheets and the gaps between them fill it.
  const wall = document.querySelector(".wall"), ws = getComputedStyle(wall), gap = parseFloat(ws.rowGap), rows = new Map();
  for (const st of wall.children) { const b = box(st), r = Math.round(b.top); rows.set(r, (rows.get(r) || 0) + b.width + gap); }
  for (const [r, w] of rows) if (Math.abs(w - gap - (wall.clientWidth - 2 * parseFloat(ws.paddingLeft))) > 2) bad.push("a hole in the row at " + r);
  for (const st of wall.children) {
    const who = st.querySelector("h2").textContent, paper = box(st);
    pairs([...st.querySelectorAll("h2, .facts, .note, .create")], who);
    // The name fills the measure: a range gives the drawn text, not its box.
    const range = document.createRange(), h2 = st.querySelector("h2"); range.selectNodeContents(h2);
    const fill = range.getBoundingClientRect().width / box(h2).width;
    if (fill < .95 || fill > 1.04) bad.push(`${who} fills ${Math.round(fill * 100)}% of its sheet`);
    // Words never sit on a picture they cannot be read on: sample what is under them.
    const solid = (c) => { const m = c.match(/[\d.]+/g); return m && (m.length < 4 || +m[3] > 0); };
    for (const el of st.querySelectorAll(".players, .line, h2, .about")) {
      const r = document.createRange(); r.selectNodeContents(el);
      for (const b of el.matches("h2") ? [box(el)] : r.getClientRects()) for (let x = b.left + 2; x < b.right; x += 6) for (const y of [b.top + 3, (b.top + b.bottom) / 2, b.bottom - 3]) {
        if (y < 0 || y > innerHeight) continue;
        const under = document.elementsFromPoint(x, y).find((n) => n.closest(".art") && n.matches(".card, .mask, .suit, .court") && (n.matches(".suit, .court") || solid(getComputedStyle(n).backgroundColor)));
        if (under) { bad.push(`${who}: ${name(el)} lies on ${name(under)}`); x = 1e9; break; }
      }
    }
    // The words on the button keep clear of its edge.
    const words = document.createRange(); words.selectNodeContents(st.querySelector(".create")); if (words.getBoundingClientRect().right > box(st.querySelector(".create")).right - 6) bad.push(who + " button words touch its edge");
    const make = box(st.querySelector(".create")); if (make.bottom > paper.bottom - 8 || make.right > paper.right - 8) bad.push(who + " button leaves its sheet");
    // The link covers the whole sheet, the button lies on top of it.
    const at = (x, y) => y > 0 && y < innerHeight ? document.elementFromPoint(x, y) : null, spot = at(paper.right - 20, paper.top + 60);
    if (spot && !spot.closest(".join") && !spot.matches(".about")) bad.push(who + " sheet is not a link");
  }
  return [...new Set(bad)];
});

// One browser for the whole run, always closed, even when a check throws.
try {
const first = await (await k.browser.newContext()).newPage(); await first.goto(URL_A); await first.evaluate(() => document.fonts.load('900 100px "Archivo Variable"'));
const names = ["Bluff", "Blackjack", "Poker", ...LATER.map((g) => g.name)], got = await measure(first, names);
widths = Object.fromEntries(names.map((n, i) => [n, got[i]])); await first.context().close();
console.log("em widths [wide, narrow]:", JSON.stringify(widths));

if (part !== "use") {
  for (const [w, h] of SIZES.filter(([w]) => !process.argv[3] || w === Number(process.argv[3]))) for (const games of [3, 5, 9, ...(w === 375 || w === 1440 ? [4] : [])]) {
    const page = await open(w, h, { games });
    await still(page);
    const faults = await audit(page);
    check(!faults.length && !page.problems.length, `${w}x${h}, ${games} games ${[...faults, ...page.problems].join(" | ")}`);
    if (games === 3) await page.screenshot({ path: `test/shots/lobby-a-${w}.png` });
    await page.screenshot({ path: `test/shots/lobby-a-${w}-${games}.png`, fullPage: true });
    if (games === 3 && w === 375) {
      const kb = await page.evaluate(() => performance.getEntriesByType("resource").concat(performance.getEntriesByType("navigation")).reduce((n, r) => n + (r.encodedBodySize || 0), 0) / 1024);
      console.log(`     weight ${Math.round(kb)} KB, uncompressed, everything on the page`);
      check(kb < 340, "under 340 KB");
    }
    await page.context().close();
  }
}

if (part !== "look") {
  const SEAT = { bluff: /\/r\/[a-z2-9]{8}$/, blackjack: /\/b\/[a-z2-9]{8}$/, poker: /\/p\/[a-z2-9]{8}$/ };
  const made = {};
  for (const id of Object.keys(SEAT)) {
    const page = await open(375, 812); await still(page);
    const name = id[0].toUpperCase() + id.slice(1);
    await page.getByRole("button", { name: `Create a ${name} table` }).tap();
    await page.waitForURL(SEAT[id]); made[id] = page.url();
    const seat = await page.getByRole("textbox").first().waitFor({ timeout: 10000 }).then(() => true, () => false);
    check(seat, `${name}: one tap opens a table that asks for a name`);
    await page.context().close();
  }
  const joins = [["the code alone", made.poker.slice(-8), "poker"], ["a code in capitals", made.blackjack.slice(-8).toUpperCase(), "blackjack"], ["a pasted message", `come play ${made.bluff} now`, "bluff"]];
  for (const [what, text, id] of joins) {
    const page = await open(320, 568); await still(page);
    await page.getByLabel("Got a link?").fill(text); await page.keyboard.press("Enter");
    await page.waitForURL(made[id]); check(true, `joins ${id} with ${what}`); await page.context().close();
  }
  // Mistakes, by keyboard only.
  const page = await open(320, 568); await still(page);
  const say = async (text, want) => { await page.locator("#code").fill(text); await page.keyboard.press("Enter"); await page.getByText(want).waitFor(); };
  await say("", "Paste a table link or code first."); await say("https://example.com/r/abcd2345", "That is not a table link or code from this site.");
  await say("zzzz2222", "That table is gone, or the code is wrong.");
  check(await page.evaluate(() => document.activeElement.id === "code"), "a wrong code says why and keeps the typing place");
  let faults = await audit(page); check(!faults.length, "join error at 320 " + faults.join(" | ")); await page.screenshot({ path: "test/shots/lobby-a-320-wrong.png" });
  // The server refuses a table.
  await page.route("**/api/rooms", (r) => r.fulfill({ status: 503, contentType: "application/json", body: '{"error":"The server is full. Try again later."}' }));
  for (const n of ["Bluff", "Blackjack", "Poker"]) {
    await page.getByRole("button", { name: `Create a ${n} table` }).click(); await page.getByText("The server is full. Try again later.").waitFor();
    faults = await audit(page); check(!faults.length, `${n}: a refusal is shown on its sheet ` + faults.join(" | "));
    await page.locator(".note").scrollIntoViewIfNeeded(); await page.screenshot({ path: `test/shots/lobby-a-320-full-${n.toLowerCase()}.png` });
  }
  await page.route("**/api/rooms", (r) => r.abort());
  await page.getByRole("button", { name: "Create a Poker table" }).click(); await page.getByText("Could not create a table. Try again.").waitFor(); check(true, "no connection is said in plain words");
  // Keyboard order, links, and coming back.
  const desk = await open(1440, 900); await still(desk);
  const seen = []; for (let i = 0; i < 8; i++) { await desk.keyboard.press("Tab"); seen.push(await desk.evaluate(() => document.activeElement.getAttribute("aria-label") || document.activeElement.id || document.activeElement.textContent)); }
  console.log("     tab order:", seen.join(" > "));
  check(new Set(seen).size === 8, "eight things to reach by Tab, each once");
  await desk.locator(".sheet").first().getByRole("link").focus(); await desk.keyboard.press("Shift+Tab"); await desk.keyboard.press("Tab"); await desk.screenshot({ path: "test/shots/lobby-a-1440-focus.png" });
  for (const [n, p] of [["Bluff", "/bluff"], ["Blackjack", "/blackjack"], ["Poker", "/poker"]]) { await desk.getByRole("link", { name: "About " + n }).click(); await desk.waitForURL(k.base + p); await desk.goBack(); await desk.waitForURL(URL_A); }
  check(true, "each game's own page opens");
  const calm = await open(375, 812, { reducedMotion: "reduce" });
  check(await calm.evaluate(() => document.getAnimations().length === 0), "reduced motion: nothing moves");
  await page.context().close(); await calm.context().close();
  check(!desk.problems.length, "no console errors " + desk.problems.join(" | "));
}
} catch (e) { failed++; console.log("FAIL", e.message); } finally { await k.done(); }
console.log(failed ? `${failed} failed` : "all good"); process.exit(failed ? 1 : 0);
