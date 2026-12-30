// Side bets, insurance and several hands, played through the real page.
//   node test/bj-extras-play.mjs stacked        the real rules with a shoe laid out on purpose: every moment comes up
//   node test/bj-extras-play.mjs real [url] [s] the real server, a laptop, a phone and a bot
import { setup, watch } from "./ui-kit.mjs";
import * as E from "../src/blackjack.js";
import { freshCards } from "../src/fair.js";
const k = await setup(), bad = [], what = process.argv[2] ?? "stacked";
const look = (p) => p.evaluate(() => ({ head: document.querySelector(".head strong")?.textContent ?? "", btns: [...document.querySelectorAll(".moves .btn:not(:disabled)")].map((e) => e.firstChild.textContent), shout: document.querySelector(".shout")?.textContent ?? "", sum: document.querySelector(".shout span")?.textContent ?? "", bank: document.querySelector(".bank")?.textContent ?? "", now: document.querySelector(".pill.now")?.textContent ?? "", spots: [...document.querySelectorAll(".spot")].map((e) => e.textContent) }));
const num = (s) => Number((s.match(/([\d,]+)\s*chips/)?.[1] ?? "NaN").replace(/,/g, ""));
const press = (p, t) => p.locator(".moves .btn", { hasText: t }).first().click({ timeout: 2500 });
/** One tap for the hands, chips on the hand, chips on both side bets. */
async function bet(p, hands, side = true) {
  await p.locator(".spot").nth(hands - 1).click(); await p.waitForTimeout(80); await p.locator(".chipbtn").nth(1).click();
  if (side) await p.locator(".spot", { hasText: "Side bets" }).click();
  if (side) for (const n of ["Pairs", "21+3"]) { await p.locator(".spot", { hasText: n }).click(); await p.locator(".chipbtn").nth(0).click(); }
  await p.waitForTimeout(150); await press(p, /^Bet /);
}
if (what === "stacked") {
  // Round 1: a perfect pair and a blackjack, against a dealer blackjack. Round 2: an ace without one, and an eight pair to split.
  const top = "8S AS AH 8S KS KD   8H 10C AD 8D 9C 7C 3C 2C".split(/\s+/);
  const g = E.createTable({ make: (n) => { const pool = freshCards(n); return [...top.map((c) => pool.splice(pool.findIndex((x) => x.slice(0, -1) === c), 1)[0]), ...pool]; } });
  E.addPlayer(g, "p0", 0, 1000);
  const page = await (await k.browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage(), logs = watch(page); let sock, was = "";
  const push = () => { const view = E.viewFor(g, "p0"), key = JSON.stringify(view); if (sock && key !== was) { was = key; sock.send(JSON.stringify({ t: "state", now: Date.now(), room: { id: "fixture1", hostId: "p0", youId: "p0", seats: [{ id: "p0", name: "Nia", bot: false, online: true, photo: null }], chat: [], log: [], game: view } })); } };
  await page.routeWebSocket(/\/ws/, (ws) => { sock = ws; ws.onMessage((raw) => {
    const m = JSON.parse(raw), now = Date.now(); let out = { ok: true };
    if (m.t === "hello") ws.send(JSON.stringify({ t: "welcome", id: "p0", token: "t", now }));
    else if (m.t === "bet") out = E.placeBet(g, "p0", m.amount, m); else if (m.t === "insure") out = E.insure(g, "p0", m.yes); else if (m.t === "act") out = E.act(g, "p0", m.move, { now });
    if (!out.ok) bad.push(`refused ${raw}: ${out.error}`); push(); }); });
  const beat = setInterval(() => { const now = Date.now(); E.planBets(g, { now, here: new Set(["p0"]) }); const due = E.nextDeadline(g); if (due && due <= now) E.tick(g, { now }); push(); }, 40);
  await page.goto(k.base + "/b/fixture1"); await page.waitForFunction(() => window.__scene, null, { timeout: 30000 });
  const seen = [], until = async (re, ms = 30000) => { for (const end = Date.now() + ms; Date.now() < end;) { const s = await look(page), t = `${s.head} | ${s.shout} | ${s.btns.join(",")}`; if (t !== seen.at(-1)) seen.push(t); if (re.test(t)) return s; await page.waitForTimeout(60); } bad.push(`never saw ${re}`); throw new Error(`never saw ${re}`); };
  const shot = (n) => page.screenshot({ path: `test/shots/bj-extras-${n}.png` });
  const p = g.players[0];
  try {
    await until(/Place your bet/); await bet(page, 2); await until(/Side bets \| Perfect pair/); await page.waitForTimeout(1500); await shot("side");
    await until(/Insure for 50/); await page.waitForTimeout(700); await shot("insure"); await press(page, "Insure");
    const s = await until(/Paying out|insurance|\+|Even|You /i); await page.waitForTimeout(3500); await shot("bj"); seen.push("result " + (await look(page)).shout);
    await until(/Place your bet/); const one = p.chips; await bet(page, 2, false); await until(/Insure for 50/); await press(page, "Insure"); await until(/Hand 1 of 2/); await page.waitForTimeout(400); await shot("lost");
    await press(page, "Split"); await until(/Hand 1 of 3/); await page.waitForTimeout(1600); await shot("split"); for (const n of [1, 2, 3]) { await until(new RegExp(`Hand ${n} of 3 .*Stand`)); await page.waitForTimeout(500); await press(page, "Stand"); }
    await until(/Place your bet/, 40000); await page.waitForTimeout(900);
    const shown = num((await look(page)).bank); if (shown !== p.chips) bad.push(`page says ${shown} chips, rules say ${p.chips}`);
    console.log(`chips 1000, then ${one}, then ${p.chips}`);
  } catch (e) { await shot("stuck"); bad.push(e.message.split("\n")[0]); }
  clearInterval(beat); console.log(seen.join("\n")); bad.push(...new Set(logs));
} else {
  const base = process.argv[3]?.startsWith("http") ? process.argv[3] : k.base, secs = Number(process.argv[4] ?? 70), t0 = Date.now();
  const { id } = await (await fetch(base + "/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"game":"blackjack"}' })).json();
  const people = [];
  for (const [name, width, height, hands] of [["Nia", 1280, 800, 3], ["Dev", 390, 844, 2]]) {
    const p = await (await k.browser.newContext({ viewport: { width, height }, isMobile: width < 1000, hasTouch: width < 1000 })).newPage();
    Object.assign(p, { n: name, want: hands, logs: watch(p), did: {}, rounds: 0, start: null, net: null, one: new Set() }); people.push(p);
    await p.goto(`${base}/b/${id}`); await p.waitForFunction(() => window.__scene, null, { timeout: 60000 }); await p.fill("#name", name); await p.click(".sit .solid"); await p.waitForSelector(".chips");
  }
  const [a] = people; await a.click("text=Menu"); await a.click("text=Add a bot"); await a.click("text=Close");
  const did = (p, w) => { p.did[w] = (p.did[w] ?? 0) + 1; };
  async function act(p) {
    const s = await look(p), money = num(s.bank);
    const m = s.head !== "Side bets" && s.sum.match(/([+−])([\d,]+)$/); if (s.shout && s.head !== "Side bets") p.net = m ? (m[1] === "+" ? 1 : -1) * Number(m[2].replace(/,/g, "")) : 0;
    if (s.head === "Side bets" && s.shout) p.one.add(s.shout);
    const open = s.spots.length && !s.btns.some((x) => x.startsWith("Bet "));
    if (open) {
      // The chips changed over the round by exactly what the result said.
      if (p.start != null && p.net != null) { p.rounds++; if (money - p.start !== p.net) bad.push(`${p.n}: said ${p.net}, chips went ${p.start} to ${money}`); }
      p.start = money; p.net = null;
      if (s.btns.includes("Get 1,000 more")) return;
      const same = s.btns.find((x) => x.startsWith("Same bet"));
      if (same && p.rounds % 2) { await press(p, "Same bet"); did(p, "same"); } else { await bet(p, p.want); did(p, "bet"); }
      await p.waitForTimeout(700);
    } else if (s.btns.some((x) => x.startsWith("Insure for"))) { await press(p, p.n === "Nia" ? "Insure" : "No thanks"); did(p, "insurance"); }
    else if (s.btns.some((x) => x.startsWith("Hit"))) { const n = parseInt(s.now.match(/(\d+)$/)?.[1] ?? "0"), t = s.btns.some((x) => x.startsWith("Split")) ? "Split" : n && n < 15 ? "Hit" : "Stand"; await press(p, t); did(p, t); await p.waitForTimeout(300); }
    if (s.btns.includes("Get 1,000 more")) { await press(p, "Get"); p.start = null; }
  }
  while (Date.now() - t0 < secs * 1000) { await Promise.all(people.map((p) => act(p).catch((e) => did(p, "missed tap")))); await a.waitForTimeout(200); }
  for (const p of people) { await p.screenshot({ path: `test/shots/bj-extras-real-${p.n}.png` }); console.log(p.n, p.rounds, "rounds", JSON.stringify(p.did), [...p.one].join("; ")); if (p.rounds < 2) bad.push(p.n + " too few rounds"); bad.push(...new Set(p.logs)); }
}
console.log(bad.length ? "FAULTS " + bad.join(" | ") : "Everything works"); await k.done(); process.exit(bad.length ? 1 : 0);
