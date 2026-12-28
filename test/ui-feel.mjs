// Quick picks, sliding, holding, auto rank and the motion timeline, in a real two-player game.
import { chromium } from "playwright-core";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { startServer } from "../src/server.js";
const app = await startServer({ port: 0, dataDir: mkdtempSync(path.join(tmpdir(), "bluff-feel-")) });
const b = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
let bad = 0;
const check = (n, ok, more = "") => { if (!ok) bad++; console.log(ok ? "ok " : "BAD", n, more); };
const errs = [];
const mk = async (w, h, touch) => { const p = await (await b.newContext({ viewport: { width: w, height: h }, isMobile: touch, hasTouch: touch })).newPage(); p.on("pageerror", (e) => errs.push(e.stack)); p.on("console", (m) => m.type() === "error" && errs.push(m.text())); return p; };
const [a, c] = [await mk(375, 812, true), await mk(1440, 900, false)];
await a.goto(`http://localhost:${app.port}/bluff`); await a.waitForTimeout(2300); await a.screenshot({ path: "test/shots/fx-home.png" });
await a.getByRole("button", { name: "Create a table" }).click(); await a.waitForURL(/\/r\//); await c.goto(a.url());
for (const [p, n] of [[a, "Riya"], [c, "Dev"]]) { await p.locator(".join input").fill(n); await p.locator(".join button").click(); await p.locator(".players li b", { hasText: n }).waitFor(); }
await a.evaluate(() => { const f = Element.prototype.animate; window.tossed = 0; Element.prototype.animate = function (...x) { if (this.matches(".hand .card")) window.tossed++; return f.apply(this, x); }; });
await a.getByRole("button", { name: "Start game" }).click();
await a.locator(".hand button").first().waitFor(); await a.waitForTimeout(350); await a.screenshot({ path: "test/shots/fx-deal.png" }); await a.waitForTimeout(1600);
check("the first deal moves my own cards", await a.evaluate(() => window.tossed >= document.querySelectorAll(".hand .card").length));
check("hand clips again after the deal", await a.locator(".hand[data-fly]").count() === 0);
const lead = (await a.locator(".status.mine").count()) ? a : c, other = lead === a ? c : a;
const on = (p) => p.locator(".hand .card.on").count();
for (const p of [a, c]) {
  const spot = await p.evaluate(() => { const c = [...document.querySelectorAll(".hand .card:not(.peek)")].slice(0, 3).map((e) => e.getBoundingClientRect()); return c.map((r) => [r.left + 14, r.top + 22]); });
  await p.mouse.move(...spot[0]); await p.mouse.down(); for (const s of spot.slice(1)) await p.mouse.move(...s, { steps: 6 }); await p.mouse.up();
  const n = await on(p);
  check("slide picks several", n >= 2 && n <= 4, `${n}`);
  await p.getByRole("button", { name: "Clear picked cards" }).click(); check("clear", await on(p) === 0);
  const [rank, many] = await p.evaluate(() => { const m = {}; for (const e of document.querySelectorAll(".hand .card")) { const r = e.getAttribute("aria-label").split(" ")[0]; m[r] = (m[r] || 0) + 1; } return Object.entries(m).sort((x, y) => y[1] - x[1])[0]; });
  const at = await p.evaluate((r) => { const e = [...document.querySelectorAll(".hand .card:not(.peek)")].find((x) => x.getAttribute("aria-label").startsWith(r + " ")).getBoundingClientRect(); return [e.left + 14, e.top + 20]; }, rank);
  await p.mouse.move(...at); await p.mouse.down(); await p.waitForTimeout(520); await p.mouse.up(); await p.waitForTimeout(80);
  check("hold picks the whole rank", await on(p) === many, `${await on(p)} of ${many} ${rank}`);
  await p.getByRole("button", { name: "Clear picked cards" }).click();
  await p.mouse.click(...at); check("a tap picks one", await on(p) === 1);
  if (many > 1) { await p.getByRole("button", { name: /^Pick all/ }).click(); check("All button", await on(p) === many); }
  await p.keyboard.press("Escape"); check("Escape clears", await on(p) === 0);
}
// lead with one true rank: it fills itself in
await lead.locator(".hand .card:not(.peek)").first().click({ position: { x: 12, y: 18 } });
check("rank fills itself in", await lead.locator(".ranks .on").count() === 1 && await lead.locator(".pair .solid").isEnabled());
const lies = (await lead.locator(".ranks .on").innerText()) === "K" ? 0 : 12;
await lead.locator(".ranks button").nth(lies).click();
await lead.locator(".pair .solid").click(); await other.waitForTimeout(260); await other.screenshot({ path: "test/shots/fx-play.png" });
const had = await lead.locator(".hand button").count();
await other.locator("button.call").click();
const shots = [150, 650, 950, 1250, 1750, 2300, 3200]; let t = 0;
for (const s of shots) { await lead.waitForTimeout(Math.max(0, s - t)); t = s; await Promise.all([lead.screenshot({ path: `test/shots/fx-call-lead-${s}.png` }), other.screenshot({ path: `test/shots/fx-call-other-${s}.png` })]); }
await lead.waitForTimeout(900);
check("card is back and marked", await lead.locator(".hand button").count() === had + 1 && await lead.locator(".hand .got").count() === 1);
check("no stray flying cards", await lead.locator(".loose").count() === 0 && await other.locator(".loose").count() === 0);
check("no covers left on cards", await lead.locator(".skin, .hop").count() === 0 && await other.locator(".skin, .hop").count() === 0);
check("no errors", !errs.length, errs.join("\n"));
await b.close(); await app.close(); process.exit(bad ? 1 : 0);
