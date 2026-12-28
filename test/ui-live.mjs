// Plays one real game through the page: two people (desktop + phone) and two bots.
// node test/ui-live.mjs https://host
import { chromium } from "playwright-core";
import path from "node:path";
const base = process.argv[2] || "http://localhost:4900";
const shots = path.join(import.meta.dirname, "shots");
const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const errors = [];
async function open(size, phone) {
  const ctx = await browser.newContext({ viewport: size, isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("page: " + e.message));
  page.on("console", (m) => m.type() === "error" && errors.push("console: " + m.text()));
  return page;
}
const btn = (p, name) => p.getByRole("button", { name });
const host = await open({ width: 1440, height: 900 }, false);
const guest = await open({ width: 375, height: 812 }, true);
await host.goto(base + "/bluff");
await btn(host, "Create a table").click();
await host.waitForURL(/\/r\//);
const url = host.url();
console.log("table", url);
await guest.goto(url);
for (const [p, n] of [[host, "Riya"], [guest, "Dev"]]) { await p.locator(".join input").fill(n); await p.locator(".join button").click(); await p.locator(".players li b", { hasText: n }).waitFor(); }
for (const n of [3, 4]) { await btn(host, "Add a bot").click(); await host.locator(".players li").nth(n - 1).waitFor(); }
await host.locator(".setting input[name=window][value='0']").check({ force: true });
await host.locator(".setting input[name=end][value='first']").check({ force: true });
await guest.locator(".setting.read b", { hasText: "First one out" }).waitFor();
await btn(host, "Start game").click();
await host.locator(".play").waitFor(); await guest.locator(".play").waitFor();
const count = { play: 0, pass: 0, call: 0 };
let shot = {};
const snap = async (p, name) => { if (!shot[name]) { shot[name] = 1; await p.screenshot({ path: path.join(shots, `live-${name}.png`) }); } };
const q = { timeout: 700 };
const end = Date.now() + 8 * 60_000;
let over = false;
while (Date.now() < end && !over) {
  for (const [p, who] of [[host, "desktop"], [guest, "phone"]]) {
    if (await p.locator(".results").count()) { over = true; break; }
    if (await p.locator(".reveal").count()) { await snap(p, who + "-reveal"); continue; }
    if (!(await p.locator(".status.mine").count())) continue;
    try {
      const call = p.locator("button.call");
      if (await call.count() && Math.random() < 0.25) { await call.click(q); count.call++; continue; }
      if (await p.locator(".ranks").count()) {
        const first = p.locator(".hand button").first();
        const label = await first.getAttribute("aria-label");
        await first.click({ ...q, position: { x: 8, y: 12 } });
        const words = ["Ace", "2", "3", "4", "5", "6", "7", "8", "9", "10", "Jack", "Queen", "King"];
        const i = Math.max(0, words.findIndex((w) => new RegExp(`^${w}\\b`, "i").test(label || "")));
        await p.locator(".ranks button").nth(i).click(q);
        await snap(p, who + "-lead");
      } else if (Math.random() < 0.45) { await btn(p, /^Pass/).click(q); count.pass++; continue; }
      else await p.locator(".hand button").first().click({ ...q, position: { x: 8, y: 12 } });
      await p.locator(".pair button.solid").click(q); count.play++;
    } catch { /* the table moved on: look again */ }
  }
  await host.waitForTimeout(120);
}
await snap(host, "desktop-over"); await snap(guest, "phone-over");
console.log(over ? "finished" : "NOT FINISHED", JSON.stringify(count), "errors", JSON.stringify(errors));
if (over) {
  await guest.reload(); await guest.locator(".results").waitFor(); console.log("guest kept seat after reload:", await guest.locator(".join").count() === 0 && (await guest.locator(".players li b").allInnerTexts()).includes("Dev"));
  await btn(host, "Play again").click(); await guest.locator(".play").waitFor(); console.log("second game started");
}
await browser.close();
process.exit(over && !errors.length ? 0 : 1);
