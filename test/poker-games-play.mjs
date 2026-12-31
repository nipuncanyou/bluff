// A real table in the browser: one person and three bots play dealer's choice (or: mix), and the page's own words are read.
import { setup, watch } from "./ui-kit.mjs";
import { GROUPS, KINDS } from "../public/poker/games.js";
const mode = process.argv[2] ?? "choice", secs = +(process.argv[3] ?? 75), k = await setup(), bad = [];
const { id } = await (await fetch(k.base + "/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ game: "poker", settings: mode === "tour" ? { tour: true, stack: 500, levelTime: 1, rebuys: 0, late: 0, bounty: 50, turnTime: 15 } : { game: mode, turnTime: 15 } }) })).json();
const ctx = await k.browser.newContext({ viewport: { width: 1280, height: 800 } }), page = await ctx.newPage(), errs = watch(page);
await page.addInitScript(() => localStorage.setItem("bluff.poker.learned", "check,call"));
await page.goto(`${k.base}/p/${id}`);
const has = (sel) => page.locator(sel).first().isVisible().catch(() => false), click = async (sel) => { if (await has(sel)) { await page.locator(sel).first().click({ timeout: 1500 }).catch(() => {}); return true; } };
const end = Date.now() + secs * 1000, seen = new Set(), said = new Set(); let picks = 0, shot = 0, hands = new Set();
await page.waitForTimeout(1500); await page.locator("input").first().fill("Nia").catch(() => {});
let bots = 0;
while (Date.now() < end) {
  if (mode === "tour") {
    if (bots < 2 && await has("#menu") && !(await has(".sit"))) { await click("#menu"); await page.waitForTimeout(150); await page.getByRole("button", { name: "Add a bot" }).last().click({ timeout: 1000 }).then(() => bots++, () => {}); await page.keyboard.press("Escape"); continue; }
    if (Math.random() < 0.6 && await has("#ask-all:not([disabled])")) { await click("#ask-all"); await page.waitForTimeout(400); await click("#do-raise:not([disabled])"); }
  }
  const text = await page.evaluate(() => document.body.innerText).catch(() => "");
  { const now = await page.evaluate(() => document.querySelector(".rules span")?.textContent.split(",")[0].replace(/^(Mix|Dealer's choice): /, "") ?? ""); if (Object.values(KINDS).some((x) => x.name === now)) seen.add(now); }
  for (const m of text.matchAll(/^.*(?:picks|is picking|You deal|You picked).*$/gm)) said.add(m[0]);
  if (await has(".podium") && !globalThis.pod) { said.add("at " + Math.round((Date.now() - end) / 1000 + secs) + "s: " + await page.locator(".podium").innerText().catch(() => "")); globalThis.pod = 1; await page.waitForTimeout(3500); await page.screenshot({ path: "test/shots/live-podium.png" }); }
  if (await has(".great") && (globalThis.gr = (globalThis.gr ?? 0) + 1) < 4) { await page.waitForTimeout(500); await page.screenshot({ path: "test/shots/live-great.png" }); }
  if (await has(".tag.big") && (globalThis.bg = (globalThis.bg ?? 0) + 1) < 3) await page.screenshot({ path: "test/shots/live-big.png" });
  const T = await page.evaluate(() => [document.querySelector(".podium") && "podium", document.querySelector(".news")?.textContent, document.querySelector(".laying") && "laying", /buy in again\?/i.test(document.body.innerText) && "rebuy"].filter(Boolean)); T.forEach((x) => said.add(x));
  if (await has(".picker .game")) { const n = picks + +(process.argv[4] ?? 0), g = GROUPS[n % 4]; await page.locator(".tab").nth(n % 4).click().catch(() => {}); await page.waitForTimeout(350); if (!shot++) await page.screenshot({ path: "test/shots/live-pick.png" }); if (await page.locator(`.game[data-game="${g.games[(n >> 2) % g.games.length]}"]`).click({ timeout: 1500 }).then(() => 1, () => 0)) picks++; }
  else if (await has("#do-lay:not([disabled])")) { await page.locator(".laycard").nth(0).click().catch(() => {}); await page.locator(".laycard").nth(3).click().catch(() => {}); await page.waitForTimeout(400); await page.screenshot({ path: "test/shots/live-lay.png" }); await click("#do-lay"); }
  else for (const t of ["Take a seat", "Sit down", "Sit", "Join", "Add 3 bots", "Add bot", "Add a bot", "Deal", "Start", "Check", "Call", "Fold", "Buy in again", "Buy in for", "Play again"]) { const b = page.getByRole("button", { name: new RegExp(`^${t}(?! (or fold|any))`) }).first(); if (await b.isVisible().catch(() => false) && await b.isEnabled().catch(() => false)) { if (/bot/.test(t) && (text.match(/\bBot\b/g) ?? []).length > 3) continue; if (t === "Fold" && (mode === "tour" || KINDS[mode]?.boards || Math.random() < .3)) continue; await b.click({ timeout: 1200 }).catch(() => {}); break; } }
  const h = text.match(/Hand (\d+)/); if (h) hands.add(h[1]);
  if (/half/i.test(text) && /wins|win /.test(text) && !globalThis.halves) { globalThis.halves = 1; await page.screenshot({ path: `test/shots/live-halves.png` }); }
  await page.waitForTimeout(350);
}
await page.screenshot({ path: `test/shots/live-${mode}.png` });
const log = await page.evaluate(() => window.__log ?? null);
console.log(mode, "games seen:", [...seen].join(", "), "| my picks", picks, "|", [...said].slice(0, 20).join(" / ")); console.log(errs.length ? "FAULTS " + [...new Set(errs)].join(" | ") : "clean"); process.exit(0);
