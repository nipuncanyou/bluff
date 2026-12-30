// The table always comes to rest matching the last view, however the views arrive: node test/bj-chips-rest.mjs [rounds]
// Real rounds are played on the engine with a made-up clock; the page is sent the views in bursts, many of them skipped.
// Also checked at four screen sizes: your own cards stay on screen while the camera is down over a blackjack.
import { setup, watch } from "./ui-kit.mjs";
import * as E from "../src/blackjack.js";
const k = await setup(), rounds = Number(process.argv[2] ?? 8), faults = [];
let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const ids = ["p0", "p1", "p2", "p3"], seats = ids.map((id, i) => ({ id, name: ["Nia", "Riya", "Dev", "Tara"][i], bot: false, online: true, photo: null }));
const g = E.createTable({}); ids.forEach((id, i) => E.addPlayer(g, id, i));
let now = 1000;
const wrap = () => ({ id: "fixture1", hostId: "p0", youId: "p0", seats, chat: [], log: [], game: { ...E.viewFor(g, "p0"), deadline: null } });
const views = [];
for (let r = 0; r < rounds; r++) {
  for (const p of g.players) { if (p.chips < 50) p.chips += 1000; const hands = 1 + Math.floor(rnd() * 3), side = () => (rnd() < 0.5 ? 10 : 0); E.placeBet(g, p.id, [10, 50, 120, 260][Math.floor(rnd() * 4)], { hands, pair: side(), three: side() }).ok || E.placeBet(g, p.id, 10); }
  E.planBets(g, { now, here: new Set(ids) });
  views.push(wrap());
  for (let step = 0; step < 80; step++) {
    if (g.phase === "insure") for (const p of g.players) if (rnd() < 0.5) E.insure(g, p.id, rnd() < 0.6);
    if (g.phase === "play") { const v = E.viewFor(g, g.turn.id), c = v.can, m = c.split && rnd() < 0.6 ? "split" : c.double && rnd() < 0.3 ? "double" : rnd() < 0.5 ? "hit" : "stand"; now += 400; E.act(g, g.turn.id, m, { now }); }
    else { now = Math.max(now, E.nextDeadline(g) ?? now + 500); E.tick(g, { now }); }
    views.push(wrap());
    if (g.phase === "bet" && step > 1) break;
  }
}
const sizes = [[1440, 900], [375, 812], [320, 568], [812, 375]];
for (const [width, height] of sizes) {
  const phone = width < 1000, page = await (await k.browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone })).newPage(), bad = watch(page); let sock;
  await page.routeWebSocket(/\/ws/, (ws) => { sock = ws; ws.onMessage((m) => { if (JSON.parse(m).t !== "hello") return; ws.send(JSON.stringify({ t: "welcome", id: "p0", token: "tok", now: Date.now() })); ws.send(JSON.stringify({ t: "state", now: Date.now(), room: views[0] })); }); });
  await page.goto(k.base + "/b/fixture1"); await page.waitForFunction(() => window.__scene?.state, null, { timeout: 20000 }); await page.waitForTimeout(800);
  const send = (room) => sock.send(JSON.stringify({ t: "state", now: Date.now(), room }));
  if (width === 1440) {
    // The random run: views in bursts, about a third skipped, with a stop to compare at every play or bet view now and then.
    let checks = 0;
    for (let i = 1; i < views.length; i++) {
      if (rnd() < 0.35 && i < views.length - 1) continue;
      send(views[i]); await page.waitForTimeout(rnd() < 0.5 ? 15 : 60 + rnd() * 500);
      const v = views[i].game;
      if (!((v.phase === "play" || v.phase === "bet") && (rnd() < 0.2 || i === views.length - 1))) continue;
      await page.waitForFunction(() => window.__scene.idle(), null, { timeout: 15000 }).catch(() => faults.push(`view ${i}: never came to rest`));
      const st = await page.evaluate(() => window.__scene.state());
      const want = new Set([...v.players.flatMap((p) => p.hands.flatMap((h) => h.cards)), ...v.dealer.map((c) => c ?? "hole")].filter((c) => !st.taken.includes(c)));
      const have = new Set(st.cards.map((c) => c.k));
      for (const c of want) if (!have.has(c)) faults.push(`view ${i} ${v.phase}: card ${c} missing`);
      for (const c of st.cards) { if (!want.has(c.k)) faults.push(`view ${i} ${v.phase}: card ${c.k} left behind`); else if (!c.to || Math.hypot(c.x - c.to.x, c.z - c.to.z) > 0.01 || Math.abs(c.flip - c.to.flip) > 0.01 || c.y > 0.2) faults.push(`view ${i}: card ${c.k} not in its place`); }
      const half = (p, n) => p.hands.slice(0, n).filter((h) => h.box === p.hands[n].box).length;
      const bets = new Map(v.players.flatMap((p) => [...(p.hands.length ? p.hands.map((h, n) => [`bet:${p.id}:${h.box}.${half(p, n)}`, h.bet]) : p.bet ? Array.from({ length: p.boxes }, (_, n) => [`bet:${p.id}:${n}.0`, p.bet]) : []),
        ...(p.hands.length ? p.extras : p.bet ? Array.from({ length: p.boxes }, () => p) : []).flatMap((x, n) => [["pair", x.done], ["three", x.done], ["ins", x.insDone]].filter(([, over]) => !over).map(([kind]) => [`${kind}:${p.id}:${n}`, x[kind] ?? 0]))]).filter(([, b]) => b));
      for (const [key, bet] of bets) { const s = st.stacks.find((x) => x.k === key); if (!s) faults.push(`view ${i} ${v.phase}: no chips for ${key}`); else if (s.sum !== bet && bet < 30000) faults.push(`view ${i}: ${key} shows ${s.sum}, bet is ${bet}`); else if (s.off > 0.01) faults.push(`view ${i}: ${key} chips not in their place`); }
      for (const s of st.stacks) if (!bets.has(s.k)) faults.push(`view ${i} ${v.phase}: chips ${s.k} left behind`);
      if (Math.abs(st.cam.push) + Math.abs(st.cam.low) + Math.abs(st.cam.z) > 0.001) faults.push(`view ${i}: camera not back (${JSON.stringify(st.cam)})`);
      checks++;
    }
    console.log(`random run: ${views.length} views, ${checks} stops compared`);
  }
  // A blackjack of your own: while the camera is down, the cards and their total must be inside the screen and above the dock.
  const H = (cards, o = {}) => ({ cards, bet: 260, over: false, result: null, paid: 0, ...o }), no = { hit: false, stand: false, double: false, split: false };
  const mine = (game) => ({ id: "fixture1", hostId: "p0", youId: "p0", seats: seats.slice(0, 2), chat: [], log: [], game: { round: 900, turn: null, deadline: null, can: no, dealer: ["9H7", null], players: [{ id: "p0", spot: 0, chips: 1200, bet: 260, last: 50, hands: [H(["AS7", "KH7"])] }, { id: "p1", spot: 1, chips: 900, bet: 50, last: 50, hands: [{ ...H(["9C7", "8D7"]), bet: 50 }] }], ...game } });
  send(mine({ phase: "bet", round: 899, dealer: [], players: mine({}).game.players.map((p) => ({ ...p, hands: [] })) })); await page.waitForTimeout(1500);
  const watchCam = async (label, ms) => {
    let deep = 0;
    for (const end = Date.now() + ms; Date.now() < end;) {
      const r = await page.evaluate(() => { const s = window.__scene, at = s.where("p0"), dock = document.querySelector(".dock").getBoundingClientRect(), pill = document.querySelector('.pill[data-at="p0"]')?.getBoundingClientRect(); return { push: s.state().cam.push, tag: at.tag, total: at.total, dock: dock.top, pill: pill && [pill.left, pill.top, pill.right, pill.bottom] }; });
      deep = Math.max(deep, r.push);
      if (r.tag.y > r.dock + 1 || r.total.y < 52 || r.tag.x < 20 || r.tag.x > width - 20) faults.push(`${width}x${height} ${label}: own cards leave the screen (${Math.round(r.tag.y)} of ${Math.round(r.dock)})`);
      if (r.pill && (r.pill[0] < 0 || r.pill[2] > width || r.pill[1] < 48)) faults.push(`${width}x${height} ${label}: own total off screen`);
      await page.waitForTimeout(60);
    }
    if (deep < 0.15) faults.push(`${width}x${height} ${label}: the camera never came down (${deep.toFixed(2)})`);
  };
  send(mine({ phase: "deal" })); await watchCam("deal", 3200);
  send(mine({ phase: "pay", dealer: ["9H7", "8S7"], players: mine({}).game.players.map((p, i) => ({ ...p, hands: [i ? { ...p.hands[0], result: "lose" } : { ...p.hands[0], result: "blackjack", paid: 650 }] })) })); await watchCam("pay", 4600);
  await page.waitForTimeout(1500);
  const cam = await page.evaluate(() => window.__scene.state().cam);
  if (Math.abs(cam.push) + Math.abs(cam.low) > 0.001) faults.push(`${width}x${height}: camera not back after the blackjack`);
  faults.push(...new Set(bad));
  console.log(width, height, "checked");
  await page.context().close();
}
console.log(faults.length ? "FAULTS " + [...new Set(faults)].slice(0, 25).join(" | ") : "The table always comes to rest in the right place");
await k.done(); process.exit(faults.length ? 1 : 0);
