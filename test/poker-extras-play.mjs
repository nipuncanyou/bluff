// Real hands with the extras on, laptop and phone: two boards, the nit pays, a bomb pot, the bad beat replies.
//   node test/poker-extras-play.mjs [holdem|omaha] [url]
import { setup, watch } from "./ui-kit.mjs";
const kind = process.argv[2] === "omaha" ? "omaha" : "holdem", url = process.argv.find((x) => x.startsWith("http")), k = await setup(), base = url ?? k.base, bad = [], t0 = Date.now(), seen = {};
const { id } = await (await fetch(base + "/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ game: "poker", settings: { game: kind, twice: true, bomb: 3, seven: 2, nit: 1 } }) })).json();
const open = async (name, width, height) => {
  const p = await (await k.browser.newContext({ viewport: { width, height }, isMobile: width < 1000, hasTouch: width < 1000 })).newPage(); p.logs = watch(p); p.name = name;
  p.on("websocket", (ws) => ws.on("framereceived", ({ payload }) => { const m = JSON.parse(payload); if (m.t === "state") p.told = m.room; }));
  await p.goto(`${base}/p/${id}`); await p.waitForFunction(() => window.__scene, null, { timeout: 60000 }); await p.fill("#name", name); await p.click(".sit .go"); await p.waitForSelector(".head"); return p;
};
const a = await open("Nia", 1280, 800), b = await open("Dev", 390, 844);
const note = async (p, what) => { const key = what + (p === a ? "-laptop" : "-phone"); if (seen[key]) return; seen[key] = 1; await p.waitForTimeout(900); await p.screenshot({ path: `test/shots/extras-${kind}-${key}.png` }); };
const press = (p, s) => p.click(s, { timeout: 500 }).catch(() => {});
let reacted = false;
while (Date.now() - t0 < 150000 && !(["boards", "nit", "bomb"].every((w) => seen[w + "-laptop"] && seen[w + "-phone"]) && a.told.game.hand > 3)) {
  for (const p of [a, b]) {
    const g = p.told.game, calm = g.hand % 3 === 0; // the bomb pot hand is played by checking
    if (g.board2 && g.board2.length > g.twice) await note(p, "boards");
    if (await p.locator(".result", { hasText: /nit/i }).count()) await note(p, "nit");
    if (g.bomb && await p.locator(".bomb").count()) await note(p, "bomb");
    if (await p.locator(".beats").count()) { await note(p, "beat"); if (!reacted) { reacted = true; await press(p, ".beats .btn >> nth=1"); } }
    if (g.canRebuy && await p.locator(".dock .btn", { hasText: /Buy in/ }).count()) await press(p, ".dock .btn:has-text('Buy in')");
    else if (!calm && await p.locator("#ask-all:enabled").count()) { await p.waitForTimeout(400); await press(p, "#ask-all"); await p.waitForTimeout(400); // a button that has just appeared does not take taps yet
      await press(p, "#do-raise"); }
    else if (await p.locator("#do-check:enabled").count()) await press(p, "#do-check");
    else if (await p.locator("#do-call:enabled").count()) await press(p, "#do-call");
    else if (await p.locator("#do-deal:enabled").count()) await press(p, "#do-deal");
    if (g.phase === "pay") { const sum = g.players.reduce((n, x) => n + x.chips, 0), bought = g.players.reduce((n, x) => n + x.bought, 0); if (sum !== bought) bad.push(`chips ${sum}, bought ${bought}`); }
    const own = g.players.find((x) => x.id === p.told.youId)?.cards; if (own?.length && own[0] && own.length !== (kind === "omaha" ? 4 : 2)) bad.push("wrong number of cards");
  }
  await a.waitForTimeout(150);
}
for (const w of ["boards", "nit", "bomb"]) for (const s of ["-laptop", "-phone"]) if (!seen[w + s]) bad.push("never saw " + w + s);
bad.push(...a.logs, ...b.logs);
console.log(kind, "hands", a.told.game.hand, Object.keys(seen).join(" "), "\n", a.told.log.slice(-14).map((l) => l.text).join(" / "));
console.log(bad.length ? "FAULTS " + [...new Set(bad)].join(" | ") : "Everything works"); await k.done?.(); process.exit(bad.length ? 1 : 0);
