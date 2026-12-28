// Draws public/home/og.jpg, the picture shown when the home page's link is shared: node test/home-og.mjs
import { setup } from "./ui-kit.mjs";
const k = await setup();
const p = await (await k.browser.newContext({ viewport: { width: 1200, height: 630 }, reducedMotion: "reduce" })).newPage();
await p.goto(k.base); await p.evaluate(() => document.fonts.ready);
await p.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth));
await p.evaluate(() => {
  for (const el of document.querySelectorAll(".top, .dock, .join")) el.style.display = "none";
  Object.assign(document.querySelector(".stages").style, { height: "630px", minHeight: "0", flex: "none" });
});
await p.waitForTimeout(300);
await p.screenshot({ path: new URL("../public/home/og.jpg", import.meta.url).pathname, type: "jpeg", quality: 86 });
await k.done();
