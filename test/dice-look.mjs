// Pictures of the Liar's Dice page in every state, made with the real rules and a made-up socket. Look at them: test/shots/dice-*.png
//   node test/dice-look.mjs [size] [state]     sizes: 375x812 320x568 812x375 768x1024 1440x900
import path from "node:path";
import { SHOTS, audit, setup, watch } from "./ui-kit.mjs";
import { act, addPlayer, createTable, nextDeadline, start, tick, viewFor } from "../src/dice.js";
import { rollCups } from "../src/dice-fair.js";
import { TIMES } from "../public/dice/rules.js";

const NAMES = ["Aarav", "Riya", "Dev", "Ananya", "Kabir", "Maximilian Obrie", "Zoya", "Arjun"];
const seeded = (s) => (n) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % n; };

/** A table of n players brought to a moment by playing there. since: ms into that phase. */
function make(n, want, since, { exact = false, turn = 0, dice = 5 } = {}) {
  const pick = seeded(n * 7 + 3), ids = NAMES.slice(0, n).map((_, i) => "p" + i), ctx = { now: 0, pick, roll: (l, w) => rollCups(l, w, pick), auto: () => ({ move: "liar" }) };
  const t = createTable({ settings: { exact, dice, ones: true } });
  ids.forEach((id, i) => addPlayer(t, id, i));
  if (want !== "lobby") {
    start(t, ctx);
    const step = () => { ctx.now = nextDeadline(t); tick(t, ctx); };
    if (want !== "roll") {
      step();
      let bids = want === "first" ? 0 : Math.max(3, n);
      while (bids-- > 0 || (want === "bid" && t.turn.id !== ids[turn])) { const b = t.bids.at(-1); const c = b ? (b.face < 5 ? { count: b.count, face: b.face + 1 } : { count: b.count + 1, face: 2 }) : { count: Math.max(1, Math.round(n * dice / 3) - 1), face: 3 }; if (!act(t, t.turn.id, { move: "bid", ...c }, ctx).ok) break; }
      if (want === "first") while (t.turn.id !== ids[turn]) t.turn.id = ids[turn];
      if (["reveal", "over"].includes(want)) act(t, t.turn.id, { move: "liar" }, ctx);
      if (want === "over") { for (const p of t.players) if (p.id !== "p1" && p.id !== t.reveal.loser) { p.dice = 0; p.state = "out"; } else p.dice = p.id === t.reveal.loser ? 1 : 3; step(); }
    }
    if (want === "late") for (const [i, p] of t.players.entries()) if (i === 2) { p.dice = 0; p.state = "out"; } else p.dice = Math.max(1, 5 - i);
  }
  return { t, at: (t.phaseAt ?? 0) + since };
}
export const room = ({ t, at }, you = "p0", now = Date.now()) => {
  const v = viewFor(t, you), sh = (x) => (typeof x === "number" ? x - at + now : null), name = (id) => NAMES[Number(id.slice(1))];
  const seats = t.players.map((p, i) => ({ id: p.id, name: name(p.id), bot: i === 2, online: i !== 4, photo: null, stats: { games: 3, wins: i % 3 } }));
  return { id: "fixture1", hostId: "p0", youId: you, gameNo: 1, watchers: 1, settings: t.settings, seats, chat: [], log: [],
    game: { ...v, phaseAt: sh(v.phaseAt), endsAt: sh(v.endsAt), onlyBots: false, turn: v.turn && { ...v.turn, at: sh(v.turn.at), deadline: sh(v.turn.deadline) }, reveal: v.reveal && { ...v.reveal, verdictAt: sh(v.reveal.verdictAt), steps: v.reveal.steps.map((s) => ({ ...s, at: sh(s.at) })) }, players: v.players.map((p) => ({ ...p, name: name(p.id) })), winnerName: v.winner && name(v.winner) } };
};
/** You have lost a die already, so the exact call is open to you. */
const fewer = (m) => { const p = m.t.players[0]; p.dice--; p.hand?.pop(); return m; };
const STATES = {
  lobby1: () => make(1, "lobby", 0), lobby4: () => make(4, "lobby", 0), sit: () => [make(4, "lobby", 0), null],
  shake: () => make(5, "roll", 1250), slam: () => make(4, "roll", 1960), peek: () => make(4, "roll", 2950), first2: () => make(2, "first", 900),
  turn3: () => make(3, "bid", 900), turn5: () => fewer(make(5, "bid", 900, { exact: true })), turn8: () => fewer(make(8, "bid", 900, { exact: true })), wait6: () => make(6, "bid", 900, { turn: 3 }),
  liar: () => make(5, "reveal", 700), lift: () => make(5, "reveal", TIMES.call + 480), count2: () => make(2, "reveal", TIMES.call + TIMES.lift + 1500), count5: () => make(5, "reveal", TIMES.call + TIMES.lift + 2600), count8: () => make(8, "reveal", TIMES.call + TIMES.lift + 4200), told5: () => { const m = make(5, "reveal", 0); m.at = viewFor(m.t, "p0").reveal.verdictAt + 1200; return m; }, over: () => make(4, "over", 900),
};
const [size, only] = process.argv.slice(2);
const kit = await setup();
let bad = 0;
try {
  for (const s of size && size !== "all" ? [size] : ["375x812", "320x568", "812x375", "768x1024", "1440x900"]) {
    const [width, height] = s.split("x").map(Number), small = Math.min(width, height) < 700;
    for (const plain of process.env.PLAIN ? [true] : [false]) for (const [name, build] of Object.entries(STATES)) {
      if (only && !only.split(",").includes(name)) continue;
      const ctx = await kit.browser.newContext({ viewport: { width, height }, deviceScaleFactor: small ? 2 : 1, hasTouch: small, isMobile: small }), page = await ctx.newPage(), problems = watch(page);
      if (plain) await page.addInitScript(() => localStorage.setItem("bluff.dice.flat", "1"));
      const got = build(), [m, you] = Array.isArray(got) ? got : [got, "p0"];
      await page.routeWebSocket(/\/ws/, (ws) => ws.onMessage((x) => {
        if (JSON.parse(x).t !== "hello") return;
        const freeze = () => { const now = Date.now(); ws.send(JSON.stringify({ t: "state", now, room: room(m, you, now) })); };
        ws.send(JSON.stringify({ t: "welcome", id: you ?? "guest", token: "tok", now: Date.now() })); freeze(); page.again = freeze;
      }));
      await page.goto(kit.base + "/d/fixture1");
      await page.evaluate(() => document.fonts.ready);
      await page.waitForFunction((p) => window.__scene && window.__scene.flat === p, plain, { timeout: 20000 }).catch(() => problems.push("no 3D table"));
      await page.waitForTimeout(500);
      page.again();
      await page.waitForTimeout(["shake", "slam", "peek", "lift"].includes(name) ? 60 : 700);
      await page.screenshot({ path: path.join(SHOTS, `dice-${plain ? "flat-" : ""}${s}-${name}.png`) });
      const faults = (await audit(page)).filter((x) => !/i\.cup|b\. radius|b radius|b\.fit small/.test(x));
      faults.push(...await page.evaluate(() => {
        const out = [], shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 ? r : null; }, hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1, r = document.createRange();
        for (const e of document.querySelectorAll(".btn, .fit, .mid > *, .story p, .bid, .title, .sub")) if (shown(e) && (e.scrollWidth > e.clientWidth + 2 && e.clientWidth)) out.push(`cut: ${e.className} "${e.textContent}" ${e.scrollWidth}>${e.clientWidth}`);
        for (const e of document.querySelectorAll(".story > *")) { const a = e.getBoundingClientRect(), b = e.parentElement.getBoundingClientRect(); if (a.top < b.bottom - 1 && a.bottom > b.bottom + 1) out.push(`half shown: ${e.textContent}`); }
        for (const e of document.querySelectorAll(".sit, .inner")) if (e.scrollHeight > e.clientHeight + 1) out.push(`too tall: ${e.className} ${e.scrollHeight}>${e.clientHeight}`);
        const box = [...document.querySelectorAll(".tag, .mid > *, .dock, .bar")].map((e) => [e.className + " " + e.textContent.slice(0, 20), shown(e), e.parentElement]).filter((x) => x[1]);
        for (let i = 0; i < box.length; i++) for (let j = i + 1; j < box.length; j++) if (hit(box[i][1], box[j][1])) out.push(`overlap: ${box[i][0]} / ${box[j][0]}`);
        return out;
      }), ...problems);
      if (faults.length) { bad++; console.log(s, name, faults); }
      await ctx.close();
    }
  }
} finally { await kit.done(); }
console.log(bad ? `${bad} pictures with faults` : "no faults found");
