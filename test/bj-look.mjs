// Fixed scenes of the Blackjack table, seen on real screen sizes, with made-up table states that carry
// the Blackjack 2 fields. Pictures land in test/shots, with one contact sheet per size.
//   node test/bj-look.mjs [filter]     filter is part of "scene-width", for example "dealer" or "-375"
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { SHOTS, audit, setup, watch } from "./ui-kit.mjs";
const k = await setup(), only = process.argv[2] ?? "";
const NAMES = ["Nia", "Riya", "Dev", "Ananya", "Kabir", "Tara"];
const H = (cards, bet = 100, o = {}) => ({ cards: cards.split(" ").map((c, i) => c + (o.d ?? i % 4)), bet, over: false, result: null, paid: 0, ...o });
const HANDS = [H("KS 6H", 260), H("9C 8D", 50, { over: true, d: 1 }), H("AS 5H", 200, { d: 2 }), H("7C 4D 9H", 100, { over: true, d: 3 }), H("QD QC", 300, { d: 0 }), H("2S 8S", 20, { d: 1 })];
const no = { hit: false, stand: false, double: false, split: false, deal: null, dealer: false, rebuy: false };

// What a Blackjack 2 table adds to the view: four decks, sealed for real so the page's own check runs.
const SET = { decks: 4, minBuy: 500, maxBuy: 5000, minBet: 10, maxBet: 1000, rebuy: true, turnTime: 25, playerDealer: true, hands: 3, sideBets: true };
const PAYS = { pair: [30, 12, 6], three: [100, 40, 30, 11, 5] };
const DEALT = [...HANDS.flatMap((x) => x.cards), "9H2", "8S2"];
const PACK = [0, 1, 2, 3].flatMap((d) => ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"].flatMap((r) => ["S", "H", "D", "C"].map((s) => r + s + d)));
const ORDER = [...DEALT, ...PACK.filter((c) => !DEALT.includes(c))];
const SALT = "5f1c".repeat(16);
const sealOf = (salt, cards) => createHash("sha256").update(salt + "|" + cards.join(",")).digest("hex");
const SEAL2 = sealOf(SALT, ORDER), SEAL3 = sealOf("a7".repeat(32), [...ORDER].reverse());
const shoe2 = { fair: { seal: SEAL2, shoeNo: 2, last: null } };
const ended = (cards = ORDER) => ({ fair: { seal: SEAL3, shoeNo: 3, last: { shoeNo: 2, seal: SEAL2, salt: SALT, cards, used: 150 } }, shoe: { left: 208, total: 208 } });

/** A table. `old` leaves the new fields out, as a server from before Blackjack 2 would. */
function room(n, g = {}, o = {}) {
  const r = { id: "fixture1", hostId: "p0", youId: "p0", seats: NAMES.slice(0, n).map((name, i) => ({ id: "p" + i, name, bot: false, online: true, photo: null })), chat: [], log: [],
    game: { phase: "play", round: 3, turn: { id: "p0", h: 0 }, deadline: Date.now() + 20000, dealer: ["9H2", null], can: { ...no, hit: true, stand: true, double: true },
      players: NAMES.slice(0, n).map((_, i) => ({ id: "p" + i, spot: i, chips: 1200 + i * 135, refills: 0, bought: 1000, out: 0, gone: false, bet: HANDS[i].bet, last: 50, hands: [HANDS[i]] })),
      settings: SET, decks: 4, pays: PAYS, pace: 360, shoe: { left: 143, total: 208 }, shuffled: false, voided: false, dealerId: null, coverLeft: null, fair: { seal: SEAL3, shoeNo: 3, last: null }, ...g }, ...o };
  if (o.old) { for (const key of ["settings", "decks", "shoe", "dealerId", "coverLeft", "fair"]) delete r.game[key]; for (const p of r.game.players) delete p.bought; delete r.old; }
  return r;
}
const bet = (n, g, o) => { const r = room(n, { phase: "bet", dealer: [], turn: null, can: no, deadline: null, ...g }, o); r.game.players.forEach((p, i) => { p.hands = []; p.bet = i % 2 ? 50 * i : 0; }); return r; };
const pay = (n, mine, g, o) => { const r = room(n, { phase: "pay", turn: null, can: no, deadline: null, dealer: ["9H2", "8S2"], ...g }, o); r.game.players.forEach((p, i) => { p.hands = p.hands.map((h) => ({ ...h, result: ["win", "push", "lose", "win", "win", "lose"][i], paid: [h.bet * 2, h.bet, 0, h.bet * 2, h.bet * 2, 0][i] })); }); if (mine) r.game.players[0].hands = [mine]; return r; };
const split = (n) => { const r = room(n, { can: { ...no, hit: true, stand: true, split: true } }); r.game.players[0].hands = [H("8S 3H 9D", 100, { over: true, box: 0, split: true }), H("8D 8C", 100, { d: 0, box: 0, split: true })]; r.game.turn.h = 1; return r; };
const edit = (r, fn) => { fn(r); return r; };
/** Somebody at the table deals: they hold no hand and no bet. */
const bank = (r, id, chips = 4200) => edit(r, () => { r.game.dealerId = id; Object.assign(r.game.players.find((x) => x.id === id), { hands: [], bet: 0, chips, bought: 4000 }); });
const menu = (label) => async (page) => { await page.click(".bar .btn:text-is(\"Menu\")"); if (label) await page.click(`text=${label}`); await page.waitForTimeout(250); };

const X = (o = {}) => ({ pair: 0, three: 0, ins: 0, pairHit: null, threeHit: null, pairPaid: 0, threePaid: 0, insPaid: 0, done: true, insDone: true, ...o });
/** Several hands each: counts[i] is how many hands person i plays. The cards are all different. */
const many = (counts, g = {}, extra = null) => {
  const r = room(counts.length, g), pool = PACK.filter((c) => !["9H2", "8S2", "AH2"].includes(c)); let at = 0;
  const next = () => pool[(at += 29) % pool.length];
  r.game.players.forEach((p, i) => { p.boxes = counts[i]; p.bet = 100; p.staked = counts[i] * 100; p.hands = Array.from({ length: counts[i] }, (_, box) => ({ box, split: false, cards: [next(), next()], bet: 100, over: false, result: null, paid: 0 })); p.extras = p.hands.map((_, k) => X(extra?.(i, k))); });
  return r;
};
const settled = (r) => edit(structuredClone(r), (x) => { Object.assign(x.game, { phase: "pay", turn: null, can: no, deadline: null, dealer: ["9H2", "8S2"] }); x.game.players.forEach((p) => p.hands.forEach((h, k) => Object.assign(h, { over: true, result: ["win", "lose", "push"][k % 3], paid: [200, 0, 100][k % 3] }))); });
const canBet = { ...no, bet: 1000, hands: 3 };
const tap = (...list) => async (page) => { for (const t of list) { if (typeof t === "number") await page.locator(".chipbtn").nth(t).click(); else await page.locator(".spot", { hasText: t }).click(); await page.waitForTimeout(60); } await page.waitForTimeout(900); };
const splitUp = () => edit(many([3, 2]), (r) => { const p = r.game.players[0]; p.hands = p.hands.flatMap((h, k) => [0, 1].map((n) => ({ ...h, split: true, over: k < 1, cards: [h.cards[n], PACK[60 + k * 7 + n * 3], ...(k ? [] : [PACK[120 + n]])] }))); r.game.turn.h = 2; });

const SCENES = {
  xBet3: { steps: [bet(3, { can: canBet })], act: tap("Hands3", 2, "Side bets", "Pairs", 0, "21+3", 0) },
  xBetPlain: { steps: [bet(3, { can: canBet })], act: tap("Hands2", 2) },
  xBetSet: { steps: [bet(3, { can: canBet })], act: tap("Hands3", 2, "Side bets", "Pairs", 0, "Side betsDone") },
  xBet2: { steps: [bet(2, { can: canBet })], act: tap("Hands2", 1, 2) },
  xBet3full: { steps: [edit(bet(6, { can: canBet }), (r) => r.game.players.forEach((p, i) => { if (i) Object.assign(p, { bet: 100, boxes: 1 + i % 3, pair: 10, three: 10, staked: 120 * (1 + i % 3) }); }))], act: tap("Hands3", 2, "Side bets", "Pairs", 0, "21+3", 0) },
  xSidePick: { steps: [bet(1, { can: canBet })], act: tap(2, "Side bets", "21+3", 0) },
  xSame3: { steps: [edit(bet(2, { can: canBet }), (r) => Object.assign(r.game.players[0], { last: 100, boxes: 3, pair: 10, three: 10 }))] },
  xPlay3: { steps: [many([3])] },
  xPlay3of6: { steps: [many([3, 1, 2, 3, 2, 1], { turn: { id: "p0", h: 1 } })] },
  xOthers: { steps: [many([1, 3, 3, 3, 3, 3], { turn: { id: "p2", h: 1 }, can: no })] },
  xSplit6: { steps: [splitUp()] },
  xPay3: { steps: [many([3, 2, 3]), settled(many([3, 2, 3]))], pause: 9500 },
  xSideWin: { steps: [many([2, 2, 1], { phase: "deal", turn: null, can: no }, () => ({ pair: 20, three: 10, done: false })), many([2, 2, 1], { phase: "side", turn: null, can: no }, (i, k) => (k ? { pair: 20, three: 10, threeHit: "straightflush", threePaid: 410 } : { pair: 20, three: 10 }))], pause: 3300 },
  xSideLost: { steps: [many([1], { phase: "side", turn: null, can: no }, () => ({ pair: 20, three: 10 }))] },
  xInsure: { steps: [many([2, 1], { phase: "insure", turn: null, dealer: ["AH2", null], can: { ...no, insure: 100 } })] },
  xInsured: { steps: [edit(many([2, 1], { phase: "insure", turn: null, dealer: ["AH2", null], can: no }, (i) => (i ? {} : { ins: 50, insDone: false })), (r) => { r.game.players[0].said = true; r.game.players[1].said = true; })] },
  xWhy: { steps: [room(2), pay(2, H("KS 9H", 260, { result: "win", paid: 520 }), { dealer: ["9H2", "4S2", "KC2"] })], pause: 7500 },
  xSides: { steps: [bet(2, { can: canBet })], act: menu("Side bets") },
  sit: { steps: [room(3, {}, { youId: "w9" })] },
  sitFirst: { steps: [bet(0, {}, { youId: "w9" })] },
  watchFull: { steps: [room(6, { can: no }, { youId: "w9" })] },
  bet: { steps: [bet(4, { can: { ...no, dealer: true } })] },
  betChips: { steps: [bet(4)], act: async (page) => { await page.locator(".chipbtn").nth(1).click(); await page.locator(".chipbtn").nth(2).click(); await page.waitForTimeout(500); } },
  betPlaced: { steps: [edit(bet(4), (r) => { r.game.players[0].bet = 150; })] },
  play6: { steps: [room(6)] },
  play1: { steps: [room(1)] },
  split: { steps: [split(3)] },
  waiting: { steps: [room(6, { turn: { id: "p3", h: 0 }, can: no })] },
  win: { steps: [room(6), pay(6)] },
  blackjack: { steps: [room(2), pay(2, H("AS KH", 260, { result: "blackjack", paid: 650, d: 2 }))] },
  lose: { steps: [room(3), pay(3, H("KS 6H", 260, { result: "lose", paid: 0 }), { dealer: ["9H2", "10S2"] })], pause: 6500 },
  voided: { steps: [room(3), edit(pay(3, null, { voided: true }), (r) => r.game.players.forEach((x) => { x.hands = x.hands.map((y) => ({ ...y, result: "push", paid: y.bet })); }))] },
  nextShoe: { steps: [bet(3, { settings: { ...SET, decks: 6 } })], act: menu("Table setup"), wants: /6 decks start with the next shoe/ },
  push: { steps: [room(3), pay(3, H("KS 7H", 260, { result: "push", paid: 260 }))] },
  broke: { steps: [edit(bet(3, { can: { ...no, rebuy: true } }), (r) => Object.assign(r.game.players[0], { chips: 0, bet: 0 }))] },
  brokeShut: { steps: [edit(bet(3, { settings: { ...SET, rebuy: false } }), (r) => Object.assign(r.game.players[0], { chips: 0, bet: 0 }))] },
  newShoe: { steps: [pay(4, null, shoe2), bet(4, { shuffled: true, ...ended() })], pause: 700 },
  setupHost: { steps: [bet(3)], act: menu("Table setup") },
  setupGuest: { steps: [bet(3, {}, { hostId: "p1" })], act: menu("Table rules") },
  menu: { steps: [bank(room(5), "p2")], act: menu() },
  fair: { steps: [bet(6, { ...shoe2, shoe: { left: 208, total: 208 } }), room(6, shoe2), bet(6, ended())], act: menu("Check the shuffle"), wants: /The cards fit the seal/ },
  fairLate: { steps: [room(6, shoe2), bet(6, ended())], act: menu("Check the shuffle"), wants: /part way/ },
  unfair: { steps: [room(6, shoe2), bet(6, ended([...ORDER.slice(0, 3), ORDER[4], ORDER[3], ...ORDER.slice(5)]))], act: menu("Check the shuffle"), wants: /did not pass/ },
  askDealer: { steps: [bet(4, { can: { ...no, dealer: true } })], act: async (page) => { await page.click(".take"); await page.waitForTimeout(250); } },
  dealerBets: { steps: [bank(bet(4, { can: { ...no, deal: "start" } }), "p0")] },
  dealerWaits: { steps: [bank(room(4, { turn: { id: "p1", h: 0 }, can: no }), "p0")] },
  dealerTurns: { steps: [bank(room(4, { phase: "dealer", turn: null, can: { ...no, deal: "turn" } }), "p0")] },
  dealerDraws: { steps: [bank(room(4, { phase: "dealer", turn: null, dealer: ["9H2", "4S2"], can: { ...no, deal: "draw" } }), "p0")] },
  dealerPays: { steps: [bank(room(4, { phase: "dealer", turn: null, dealer: ["9H2", "8S2"], can: no }), "p0"), bank(pay(4), "p0", 4110)] },
  dealerOther: { steps: [bank(room(5), "p2")] },
  dealerOtherBet: { steps: [bank(bet(5, { coverLeft: 3600 }), "p2")] },
  lowCover: { steps: [bank(bet(5, { coverLeft: 240 }), "p2", 610)] },
  noCover: { steps: [bank(bet(5, { coverLeft: 0 }), "p2", 310)] },
  oldServer: { steps: [room(6, {}, { old: true })] },
  oldBet: { steps: [bet(3, {}, { old: true })] },
};
const SIZES = [[375, 812], [320, 568], [812, 375], [1440, 900]];
const jobs = Object.entries(SCENES).flatMap(([name, s]) => SIZES.map((size) => [name, s, size])).filter(([n, , s]) => new RegExp(only).test(`${n}-${s[0]}`));
const done = [], heads = {};

async function one([name, s, [width, height]]) {
  const page = await (await k.browser.newContext({ viewport: { width, height }, isMobile: width < 1000, hasTouch: width < 1000, deviceScaleFactor: width < 1000 ? 2 : 1 })).newPage();
  const bad = watch(page); let sock;
  await page.routeWebSocket(/\/ws/, (ws) => { sock = ws; ws.onMessage((m) => { if (JSON.parse(m).t !== "hello") return; ws.send(JSON.stringify({ t: "welcome", id: "p0", token: "tok", now: Date.now() })); ws.send(JSON.stringify({ t: "state", now: Date.now(), room: s.steps[0] })); }); });
  await page.goto(k.base + "/b/fixture1");
  await page.waitForFunction(() => window.__scene, null, { timeout: 20000 });
  await page.waitForTimeout(900);
  for (const r of s.steps.slice(1)) { sock.send(JSON.stringify({ t: "state", now: Date.now(), room: r })); await page.waitForTimeout(s.pause ?? 1900); }
  if (s.act) await s.act(page);
  const file = `bj-${name}-${width}.png`;
  await page.screenshot({ path: path.join(SHOTS, file) });
  const faults = await page.evaluate(() => {
    const out = [], box = (e) => e.getBoundingClientRect(), shown = (e) => { const b = box(e); return b.width > 0 && b.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
    const hit = (a, b) => a.left < b.right - 2 && b.left < a.right - 2 && a.top < b.bottom - 2 && b.top < a.bottom - 2;
    const open = document.querySelector(".menu");
    const dock = box(document.querySelector(".dock")), bar = box(document.querySelector(".bar"));
    // Labels on the felt: not on each other, not under the bar or the dock, not off the screen.
    const marks = [...document.querySelectorAll(".pill,.tag,.take,.stake")].filter(shown).map((e) => [e.textContent, box(e)]);
    marks.forEach(([n, a], i) => { marks.slice(i + 1).forEach(([m, b]) => { if (hit(a, b)) out.push(`${n} x ${m}`); }); if (hit(a, dock)) out.push(n + " x dock"); if (hit(a, bar)) out.push(n + " x bar"); if (a.left < 0 || a.right > innerWidth) out.push(n + " off"); });
    if (hit(bar, dock)) out.push("bar x dock");
    if (dock.bottom > innerHeight + 1 || dock.left < -1 || dock.right > innerWidth + 1) out.push("dock off screen");
    // Nothing spills out of the dock's fixed space.
    const body = document.querySelector(".body");
    if (body) for (const e of body.children) { const a = box(e), b = box(body); if (a.top < b.top - 1 || a.bottom > b.bottom + 1 || a.left < b.left - 1 || a.right > b.right + 1) out.push("spills " + e.className); }
    // Words that do not fit.
    for (const e of document.querySelectorAll(".btn,.pick,.head,.head strong,.shout,.rules,.row,.step b,.sit .bring,.body .line")) if (shown(e) && (e.scrollWidth > e.clientWidth + 1 || (e.matches(".line,.shout") && e.scrollHeight > e.clientHeight + 1))) out.push("cut " + e.className + ": " + e.textContent);
    // Things to press: 44 or more each way, and reachable.
    for (const e of document.querySelectorAll("button, input")) {
      if (!shown(e) || (open && !open.contains(e))) continue;
      const a = box(e);
      if (a.height < 43.5 || a.width < 43.5) out.push(`small ${e.textContent || e.id} ${Math.round(a.width)}x${Math.round(a.height)}`);
      if (a.left < -1 || a.right > innerWidth + 1 || (!open && (a.top < -1 || a.bottom > innerHeight + 1))) out.push("off " + e.textContent);
    }
    if (open && open.scrollWidth > open.clientWidth + 1) out.push("menu scrolls sideways");
    return { out, head: document.querySelector(".head")?.getBoundingClientRect().top ?? null, text: open?.textContent ?? "" };
  });
  if (s.wants && !s.wants.test(faults.text)) faults.out.push("missing " + s.wants);
  if (faults.head !== null) (heads[width] ??= []).push([name, Math.round(faults.head)]);
  const rules = await audit(page, false);
  console.log(name, width, [...new Set([...faults.out, ...rules, ...bad])].join(" | ") || "clean");
  done.push([name, width, height, file]);
  await page.context().close();
}
const lanes = Array.from({ length: 2 }, async () => { while (jobs.length) await one(jobs.shift()).catch((e) => console.log("FAILED", e.message.split("\n")[0])); });
await Promise.all(lanes);

// The head of the dock stays where it is from phase to phase.
for (const [width, list] of Object.entries(heads)) { const tops = new Set(list.map(([, y]) => y)); if (tops.size > 1) console.log("head moves at", width, list.map(([n, y]) => `${n} ${y}`).join(", ")); }

// One sheet per size, to look at everything at once.
for (const [width, height] of SIZES) {
  const list = done.filter((d) => d[1] === width).sort((a, b) => Object.keys(SCENES).indexOf(a[0]) - Object.keys(SCENES).indexOf(b[0]));
  if (list.length < Object.keys(SCENES).length) continue; // only a whole run makes a sheet
  const w = width > height ? 420 : 230;
  writeFileSync(path.join(SHOTS, "sheet.html"), `<body style="margin:0;background:#222;color:#fff;font:12px sans-serif;display:flex;flex-wrap:wrap;gap:10px;padding:10px;width:${(w + 10) * (width > height ? 4 : 7)}px">${list.map((d) => `<figure style="margin:0"><img src="${d[3]}" width="${w}"><figcaption>${d[0]}</figcaption></figure>`).join("")}</body>`);
  const page = await (await k.browser.newContext({ viewport: { width: 1700, height: 900 } })).newPage();
  await page.goto("file://" + path.join(SHOTS, "sheet.html"));
  await page.screenshot({ path: path.join(SHOTS, `bj-sheet-${width}.png`), fullPage: true });
  await page.context().close();
}
await k.done();
