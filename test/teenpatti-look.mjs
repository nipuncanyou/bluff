// Real Teen Patti hands on real screen sizes: node test/teenpatti-look.mjs [scene,scene-375] [--flat]
// The views come out of the real rules (src/teenpatti.js), so no picture shows something the game cannot do.
// Checks overlaps, cut text, touch sizes and the design rules in code, and lays the pictures out on sheets.
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { startServer } from "../src/server.js";
import { act, addPlayer, choices, createTable, look, nextDeadline, tick, viewFor } from "../src/teenpatti.js";
import { CARDS } from "../src/teenpatti-hands.js";
import { audit, watch } from "./ui-kit.mjs";

const args = process.argv.slice(2), only = args.find((a) => !a.startsWith("--")) ?? "", FLAT = args.includes("--flat"), tag = FLAT ? "flat" : "3d";
const NAMES = ["Nia", "Riya", "Dev", "Ananya", "Kabir", "Maximilian Obri", "Zoya", "Arjun"], LONG = ["Nia", "Maximilian Obrie", "Wilhelmina Marsh", "Mohammed Wasim J", "Christopher Webb", "Bartholomew Finn", "Guillermo Gomez", "Annabel Mommsen"];
const HANDS = ["QS QH 7D", "AH 10H 4C", "9S 9C 2D", "KC QD JS", "7S 6S 5H", "AC 5C 9H", "4D 4H 8S", "JC 10C 3S"];
/** A hand being played by the real rules. `script` gets helpers; `shots` are the views it asked for. */
function play(n, settings, script, { chips = [], names = NAMES, hands = HANDS, joker = "7C" } = {}) {
  const t = createTable({ settings: { boot: 10, turnTime: 30, ...settings } });
  for (let i = 0; i < n; i++) { addPlayer(t, "p" + i, i); if (chips[i]) { t.bank.in += chips[i] - t.players[i].chips; t.players[i].chips = t.players[i].bought = chips[i]; } }
  const cards = Array(n * 3);
  for (let i = 0; i < n; i++) hands[i].split(" ").forEach((c, r) => (cards[r * n + ((i - 1 + n) % n)] = c));
  if (settings.variation === "joker") cards.push(joker);
  cards.push(...CARDS.filter((c) => !cards.includes(c)));
  const salts = cards.map(() => randomBytes(16).toString("hex")), sha = (v) => createHash("sha256").update(v).digest("hex"), seals = cards.map((c, i) => sha(`${i}|${c}|${salts[i]}`)), proof = { salts, seals, root: sha(seals.join("")) }, ctx = { now: Date.now(), deck: () => ({ cards, proof }) }, shots = [];
  const x = {
    t, shot(me = "p0", more = {}) { const v = viewFor(t, me), at = Date.now(); shots.push({ id: "fixture1", hostId: "p0", youId: me, chat: [], log: [], seats: t.players.map((p, i) => ({ id: p.id, name: names[i], bot: false, online: true, photo: null })), ...more, game: { ...v, turn: v.turn && { ...v.turn, deadline: v.turn.deadline && at + 21000 }, players: v.players.map((p) => ({ ...p, name: names[p.spot], removing: false })) } }); return x; },
    go() { ctx.now = Math.max(ctx.now, nextDeadline(t)); tick(t, ctx); return x; },
    do(move) { const id = t.phase === "side" ? t.side.target : t.turn.id, c = choices(t, id), out = act(t, id, { move, amount: move === "side" ? c.side?.cost : c[move] }, ctx); if (!out.ok) throw new Error(`${id} ${move}: ${out.error}`); return x; },
    all(...m) { for (const k of m) x.do(k); return x; },
    look(...ids) { for (const i of ids) if (!look(t, "p" + i, ctx).ok) throw new Error("cannot look " + i); return x; },
    end() { while (t.phase !== "pay") x.go(); return x; },
  };
  if (n > 1) { x.go(); x.go(); x.go(); }
  script(x);
  return shots;
}
const round = (n, k) => Array(k * (n - 1) + 0).fill("bet");
const mid = (n, s = {}, o = {}) => (seen, then) => play(n, s, (x) => { x.look(...Array.from({ length: n }, (_, i) => i).filter((i) => i && i % 2)); x.all(...round(n, 1)); then(x); }, o);
const huge = { variation: "ak47", boot: 500, buyIn: 500000, potLimit: 0 };
export const SCENES = {
  home: [[]],
  sit5: [play(5, {}, (x) => x.look(2).shot("p9"))],
  wait: [play(1, {}, (x) => x.shot())],
  blind2: [mid(2)(0, (x) => x.shot())],
  blind6: [mid(6)(0, (x) => x.shot())], blind8: [mid(8, { variation: "ak47" })(0, (x) => x.shot())],
  lift3: [mid(3)(0, (x) => x.shot().look(0).shot())],
  seen4: [mid(4, { variation: "joker" })(0, (x) => x.look(0).shot())], seen8: [mid(8, { variation: "joker" })(0, (x) => x.look(0).shot())],
  packed8: [mid(8)(0, (x) => x.look(0).all("bet", "bet", "pack", "bet", "pack", "bet", "pack", "bet").do("pack").shot())],
  sideask: [play(5, {}, (x) => { x.look(0, 1).all("bet", "bet", "bet", "bet", "bet"); x.do("side").shot(); })], // p1 asks p0
  sidewon: [play(5, {}, (x) => { x.look(0, 1).all("bet", "bet", "bet", "bet", "bet"); x.do("side").shot().do("accept").shot(); })],
  sidecan: [mid(4)(0, (x) => x.look(0).shot())],
  showme: [play(2, {}, (x) => x.look(1).do("bet").shot())], showseen: [play(3, {}, (x) => x.look(0, 1).all("bet", "pack").shot())],
  won3: [play(3, { variation: "joker" }, (x) => { x.look(0, 1).all("bet", "bet", "bet", "pack", "bet"); x.shot().do("show").end().shot(); })],
  lost2: [play(2, { variation: "muflis" }, (x) => { x.look(0, 1).all("bet", "bet", "bet"); x.do("show").end().shot(); })],
  tie2: [play(2, {}, (x) => { x.look(0, 1).all("bet"); x.do("show").end().shot(); }, { hands: ["KS 9H 5D", "KD 9C 5S"] })],
  limit8: [play(8, { potLimit: 50, boot: 50, buyIn: 5000 }, (x) => { x.look(1, 3, 5); while (x.t.phase === "play") x.do("bet"); x.end().shot(); })],
  pots5: [play(5, { variation: "ak47" }, (x) => { x.look(1, 2, 3, 4); x.all("double", "bet", "bet", "bet", "bet", "double", "bet"); while (x.t.phase === "play") x.do(choices(x.t, x.t.turn.id).show ? "show" : "bet"); x.end().shot(); }, { chips: [60, 1000, 1000, 100, 150] })],
  unseen: [play(3, {}, (x) => { x.look(1).all("pack", "pack").shot(); })],
  broke: [play(3, {}, (x) => { x.shot(); const g = x.t; g.players[0].chips = 0; g.players[0].state = "packed"; g.players[0].total = 1000; x.shot(); })],
  huge8: [play(8, huge, (x) => { x.look(0, 1, 2, 5); for (let i = 0; i < 7; i++) x.do("double"); x.shot(); }, { names: LONG, chips: Array(8).fill(488000) })],
  menu: [mid(6)(0, (x) => x.shot()), (p) => p.click("#menu")],
  setup: [mid(6)(0, (x) => x.shot()), async (p) => { await p.click("#menu"); await p.click("text=Table settings"); }],
  howto: [mid(4, { variation: "ak47" })(0, (x) => x.look(0).shot()), async (p) => { await p.click("#menu"); await p.click("text=How to play"); }],
};
export const SIZES = [[375, 812], [320, 568], [812, 375], [768, 1024], [1440, 900]];

const dataDir = mkdtempSync(path.join(tmpdir(), "teenpatti-look-")), server = await startServer({ port: 4921, dataDir });
const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const stop = async (code) => { await browser.close().catch(() => {}); await server.close(); rmSync(dataDir, { recursive: true, force: true }); process.exit(code); };
for (const s of ["SIGALRM", "SIGTERM", "SIGINT"]) process.once(s, () => stop(142));
const base = "http://localhost:4921", file = readFileSync("public/teenpatti/index.html"), csp = (await fetch(base + "/teenpatti")).headers.get("content-security-policy");
const jobs = Object.entries(SCENES).flatMap(([name, x]) => SIZES.map((s) => [name, x, s])).filter(([n, , s]) => !only || only.split(",").some((o) => o === n || o === `${n}-${s[0]}` || o === String(s[0])));
let faults = 0; const made = [];
for (const [name, [states, then], [width, height]] of jobs) {
  const small = width < 1000, ctx = await browser.newContext({ viewport: { width, height }, isMobile: small, hasTouch: small, deviceScaleFactor: small ? 2 : 1 }), page = await ctx.newPage(), bad = watch(page);
  try {
    let sock;
    await page.addInitScript((flat) => localStorage.setItem("bluff.teenpatti.flat", flat ? "1" : "0"), FLAT);
    await page.route(/\/t\/fixture1$/, (r) => r.fulfill({ body: file, contentType: "text/html; charset=utf-8", headers: { "content-security-policy": csp } }));
    const tell = (r) => { sock.send(JSON.stringify({ t: "seals", hand: r.game.hand, root: r.game.proof?.root, seals: r.game.proof?.seals })); sock.send(JSON.stringify({ t: "state", now: Date.now(), room: r })); };
    await page.routeWebSocket(/\/ws/, (ws) => { sock = ws; ws.onMessage((m) => { if (JSON.parse(m).t === "hello") { ws.send(JSON.stringify({ t: "welcome", id: states[0].youId, token: "tok", now: Date.now() })); tell(states[0]); } }); });
    await page.goto(base + (states.length ? "/t/fixture1" : "/teenpatti"));
    await page.waitForFunction(() => window.__scene, null, { timeout: 60000 });
    const rest = async () => { await page.waitForTimeout(300); await page.waitForFunction(() => window.__scene.idle(), null, { timeout: 60000 }); };
    await page.waitForTimeout(300); await rest();
    for (const r of states.slice(1)) { tell(r); await rest(); }
    await then?.(page); await page.waitForTimeout(350);
    const file2 = `test/shots/teenpatti-${tag}-${name}-${width}.png`, plain = await page.evaluate(() => !!window.__scene.flat);
    await page.screenshot({ path: file2, timeout: 60000 }); made.push([name, width, file2]);
    const out = await page.evaluate(() => {
      const out = [], hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1, open = document.querySelector(".menu");
      const boxes = [...document.querySelectorAll(".labels > *:not(.lift)")].map((e) => [e.textContent, e.getBoundingClientRect()]), G = window.__scene.plan();
      const put = (n, c, w = c.w) => boxes.push([n, { left: c.x - w / 2 + 2, right: c.x + w / 2 - 2, top: c.y - c.h / 2 + 2, bottom: c.y + c.h / 2 - 2 }]);
      for (const p of document.querySelectorAll(".tag")) put("cards of " + p.dataset.at, G.seats.get(p.dataset.at).card);
      if (document.querySelector(".own") && G.mine) put("my cards", G.mine);
      if (document.querySelector(".labels")) put("pack", { ...G.pack, w: G.pack.h * 1.2 });
      const dock = document.querySelector(".dock")?.getBoundingClientRect(), bar = document.querySelector(".bar")?.getBoundingClientRect();
      if (!open) boxes.forEach(([n, a], i) => { boxes.slice(i + 1).forEach(([m, c]) => { if (hit(a, c)) out.push(`${n} x ${m}`); }); if (dock && hit(a, dock)) out.push(n + " x dock"); if (bar && hit(a, bar)) out.push(n + " x bar"); if (a.left < -1 || a.right > innerWidth + 1) out.push(n + " off screen"); });
      const r = document.createRange();
      for (const e of document.querySelectorAll(".btn, .pick, .head strong, .bank, .result, .result b, .result small, .tell, .opt > span, .opt b, .pot b, .rule b, .rule span, .own, .fit, .rules b, .rules span, .band, .homedock p")) if (e.clientWidth) {
        r.selectNodeContents(e); const t = r.getBoundingClientRect(), b = e.getBoundingClientRect();
        if (t.width > b.width + 1.5 || (t.height > b.height + 5 && !e.matches(".btn"))) out.push(`cut: ${e.className || e.tagName} "${e.textContent}" ${Math.round(t.width)}x${Math.round(t.height)} in ${Math.round(b.width)}x${Math.round(b.height)}`);
      }
      for (const e of document.querySelectorAll('.tag .name b, .tag i, .rule b, .rule span')) if (e.scrollHeight > e.clientHeight + 2) out.push(`plate cut: ${e.textContent}`);
      if (open) for (const e of open.querySelectorAll("*")) { const b = e.getBoundingClientRect(); if (b.width && (b.right > innerWidth + 1 || b.left < -1)) out.push("menu off " + e.className); }
      return [...new Set(out)];
    });
    await page.evaluate(() => { document.querySelectorAll("#flat, #table, .mini, .fc").forEach((e) => e.remove()); });
    const rules = (await audit(page)).filter((x) => !/btn own.* height|small text|input. height/.test(x));
    if (!FLAT && plain) out.push("the 3D table did not start");
    const all = [...out, ...rules, ...new Set(bad)];
    faults += all.length;
    console.log(name.padEnd(8), String(width).padEnd(5), all.join(" | ") || "clean");
  } catch (e) { faults++; console.log("FAILED", name, width, e.message.split("\n").slice(0, 3).join(" "), bad.join(" | ")); } finally { await ctx.close(); }
}
for (const [w] of SIZES) { // sheets: every scene at one size, side by side
  const list = made.filter((m) => m[1] === w);
  if (!list.length) continue;
  const show = w > 1000 ? 720 : w > 800 ? 609 : w > 700 ? 384 : w, cols = Math.min(list.length, w > 800 ? 3 : 6), page = await browser.newPage({ viewport: { width: cols * (show + 12) + 12, height: 400 } });
  await page.setContent(`<body style="margin:0;background:#777;display:grid;grid-template-columns:repeat(${cols},${show}px);gap:12px;padding:12px">${list.map((m) => `<img style="width:${show}px;display:block" src="data:image/png;base64,${readFileSync(m[2]).toString("base64")}">`).join("")}</body>`);
  await page.waitForTimeout(200);
  await page.screenshot({ path: `test/shots/sheet-teenpatti-${tag}-${w}.png`, fullPage: true }); await page.close();
}
console.log(faults ? `${faults} faults` : "Everything clean");
await stop(faults ? 1 : 0);
