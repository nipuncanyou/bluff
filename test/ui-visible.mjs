// After a caught bluff the pile comes back while the reveal panel is up. Every card must be on screen, without scrolling.
import { setup, openFixture, room, handOf } from "./ui-kit.mjs";
const k = await setup();
let bad = 0;
const sizes = [[375, 812], [390, 664], [375, 553], [320, 568], [812, 375], [1280, 640], [1440, 900]];
const seen = (page) => page.evaluate(() => {
  const h = document.querySelector(".hand"); const box = h.getBoundingClientRect(); const got = new Set();
  for (let y = box.top + 1; y < box.bottom; y += 2) for (let x = box.left; x < box.right; x += 3) { const c = document.elementFromPoint(x, y)?.closest(".hand button"); if (c) got.add(c); }
  return { cards: h.querySelectorAll("button").length, seen: got.size, height: Math.round(box.height), needs: h.scrollHeight, w: document.querySelector(".cards").style.getPropertyValue("--cw") };
});
await Promise.all(sizes.map(async ([width, height]) => {
  for (const [players, hand, taken] of [[3, 24, 9], [4, 20, 8], [4, 30, 14], [6, 34, 20]]) {
    const cards = handOf(3, 3);
    const make = (phase) => () => room(players, phase === "reveal"
      ? { phase: "reveal", hand, turnId: null, reveal: { callerId: "p1", playerId: "p0", rank: "K", cards, bluff: true, takerId: "p0", taken, endsAt: Date.now() + 5000 } }
      : { hand, turnId: "p0", rank: "K", pileCount: 0, isLead: true, can: { play: true, pass: false, call: false } });
    for (const phase of ["reveal", "turn"]) {
      const page = await openFixture(k.browser, k.base, { width, height }, make(phase));
      await page.locator(".hand button").first().waitFor({ state: "attached" }); await page.waitForTimeout(350);
      const r = await seen(page);
      if (r.seen !== r.cards) { bad++; console.log(`${width}x${height} ${players}p ${phase}: ${r.seen} of ${r.cards} cards visible, box ${r.height}, needs ${r.needs}, card ${r.w}`); }
      await page.context().close();
    }
  }
}));
await k.done();
console.log(bad ? `${bad} screens hide cards` : "every card visible on every screen");
process.exit(bad ? 1 : 0);
