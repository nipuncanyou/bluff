// Real touches: every card in a big hand can be picked and put back, and two fast rule changes both stick.
import { chromium } from "playwright-core";
const base = process.argv[2];
const b = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const mk = async (w, h) => (await b.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true })).newPage();
let bad = 0;
const check = (name, ok, more = "") => { if (!ok) bad++; console.log(ok ? "ok " : "BAD", name, more); };
const [a, c] = [await mk(375, 667), await mk(812, 375)];
await a.goto(base + "/bluff"); await a.getByRole("button", { name: "Create a table" }).tap(); await a.waitForURL(/\/r\//); await c.goto(a.url());
for (const [p, n] of [[a, "Riya"], [c, "Dev"]]) { await p.locator(".join input").fill(n); await p.locator(".join button").tap(); await p.locator(".players li b", { hasText: n }).waitFor(); }
await a.evaluate(() => { for (const s of [".setting input[name=window][value='0']", ".setting input[name=end][value='first']"]) document.querySelector(s).click(); });
await a.waitForTimeout(700);
check("two fast rule changes", await a.evaluate(() => [".setting input[name=window][value='0']", ".setting input[name=end][value='first']"].every((s) => document.querySelector(s).checked)));
await a.locator(".setting input[name=timer][value='0']").check({ force: true }).catch(() => {});
await a.getByRole("button", { name: "Start game" }).tap();
for (const [p, n] of [[a, "phone"], [c, "landscape"]]) {
  await p.locator(".hand button").first().waitFor(); await p.waitForTimeout(3000); // after the deal has landed
  const spots = await p.evaluate(() => {
    const cards = [...document.querySelectorAll(".hand button")];
    const hit = new Map(cards.map((x) => [x, []]));
    const r = document.querySelector(".hand").getBoundingClientRect();
    for (let y = r.top; y < r.bottom; y += 3) for (let x = r.left; x < r.right; x += 3) hit.get(document.elementFromPoint(x, y)?.closest(".hand button"))?.push([x, y]);
    return cards.map((x) => { const l = hit.get(x); return { label: x.getAttribute("aria-label"), area: l.length * 9, at: l[Math.floor(l.length / 2)] }; });
  });
  check(`${n}: every card can be reached`, spots.every((s) => s.at), `${spots.length} cards, smallest visible area ${Math.min(...spots.map((s) => s.area))}px`);
  let wrong = 0;
  for (const s of spots) {
    if (!s.at) continue;
    const on = () => p.evaluate(() => [...document.querySelectorAll('.hand button[aria-pressed="true"]')].map((x) => x.getAttribute("aria-label")).join());
    await p.touchscreen.tap(...s.at); const one = await on();
    await p.touchscreen.tap(...s.at); const none = await on();
    if (one !== s.label || none !== "") wrong++;
  }
  check(`${n}: a tap picks that card, a second puts it back`, !wrong, wrong ? `${wrong} wrong` : "");
}
await a.screenshot({ path: new URL("./shots/tap-phone.png", import.meta.url).pathname });
await b.close();
process.exit(bad ? 1 : 0);
