// Frames of one hand on the real server, to judge the motion. Also the home page, form and menu.
import { setup, watch } from "./ui-kit.mjs";
const k = await setup();
const p = await (await k.browser.newContext({ viewport: { width: 1100, height: 720 } })).newPage(), logs = watch(p);
const shot = (n) => p.screenshot({ path: `test/shots/bj-film-${n}.png` });
await p.goto(k.base + "/blackjack"); await p.waitForFunction(() => window.__scene); await p.waitForTimeout(1600); await shot("home");
const m = await (await k.browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2 })).newPage(); await m.goto(k.base + "/blackjack"); await m.waitForFunction(() => window.__scene); await m.waitForTimeout(1600); await m.screenshot({ path: "test/shots/bj-film-homephone.png" }); await m.close();
await p.click("text=Create a table"); await p.waitForSelector("#name"); await p.waitForFunction(() => window.__scene); await p.waitForTimeout(500); await shot("sit");
await p.fill("#name", "Nia"); await p.click(".sit .solid"); await p.waitForSelector(".chips");
await p.locator(".chipbtn").nth(2).click(); await p.locator(".chipbtn").nth(1).click(); await p.waitForTimeout(260); await shot("bet");
await p.locator(".moves .solid").click();
await p.waitForFunction(() => document.querySelector(".head strong")?.textContent === "Dealing" && !document.querySelector(".moves"));
for (let i = 0; i < 5; i++) { await p.waitForTimeout(110); await shot("deal" + i); }
for (let i = 0; i < 60; i++) { const s = await p.textContent(".head strong"); if (s === "Your turn") await p.locator(".moves .hot").click(); if (/Dealer plays|Paying/.test(s)) break; await p.waitForTimeout(100); }
for (let i = 0; i < 5; i++) { await p.waitForTimeout(170); await shot("turn" + i); }
await p.waitForSelector(".shout", { timeout: 15000 }); await p.waitForTimeout(500); await shot("end");
console.log(logs.join("|") || "film clean"); await k.done();
