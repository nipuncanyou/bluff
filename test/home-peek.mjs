// Quick pictures of the home page: node test/home-peek.mjs
import { setup, SHOTS } from "./ui-kit.mjs";
const k = await setup();
for (const [w, h] of [[375, 812], [320, 568], [812, 375], [768, 1024], [1440, 900]]) for (const at of ["", "#teenpatti", "#dice"]) {
  const p = await k.browser.newPage({ viewport: { width: w, height: h } });
  await p.goto(k.base + "/" + at); await p.evaluate(() => document.fonts.ready); await p.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth)); await p.waitForTimeout(500);
  await p.screenshot({ path: `${SHOTS}/peek-${w}-${at.slice(1) || "all"}.png` }); await p.close();
}
await k.done(); process.exit(0);
