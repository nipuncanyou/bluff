// A real room is played until this player loses everything, after joining late has closed. Then the page is asked: is the offer
// there, does the button work, are the chips back? node test/poker-rebuy-play.mjs [width height]
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { PokerRoom } from "../src/poker-room.js";
import { setup, watch } from "./ui-kit.mjs";
const [W = 390, H = 844] = process.argv.slice(2).map(Number), k = await setup(), file = readFileSync("public/poker/index.html"), csp = (await fetch(k.base + "/blackjack")).headers.get("content-security-policy");
let now = Date.now(); const clock = { now: () => now, after: (ms, fn) => ({ at: now + ms, fn, unref() {} }) }, a = { send() {} };
let room, tries = 0;
do {
  room = new PokerRoom({ clock, save() {}, remove() {}, delete() {} }, "abcdefgh", { tour: true, stack: 500, levelTime: 1, rebuys: 3, late: 0, paid: 1 }); now = Date.now(); tries++;
  room.join(a, randomBytes(24).toString("base64url")); room.handle(a, { t: "sit", name: "Nia" }); for (let i = 0; i < 3; i++) room.handle(a, { t: "addBot" }); room.handle(a, { t: "start" });
  for (let n = 0; n < 3000 && !room.view(a.id).game.tour.rebuy && !room.game.tour?.over; n++) {
    const can = room.gameView(a.id).can;
    if (can) room.handle(a, { t: "act", hand: room.game.hand, seq: room.game.actionSeq, ...(can.canRaise && Math.random() < 0.3 ? { move: "raise", to: can.max } : { move: can.check ? "check" : "call" }) });
    else { const j = room.timer; if (!j) break; now = Math.max(now, j.at); j.fn(); }
  }
} while (!room.view(a.id).game.tour.rebuy);
const ctx = await k.browser.newContext({ viewport: { width: W, height: H } }), page = await ctx.newPage(), bad = watch(page); let sock, ready; const open = new Promise((r) => { ready = r; });
await page.addInitScript(() => localStorage.setItem("bluff.poker.learned", "check,call"));
await page.route(/\/p\/fixture\d+$/, (r) => r.fulfill({ body: file, contentType: "text/html; charset=utf-8", headers: { "content-security-policy": csp } }));
const tell = () => sock.send(JSON.stringify({ t: "state", now, room: room.view(a.id) })), got = [];
await page.routeWebSocket(/\/ws/, (ws) => { sock = ws; ws.onMessage((m) => { const msg = JSON.parse(m); if (msg.t === "hello") return ready(); got.push(msg.t); if (msg.t === "rebuy") { const no = room.handle(a, msg); if (no) console.log("refused:", no); tell(); } }); });
await page.goto(k.base + "/p/fixture1"); await open;
sock.send(JSON.stringify({ t: "welcome", id: a.id, token: "tok", now })); tell(); await page.waitForTimeout(2500);
console.log("level", room.view(a.id).game.tour.level, "| dock:", (await page.locator(".dock").innerText()).replace(/\s+/g, " ")); await page.screenshot({ path: `test/shots/rebuy-${W}.png` });
await page.locator('[data-do^="rebuy."]').click({ timeout: 4000 }); await page.waitForTimeout(800);
const chips = () => room.game.players.find((p) => p.id === a.id)?.chips, after = chips();
{ const hand = room.game.hand; for (let n = 0; n < 20 && room.game.hand === hand; n++) { const j = room.timer; now = Math.max(now, j.at); j.fn(); } }
const p = room.game.players.find((x) => x.id === a.id); tell(); await page.waitForTimeout(1500);
console.log("chips after the tap", after, "| dealt into the next hand:", !!p.places, "| tables tried", tries, bad.length ? "| FAULTS " + bad.join(" | ") : "| clean"); process.exit(0);
