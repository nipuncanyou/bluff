// Still pictures of the cards: every court, long hands, split hands, the shoe at several fills. Close up and on real sizes.
// node test/bj-cards-look.mjs [filter]   ->  test/shots/cards/look-<scene>-<width>.png
import { mkdirSync } from "node:fs";
import path from "node:path";
import { setup, watch, SHOTS } from "./ui-kit.mjs";
const k = await setup(), only = process.argv[2] ?? "", OUT = path.join(SHOTS, "cards");
mkdirSync(OUT, { recursive: true });
const NAMES = ["Nia", "Riya", "Dev", "Ananya", "Kabir", "Tara"];
let d = 0;
const H = (cards, bet = 100, o = {}) => ({ cards: cards.split(" ").map((c) => c + (d++ % 8)), bet, over: false, result: null, paid: 0, ...o });
const room = (hands, g = {}) => ({ id: "fixture1", hostId: "p0", youId: "p0", seats: NAMES.slice(0, hands.length).map((name, i) => ({ id: "p" + i, name, bot: false, online: true, photo: null })), chat: [], log: [],
  game: { phase: "play", round: 3, turn: { id: "p0", h: 0 }, deadline: Date.now() + 20000, dealer: ["9H5", null], can: { hit: true, stand: true, double: false, split: false }, decks: 6, shuffled: false, shoe: { left: 200, total: 312 },
    players: hands.map((h, i) => ({ id: "p" + i, spot: i, chips: 1200, refills: 0, bet: 100, last: 50, hands: h })), ...g } });
const SCENES = {
  courts: room([[H("JD AS 10C 5H")], [H("JS QD")], [H("KH JC")], [H("QS KD")], [H("QC JH")], [H("KC AD")]], { dealer: ["AH5", "10D5"], phase: "dealer", turn: null, decks: 8, shoe: { left: 416, total: 416 } }),
  long: room([[H("2S 3H AD 2D AC 4S 3C 2H")], [H("2C 3D 2H 4C AS 3S")], [H("5S 4H 3D 2C")], [H("AS 2D 3C AH 4D 2S 3H")], [H("9C 2D 3S")], [H("4H 4S 2D AC 3D")]], { dealer: ["2H5", "3S5", "4D5", "AC5", "5H5", "2C5"], phase: "dealer", turn: null, decks: 2, shoe: { left: 30, total: 104 } }),
  split: room([[H("8S 3H 9D 2C"), H("8D KC")], [H("9C 2D 6S"), H("9D 5H 4C")], [H("7S 7H")], [H("AS 9D"), H("AC KD")], [H("6C 6D 5H"), H("6S 4D")], [H("3S 3D 8C"), H("3H 9S 7D")]], { turn: { id: "p0", h: 1 }, decks: 4, shoe: { left: 110, total: 208 } }),
  one: room([[H("AS KH")]], { decks: undefined, shoe: undefined }),
};
const SIZES = [[1440, 900, 2], [375, 812, 3], [812, 375, 2], [320, 568, 2]];
const jobs = Object.entries(SCENES).flatMap(([name, r]) => SIZES.map((s) => [name, r, s])).filter(([n, , s]) => `${n}-${s[0]}`.includes(only));
for (const [name, r, [width, height, dpr]] of jobs) {
  const page = await (await k.browser.newContext({ viewport: { width, height }, isMobile: width < 1000, hasTouch: width < 1000, deviceScaleFactor: dpr })).newPage(), bad = watch(page);
  await page.routeWebSocket(/\/ws/, (ws) => ws.onMessage((m) => { if (JSON.parse(m).t !== "hello") return; ws.send(JSON.stringify({ t: "welcome", id: "p0", token: "tok", now: Date.now() })); ws.send(JSON.stringify({ t: "state", now: Date.now(), room: r })); }));
  await page.goto(k.base + "/b/fixture1");
  await page.waitForFunction(() => window.__scene, null, { timeout: 20000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(OUT, `look-${name}-${width}.png`) });
  const mem = await page.evaluate(() => window.__scene.stats?.());
  console.log(name, width, "calls", mem?.calls, [...new Set(bad)].join(" | ") || "clean");
  await page.context().close();
}
await k.done();
