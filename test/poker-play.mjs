// Real hands on the real server, played by tapping: a laptop, a phone and bots. node test/poker-play.mjs [url] [seconds] [--flat]
// First the taps that must never count: doubled, late, early, and on a button that has just changed.
import { readFileSync } from "node:fs";
import { setup, watch } from "./ui-kit.mjs";

const k = await setup(), base = process.argv[2]?.startsWith("http") ? process.argv[2] : k.base, secs = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 60);
const bad = [], check = (ok, what) => { if (!ok) bad.push(what); console.log(ok ? "  ok   " : "  FAULT", what); };

// ---- taps and decisions, with a made-up table ----
{
  const file = readFileSync("public/poker/index.html"), SET = { smallBlind: 5, bigBlind: 10, minBuy: 200, maxBuy: 2000, rebuy: true, turnTime: 30, autoStart: true };
  const make = (seq, call, o = {}) => ({ id: "fixture1", hostId: "p0", youId: "p0", chat: [], log: [], seats: ["Nia", "Dev"].map((name, i) => ({ id: "p" + i, name, bot: false, online: true, photo: null })),
    game: { hand: 3, phase: "bet", street: "flop", actionSeq: seq, settings: SET, button: "p1", blinds: {}, board: ["KD", "8C", "3S"], pots: [{ amount: 120, ids: ["p0", "p1"] }], toCall: call ?? 0, minTo: 10, turn: { id: call === null ? "p1" : "p0", deadline: Date.now() + 25000 }, lastAct: null, canShow: false, canRebuy: false, results: null, returned: null, proof: null, deadline: null,
      can: call === null ? null : { check: !call, call: !!call, callAmount: call, min: call ? Math.min(1000, call * 2) : 10, max: 1000, canRaise: true },
      players: [{ id: "p0", name: "Nia", spot: 0, chips: 1000, bet: 0, total: 60, state: "in", sittingOut: false, bought: 1000, cards: ["KS", "KH"], shown: false, handName: "Three of a kind, Kings", last: null }, { id: "p1", name: "Dev", spot: 1, chips: 900, bet: call ?? 0, total: 60, state: "in", sittingOut: false, bought: 1000, cards: [null, null], shown: false, handName: null, last: call ? "bet" : null }], ...o } });
  const page = await (await k.browser.newContext({ viewport: { width: 375, height: 812 } })).newPage(), logs = watch(page); let sock, sent = [];
  await page.addInitScript(() => localStorage.setItem("bluff.poker.flat", "1"));
  await page.route(/\/p\/fixture1$/, (r) => r.fulfill({ body: file, contentType: "text/html; charset=utf-8" }));
  await page.routeWebSocket(/\/ws/, (ws) => { sock = ws; ws.onMessage((t) => { const m = JSON.parse(t); if (m.t === "hello") { ws.send(JSON.stringify({ t: "welcome", id: "p0", token: "tok", now: Date.now() })); state(1, 40); } else if (m.t === "act") sent.push(m); }); });
  const state = (seq, call, o) => sock.send(JSON.stringify({ t: "state", now: Date.now(), room: make(seq, call, o) })), wait = (ms) => page.waitForTimeout(ms), got = () => JSON.stringify(sent.splice(0).map(({ t, ...m }) => m));
  const at = async (sel) => { const b = await page.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  await page.goto(k.base + "/p/fixture1"); await page.waitForSelector("#do-call"); await wait(700);
  const home = await at("#do-call");
  await page.mouse.dblclick(...home); await wait(100);
  check(got() === '[{"move":"call","hand":3,"seq":1}]', "a double tap on Call sends one call, for this hand and moment");
  await page.mouse.click(...home); state(1, 40); await wait(60); await page.mouse.click(...home); await wait(60);
  check(got() === "[]", "nothing more goes out until the table has answered, even when other news arrives");
  state(2, null); await wait(400);
  await page.mouse.click(...home); check(got() === "[]", "the buttons rest when it is not your turn");
  await page.mouse.move(...home); await page.mouse.down(); state(3, 40); await wait(400); await page.mouse.up(); await wait(50);
  check(got() === "[]", "a finger that went down before your turn does nothing when it lifts");
  await page.mouse.down(); state(5, 200); await wait(400); await page.mouse.up(); await wait(50);
  check(got() === "[]", "a finger that went down on Call 40 cannot call 200");
  state(6, 300); await page.waitForFunction(() => document.querySelector("#do-call b")?.textContent === "300"); await page.mouse.click(...home); await wait(50);
  check(got() === "[]", "a tap in the first moment after the price changed does nothing");
  await wait(320); await page.mouse.click(...home); await wait(50); check(got() === '[{"move":"call","hand":3,"seq":6}]', "a moment later the same tap counts");
  state(7, 40); await wait(400);
  // ---- raising ----
  const SPOTS = ["#do-fold", "#do-call", "#do-raise", ".dock", ".row1"], boxes = async () => JSON.stringify(await Promise.all(SPOTS.map((q) => page.locator(q).boundingBox())));
  const homes = await boxes(), same = async (what) => { const n = await boxes(); check(n === homes, what); if (n !== homes) console.log(homes, n); };
  const raise = () => page.textContent("#do-raise"), rx = await at("#do-raise"), all = await at("#ask-all");
  state(70, null); await wait(400); await same("nothing moves or changes size between their turn and yours"); state(71, 40); await wait(400);
  check((await raise()) === "Raise to140", `Raise starts at half the pot and says what it will do (${await raise()})`);
  await page.mouse.dblclick(...rx); await wait(100); check(got() === '[{"move":"raise","to":140,"hand":3,"seq":71}]', "a double tap on Raise to 140 sends one raise to 140");
  await page.mouse.click(...rx); await wait(60); check(got() === "[]", "and nothing more until the table has answered");
  state(72, 40); await wait(60); await page.mouse.click(...rx); await wait(60); check(got() === "[]", "a tap on Raise in the first moment of a new decision does nothing"); await wait(320);
  await page.click(".size:has-text('Pot') >> nth=-1"); await same("nothing moves when an amount is chosen"); check((await raise()) === "Raise to240", `Pot is a raise to 240 (${await raise()})`); check(got() === "[]", "choosing an amount sends nothing");
  await page.click("#other"); await wait(350); await same("nothing moves when the slider opens");
  await page.mouse.move(...rx); await page.mouse.down(); state(73, 200); await wait(400); await page.mouse.up(); await wait(50); check(got() === "[]" && (await raise()) === "Raise to400", "a finger that went down on Raise to 240 cannot raise to 400, and the old amount is gone");
  state(7, 40); await wait(400); await page.click("#other"); await wait(350);
  await page.fill("#typed", "137"); await page.click("#do-raise"); await wait(60);
  check(got() === "[]" && (await raise()) === "Raise to135", "an amount the table does not take is corrected and shown first, not sent"); await wait(320);
  await page.click("#do-raise"); await wait(60); check(got() === '[{"move":"raise","to":135,"hand":3,"seq":7}]', "then it goes out as the total");
  state(74, 40); await wait(400); await page.click("#other"); await page.fill("#typed", "30"); await page.click("#do-raise"); await wait(60); check(got() === "[]" && (await raise()) === "Raise to80", "too little becomes the smallest raise, and waits for a new tap");
  await page.fill("#typed", "998"); await page.click("#do-raise"); await wait(400); check(got() === "[]" && (await raise()) === "Raise to995", "nearly everything is never rounded up to everything");
  await page.click('[aria-label="10 more"]'); await wait(60); check((await raise()) === "Yes, all in1,000", "plus past the end asks for all in, by name"); await page.click('[aria-label="10 less"]'); await wait(60); check((await raise()) === "Raise to990", "and minus takes it back");
  // ---- all in: two taps, two places ----
  state(8, 40); await wait(400); await page.mouse.dblclick(...all); await wait(400); await page.mouse.dblclick(...all); await wait(100); check(got() === "[]", "tapping All in over and over only asks");
  await same("nothing moves when all in asks");
  const [yes, ask] = await Promise.all(["#do-raise", "#ask-all"].map((q) => page.locator(q).boundingBox())); check(yes.y >= ask.y + ask.height && (await raise()) === "Yes, all in1,000", "the yes is not where the question was");
  await page.click("text=Go back"); await wait(60); check((await raise()) === "Raise to140", "Go back is one tap"); await wait(320);
  await page.click("#ask-all"); await wait(20); await page.mouse.click(...rx); await wait(60); check(got() === "[]", "a yes in the first moment, too fast to be read, does not count"); await wait(320);
  await page.click("#ask-all"); await page.mouse.move(...rx); await page.mouse.down(); state(81, 60); await wait(400); await page.mouse.up(); await wait(60); check(got() === "[]" && (await raise()) === "Raise to180", "a yes held into the next decision is dropped");
  await page.click("#ask-all"); await wait(350); await page.click("#do-raise"); await wait(60); check(got() === '[{"move":"raise","to":1000,"hand":3,"seq":81}]', "All in, then yes: two taps put it all in");
  state(82, 700); await wait(400); check(await page.locator("#do-raise").isDisabled(), "when the only raise is all in, Raise rests"); await page.mouse.dblclick(...rx); await wait(60); check(got() === "[]", "and cannot be tapped"); await page.click("#ask-all"); await wait(350); await page.click("#do-raise"); await wait(60); check(got() === '[{"move":"raise","to":1000,"hand":3,"seq":82}]', "it takes the same two taps");
  state(83, 0); await wait(400); check((await raise()) === "Bet60", `with nothing to call it is a bet (${await raise()})`); await page.click(".size >> nth=0"); check((await raise()) === "Bet60", "half of 120 is 60"); await wait(320); await page.click("#do-raise"); await wait(60); check(got() === '[{"move":"raise","to":60,"hand":3,"seq":83}]', "and goes out as the total");
  state(84, 40, { street: "preflop", board: [] }); await wait(400); check((await page.textContent(".sizes")).startsWith("2.5x1003x120"), "before the flop the sizes are 2.5 and 3 times the bet");
  { const box = await (await page.click("#other"), await wait(350), page.locator("#range")).boundingBox(); await page.mouse.move(box.x + 16, box.y + 22); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2, box.y + 22, { steps: 5 }); await page.mouse.up(); const n = Number((await raise()).replace(/\D/g, "")); check(n > 80 && n < 1000 && n % 5 === 0, `the slider gives amounts the table takes (${n})`); await page.mouse.move(box.x + box.width / 2, box.y + 22); await page.mouse.down(); await page.mouse.move(box.x + box.width + 20, box.y + 22, { steps: 5 }); await page.mouse.up(); check((await raise()) === "Yes, all in1,000" && got() === "[]", "the end of the slider is all in, by name, and sends nothing"); }
  state(9, 1000); await wait(400); check((await page.textContent("#do-call")) === "Call, all in1,000" && await page.locator("#ask-all").count() === 1, "a call for everything says so"); await page.click("#do-call"); await wait(60); check(got() === '[{"move":"call","hand":3,"seq":9}]', "and needs no second yes");
  // early choices
  const dev = (bet) => ({ toCall: bet, players: [{ ...make(1, 0).game.players[0] }, { ...make(1, 0).game.players[1], bet, last: bet ? "bet" : null }] });
  state(10, null, dev(0)); await wait(400); await page.click("#early-fold"); state(11, 0); await wait(120); check(got() === '[{"move":"check","hand":3,"seq":11}]', "Check or fold checks when checking is free");
  state(12, null, dev(0)); await wait(400); await page.click("#early-fold"); state(13, 60); await wait(120); check(got() === "[]" && (await page.textContent(".head")).startsWith("The bet went up"), "Check or fold is dropped when somebody bets after it was chosen");
  state(14, null, dev(60)); await wait(400); await page.click("#early-fold"); state(15, 60); await wait(120); check(got() === '[{"move":"fold","hand":3,"seq":15}]', "Check or fold folds to a bet that was already there");
  state(16, null, dev(60)); await wait(400); await page.click("#early-call"); state(17, 60); await wait(120); check(got() === '[{"move":"call","hand":3,"seq":17}]', "Call any calls the price it was chosen at");
  state(18, null, dev(60)); await wait(400); await page.click("#early-call"); state(19, 300); await wait(120); check(got() === "[]", "Call any is dropped when the price goes up");
  state(20, null, dev(60)); await wait(400); await page.click("#early-call"); state(21, 0, { street: "turn", board: ["KD", "8C", "3S", "2D"] }); await wait(120); check(got() === "[]", "an early choice never lasts into the next street");
  // keys
  state(22, 40); await wait(400); await page.keyboard.press("r"); await wait(350); await page.keyboard.press("ArrowUp"); await page.keyboard.press("ArrowUp"); await page.keyboard.press("Enter"); await wait(60); check(got() === '[{"move":"raise","to":160,"hand":3,"seq":22}]', "R, up, up, Enter raises by two big blinds more");
  state(23, 40); await wait(400); await page.keyboard.down("c"); await page.keyboard.down("c"); await page.keyboard.up("c"); await wait(60); check(got() === '[{"move":"call","hand":3,"seq":23}]', "C calls once, held or not");
  state(24, 40); await wait(400); await page.keyboard.press("f"); await wait(60); check(got() === '[{"move":"fold","hand":3,"seq":24}]', "F folds");
  state(25, 40); await wait(400); await page.keyboard.press("r"); await wait(60); await page.keyboard.press("r"); await page.keyboard.press("r"); await wait(60); check(got() === "[]" && (await page.locator("#range").count()), "R only opens the amount"); await page.keyboard.press("Escape"); check(!(await page.locator("#range").count()), "Escape closes it"); await page.keyboard.press("Enter"); check(got() === "[]", "Enter alone never raises"); await page.keyboard.press("a"); await page.keyboard.press("a"); await page.keyboard.press("Enter"); await wait(60); check(got() === "[]", "A asks for all in, and an Enter too fast to be meant does nothing"); await wait(320); await page.keyboard.press("Enter"); await wait(60); check(got() === '[{"move":"raise","to":1000,"hand":3,"seq":25}]', "A, then Enter: all in from the keyboard"); state(26, 40); await wait(400);
  await page.click("#menu"); for (let i = 0; i < 40; i++) await page.keyboard.press("Tab"); check(await page.evaluate(() => !!document.activeElement.closest(".menu")), "Tab stays inside an open menu"); await page.keyboard.press("c"); check(got() === "[]", "keys do not play while the menu is open"); await page.keyboard.press("Escape"); check(await page.evaluate(() => document.activeElement.id === "menu"), "Escape closes it and goes back to the Menu button");
  // who won: large in the middle, readable into the next hand, never in the way of a move
  const won = { phase: "pay", street: "river", turn: null, pots: [], results: [{ pot: 0, amount: 480, winners: [{ id: "p1", amount: 480, name: "Flush, Ace high", best: [] }] }] }, text = (q) => page.locator(q).textContent({ timeout: 1500 }).catch(() => "");
  state(30, null, won); await wait(400); check((await text(".labels .result")) === "Dev wins480Flush, Ace high", `the result says who, how much and with what (${await text(".labels .result")})`);
  await wait(3500); check(await page.locator(".labels .result").count() === 1, "it does not go away by itself");
  state(31, 40, { hand: 4, street: "preflop", board: [], pots: [] }); await page.waitForSelector(".lasthand", { timeout: 5000 }).catch(() => {}); await wait(400); check(/Dev won 480/.test(await text(".lasthand")), "the next hand has begun and the last result can still be read"); await same("nothing in the dock moves for it");
  await page.mouse.click(...home); await wait(60); check(got() === '[{"move":"call","hand":4,"seq":31}]', "and it never delays a move");
  await page.click(".lasthand"); await wait(60); check(await page.locator(".lasthand").count() === 0, "a tap closes it"); await page.click("#menu"); check(/Dev won 480, Flush, Ace high/.test(await text(".lastpots")), "the menu still has it"); await page.keyboard.press("Escape");
  state(32, null, { ...won, hand: 5 }); await wait(400); await page.click(".labels .result"); await wait(60); check(await page.locator(".result").count() === 0, "a tap closes the large result too");
  state(33, null, { ...won, hand: 6 }); await wait(300); state(34, 0, { hand: 7 }); await wait(300); check(await page.locator(".lasthand, .result").count() === 0, "shared cards never lie under an old result"); got();
  sock.close(); await wait(200); check(!logs.length, "no errors in the console " + [...new Set(logs)].join(" | ")); await page.context().close();
}

// ---- the real thing ----
const made = await fetch(base + "/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"game":"poker"}' }), { id } = await made.json();
if (!made.ok) { console.log("The server has no poker table yet."); await k.done(); process.exit(1); }
const OTHER = process.argv.find((a) => a.startsWith("--scene="))?.slice(8); // as in poker-look: a table that is still being made
const open = async (name, width, height) => {
  const ctx = await k.browser.newContext({ viewport: { width, height }, isMobile: width < 1000, hasTouch: width < 1000, deviceScaleFactor: 1 }), p = await ctx.newPage();
  Object.assign(p, { n: name, logs: watch(p), hands: new Set(), wins: new Set(), moves: {}, sizes: 0 });
  if (process.argv.includes("--flat")) await p.addInitScript(() => localStorage.setItem("bluff.poker.flat", "1")); // the table without 3D
  if (OTHER) await p.route(/poker\/(scene|kit)\.js$/, (r) => r.fulfill({ body: readFileSync(`${OTHER}/${r.request().url().split("/").at(-1)}`), contentType: "text/javascript" }));
  await p.goto(`${base}/p/${id}`); await p.waitForFunction(() => window.__scene, null, { timeout: 60000 });
  await p.fill("#name", name); await p.click(".sit .go"); await p.waitForSelector(".head");
  return p;
};
const a = await open("Nia", 1280, 800);
const itself = async (yes) => { await a.click("#menu"); await a.click("text=Table settings"); await a.click(`[aria-label="Deals by itself"] >> text=${yes}`); await a.waitForTimeout(300); await a.keyboard.press("Escape"); };
await itself("No"); const b = await open("Dev", 390, 844);
for (let i = 0; i < 3; i++) { await a.click("#menu"); await a.click(".menu >> text=Add a bot"); await a.waitForTimeout(150); await a.click(".menu .shut"); }
const faults = () => {
  const out = [], hit = (x, y) => x.left < y.right - 2 && y.left < x.right - 2 && x.top < y.bottom - 2 && y.top < x.bottom - 2;
  const e = [...document.querySelectorAll(".tag, .pot, .stake, .handname, .labels .result, .lasthand, .btn.empty")].filter((x) => getComputedStyle(x).visibility !== "hidden").map((x) => [x.textContent, x.getBoundingClientRect()]);
  e.forEach(([n, x], i) => e.slice(i + 1).forEach(([m, y]) => { if (hit(x, y)) out.push(`overlap: ${n} x ${m}`); }));
  for (const x of document.querySelectorAll(".moves .btn, .fit, .head strong, .result strong, .result b, .tell")) if (x.scrollWidth > x.clientWidth + 1 || x.scrollHeight > x.clientHeight + 2) out.push("cut: " + x.textContent);
  return out;
};
const look = (p) => p.evaluate(() => ({ head: document.querySelector(".head")?.textContent ?? "", hand: document.querySelector(".rules")?.textContent, result: document.querySelector(".result")?.textContent, on: [...document.querySelectorAll(".dock .btn:not(:disabled), .dock .early")].map((e) => e.id || e.textContent) }));
async function act(p) {
  const s = await look(p); p.hands.add(s.hand); if (s.result) p.wins.add(s.hand + s.result);
  for (const f of await p.evaluate(faults)) p.odd = (p.odd ?? new Set()).add(f);
  const click = (sel, as) => p.locator(sel).first().click({ timeout: 1200 }).then(() => { p.moves[as] = (p.moves[as] ?? 0) + 1; return true; }, () => false), r = Math.random();
  if (s.head.startsWith("Put in all")) { await p.waitForTimeout(300); await click(r < 0.6 ? "#do-raise" : "text=Go back", r < 0.6 ? "all in" : "go back"); }
  else if (s.on.includes("ask-all") && r < 0.05) await click("#ask-all", "all in?");
  else if (s.on.includes("do-raise") && r < 0.27) { if (r < 0.2) await click(".size:not(:disabled) >> nth=0", "size"); await p.waitForTimeout(300); if (!(await look(p)).head.startsWith("Put in all")) await click("#do-raise", "raise"); }
  else if (s.on.includes("do-call") && r < 0.85) await click("#do-call", "call or check");
  else if (s.on.includes("do-fold")) await click("#do-fold", "fold");
  else if (s.on.includes("early-fold") && r < 0.12) await click(r < 0.05 ? "#early-fold" : "#early-call", "early");
  else if (s.on.some((x) => x.startsWith("Buy in for"))) await click("text=Buy in for", "buy in");
  else if (s.on.includes("I am back")) await click("text=I am back", "back");
  else if (s.on.includes("Show my cards") && r < 0.5) await click("text=Show my cards", "show");
}
check(await b.locator("text=Waiting for Nia to deal").waitFor({ timeout: 6000 }).then(() => true, () => false), "without deals by itself, everybody else sees who deals");
check((await b.locator("#do-deal").count()) === 0, "only the host has the Deal button");
await a.waitForTimeout(400); await a.screenshot({ path: "test/shots/poker-live-deal.png" }); await a.dblclick("#do-deal");
check(await b.waitForFunction(() => /Hand 1$/.test(document.querySelector(".rules")?.textContent ?? ""), null, { timeout: 6000 }).then(() => true, () => false), "Deal the hand begins one hand, even with a double tap");
await itself("Yes");
const t0 = Date.now(); let fresh = 0, shots = 0, out = false;
while (Date.now() - t0 < secs * 1000) {
  await Promise.all([act(a), act(b)]); await a.waitForTimeout(260);
  const t = (Date.now() - t0) / secs / 1000;
  if (t > (shots + 1) / 7 && shots < 6) { shots++; for (const [p, n] of [[a, "a"], [b, "b"]]) await p.screenshot({ path: `test/shots/poker-live-${n}${shots}.png` }).catch(() => console.log("no picture, the machine is too busy")); }
  if (t > 0.4 && !fresh++) { await b.reload(); await b.waitForSelector(".bank", { timeout: 20000 }).catch(() => bad.push("lost the seat after a refresh")); }
  if (t > 0.5 && !b.sat && !(await b.locator("text=I am back").count()) && (out = (out || 0) + 1) < 9) { /* out of chips there is nothing to sit out with: then a little later again */ await b.click("#menu"); await b.click("text=/^Sit out$/", { timeout: 1500 }).then(() => b.locator("text=Fold and sit out?").click({ timeout: 700 }), () => {}).catch(() => {}); if (await b.locator(".menu").count()) await b.click(".menu .shut"); b.sat = await b.locator("text=I am back").waitFor({ timeout: 4000 }).then(() => true, () => false); }
}
for (const p of [a, b]) {
  console.log(p.n, p.hands.size, "hands seen,", p.wins.size, "results,", JSON.stringify(p.moves));
  if (p.hands.size < 3) bad.push(p.n + " saw too few hands");
  bad.push(...new Set(p.logs), ...(p.odd ?? []));
}
check(b.sat, "sitting out and coming back works");
await a.click("#menu"); await a.click("text=/^(Check the shuffle|Shuffle check: hand \\d+ passed)$/"); const verdict = await a.textContent(".verdict"); check(/came from the right places/.test(verdict), "the shuffle check passes: " + verdict);
await a.screenshot({ path: "test/shots/poker-live-fair.png" });
console.log(bad.length ? "FAULTS\n" + bad.join("\n") : "Everything works"); await k.done(); process.exit(bad.length ? 1 : 0);
