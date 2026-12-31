// Shared by the ui-*.mjs scripts: real server for files, Chrome, made-up room states.
import { chromium } from "playwright-core";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { startServer } from "../src/server.js";
import { RANKS, SUITS, rankOf } from "../src/engine.js";

export const SHOTS = path.join(import.meta.dirname, "shots");
mkdirSync(SHOTS, { recursive: true });

export async function setup() {
  const dataDir = mkdtempSync(path.join(tmpdir(), "bluff-ui-"));
  const server = await startServer({ port: 0, dataDir });
  const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  // Cut off by a time limit, a script must not leave its browser behind.
  for (const s of ["SIGALRM", "SIGTERM", "SIGINT"]) process.once(s, () => { browser.close().catch(() => {}).finally(() => process.exit(142)); setTimeout(() => process.exit(142), 3000).unref(); });
  return {
    browser, base: `http://localhost:${server.port}`,
    async done() { await browser.close(); await server.close(); rmSync(dataDir, { recursive: true, force: true }); },
  };
}

const NAMES = ["Aarav", "Riya", "Dev", "Ananya", "Kabir", "Maximilian Obrien", "Zoya", "Arjun", "Meher", "Tara"].map((n) => n.slice(0, 16));
const ALL = [0, 1, 2].flatMap((d) => RANKS.flatMap((r) => [...SUITS].map((s) => `${r}${s}${d}`)));
export function handOf(n, seed = 7) {
  let x = seed;
  const deck = [...ALL];
  for (let i = deck.length - 1; i > 0; i--) { x = (x * 1103515245 + 12345) % 2147483648; const j = x % (i + 1); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  return deck.slice(0, n).sort((a, b) => RANKS.indexOf(rankOf(a)) - RANKS.indexOf(rankOf(b)));
}

export function room(n, game, extra = {}) {
  const now = Date.now();
  const ids = NAMES.slice(0, n).map((_, i) => "p" + i);
  const r = {
    id: "fixture1", hostId: "p0", youId: "p0", paused: false, gameNo: 1, watchers: 1,
    settings: { mode: "same", decks: "auto", callers: "anyone", window: 3, timer: 30, end: "last" },
    seats: ids.map((id, i) => ({ id, name: NAMES[i], bot: i === 2, online: i !== 4, stats: { games: 12, wins: i % 4, calls: 9 + i, goodCalls: 4, bluffs: 5, caught: 3 } })),
    chat: [
      { id: "p1", name: NAMES[1], text: "Dev has way too many cards for someone who never lies", at: now - 90000 },
      { id: "p0", name: NAMES[0], text: "calling the next one", at: now - 30000 },
    ],
    log: ["Game 1 started.", "Riya says 3 Kings.", "Dev passes.", "Ananya calls bluff on Riya. It was a bluff. Riya takes 14 cards."].map((text, i) => ({ at: now - 60000 + i * 1000, text })),
    game: null, ...extra,
  };
  if (game) {
    const { hand = 17, counts, ...g } = game;
    r.game = {
      phase: "turn", mode: "same", decks: 1, maxPlay: n > 7 ? 12 : n > 4 ? 8 : 4, turnId: "p2", leaderId: "p1", canCallIds: [], rank: null, isLead: false,
      windowEndsAt: null, deadline: now + 22000, pileCount: 0, asideCount: 0, lastPlay: null, plays: [], passedIds: [],
      players: ids.map((id, i) => ({ id, name: NAMES[i], count: i ? counts?.[i] ?? 9 + i * 2 : hand, status: "in", place: null })),
      hand: extra.youId ? null : handOf(hand), reveal: null, can: { play: false, pass: false, call: false }, results: null, ...g,
    };
    r.game.lastPlay ??= r.game.plays.at(-1) ?? null;
  }
  return r;
}

/** Opens the room page with a fake socket that answers hello with the given room. */
export async function openFixture(browser, base, size, make, opts = {}) {
  const ctx = await browser.newContext({ viewport: size, hasTouch: size.width < 1000, isMobile: size.width < 1000, deviceScaleFactor: size.width < 1000 ? 2 : 1, ...opts });
  const page = await ctx.newPage();
  page.problems = watch(page);
  await page.routeWebSocket(/\/ws/, (ws) => {
    page.sock = ws;
    page.sent = [];
    if (page.dead) return ws.close();
    ws.onMessage((m) => {
      const msg = JSON.parse(m);
      page.sent.push(msg);
      if (msg.t !== "hello") return;
      const r = make();
      ws.send(JSON.stringify({ t: "welcome", id: r.youId, token: "tok", now: Date.now() }));
      ws.send(JSON.stringify({ t: "state", now: Date.now(), room: r }));
    });
  });
  await page.goto(base + "/r/fixture1");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(450);
  return page;
}

export function watch(page) {
  // A failed check of the deal is a fault, wherever the table says it.
  page.addInitScript(() => addEventListener("DOMContentLoaded", () => new MutationObserver(() => {
    const t = document.body.innerText.match(/[^.\n]*did not pass[^\n]*/); if (t && !window.told) { window.told = 1; console.error("deal check: " + t[0]); }
  }).observe(document.body, { childList: true, subtree: true, characterData: true })));
  const out = [];
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) out.push(m.text()); });
  page.on("pageerror", (e) => out.push("pageerror " + e.message + " " + (e.stack ?? "").split("\n").slice(1, 5).map((x) => x.trim().replace(/http\S*?\/(?=\w+\.js)/, "")).join(" < ")));
  return out;
}

/** Hard rules from SPEC.md, read from computed styles, plus layout faults. */
export const audit = (page, play) => page.evaluate((play) => {
  const bad = [];
  const name = (el) => `${el.tagName.toLowerCase()}.${el.getAttribute("class") || ""}`;
  for (const el of document.querySelectorAll("body, body *")) {
    if (el.closest(".sprite")) continue;
    for (const pseudo of [null, "::before", "::after"]) {
      const s = getComputedStyle(el, pseudo);
      if (pseudo && (s.content === "none" || s.content === "normal")) continue;
      if (s.boxShadow !== "none") bad.push(name(el) + " box-shadow");
      if (s.textShadow !== "none") bad.push(name(el) + " text-shadow");
      if (/gradient/.test(s.backgroundImage)) bad.push(name(el) + " background-image");
      if (s.filter !== "none" || (s.backdropFilter && s.backdropFilter !== "none")) bad.push(name(el) + " filter");
      if (["borderTopLeftRadius", "borderTopRightRadius", "borderBottomLeftRadius", "borderBottomRightRadius"].some((k) => parseFloat(s[k]))) bad.push(name(el) + " radius");
      if (!s.fontFamily.startsWith('"Archivo Variable"')) bad.push(name(el) + " font " + s.fontFamily);
    }
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
    const box = el.getBoundingClientRect();
    if (own && box.width > 1 && !el.closest(".peek") && parseFloat(getComputedStyle(el).fontSize) < 13) bad.push(name(el) + " small text");
    if (el.matches("button, input:not([type=radio]), .choice label") && !el.matches(".hand *") && box.height && box.height < 43) bad.push(name(el) + " height " + box.height);
    if (box.width && (box.right > innerWidth + 1 || box.left < -1) && !el.closest(".hand, .sr, .ranks, .sprite, .pile")) bad.push(name(el) + " off screen");
  }
  if (/[\u2014\u{1F300}-\u{1FAFF}\u2660-\u2667\u2713\u2714]/u.test(document.body.innerText)) bad.push("banned character");
  const d = document.documentElement;
  if (d.scrollWidth > innerWidth) bad.push("sideways page scroll");
  if (play) {
    if (d.scrollHeight > innerHeight + 1) bad.push(`page scroll ${d.scrollHeight}`);
    const box = (q) => document.querySelector(q)?.getBoundingClientRect();
    const order = [".table", ".status", ".hand", ".dock"].map((q) => [q, box(q)]).filter(([, b]) => b?.height);
    const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    for (let i = 0; i < order.length; i++) {
      if (order[i][1].bottom > innerHeight + 1) bad.push(order[i][0] + " below the screen");
      for (let j = i + 1; j < order.length; j++) if (hit(order[i][1], order[j][1])) bad.push(`${order[i][0]} overlaps ${order[j][0]}`);
    }
    const seats = [...document.querySelectorAll(".seat, .claim, .heap")].map((e) => [name(e), e.getBoundingClientRect()]);
    for (let i = 0; i < seats.length; i++) for (let j = i + 1; j < seats.length; j++) if (!document.querySelector(".reveal") && hit(seats[i][1], seats[j][1])) bad.push(`${seats[i][0]} overlaps ${seats[j][0]}`);
    const hd = document.querySelector(".hand");
    const hb = hd?.getBoundingClientRect();
    if (hd && hd.scrollHeight > hd.clientHeight + 2 && hd.querySelectorAll(".card").length < 40) bad.push(`hand scrolls: ${hd.scrollHeight} in ${hd.clientHeight}`);
    for (const c of document.querySelectorAll(".hand .card")) { const r = c.getBoundingClientRect(); if (r.left < hb.left - 1 || r.right > hb.right + 1) { bad.push("hand card cut at the side"); break; } }
    const t = box(".table");
    for (const [n, b] of seats) if (b.bottom > t.bottom + 1 || b.top < t.top - 1) bad.push(n + " outside the table");
    for (const e of document.querySelectorAll(".claim strong, .call strong, .verdict, .status strong, .btn")) if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth) bad.push(`${name(e)} text cut: ${e.textContent}`);
    for (const e of document.querySelectorAll(".reveal")) if (e.scrollHeight > e.clientHeight + 1) bad.push("reveal overflows");
  }
  return [...new Set(bad)];
}, play);
