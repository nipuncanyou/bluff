// node test/ui-shots.mjs [filter]   Screens from made-up states, saved to test/shots.
import path from "node:path";
import { setup, room, openFixture, watch, audit, SHOTS } from "./ui-kit.mjs";

const PHONE = { width: 375, height: 812 }, SAFARI = { width: 375, height: 640 }, SMALL = { width: 320, height: 568 };
const LAND = { width: 812, height: 375 }, DESK = { width: 1440, height: 900 }, TABLET = { width: 820, height: 1180 }, BIG = { width: 1920, height: 1080 }, LAPTOP = { width: 1280, height: 640 };
const plays = [{ id: 11, playerId: "p2", count: 2, rank: "K" }, { id: 12, playerId: "p0", count: 1, rank: "K" }, { id: 13, playerId: "p1", count: 3, rank: "K" }];
const mode = { rank: "K", plays, pileCount: 14, asideCount: 9 };
const claimed = (o = {}) => ({ ...mode, turnId: "p2", windowEndsAt: Date.now() + 2700, deadline: null, can: { play: false, pass: false, call: true }, ...o });
const lead = { turnId: "p0", isLead: true, can: { play: true, pass: false, call: false } };
const mine = { ...mode, turnId: "p0", passedIds: [], can: { play: true, pass: true, call: true } };
const shown = (bluff, cards) => ({ ...mode, phase: "reveal", deadline: null, reveal: { callerId: bluff ? "p3" : "p0", playerId: "p1", rank: "K", cards, bluff, takerId: bluff ? "p1" : "p0", taken: 14, endsAt: Date.now() + 4800 } });
const status = { passedIds: ["p3", "p4"], counts: [0, 31, 4, 12, 26, 8, 0, 15, 9, 22] };
const mixed = (r) => { r.game.players[6].status = "pending"; r.game.players[8].status = "out"; r.game.players[8].place = 1; return r; };
const results = (n) => ({ phase: "over", can: { play: false, pass: false, call: false }, results: room(n).seats.map((s, i) => ({ id: s.id, name: s.name, place: i + 1, cards: i === n - 1 ? 23 : 0 })) });
const lots = Array.from({ length: 12 }, (_, i) => (i < 5 ? "K" : "4") + "SHDC"[i % 4] + (i % 3));

const pick = (n, rank) => async (p) => {
  for (let i = 0; i < n; i++) await p.locator(".hand .card").nth(i * 2 + 1).click({ position: { x: 10, y: 15 } });
  if (rank) await p.locator(".ranks button", { hasText: rank }).first().click();
  await p.waitForTimeout(150);
};
const SCENES = [
  ["sit", [PHONE, DESK], () => room(3, null, { youId: "x9", watchers: 2 })],
  ["sit-empty", [PHONE], () => room(0, null, { youId: "x9", hostId: null, log: [], chat: [] })],
  ["lobby-host", [PHONE, SMALL, LAND, DESK, TABLET], () => room(4)],
  ["lobby-guest", [PHONE, DESK], () => room(4, null, { hostId: "p1" })],
  ["lead", [PHONE, SAFARI, SMALL, LAND, DESK], () => room(4, { ...lead, hand: 13 }), pick(3, "K")],
  ["call", [PHONE, SAFARI, SMALL, LAND, DESK, TABLET, BIG, LAPTOP], () => room(4, claimed({ hand: 13 }))],
  ["myturn", [PHONE, DESK], () => room(5, { ...mine, hand: 21 }), pick(2)],
  ["wait", [PHONE, DESK], () => room(4, { ...mode, plays: [...plays, { id: 14, playerId: "p0", count: 2, rank: "K" }], turnId: "p1", hand: 9 })],
  ["bluff", [PHONE, SMALL, LAND, DESK], () => room(4, shown(true, ["KS0", "7H0", "4D0"])), null, 2600],
  ["truth", [PHONE, DESK], () => room(4, shown(false, ["KS0", "KH0", "KD0"])), null, 2600],
  ["reveal12", [PHONE, SMALL, LAND, DESK], () => room(10, { ...shown(true, lots), ...status }), null, 2600],
  ["hand40", [PHONE, SAFARI, SMALL, LAND, DESK], () => room(5, { ...mine, hand: 40 }), pick(3)],
  ["hand60", [PHONE, SAFARI, DESK], () => room(10, { ...lead, ...status, hand: 60 }), pick(2, "Q")],
  ["ten", [PHONE, SAFARI, SMALL, LAND, DESK, LAPTOP], () => mixed(room(10, { ...claimed({ hand: 15 }), ...status, plays: [...plays.slice(0, 2), { id: 13, playerId: "p1", count: 12, rank: "Q" }] }))],
  ["watch", [PHONE, DESK], () => room(10, { ...mode, ...status, hand: 0 }, { youId: "x9" })],
  ["over", [PHONE, DESK], () => room(4, results(4))],
  ["paused", [PHONE], () => room(4, { ...mode }, { paused: true })],
  ["drawer", [PHONE, SMALL], () => room(4, claimed()), async (p) => { await p.getByRole("button", { name: "Chat" }).click(); }],
  ["menu", [PHONE], () => room(6, claimed()), async (p) => { await p.getByRole("button", { name: "Menu" }).click(); }],
  ["scores", [PHONE, DESK], () => room(6, claimed()), async (p, s) => { if (s.width < 1100) await p.getByRole("button", { name: "Menu" }).click(); await p.getByRole("button", { name: "Scores" }).click(); }],
  ["lost", [PHONE, DESK], () => room(4, claimed()), async (p) => { p.dead = true; await p.sock.close(); await p.waitForTimeout(300); }],
  ["words", [PHONE, SAFARI, SMALL, LAND, DESK], () => room(4, claimed()), async (p) => { await p.getByRole("button", { name: "React" }).click(); }, 300],
  ...[PHONE, SMALL, LAND, DESK].map((size) => ["said", [size], () => room(10, { ...claimed(), ...status }), async (p) => { for (const [id, k] of [["p0", 1], ["p1", 0], ["p5", 4], ["p9", 3]]) p.sock.send(JSON.stringify({ t: "react", id, k })); }, 350]), // one page each: the words leave after 2.4 s
  ...[PHONE, SMALL, LAND, DESK].map((size) => ["said-reveal", [size], () => room(4, shown(true, ["KS0", "7H0", "4D0"])), async (p) => { await p.waitForTimeout(1500); for (const [id, k] of [["p1", 5], ["p3", 3], ["p0", 0]]) p.sock.send(JSON.stringify({ t: "react", id, k })); }, 400]),
  ["awards", [PHONE, SMALL, LAND, DESK], () => room(4, results(4), { awards: [{ title: "Biggest liar", id: "p1", text: "6 lies, caught 2" }, { title: "Best caller", id: "p0", text: "4 of 5 calls right" }, { title: "Most honest", id: "p2", text: "No lies in 8 plays" }, { title: "Heaviest hand", id: "p3", text: "Picked up 41 cards" }] }), null, 900],
  ["ladder", [PHONE], () => room(3, { ...lead, mode: "ladder", rank: "7", hand: 17 })],
];

const only = process.argv[2];
const { browser, base, done } = await setup();
let faults = 0;
try {
  if (!only || only === "home") for (const size of [PHONE, SMALL, LAND, DESK, TABLET]) {
    const page = await (await browser.newContext({ viewport: size })).newPage();
    const problems = watch(page);
    await page.goto(base + "/bluff");
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(2300);
    await page.screenshot({ path: path.join(SHOTS, `home-${size.width}x${size.height}.png`), fullPage: true });
    const bad = [...await audit(page, false), ...problems];
    if (bad.length) { faults++; console.log("home", size.width, bad); }
  }
  // Eight pages at a time: with more, Chrome starves them and clicks time out.
  const jobs = SCENES.filter(([name]) => !only || name.match(new RegExp(`^(${only})$`))).flatMap(([name, sizes, ...rest]) => sizes.map((size) => [name, size, ...rest]));
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let job; (job = jobs.shift());) {
      const [name, size, make, then, wait] = job;
      const page = await openFixture(browser, base, size, make);
      try { await then?.(page, size); } catch (e) { faults++; console.log(name, size.width, "step failed", e.message.split("\n")[0]); }
      if (wait) await page.waitForTimeout(wait);
      await page.screenshot({ path: path.join(SHOTS, `${name}-${size.width}x${size.height}.png`) });
      const bad = [...await audit(page, !!make().game && make().game.phase !== "over"), ...page.problems];
      if (bad.length) { faults++; console.log(name, `${size.width}x${size.height}`, bad); }
      await page.context().close();
    }
  }));
} finally { await done(); }
console.log(faults ? `${faults} screens with faults` : "All screens clean");
