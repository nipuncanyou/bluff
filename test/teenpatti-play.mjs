// A real table in real browsers: a laptop, a phone and two bots play whole hands by tapping what is on the screen.
// node test/teenpatti-play.mjs [hands=6] [--flat]. Fails on any console error, leak, stuck hand, wrong sum or lost seat.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { startServer } from "../src/server.js";
import { watch } from "./ui-kit.mjs";

const HANDS = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 6), FLAT = process.argv.includes("--flat"), rulesPlayed = new Set();
const dataDir = mkdtempSync(path.join(tmpdir(), "teenpatti-play-")), server = await startServer({ port: 4921, dataDir });
const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const stop = async (code) => { await browser.close().catch(() => {}); await server.close(); rmSync(dataDir, { recursive: true, force: true }); process.exit(code); };
for (const s of ["SIGALRM", "SIGTERM", "SIGINT"]) process.once(s, () => stop(142));
const base = process.argv.find((x) => x.startsWith("http")) ?? "http://localhost:4921", saw = new Set(), did = {}, seenHands = new Set();
let shots = 0;
async function open(size, phone) {
  const ctx = await browser.newContext({ viewport: size, isMobile: phone, hasTouch: phone, deviceScaleFactor: 1 }), page = await ctx.newPage();
  await page.addInitScript((flat) => localStorage.setItem("bluff.teenpatti.flat", flat), FLAT ? "1" : "0");
  page.bad = watch(page); page.phone = phone;
  page.on("websocket", (ws) => ws.on("framereceived", (f) => {
    const m = JSON.parse(f.payload);
    if (m.t !== "state") return;
    const g = page.g = m.room.game; page.room = m.room; if (g.players.some((p) => p.id === m.room.youId)) page.since ??= g.hand; // whoever sits down during a hand plays from the next one
    // No card of anybody else before it is shown, and none of your own before you look.
    for (const p of g.players) if (p.cards?.[0] && !p.shown && !(p.id === m.room.youId && p.seen) && g.side?.step !== "compare") page.bad.push(`leak: ${p.name} in ${g.phase}`);
    const all = g.players.reduce((n, p) => n + p.chips, 0) + (g.phase === "wait" ? 0 : g.pot), bank = g.players.reduce((n, p) => n + p.bought, 0);
    if (["play", "side", "wait"].includes(g.phase) && all !== bank) page.bad.push(`chips: ${all} of ${bank} in ${g.phase}`);
    if (g.phase === "pay") { seenHands.add(g.hand); saw.add(g.reason); rulesPlayed.add(g.settings.variation); if (page.room.youId && page.since < g.hand && !g.players.find((p) => p.id === page.room.youId)?.total) page.bad.push(`not dealt in: hand ${g.hand}`); }
  }));
  return page;
}
const tap = (page, q) => (page.phone ? page.tap(q, { timeout: 4000 }) : page.click(q, { timeout: 4000 })).then(() => { did[q] = (did[q] ?? 0) + 1; return true; }, () => false);
const shot = (page, name) => page.screenshot({ path: `test/shots/teenpatti-play-${FLAT ? "flat-" : ""}${name}.png` });
try {
  const a = await open({ width: 1280, height: 800 }, false), b = await open({ width: 375, height: 812 }, true);
  await a.goto(base + "/teenpatti");
  await a.click("text=Create a table"); await a.waitForURL(/\/t\//);
  await a.fill("#name", "Nia"); await a.click(".go"); await a.waitForSelector(".dock >> text=Add a bot"); await a.waitForTimeout(700); await a.click(".dock >> text=Add a bot"); // a tap counts only after the button has been there for a moment
  await b.goto(a.url()); await b.fill("#name", "Dev"); await b.tap(".go");
  await a.waitForFunction(() => window.__scene);
  await a.click("#menu"); await a.waitForTimeout(600); await a.click(".menu >> text=Add a bot"); await a.waitForTimeout(600); await a.click(".menu .shut");
  await a.waitForFunction(() => document.querySelectorAll(".tag").length === 3);
  let lifted = false, reloaded = false, vi = 0, t0 = Date.now(), last = "", since = Date.now(), frames = [];
  while (seenHands.size < HANDS && Date.now() - t0 < 540000) {
    for (const page of [a, b]) {
      const g = page.g, me = g?.players.find((p) => p.id === page.room.youId);
      if (!me) continue;
      if (g.canRebuy && me.chips === 0) { await tap(page, "text=/^Take/"); continue; }
      // The phone lifts its cards with a finger; the laptop once too, so the motion can be photographed.
      if (page === a && g.phase === "play" && g.canLook && !lifted && await page.evaluate(() => window.__scene.idle())) {
        lifted = true;
        const r = await page.locator("#lift").boundingBox(), x = r.x + r.width / 2, y = r.y + r.height * 0.7;
        await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y - r.height * 0.2, { steps: 5 }); await page.waitForTimeout(150); await shot(page, "lift0");
        await page.mouse.up(); await page.waitForTimeout(500);
        assert.equal(page.g.players.find((p) => p.id === page.room.youId).seen, false, "a small lift only peeks at the back");
        await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y - r.height * 0.7, { steps: 6 }); await page.mouse.up();
        for (let i = 1; i <= 6; i++) { await page.waitForTimeout(250); await shot(page, "lift" + i); }
        await page.waitForTimeout(1500);
        assert.equal(page.g.players.find((p) => p.id === page.room.youId).seen, true, "a full lift shows the cards");
      }
      if (page === b && g.phase === "play" && g.hand >= 2 && !reloaded && me.state === "in") {
        reloaded = true;
        const was = { id: page.room.youId, chips: me.chips, hand: g.hand, seen: me.seen };
        await page.reload(); await page.waitForFunction(() => window.__scene && document.querySelector(".dock"));
        await page.waitForTimeout(500);
        const now = page.g.players.find((p) => p.id === page.room.youId);
        assert.ok(now, "the seat is lost after a reload"); assert.equal(now.id, was.id); assert.equal(page.g.hand, was.hand); assert.equal(now.seen, was.seen); assert.ok(now.total > 0);
        continue;
      }
      const can = page.g.can;
      if (page === a && page.g.phase === "pay" && page.g.settings.variation === (page.g.nextSettings ?? page.g.settings).variation && vi < seenHands.size) {
        vi = seenHands.size;
        await page.click("#menu"); await page.click("text=Table settings"); await page.click(`.gamepick >> nth=${vi % 4}`);
        await page.click(".menu .shut"); await page.click(".menu .shut"); // back to the menu, and out of it
      }
      if (!can) continue;
      await page.waitForTimeout(320);
      const r = Math.random(), have = async (q) => (await page.locator(q).count()) && !(await page.locator(q).isDisabled().catch(() => true));
      if (can.answer) { await tap(page, r < 0.8 ? "#do-accept" : "#do-decline"); continue; }
      if (page === b && page.g.canLook && page.g.players.find((p) => p.id === page.room.youId).total > 20) { await tap(page, r < 0.5 ? "#do-look" : "#lift"); await page.waitForTimeout(400); continue; }
      await tap(page, (await have("#do-side")) && r < 0.6 ? "#do-side" : (await have("#do-show")) && r < 0.5 ? "#do-show" : r > 0.93 ? "#do-pack" : r > 0.7 && (await have("#do-double")) ? "#do-double" : (await have("#do-bet")) ? "#do-bet" : "#do-show");
    }
    const key = `${a.g?.hand}.${a.g?.actionSeq}.${a.g?.phase}`;
    if (key !== last) { last = key; since = Date.now(); if (["show", "pay"].includes(a.g.phase) && shots < 6) { shots++; await a.waitForTimeout(1500); await shot(a, "end" + shots + "a"); await shot(b, "end" + shots + "b"); } }
    if (Date.now() - since > 45000) { await shot(a, "stuck-a"); await shot(b, "stuck-b"); throw new Error("stuck at " + key); }
    await a.waitForTimeout(120);
  }
  await a.waitForTimeout(500);
  assert.ok(seenHands.size >= HANDS, `only ${seenHands.size} hands`);
  assert.ok(lifted && reloaded, "the lift and the reload must have happened");
  assert.deepEqual([...new Set([...a.bad, ...b.bad])], []);
  console.log(`${seenHands.size} hands in ${Math.round((Date.now() - t0) / 1000)} s, endings: ${[...saw].join(", ")}, variations: ${[...rulesPlayed].join(", ")}, taps: ${JSON.stringify(did)}. No errors.`);
  await stop(0);
} catch (e) { console.log("FAILED", e.stack.split("\n").slice(0, 6).join("\n")); for (const [i, p] of browser.contexts().flatMap((c) => c.pages()).entries()) await shot(p, "failed" + i).catch(() => {}); await stop(1); }
