// Draws public/home/og.jpg, the picture shown when the home page's link is shared: node test/home-og.mjs
import { setup } from "./ui-kit.mjs";
const k = await setup();
try {
  const p = await (await k.browser.newContext({ viewport: { width: 1200, height: 630 }, reducedMotion: "reduce" })).newPage();
  await p.goto(k.base + "/#poker"); await p.evaluate(() => document.fonts.ready);
  await p.waitForFunction(() => [...document.querySelectorAll(".shot img")].every((i) => i.complete && i.naturalWidth));
  await p.evaluate(() => {
    for (const el of document.querySelectorAll(".top, .dock")) el.style.display = "none";
    const [kind, players] = document.querySelectorAll(".facts span");
    document.querySelector(".title").textContent = "Card table"; kind.textContent = "Bluff, Blackjack and Poker"; players.textContent = "Play with friends. No sign-up, play chips only.";
    document.querySelector(".words").style.width = "600px"; // clear of the chips
    dispatchEvent(new Event("resize"));
  });
  await p.waitForTimeout(400);
  await p.screenshot({ path: new URL("../public/home/og.jpg", import.meta.url).pathname, type: "jpeg", quality: 86 });
} finally { await k.done(); }
