// A real table in the browser: one person and three bots play dealer's choice (or: mix), and the page's own words are read.
import { setup, watch } from "./ui-kit.mjs";
import { KINDS, moreOf } from "../public/poker/games.js";
const mode = process.argv[2] ?? "choice", secs = +(process.argv[3] ?? 75), k = await setup(), bad = [];
const { id } = await (await fetch(k.base + "/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ game: "poker", settings: { game: mode, turnTime: 15 } }) })).json();
const ctx = await k.browser.newContext({ viewport: { width: 1280, height: 800 } }), page = await ctx.newPage(), errs = watch(page);
await page.addInitScript(() => localStorage.setItem("bluff.poker.learned", "check,call"));
await page.goto(`${k.base}/p/${id}`);
const has = (sel) => page.locator(sel).first().isVisible().catch(() => false), click = async (sel) => { if (await has(sel)) { await page.locator(sel).first().click({ timeout: 1500 }).catch(() => {}); return true; } };
const end = Date.now() + secs * 1000, seen = new Set(), said = new Set(); let picks = 0, shot = 0, hands = new Set();
await page.waitForTimeout(1500); await page.locator("input").first().fill("Nia").catch(() => {});
while (Date.now() < end) {
  const text = await page.evaluate(() => document.body.innerText).catch(() => "");
  { const now = await page.evaluate(() => document.querySelector(".rules span")?.textContent.split(",")[0].replace(/^(Mix|Dealer's choice): /, "") ?? ""); if (Object.values(KINDS).some((x) => x.name === now)) seen.add(now); }
  for (const m of text.matchAll(/^.*(?:picks|is picking|You deal|You picked).*$/gm)) said.add(m[0]);
  if (await has(".gamepick button")) { if (await has(".gamepick:not(.many) .all")) { await click(".gamepick .all"); await page.waitForTimeout(300); } const b = page.locator(".gamepick button").nth((picks + +(process.argv[4] ?? 0)) % moreOf.length); if (!shot++) await page.screenshot({ path: "test/shots/live-pick.png" }); if (await b.click({ timeout: 1500 }).then(() => 1, () => 0)) picks++; }
  else for (const t of ["Take a seat", "Sit down", "Sit", "Join", "Add 3 bots", "Add bot", "Add a bot", "Deal", "Start", "Check", "Call", "Fold", "Buy in again"]) { const b = page.getByRole("button", { name: new RegExp(`^${t}`) }).first(); if (await b.isVisible().catch(() => false) && await b.isEnabled().catch(() => false)) { if (/bot/.test(t) && (text.match(/\bBot\b/g) ?? []).length > 3) continue; if (t === "Fold" && Math.random() < .3) continue; await b.click({ timeout: 1200 }).catch(() => {}); break; } }
  const h = text.match(/Hand (\d+)/); if (h) hands.add(h[1]);
  if (/half/i.test(text) && /wins|win /.test(text) && !globalThis.halves) { globalThis.halves = 1; await page.screenshot({ path: `test/shots/live-halves.png` }); }
  await page.waitForTimeout(350);
}
await page.screenshot({ path: `test/shots/live-${mode}.png` });
const log = await page.evaluate(() => window.__log ?? null);
console.log(mode, "games seen:", [...seen].join(", "), "| my picks", picks, "|", [...said].slice(0, 12).join(" / ")); console.log(errs.length ? "FAULTS " + [...new Set(errs)].join(" | ") : "clean"); process.exit(0);
