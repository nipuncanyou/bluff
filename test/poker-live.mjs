// Plays the real site for a minute with bots: node test/poker-live.mjs https://... [game]
import { setup, watch } from "./ui-kit.mjs";
const base = process.argv[2], game = process.argv[3] ?? "mix", secs = +(process.argv[4] ?? 55), k = await setup();
const { id } = await (await fetch(base + "/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ game: "poker", settings: game === "every" ? { tour: true, game, stack: 5000, levelTime: 10, rebuys: 3, late: 4, paid: 3 } : { game } }) })).json();
const page = await (await k.browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage(), bad = watch(page);
await page.addInitScript(() => localStorage.setItem("bluff.poker.learned", "check,call"));
await page.goto(`${base}/p/${id}`); await page.locator(".sit input").first().fill("Tester"); await page.getByRole("button", { name: "Sit down" }).click();
await page.waitForTimeout(2500);
for (let i = 0; i < 2; i++) { await page.getByRole("button", { name: /Add a bot/ }).first().click({ timeout: 4000 }).catch((e) => console.log("no bot button", e.message.split("\n")[0])); await page.waitForTimeout(2500); console.log("after click:", (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, " ").slice(0, 260)); }
for (const t of ["Start the tournament", "Deal the hand", "Start", "Deal"]) if (await page.getByRole("button", { name: t }).first().isVisible().catch(() => false)) { await page.getByRole("button", { name: t }).first().click(); console.log("pressed", t); break; }
const end = Date.now() + secs * 1000, hands = new Set(), games = new Set(); let moves = 0, results = 0, was = "";
while (Date.now() < end) {
  const s = await page.evaluate(() => ({ hand: document.querySelector(".rules")?.dataset.hand, game: document.querySelector(".rules span")?.textContent, result: document.querySelector(".result")?.textContent ?? "" }));
  hands.add(s.hand); games.add((s.game ?? "").replace(/^.*left\. /, "")); if (s.result && s.result !== was) { was = s.result; results++; }
  for (const t of [".game[data-game='triple']", "#do-lay:not([disabled])", "#do-call:not([disabled])"]) if (await page.locator(t).first().isVisible().catch(() => false)) { if (await page.locator(t).first().click({ timeout: 1000 }).then(() => 1, () => 0)) moves++; break; }
  await page.waitForTimeout(400);
}
await page.screenshot({ path: "test/shots/live-site.png" });
console.log("hands", [...hands].join(), "| games", [...games].join(" / "), "| moves", moves, "| results", results, bad.length ? "FAULTS " + [...new Set(bad)].join(" | ") : "clean"); process.exit(0);
