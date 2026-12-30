// A browser without 3D still plays: node test/bj-flat.mjs
import { setup } from "./ui-kit.mjs";
const k = await setup(), p = await (await k.browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(), errs = [];
p.on("pageerror", (e) => errs.push(e.message));
await p.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
await p.goto(k.base + "/blackjack"); await p.click("text=Create a table"); await p.fill("#name", "Nia"); await p.click(".sit .solid");
await p.locator(".chipbtn").nth(2).click(); await p.locator(".moves .solid").click();
let settled = false, shot = false;
for (let i = 0; i < 150 && !settled; i++) { const s = await p.evaluate(() => [document.querySelector(".head strong")?.textContent, document.querySelector(".labels")?.textContent]); if (s[0] === "Insurance?") await p.locator(".moves .btn", { hasText: "No thanks" }).click({ timeout: 800 }).catch(() => {}); if (s[0] === "Your turn") { if (!shot) { shot = true; await p.screenshot({ path: "test/shots/bj-flat.png" }); } await p.locator(".moves .hot").click().catch(() => {}); } settled = /Win|Lose|Push|Blackjack/.test(s[1]); await p.waitForTimeout(100); }
console.log(settled && !errs.length ? "Plays without 3D" : "FAULTS flat " + errs.join("|")); await k.done();
