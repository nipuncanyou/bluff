// The home page on real screen sizes: house rules, layout, the opening moments, creating and joining tables, keyboard.
// node test/home-check.mjs      Pictures go to test/shots/home-*.png
import { setup, watch } from "./ui-kit.mjs";
const k = await setup();
const part = process.argv[2]; // "look" or "use" for one half, nothing for both
const SIZES = part === "use" ? [] : [[375, 812], [320, 568], [812, 375], [1024, 900], [1440, 900]];
let failed = 0;
const check = (ok, what) => { if (!ok) { failed++; console.log("FAIL", what); } };
const open = async (w, h, opts = {}) => {
  const ctx = await k.browser.newContext({ viewport: { width: w, height: h }, isMobile: w < 1000, hasTouch: w < 1000, deviceScaleFactor: w < 1000 ? 2 : 1, ...opts });
  const page = await ctx.newPage();
  page.problems = watch(page);
  page.asked = [];
  page.on("request", (r) => page.asked.push(new URL(r.url()).pathname));
  await page.goto(k.base + "/"); await page.evaluate(() => document.fonts.ready);
  return page;
};
const running = (page) => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);

/** The house rules from SPEC-BLACKJACK.md read from computed styles, and layout faults. */
const audit = (page) => page.evaluate(() => {
  const bad = [], name = (el) => `${el.tagName.toLowerCase()}.${el.getAttribute("class") || ""}`;
  const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  const box = (el) => el.getBoundingClientRect();
  for (const el of document.querySelectorAll("body, body *")) {
    if (el.closest(".sprite")) continue;
    for (const pseudo of [null, "::before", "::after"]) {
      const s = getComputedStyle(el, pseudo);
      if (pseudo && (s.content === "none" || s.content === "normal")) continue;
      if (s.boxShadow !== "none") bad.push(name(el) + " box-shadow");
      if (s.textShadow !== "none") bad.push(name(el) + " text-shadow");
      if (/gradient/.test(s.backgroundImage)) bad.push(name(el) + " gradient");
      if (s.filter !== "none" || (s.backdropFilter && s.backdropFilter !== "none")) bad.push(name(el) + " filter");
      if (["borderTopLeftRadius", "borderTopRightRadius", "borderBottomLeftRadius", "borderBottomRightRadius"].some((c) => parseFloat(s[c]))) bad.push(name(el) + " radius");
      if (!s.fontFamily.startsWith('"Archivo Variable"')) bad.push(name(el) + " font " + s.fontFamily);
    }
    const b = box(el), own = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
    if (own && b.width > 1 && !el.closest(".sr") && parseFloat(getComputedStyle(el).fontSize) < 13) bad.push(name(el) + " small text");
    if (el.matches("button, input, a") && (b.height < 44 || b.width < 44)) bad.push(`${name(el)} too small to tap: ${Math.round(b.width)}x${Math.round(b.height)}`);
    if (b.width && (b.right > innerWidth + 1 || b.left < -1) && !el.closest(".pic, .sr, .sprite")) bad.push(name(el) + " off screen");
    if (own && !el.closest(".sr") && el.scrollWidth > el.clientWidth + 1 && el.clientWidth && getComputedStyle(el).display !== "inline") bad.push(`${name(el)} text cut: ${el.textContent}`);
  }
  if (/[\u2014\u{1F300}-\u{1FAFF}\u2660-\u2667\u2713\u2714]/u.test(document.body.innerText)) bad.push("banned character");
  if (document.documentElement.scrollWidth > innerWidth) bad.push("sideways page scroll");
  // Blocks follow each other without lying over one another.
  const blocks = [...document.querySelectorAll(".top, .stage, .join")];
  blocks.forEach((a, i) => blocks.slice(i + 1).forEach((b) => { if (hit(box(a), box(b))) bad.push(`${name(a)} overlaps ${name(b)}`); }));
  for (const st of document.querySelectorAll(".stage")) {
    const art = box(st.querySelector(".art")), parts = [...st.querySelectorAll(".dock > *")];
    if (hit(art, box(st.querySelector(".dock")))) bad.push(name(st) + " picture overlaps its words");
    parts.forEach((a, i) => parts.slice(i + 1).forEach((b) => { if (hit(box(a), box(b))) bad.push(`${name(a)} overlaps ${name(b)}`); }));
    for (const el of st.querySelectorAll(".word, .claim, .card, .pill")) { const b = box(el); if (b.left < art.left - 1 || b.right > art.right + 1 || b.top < art.top - 1 || b.bottom > art.bottom + 1) bad.push(`${name(el)} cut by the edge of its stage`); }
  }
  // Bluff: the name, the claim and the cards each have their own room.
  const claim = box(document.querySelector(".claim")), word = box(document.querySelector(".bluff .word"));
  if (hit(word, claim)) bad.push("BLUFF overlaps the claim");
  for (const c of document.querySelectorAll(".bluff .card")) if (hit(box(c), claim)) bad.push("a card overlaps the claim");
  // Poker: the whole board and the name of the hand are inside the picture, and neither covers the other.
  const felt = box(document.querySelector(".poker .pic")), made = box(document.querySelector(".made"));
  for (const c of document.querySelectorAll(".board")) { const b = box(c); if (b.left < felt.left || b.right > felt.right || b.top < felt.top || b.bottom > felt.bottom) bad.push("a board card is outside the picture"); if (hit(b, made)) bad.push("the hand name overlaps a card"); }
  // Blackjack: the whole deal is inside the picture, and the label does not sit on a card or on the name.
  const pic = box(document.querySelector(".blackjack .pic")), pill = box(document.querySelector(".pill"));
  for (const c of document.querySelectorAll(".dealt")) { const b = box(c); if (b.left < pic.left || b.right > pic.right || b.top < pic.top || b.bottom > pic.bottom) bad.push("a dealt card is outside the picture"); if (hit(b, pill)) bad.push("the label overlaps a card"); }
  if (hit(box(document.querySelector(".blackjack .word")), box(document.querySelector(".dealt")))) bad.push("BLACKJACK overlaps a card");
  if (pic.width / pic.height > 1.501) bad.push(`the table picture is cropped top and bottom: ${pic.width}x${pic.height}`);
  return [...new Set(bad)];
});

// 1. Every size: the opening plays once and stops, then the page is checked at rest.
for (const [w, h] of SIZES) {
  const page = await open(w, h);
  await page.waitForTimeout(700);
  check(await running(page) > 0, `${w}: the opening is playing`);
  await page.screenshot({ path: `test/shots/home-${w}-opening.png` });
  await page.waitForTimeout(3600);
  check(await running(page) === 0, `${w}: nothing moves once the opening is over`);
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth));
  const faults = await audit(page);
  await page.screenshot({ path: `test/shots/home-${w}.png`, fullPage: true });
  await page.screenshot({ path: `test/shots/home-${w}-first.png` });
  // Tapping a stage plays its opening again, once.
  await page.locator(".bluff .art").click(); await page.waitForTimeout(300);
  check(await running(page) > 0, `${w}: a tap plays Bluff's opening again`);
  await page.locator(".blackjack .art").scrollIntoViewIfNeeded(); await page.locator(".blackjack .art").click(); await page.waitForTimeout(2100);
  await page.screenshot({ path: `test/shots/home-${w}-again.png` });
  await page.waitForTimeout(2400);
  check(await running(page) === 0, `${w}: the replay stops by itself`);
  check(!page.asked.some((p) => /three|joker|\/blackjack\/|\/app\.js/.test(p)), `${w}: no 3D code, no joke photo, no game code loaded: ${page.asked.join(" ")}`);
  const bytes = await page.evaluate(() => performance.getEntriesByType("resource").reduce((n, r) => n + (r.encodedBodySize || 0), 0));
  console.log(`${w}x${h}`, [...faults, ...page.problems].join(" | ") || "clean", `${Math.round(bytes / 1024)} KB in ${page.asked.length} requests`);
  failed += faults.length + page.problems.length;
  await page.context().close();
}

// 2. Reduced motion: nothing ever moves, and the end of each opening is what shows.
{
  const page = await open(375, 812, { reducedMotion: "reduce" });
  await page.waitForTimeout(200);
  check(await running(page) === 0, "reduced motion: nothing moves on opening");
  await page.locator(".bluff .art").click(); await page.waitForTimeout(100);
  check(await running(page) === 0, "reduced motion: nothing moves on a tap");
  check(await page.evaluate(() => getComputedStyle(document.querySelector(".bluff .word")).opacity === "1" && getComputedStyle(document.querySelector(".shout")).display === "none"), "reduced motion: the end state shows");
  const faults = await audit(page);
  check(!faults.length, "reduced motion: " + faults.join(" | "));
  await page.screenshot({ path: "test/shots/home-375-calm.png", fullPage: true });
  await page.context().close();
}

if (part !== "look") {
// 3. One tap makes a table in each game, and each game's own page is one tap away.
{
  const page = await open(375, 812);
  await page.getByRole("button", { name: "Create a Bluff table" }).tap();
  await page.waitForURL(/\/r\/[a-hjkmnp-z2-9]{8}$/); await page.waitForSelector("#name");
  const bluff = page.url().split("/").pop();
  await page.goBack(); await page.waitForSelector(".stage");
  check(await page.getByRole("button", { name: "Create a Blackjack table" }).isEnabled(), "back from a table: the buttons work again");
  await page.getByRole("button", { name: "Create a Blackjack table" }).tap();
  await page.waitForURL(/\/b\/[a-hjkmnp-z2-9]{8}$/); await page.waitForSelector("#name");
  const blackjack = page.url().split("/").pop();
  await page.goto(k.base + "/"); await page.getByRole("button", { name: "Create a Poker table" }).tap();
  await page.waitForURL(/\/p\/[a-hjkmnp-z2-9]{8}$/); await page.waitForSelector("#name");
  const poker = page.url().split("/").pop();
  await page.goto(k.base + "/"); await page.getByRole("link", { name: "Go to Bluff" }).tap(); await page.waitForURL(/\/bluff$/);
  check(await page.locator(".joker img").count() === 1, "/bluff keeps its joke card");
  await page.getByRole("button", { name: "Create a table" }).tap(); await page.waitForURL(/\/r\//); await page.goBack(); await page.waitForURL(/\/bluff$/);
  await page.getByRole("link", { name: "All games" }).tap(); await page.waitForURL(k.base + "/");
  await page.getByRole("link", { name: "Go to Blackjack" }).tap(); await page.waitForURL(/\/blackjack$/);
  await page.goto(k.base + "/"); await page.getByRole("link", { name: "Go to Poker" }).tap(); await page.waitForURL(/\/poker$/);

  // 4. Joining: only this site's own tables, wherever they were pasted from.
  const host = new URL(k.base).host;
  await page.goto(k.base + "/"); await page.waitForTimeout(4000);
  const cases = await page.evaluate(async ({ host, bluff }) => {
    const { codeFrom } = await import("/home/home.js");
    const no = ["", "hello", "https://evil.example/r/" + bluff, `https://${host}.evil.example/r/${bluff}`, `https://evil.example/?x=${host}/r/${bluff}`, `https://user@${host}/r/${bluff}`, `${host}/x/${bluff}`, `${host}/r/${bluff}/more`, `${host}/r/../r/ABC`, "javascript:alert(1)", `${host}/r/${bluff.slice(1)}`, "abcdefgl"];
    const yes = [bluff, ` ${bluff.toUpperCase()} `, `${host}/r/${bluff}`, `http://${host}/r/${bluff}/`, `https://${host}/b/${bluff}?from=chat#top`, `Come play Bluff https://${host}/r/${bluff}`];
    return [...no.filter((t) => codeFrom(t) !== null).map((t) => "took " + t), ...yes.filter((t) => codeFrom(t) !== bluff).map((t) => "refused " + t)];
  }, { host, bluff });
  check(!cases.length, "codes and links: " + cases.join(" | "));
  const join = async (text) => { await page.fill("#code", text); await page.getByRole("button", { name: "Join" }).tap(); };
  await join("https://evil.example/r/" + bluff); await page.waitForSelector(".wrong");
  check(/not a table link or code/.test(await page.textContent(".wrong")) && new URL(page.url()).pathname === "/", "a link to somewhere else is refused");
  check(await page.evaluate(() => document.activeElement.id === "code" && document.activeElement.getAttribute("aria-invalid") === "true"), "after a refusal the field has the focus and is marked");
  await page.screenshot({ path: "test/shots/home-375-refused.png", fullPage: true });
  check(!(await audit(page)).length, "with the refusal showing: " + (await audit(page)).join(" | "));
  await join("zzzzzzzz"); await page.waitForFunction(() => /gone/.test(document.querySelector(".wrong")?.textContent ?? ""));
  await join(blackjack); await page.waitForURL(new RegExp(`/b/${blackjack}$`)); // a bare code finds its own game
  await page.goto(k.base + "/"); await join(poker); await page.waitForURL(new RegExp(`/p/${poker}$`));
  await page.goto(k.base + "/"); await join(`${host}/b/${bluff}`); await page.waitForURL(new RegExp(`/r/${bluff}$`)); // even from the wrong game's address
  await page.context().close();
}

// 5. Keyboard only, on a wide screen.
{
  const page = await open(1440, 900);
  await page.waitForTimeout(300);
  const order = [];
  for (let i = 0; i < 11; i++) { await page.keyboard.press("Tab"); order.push(await page.evaluate(() => { const a = document.activeElement, s = getComputedStyle(a); return (a.getAttribute("aria-label") || a.textContent || a.id) + (s.outlineStyle === "solid" && parseFloat(s.outlineWidth) >= 3 ? "" : " (no focus ring)"); })); }
  const want = ["Play the Bluff opening again", "Create a Bluff table", "Go to Bluff", "Play the Blackjack opening again", "Create a Blackjack table", "Go to Blackjack", "Play the Poker opening again", "Create a Poker table", "Go to Poker", "code", "Join"];
  check(order.join("|") === want.join("|"), "tab order: " + order.join(" | "));
  await page.screenshot({ path: "test/shots/home-1440-focus.png" });
  await page.focus(".bluff .art"); await page.keyboard.press("Enter"); await page.waitForTimeout(200);
  check(await running(page) > 0 && await page.evaluate(() => document.activeElement.matches(".bluff .art")), "Enter replays the opening and the focus stays");
  await page.focus("#code"); await page.keyboard.type("nothing here"); await page.keyboard.press("Enter"); await page.waitForSelector(".wrong");
  await page.focus(".blackjack .btn"); await page.keyboard.press("Enter"); await page.waitForURL(/\/b\//);
  await page.context().close();
}
}
console.log(failed ? `${failed} problems` : "home page: all checks passed");
await k.done();
process.exit(failed ? 1 : 0);
