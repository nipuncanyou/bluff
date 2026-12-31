// How often somebody who lost everything is offered a new stack in a real room, and takes it: node test/poker-rebuy-try.mjs [rebuys] [late] [level]
import { randomBytes } from "node:crypto";
import { PokerRoom } from "../src/poker-room.js";
const [rebuys = 3, late = 2, levelTime = 2] = process.argv.slice(2).map(Number), sum = { me: { bust: 0, offered: 0, back: 0 }, bots: { bust: 0, back: 0 } }, byLevel = {};
for (let run = 0; run < 25; run++) {
  let now = 1.8e12; const clock = { now: () => now, after: (ms, fn) => ({ at: now + ms, fn, unref() {} }) };
  const room = new PokerRoom({ clock, save() {}, remove() {}, delete() {} }, "abcdefgh", { tour: true, stack: 500, levelTime, rebuys, late, paid: 1 }), a = { send() {} };
  room.join(a, randomBytes(24).toString("base64url")); room.handle(a, { t: "sit", name: "Nia" });
  for (let i = 0; i < 3; i++) room.handle(a, { t: "addBot" });
  room.handle(a, { t: "start" });
  let seen = "", watch = [];
  for (let n = 0; n < 6000; n++) {
    const v = room.view(a.id).game, key = v.hand + "." + v.phase;
    if (v.phase === "pay" && key !== seen) {
      seen = key;
      for (const p of v.players) if (!p.chips && v.tour.in.includes(p.id)) { const w = p.id === a.id ? sum.me : sum.bots; w.bust++; watch.push({ id: p.id, w }); const l = (byLevel[v.tour.level] ??= [0, 0]); l[0]++; }
      if (v.tour.rebuy) { sum.me.offered++; room.handle(a, { t: "rebuy", amount: 500 }); }
    } else if (v.phase !== "pay" && watch.length) { for (const { id, w } of watch) if (v.players.find((p) => p.id === id)?.chips || v.players.find((p) => p.id === id)?.total) { w.back++; byLevel[v.tour.level] && byLevel[v.tour.level][1]++; } watch = []; }
    if (!room.game.tour || room.game.tour.over) break;
    if (v.can) { room.handle(a, { t: "act", hand: room.game.hand, seq: room.game.actionSeq, ...(Math.random() < 0.25 && v.can.canRaise ? { move: "raise", to: v.can.max } : { move: v.can.check ? "check" : "call" }) }); continue; }
    const j = room.timer; if (!j) break; now = Math.max(now, j.at); j.fn();
  }
}
console.log({ rebuys, late, levelTime }, JSON.stringify(sum), "by level [busts, back]", JSON.stringify(byLevel)); process.exit(0);
