// Refresh in the lobby and in the middle of a game: same seat, same cards.
import { chromium } from "playwright-core";
const base = process.argv[2];
const b = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const mk = async () => (await b.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true })).newPage();
const [a, c] = [await mk(), await mk()];
await a.goto(base + "/bluff"); await a.getByRole("button", { name: "Create a table" }).click(); await a.waitForURL(/\/r\//); await c.goto(a.url());
for (const [p, n] of [[a, "Riya"], [c, "Dev"]]) { await p.locator(".join input").fill(n); await p.locator(".join button").click(); await p.locator(".players li", { hasText: n }).waitFor(); }
const rows = () => c.locator(".players li").allInnerTexts();
await c.reload(); await c.locator(".players li").nth(1).waitFor(); await c.waitForTimeout(500);
console.log("lobby rows after refresh", JSON.stringify(await rows()), "asked to sit again:", await c.locator(".join").count());
await a.getByRole("button", { name: "Start game" }).click(); await c.locator(".hand button").first().waitFor();
const hand = () => c.locator(".hand button").evaluateAll((l) => l.map((x) => x.getAttribute("aria-label")).join());
const before = await hand(); await c.reload(); await c.locator(".hand button").first().waitFor(); await c.waitForTimeout(500);
console.log("cards", before.split(",").length, "same after refresh:", before === await hand());
await b.close();
