// Themes, the pile coming back to the hand, and the winner's cascade.
import { setup, openFixture, room, handOf } from "./ui-kit.mjs";
const k = await setup(); const errs = [];
const send = (p, r) => p.sock.send(JSON.stringify({ t: "state", now: Date.now(), room: r }));
const D = { width: 1440, height: 900 }, P = { width: 375, height: 812 };
await Promise.all([["green", D], ["white", D], ["green", P], ["white", P], ["red", D], ["red", P]].map(async ([theme, size]) => {
  const plays = [{ id: 11, playerId: "p2", count: 2, rank: "K" }, { id: 12, playerId: "p0", count: 3, rank: "K" }];
  const hand = handOf(20), had = hand.filter((_, i) => i % 3), n = `${theme}-${size.width}`;
  const mk = (g) => { const r = room(4, { plays, rank: "K", pileCount: 5, ...g }); r.game.hand = g.list; r.game.players[0].count = g.list.length; return r; };
  const p = await openFixture(k.browser, k.base, size, () => mk({ list: had, turnId: "p1", can: { play: false, pass: false, call: false } }));
  await p.evaluate((t) => { localStorage.setItem("bluff.theme", t); }, theme); await p.reload(); await p.locator(".hand .card").first().waitFor(); await p.waitForTimeout(500);
  await p.screenshot({ path: `test/shots/th-${n}.png` });
  const cards = ["7S0", "7H0", "4D0"];
  send(p, mk({ list: hand, plays: [], phase: "reveal", turnId: null, deadline: null, reveal: { callerId: "p1", playerId: "p0", rank: "K", cards, bluff: true, takerId: "p0", taken: 7, endsAt: Date.now() + 5000 } }));
  await p.waitForTimeout(200); if (await p.locator(".hand .card").count() !== had.length) errs.push(n + " result given away early");
  await p.waitForTimeout(1800); await p.screenshot({ path: `test/shots/th-${n}-give.png` });
  await p.waitForTimeout(1500); if (await p.locator(".hand .got").count() !== 7) errs.push(n + " returned cards not marked");
  await p.screenshot({ path: `test/shots/th-${n}-back.png` });
  const over = mk({ list: [], plays: [], phase: "over", can: {}, results: ["p0", "p1", "p2", "p3"].map((id, i) => ({ id, name: ["Aarav", "Riya", "Dev", "Ananya"][i], place: i + 1, cards: i === 3 ? 12 : 0 })) });
  send(p, over); await p.waitForTimeout(1900); await p.screenshot({ path: `test/shots/th-${n}-win.png` });
  await p.waitForTimeout(4600); if (await p.locator("canvas.win").count()) errs.push(n + " cascade never ends");
  errs.push(...p.problems);
}));
await k.done(); console.log(errs.length ? errs : "themes, return and cascade ok"); process.exit(errs.length ? 1 : 0);
