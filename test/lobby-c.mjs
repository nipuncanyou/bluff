// Games page C, the hand of cards: house rules, layout with 3, 5 and 9 games, the deal, dragging, creating and joining, keyboard.
// node test/lobby-c.mjs [look|use] [widths, as 320,375]      Pictures go to test/shots/lobby-c-*.png
import { setup, watch } from "./ui-kit.mjs";
const k = await setup(); // closes its browser by itself when this script is stopped or cut off
let failed = 0;
try {
const part = process.argv[2], only = process.argv[3]?.split(",");
const URL_ = k.base + "/lobby-c/index.html", SIZES = [[320, 568], [375, 812], [812, 375], [768, 1024], [1440, 900], [390, 664], [1024, 768]].filter(([w]) => !only || only.includes(String(w)));
const check = (ok, what) => { if (!ok) { failed++; console.log("FAIL", what); } };
// Made-up games, only ever served to this test, to see the page grow.
const MORE = ["Rummy", "Teen Patti", "Hearts", "Crazy Eights", "Go Fish", "Spades"].map((name, i) => ({ id: "x" + i, name, suit: ["red", "ink", "green"][i % 3], kind: "Test game", seats: [2, 4 + i], page: "/x", table: "/x/", how: ["Only here to test the page."] }));
const open = async (w, h, { games = 3, settle = 1500, ...opts } = {}) => {
  const ctx = await k.browser.newContext({ viewport: { width: w, height: h }, isMobile: w < 1000, hasTouch: w < 1000, deviceScaleFactor: w < 1000 ? 2 : 1, ...opts });
  const page = await ctx.newPage();
  page.problems = watch(page); page.bytes = 0;
  page.on("response", (r) => { page.bytes += +(r.headers()["content-length"] ?? 0); });
  if (games > 3) await page.route("**/lobby-c/games.js", async (r) => { const res = await r.fetch(); await r.fulfill({ response: res, body: (await res.text()) + `\nGAMES.push(...${JSON.stringify(MORE.slice(0, games - 3))});` }); });
  await page.goto(URL_); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(settle);
  return page;
};
const running = (page) => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);

/** House rules read from computed styles, and layout faults. */
const audit = (page) => page.evaluate(() => {
  const bad = [], name = (el) => `${el.tagName.toLowerCase()}.${el.getAttribute("class") || ""}`, box = (el) => el.getBoundingClientRect();
  const shown = (el) => el.checkVisibility({ visibilityProperty: true });
  const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  const main = box(document.getElementById("table"));
  for (const el of document.querySelectorAll("body, body *")) {
    if (el.closest(".sprite, .sr, .was, noscript, defs") || !shown(el)) continue;
    const s = getComputedStyle(el), own = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim()), b = box(el);
    if (s.boxShadow !== "none" || s.textShadow !== "none" || /gradient/.test(s.backgroundImage) || s.filter !== "none" || (s.backdropFilter && s.backdropFilter !== "none")) bad.push(name(el) + " banned look");
    if (parseFloat(s.borderTopLeftRadius) && !el.matches(".face, .turn, .play > *")) bad.push(name(el) + " radius");
    if (own && parseFloat(s.fontSize) < 13) bad.push(`${name(el)} small text ${s.fontSize}`);
    if (own && !el.closest("svg") && s.display !== "inline" && !s.writingMode.startsWith("vertical") && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + Math.max(6, parseFloat(s.fontSize) * .3))) bad.push(`${name(el)} text cut: ${el.textContent}`);
    if (own && (b.left < -1 || b.right > innerWidth + 1 || b.top < -1)) bad.push(`${name(el)} off screen: ${el.textContent}`);
    if (el.matches(".play button, .play a, .play input, .turn") && (el.offsetHeight < 44 || el.offsetWidth < 44)) bad.push(`${name(el)} too small to tap: ${el.offsetWidth}x${el.offsetHeight}`);
  }
  if (/[\u2013\u2014\u{1F300}-\u{1FAFF}\u2660-\u2667\u2713\u2714]/u.test(document.body.innerText)) bad.push("banned character");
  if (document.documentElement.scrollWidth > innerWidth) bad.push("sideways page scroll");
  const play = document.querySelector(".play"), turn = document.querySelector(".turn"), pitch = document.querySelector(".pitch");
  // At rest every game's name is whole, uncovered and on the table, and every card has room for a thumb.
  for (const card of document.querySelectorAll(".hand .card")) {
    if (!shown(card)) continue;
    const words = box(card.querySelector(".name"));
    if (words.height > card.offsetHeight) bad.push(`${card.textContent} name is longer than its card`);
    if (!play && words.bottom > main.bottom) bad.push(`${card.textContent} name runs off the table by ${Math.round(words.bottom - main.bottom)}`);
    if (shown(turn) && hit(box(card.querySelector(".index")), box(turn))) bad.push("the join card covers " + card.textContent);
    // Sampled in page order from the card's own corner, scrolled into view first
    card.scrollIntoView({ block: "center" });
    const at = (x, y) => { const e = document.elementFromPoint(x, y); return e && card.contains(e); }, b = box(card);
    let room = false;
    for (let y = b.top; y < Math.min(b.bottom, innerHeight) - 44 && !room; y += 6) for (let x = b.left; x < b.right - 44; x += 6) if ([[1, 1], [43, 1], [1, 43], [43, 43], [22, 22]].every(([i, j]) => at(x + i, y + j))) { room = true; break; }
    if (!room) bad.push(`${card.textContent} has no free 44x44 to tap`);
    if (!play) { // the name itself is not under another card
      const el = card.querySelector(".name"), w = box(el), a = parseFloat(card.style.rotate) * Math.PI / 180, n = 12;
      for (let i = 0; i < n; i++) { const d = ((i + .5) / n - .5) * el.offsetHeight, x = w.left + w.width / 2 - Math.sin(a) * d, y = w.top + w.height / 2 + Math.cos(a) * d; if (y < innerHeight && !at(x, y)) { bad.push(`${card.textContent} name is covered`); break; } }
    }
  }
  scrollTo(0, 0);
  if (shown(turn) && shown(pitch) && hit(box(turn), box(pitch.querySelector(".sub")))) bad.push("the join card covers the words");
  if (play) {
    const p = box(play);
    if (p.top < main.top || p.bottom > main.bottom || (p.bottom > innerHeight && innerHeight > 360)) bad.push(`the middle card is cut: ${Math.round(p.top)} to ${Math.round(p.bottom)} of ${innerHeight}`);
    for (const el of [...document.querySelectorAll(".hand .card"), turn]) if (shown(el) && hit(p, box(el))) bad.push("the middle card lies over " + el.textContent);
  }
  return [...new Set(bad)];
});
const report = async (page, what) => { const f = [...await audit(page), ...page.problems]; failed += f.length; console.log(what, f.join(" | ") || "clean"); };

if (part !== "use") for (const [w, h] of SIZES) for (const games of [3, 5, 9]) {
  const page = await open(w, h, { games }), at = `test/shots/lobby-c-${w}-${games}`;
  check(await running(page) === 0, `${w}/${games}: nothing moves after the deal`);
  await page.screenshot({ path: `${at}.png`, fullPage: games === 9 });
  await report(page, `${w}x${h}, ${games} games, dealt (${Math.round(page.bytes / 1024)} KB)`);
  for (const id of games === 3 ? ["bluff", "blackjack", "poker", "join"] : ["blackjack", "join"]) {
    await page.evaluate((i) => document.getElementById("card-" + i).click(), id); await page.waitForTimeout(700);
    await page.screenshot({ path: `${at}-${id}.png` });
    await report(page, `${w}x${h}, ${games} games, ${id} open`);
    await page.keyboard.press("Escape"); await page.waitForTimeout(350);
  }
  check(!await page.locator(".play").count(), `${w}/${games}: Escape puts the card back`);
  await page.context().close();
}

if (part !== "look") {
  // The deal plays once; with reduced motion nothing ever moves.
  { const page = await open(375, 812); await page.addInitScript(() => { window.dealt = 0; addEventListener("animationstart", (e) => { if (e.animationName === "deal") window.dealt++; }); });
    await page.reload(); await page.waitForTimeout(1300); check(await page.evaluate(() => window.dealt) === 4, "each card is dealt once");
    await page.evaluate(() => { for (const el of document.querySelectorAll(".card, .turn")) { el.style.animation = "none"; el.offsetWidth; el.style.animation = ""; } document.getAnimations().forEach((a) => { a.pause(); a.currentTime = 230; }); }); await page.screenshot({ path: "test/shots/lobby-c-375-deal.png" }); await page.context().close(); }
  { const page = await open(375, 812, { settle: 50, reducedMotion: "reduce" }); check(await running(page) === 0, "reduced motion: no deal"); await page.tap("#card-poker"); check(await running(page) === 0, "reduced motion: no flight"); await page.keyboard.press("Escape"); check(await running(page) === 0, "reduced motion: no way home"); await page.context().close(); }

  // Two taps make a table in every game, and every game's own page is reached. Real taps.
  const page = await open(375, 812), code = {};
  for (const [id, name, path] of [["bluff", "Bluff", "r"], ["blackjack", "Blackjack", "b"], ["poker", "Poker", "p"]]) {
    await page.goto(URL_); await page.getByRole("button", { name: new RegExp(`^${name},`) }).locator(".index").tap();
    await page.getByRole("button", { name: `Create a ${name} table` }).tap();
    await page.waitForURL(new RegExp(`/${path}/[a-hjkmnp-z2-9]{8}$`)); await page.waitForSelector("#name"); code[id] = page.url().split("/").pop();
    await page.goto(URL_); await page.tap(`#card-${id} .index`); await page.getByRole("link", { name: `Go to ${name}` }).tap(); await page.waitForURL(new RegExp(`/${id}$`));
  }
  await page.goto(URL_); await page.tap("#card-poker"); await page.getByRole("button", { name: "Create a Poker table" }).tap(); await page.waitForURL(/\/p\//); await page.goBack(); await page.waitForSelector(".hand");
  if (!await page.locator(".act").count()) await page.tap("#card-poker"); check(await page.locator(".act").isEnabled(), "back from a table: the button works again");

  // Joining: only this site's own tables.
  const host = new URL(k.base).host;
  await page.goto(URL_); await page.waitForTimeout(1300);
  const wrong = await page.evaluate(async ({ host, c }) => {
    const { codeFrom } = await import("/lobby-c/lobby.js");
    const no = ["", "hello", "https://evil.example/r/" + c, `https://${host}.evil.example/r/${c}`, `https://user@${host}/r/${c}`, `${host}/x/${c}`, `${host}/r/${c}/more`, "javascript:alert(1)", c.slice(1)];
    const yes = [c, ` ${c.toUpperCase()} `, `${host}/r/${c}`, `http://${host}/r/${c}/`, `https://${host}/b/${c}?from=chat#top`, `Come play https://${host}/r/${c}`];
    return [...no.filter((t) => codeFrom(t) !== null), ...yes.filter((t) => codeFrom(t) !== c)];
  }, { host, c: code.bluff });
  check(!wrong.length, "codes and links: " + wrong.join(" | "));
  const join = async (text) => { if (!await page.locator("#code").count()) await page.getByRole("button", { name: /^Join a friend/ }).tap(); check(await page.evaluate(() => document.activeElement.id === "code"), "the field has the focus at once"); await page.fill("#code", text); await page.getByRole("button", { name: "Join the table" }).tap(); };
  await join(""); await page.waitForFunction(() => /first/.test(document.querySelector("#wrong")?.textContent));
  await join("https://evil.example/r/" + code.bluff); await page.waitForFunction(() => /not a table link/.test(document.querySelector("#wrong")?.textContent));
  await join("zzzzzzzz"); await page.waitForFunction(() => /gone/.test(document.querySelector("#wrong")?.textContent)); await page.waitForTimeout(300);
  await page.screenshot({ path: "test/shots/lobby-c-375-refused.png" }); await page.evaluate(() => 0); page.problems.length = 0; await report(page, "refused");
  await join(code.blackjack); await page.waitForURL(new RegExp(`/b/${code.blackjack}$`));
  await page.goto(URL_); await join(`Come play ${k.base}/p/${code.poker}`); await page.waitForURL(new RegExp(`/p/${code.poker}$`));

  // A server that says no is quoted on the card.
  await page.route("**/api/rooms", (r) => r.fulfill({ status: 503, json: { error: "The server is full. Try again later." } }));
  await page.goto(URL_); await page.tap("#card-poker"); await page.locator(".act").tap(); await page.waitForSelector("#wrong");
  check(/full/.test(await page.textContent("#wrong")), "a refusal is shown"); await page.waitForTimeout(500); page.problems.length = 0; await report(page, "server full");
  await page.context().close();

  // Dragging with a mouse: upward plays the card, a small pull lets it slide home.
  const big = await open(1440, 900), b = await big.locator("#card-poker").boundingBox(), x = b.x + b.width / 2, y = b.y + 150;
  await big.mouse.move(x, y); await big.mouse.down(); await big.mouse.move(x - 20, y - 30, { steps: 4 }); await big.mouse.up(); await big.waitForTimeout(400);
  check(!await big.locator(".play").count(), "a small pull does not play the card");
  await big.mouse.move(x, y); await big.mouse.down(); await big.mouse.move(x - 150, y - 200, { steps: 8 }); await big.screenshot({ path: "test/shots/lobby-c-1440-drag.png" }); await big.mouse.up(); await big.waitForTimeout(700);
  check(await big.getByRole("button", { name: "Create a Poker table" }).isVisible(), "dragging a card up plays it");
  await big.mouse.click(300, 700); await big.waitForTimeout(500); // Bluff, straight from Poker
  check(await big.getByRole("button", { name: "Create a Bluff table" }).isVisible(), "another card takes its place");

  // Keyboard only.
  await big.goto(URL_); await big.waitForTimeout(1200); const order = [];
  for (let i = 0; i < 4; i++) { await big.keyboard.press("Tab"); order.push(await big.evaluate(() => document.activeElement.id)); }
  check(order.join() === "card-bluff,card-blackjack,card-poker,card-join", "tab order: " + order);
  await big.focus("#card-blackjack"); await big.screenshot({ path: "test/shots/lobby-c-1440-focus.png" }); await big.keyboard.press("Enter"); await big.waitForTimeout(600);
  check(await big.evaluate(() => document.activeElement.id === "played"), "the opened card is read first");
  await big.keyboard.press("Escape"); await big.waitForTimeout(350); check(await big.evaluate(() => document.activeElement.id === "card-blackjack"), "Escape gives the focus back");
  await big.keyboard.press("Enter"); await big.keyboard.press("Tab"); await big.keyboard.press("Enter"); await big.waitForURL(/\/b\//);
  check(!big.problems.length, big.problems.join()); await big.context().close();
}
} catch (e) {
  failed++; console.log("STOPPED", e);
} finally {
  await k.done();
}
console.log(failed ? `${failed} problems` : "lobby C: all checks passed");
process.exit(failed ? 1 : 0);
