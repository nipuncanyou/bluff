// The Poker page: pick a game, make a table, and the table has it. node test/site-look.mjs
import { setup, watch } from "./ui-kit.mjs";
const k = await setup();
for (const [w, h] of [[375, 812], [320, 568], [1440, 900]]) {
  const page = await (await k.browser.newContext({ viewport: { width: w, height: h } })).newPage(), bad = watch(page);
  await page.goto(k.base + "/poker"); await page.waitForTimeout(500);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await page.screenshot({ path: `test/shots/site-poker-${w}.png`, fullPage: false }); await page.screenshot({ path: `test/shots/site-poker-full-${w}.png`, fullPage: true });
  await page.locator("[data-tab=\"1\"]").click(); await page.locator("#kinds input[value=halfblind]").check(); await page.locator("#ways input[value=tour]").check(); await page.waitForTimeout(100); await page.screenshot({ path: `test/shots/site-poker-picked-${w}.png` });
  await page.click("#create"); await page.waitForURL(/\/p\//); await page.waitForTimeout(1800);
  console.log(w, "sideways", wide, "| table says:", await page.locator(".bar").innerText().then((t) => t.replace(/\s+/g, " ")), bad.length ? "FAULTS " + bad.join(" | ") : "clean");
}
process.exit(0);
