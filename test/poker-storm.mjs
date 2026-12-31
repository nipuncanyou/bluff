// Hundreds of real hands, played by the server's own room with a clock that jumps, are thrown at the table in the browser
// one view after another: node test/poker-storm.mjs GAME[,GAME...] [seconds] [ms between views]
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { PokerRoom } from "../src/poker-room.js";
import { setup, watch } from "./ui-kit.mjs";
const [games = "triple", secs = "50", gap = "110"] = process.argv.slice(2), k = await setup(), file = readFileSync("public/poker/index.html"), csp = (await fetch(k.base + "/blackjack")).headers.get("content-security-policy");
const ctx = await k.browser.newContext({ viewport: { width: 1280, height: 800 } }), page = await ctx.newPage(), bad = watch(page);
await page.addInitScript(() => localStorage.setItem("bluff.poker.learned", "check,call"));
await page.route(/\/p\/fixture\d+$/, (r) => r.fulfill({ body: file, contentType: "text/html; charset=utf-8", headers: { "content-security-policy": csp } }));
let sock, ready, open; const again = () => { open = new Promise((r) => { ready = r; }); }; again();
await page.routeWebSocket(/\/ws/, (ws) => { sock = ws; ws.onMessage((m) => { if (JSON.parse(m).t === "hello") ready(); }); });
await page.goto(k.base + "/p/fixture1"); await open;
let table = 1, me = null, views = 0, hands = 0; const end = Date.now() + secs * 1000;
while (Date.now() < end) for (const game of games.split(",")) {
  let now = Date.now(); const clock = { now: () => now, after: (ms, fn) => ({ at: now + ms, fn, unref() {} }) };
  const room = new PokerRoom({ clock, save() {}, remove() {}, delete() {} }, "abcdefgh", game === "all" ? { tour: true, stack: 10000, levelTime: 15, rebuys: 3, late: 4, game: "every" } : game === "tour" ? { tour: true, stack: 500, levelTime: 1, bounty: 25 } : { game }), a = { send() {} };
  room.join(a, randomBytes(24).toString("base64url")); room.handle(a, { t: "sit", name: "Nia" });
  for (let i = 0; i < 3; i++) room.handle(a, { t: "addBot" });
  room.handle(a, { t: "start" });
  if (me) { again(); await page.goto(`${k.base}/p/fixture${++table}`); await open; } // a new table is a new page
  { me = a.id; sock.send(JSON.stringify({ t: "welcome", id: me, token: "tok", now: Date.now() })); }
  for (let seq = "", n = 0; n < (game === "all" ? 2000 : 260) && Date.now() < end; n++) {
    const can = room.gameView(a.id).can;
    if (can && Math.random() < 0.85) room.handle(a, { t: "act", hand: room.game.hand, seq: room.game.actionSeq, move: can.check ? "check" : Math.random() < 0.9 ? "call" : "fold" });
    else { const j = room.timer; if (!j) break; now = Math.max(now, j.at); j.fn(); }
    const v = room.view(a.id), text = JSON.stringify(v);
    if (text === seq) continue;
    seq = text; views++; hands = Math.max(hands, v.game.hand);
    sock.send(JSON.stringify({ t: "state", now: Date.now(), room: v }));
    await page.waitForTimeout(+gap);
    if (v.game.every?.i > (globalThis.top ?? 0)) { globalThis.top = v.game.every.i; if ([6, 23].includes(top)) { await page.waitForTimeout(1500); await page.screenshot({ path: `test/shots/every-${top}.png` }); } }
    if (bad.length > 0 && !globalThis.told) { globalThis.told = 1; console.log(bad[0], game, v.game.hand, v.game.phase, v.game.street, JSON.stringify(v.game.results)?.slice(0, 700)); }
  }
}
console.log(games, views, "views, up to", hands, "hands at a table, game", globalThis.top ?? "-", ":", bad.length ? "FAULTS " + [...new Set(bad)].slice(0, 6).join(" | ") : "clean"); process.exit(0);
