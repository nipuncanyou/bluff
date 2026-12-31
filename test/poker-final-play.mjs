// A real tournament is played to its last hand. The page is shown the end of it: the winner's plaque first, then the final places.
// node test/poker-final-play.mjs [width height]
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { PokerRoom } from "../src/poker-room.js";
import { setup, watch } from "./ui-kit.mjs";
const [W = 390, H = 844] = process.argv.slice(2).map(Number), k = await setup(), file = readFileSync("public/poker/index.html"), csp = (await fetch(k.base + "/blackjack")).headers.get("content-security-policy");
let now = Date.now(); const clock = { now: () => now, after: (ms, fn) => ({ at: now + ms, fn, unref() {} }) }, a = { send() {} };
const room = new PokerRoom({ clock, save() {}, remove() {}, delete() {} }, "abcdefgh", { tour: true, stack: 500, levelTime: 1, rebuys: 0, late: 0, paid: 1 }), seen = [];
room.join(a, randomBytes(24).toString("base64url")); room.handle(a, { t: "sit", name: "Nia" }); for (let i = 0; i < 3; i++) room.handle(a, { t: "addBot" }); room.handle(a, { t: "start" });
for (let n = 0; n < 9000 && !(room.game.tour?.over && room.game.phase === "wait"); n++) {
  seen.push([now, structuredClone(room.view(a.id))]); if (seen.length > 3) seen.shift();
  const can = room.gameView(a.id).can;
  if (can) room.handle(a, { t: "act", hand: room.game.hand, seq: room.game.actionSeq, ...(can.canRaise && Math.random() < 0.5 ? { move: "raise", to: can.max } : { move: can.check ? "check" : "call" }) });
  else { const j = room.timer; if (!j) break; now = Math.max(now, j.at); j.fn(); }
}
seen.push([now, room.view(a.id)]);
const ctx = await k.browser.newContext({ viewport: { width: W, height: H } }), page = await ctx.newPage(), bad = watch(page); let sock, ready; const open = new Promise((r) => { ready = r; });
await page.addInitScript(() => localStorage.setItem("bluff.poker.learned", "check,call"));
await page.route(/\/p\/fixture\d+$/, (r) => r.fulfill({ body: file, contentType: "text/html; charset=utf-8", headers: { "content-security-policy": csp } }));
await page.routeWebSocket(/\/ws/, (ws) => { sock = ws; ws.onMessage((m) => { if (JSON.parse(m).t === "hello") ready(); }); });
const tell = ([at, r]) => sock.send(JSON.stringify({ t: "state", now: at, room: r }));
await page.goto(k.base + "/p/fixture1"); await open;
sock.send(JSON.stringify({ t: "welcome", id: a.id, token: "tok", now })); tell(seen.at(-2)); await page.waitForFunction(() => window.__scene?.idle?.(), null, { timeout: 40000 }); await page.waitForTimeout(500);
tell(seen.at(-1)); const t0 = Date.now(), list = () => page.getByText("Final places").count(), got = [];
for (const [i, ms] of [1500, 3000, 6500].entries()) { await page.waitForTimeout(Math.max(0, ms - (Date.now() - t0))); got.push(`${ms}ms list ${await list() ? "shown" : "hidden"}`); await page.screenshot({ path: `test/shots/final-${W}-${i}.png` }); }
console.log("before it:", seen.at(-2)[1].game.phase, "| winner", room.names[room.game.tour.over[0].id], "|", got.join(", "), bad.length ? "| FAULTS " + bad.join(" | ") : "| clean"); process.exit(0);
