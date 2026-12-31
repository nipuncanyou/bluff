import { h, patch } from "../vdom.js";
import { KINDS, MODES, boardsIn, cardsIn, gameName } from "./games.js";
import { gamePicker, groupOf } from "./picker.js";
import { bigBet, isGreat } from "./great.js";
import { READY, isReady, news, nth, podium, prizeLine, standings, startClock, tourLine, until } from "./tour.js";
import { connect } from "../net.js";
import { load, save } from "../store.js";
import * as sound from "../sound.js";
import { shrink } from "../photo.js";
import { cardFace, createFlat } from "./flat.js";
import { odds, percent } from "./odds.js";
import { why } from "./read.js";
import { follow } from "./laid.js";

const $ = (id) => document.getElementById(id);
const canvas = $("table"), flatRoot = $("flat"), app = $("app"), live = $("live");
const roomId = /^\/p\/([^/]+)/.exec(location.pathname)?.[1] ?? null;
const WORDS = ["Liar", "Trust me", "No way", "Too easy", "Hurry up", "Ouch", "Bad beat", "So lucky", "Good hand"];
const BEAT_WORDS = [6, 7, 8]; // said with one tap after a bad beat
const OLD = { smallBlind: 5, bigBlind: 10, minBuy: 200, maxBuy: 2000, rebuy: true, turnTime: 30, autoStart: true, game: "holdem", twice: false, bomb: 0, seven: 0, nit: 0, tour: false, stack: 1500, levelTime: 5, rebuys: 0, late: 2, bounty: 0, paid: 2 };
const UNIT = 5;
const S = {
  room: null, you: null, conn: "", gone: null, barred: false, skew: 0, note: "", confirm: null, copied: false, creating: false,
  menu: false, panel: null, says: new Map(), name: load("name") || "", photo: load("photo") || "", buy: 0, tune: null,
  raise: null, // {key, to, all, open, typed}: the amount on the Raise button, tied to one decision. `all`: all in was asked for
  sent: null, // {key, move}: a move the table has not answered yet
  lay: null, // {hand, order, pick}: your cards in pairs, one for each board, until you say done
  news: null, // {hand, lines}: what changed in the tournament, said when the next hand begins
  tab: null, // the open list of games
  early: null, // {kind, hand, street, price}
  missed: false, // an early choice was dropped because the bet went up: said once in place
  last: null, // {hand, rows, off}: who won, how much and with what, kept until the next shared cards or a tap
  did: new Map(), // what somebody just did, shown on their plate for a moment
  learned: new Set((load("poker.learned") || "").split(",")),
  bb: load("poker.bb") === "1", plain: load("poker.flat") === "1", checks: null,
};
let net = null, table = null, noteTimer = 0, worn = false, heard = "", told = "";

const money = (n) => Number(n).toLocaleString("en-US");
const game = () => S.room?.game;
const player = (id) => game()?.players.find((p) => p.id === id);
const me = () => (S.you ? player(S.you) : null);
const seat = (id) => S.room.seats.find((s) => s.id === id);
const nameOf = (id) => player(id)?.name ?? seat(id)?.name ?? "Somebody";
const now = () => Date.now() + S.skew;
/** The rules the next hand will have: that is what the settings page shows and what a new stack is measured by. */
const rules = () => ({ ...OLD, ...game()?.settings, ...(game()?.mode ? { game: game().mode } : null), ...game()?.nextSettings, ...S.tune });
const big = () => game()?.settings?.bigBlind ?? 10;
const can = () => (S.barred ? null : game()?.can ?? null);
/** One decision, and only that one. A tap, a lock and an open raise panel all belong to a key like this. */
const moment = (g = game()) => (g ? `${g.hand}.${g.actionSeq}` : "");
const inHand = (p) => p && (p.state === "in" || p.state === "allin");
/** Stacks can be read in chips or in big blinds. Bets are always in chips. */
const stack = (n) => (S.bb ? `${money(Math.round((n / big()) * 10) / 10)} BB` : money(n));
const allChips = () => game().pots.reduce((n, p) => n + p.amount, 0) + game().players.reduce((n, p) => n + p.bet, 0);
const slim = () => innerWidth < 700 || innerHeight < 480;
/** "Two pair, Kings and 7s", or only "Two pair" where there is no room. */
const handText = (name, short = slim()) => (short ? name.split(",")[0] : name);
/** An upright phone has one row for two things: whose turn it is, or the exact amount. Every other screen has room for both. */
const upright = () => innerWidth < 700 && !low();
const people = (ids) => { const n = ids.map(nameOf); return n.length < 2 ? n[0] ?? "" : `${n.slice(0, -1).join(", ")} and ${n.at(-1)}`; };

function say(text) { S.note = text; clearTimeout(noteTimer); noteTimer = setTimeout(() => { S.note = ""; render(); }, 3600); render(); }
function send(m) { if (net?.send(m)) return true; say("Reconnecting. Try again in a moment."); return false; }

// ---- your move ----
/** One tap, one move, for the decision on the screen. Everything rests until the table answers. */
function act(move, to) {
  const c = can(), key = moment();
  if (!c || S.sent?.key === key) return;
  if (move === "raise" && !c.canRaise) return;
  if (move !== "raise" && !c[move] && move !== "fold") return;
  if (!send({ t: "act", move, ...(move === "raise" ? { to } : {}), hand: game().hand, seq: game().actionSeq })) return;
  if (c.check || c.call) learn(c.check ? "check" : "call");
  S.sent = { key, move }; S.raise = null; S.early = null; S.missed = false;
  // The same tap can safely be sent again: the table drops anything meant for an earlier moment.
  setTimeout(() => { if (S.sent?.key === key) { S.sent = null; render(); } }, 3500);
  render();
}
const allIn = "all";
/** The nearest amount the table takes. Everything is only ever reached by asking for it, never by rounding. */
const snap = (n, c) => (n >= c.max ? c.max : Math.max(c.min, Math.min(c.max - UNIT, Math.round(n / UNIT) * UNIT)));
const digits = (t) => Number(t.replace(/\D/g, "")) || 0;
/** The amount belongs to one decision: a new one starts again at a normal bet, with nothing asked for. */
const freshRaise = () => (can()?.canRaise ? { key: moment(), to: normal(), all: false, open: false } : null);
/** Half the pot, or before the flop two and a half times the bet. With few chips left the smallest raise: a normal bet never costs more than a third of them. */
function normal() {
  const c = can(), n = game().street === "preflop" ? times(2.5) : potRaise(0.5);
  return n > c.min && n - me().bet <= me().chips / 3 ? snap(n, c) : c.min;
}
const only = (c = can()) => !!c?.canRaise && c.min >= c.max;
/** What the Raise button would do right now. A number being typed counts as it stands. */
function aim() {
  const c = can(), r = S.raise;
  if (!c?.canRaise || !r) return null;
  if (r.typed == null) return { to: r.to, all: r.all };
  const n = digits(r.typed);
  return n >= c.max ? { to: c.max, all: true } : { to: n, all: false };
}
const raiseWord = () => (game().toCall === 0 ? "Bet" : "Raise to");
const amountText = (a = aim()) => (a.all ? `All in, ${money(a.to)}` : `${raiseWord()} ${money(a.to)}`);
function setRaise(to, more = {}) {
  const c = can();
  if (!c?.canRaise || !S.raise || S.sent) return;
  const n = snap(to, c), all = to === allIn || (n >= c.max && !only(c));
  Object.assign(S.raise, { to: all ? c.max : n, all, typed: null, fixed: false }, more);
  if (!more.quiet) live.textContent = all ? `All in, ${money(c.max)}. Not sent yet. Press Yes, all in, to do it.` : `${amountText()}. Not sent yet.`;
  render();
}
const askAll = () => setRaise(allIn, { open: false, touched: true });
function dropRaise() { S.raise = freshRaise(); render(); }
function openRaise() {
  if (!can()?.canRaise || S.sent || !S.raise) return;
  if (only()) return askAll();
  const open = !(S.raise.open && upright());
  Object.assign(S.raise, { open, touched: true }); if (S.raise.all && open === false) S.raise = freshRaise();
  render();
}
/** The total to put in front for a raise of this share of the pot, once the call is in. */
function potRaise(share) {
  const c = can();
  return (me().bet + c.callAmount) + Math.round((allChips() + c.callAmount) * share / UNIT) * UNIT;
}
const times = (n) => Math.round(game().toCall * n / UNIT) * UNIT;
/** The Raise button: it does what is written on it. */
function confirmRaise() {
  const c = can(), r = S.raise, a = aim();
  if (!a || r.key !== moment()) return;
  if (a.all) return act("raise", c.max);
  if (only(c)) return;
  const n = snap(a.to, c);
  if (n !== a.to) { Object.assign(r, { to: n, typed: null, fixed: true }); live.textContent = `${amountText()} is the nearest amount.`; return render(); }
  act("raise", n);
}
/** What it costs to stay in, for the choices made before it is your turn. */
const price = () => Math.max(0, game().toCall - (me()?.bet ?? 0));
function early(kind) {
  const g = game();
  S.early = S.early?.kind === kind ? null : { kind, hand: g.hand, street: g.street, price: price() };
  S.missed = false;
  render();
}
/** Early choices hold only for what was on the table when they were made. */
function settleEarly() {
  const e = S.early, g = game(), p = me();
  if (!e) return;
  if (!p || e.hand !== g.hand || e.street !== g.street || p.state !== "in" || g.phase !== "bet") { S.early = null; return; }
  if (price() > e.price) { S.early = null; S.missed = true; return; }
  const c = can();
  if (!c) return;
  act(c.check ? "check" : e.kind === "fold" ? "fold" : "call");
}

// ---- other things to do ----
function open(panel) { S.from = S.menu; S.menu = false; S.confirm = null; S.panel = panel; if (panel === "chips") S.buy = 0; render(); focusPanel(); }
function shut() { const had = S.menu || S.panel; S.menu = false; S.panel = null; S.confirm = null; render(); if (had) $("menu")?.focus({ preventScroll: true }); }
const focusPanel = () => document.querySelector(".menu .shut")?.focus({ preventScroll: true });
const STEPS = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000];
/** Up to four buy-ins inside the table's limits, with the usual one to start on. */
function amounts(lo, hi) {
  const def = Math.min(hi, Math.max(lo, 1000)), between = STEPS.filter((v) => v > def && v < hi);
  const list = [...new Set([lo, def, between[Math.floor((between.length - 1) / 2)], hi])].filter(Boolean).sort((a, b) => a - b);
  if (!list.includes(S.buy)) S.buy = def;
  return list;
}
const room4 = (p) => { const r = rules(), hi = r.maxBuy - p.chips; return hi < UNIT ? null : [Math.max(UNIT, r.minBuy - p.chips), hi]; };

const BLINDS = [5, 10, 25, 50, 100, 250, 500], BUYS = [100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000, 1000000];
/** The host changes one thing; anything that no longer fits moves with it, so every change is a valid one. */
function tune(k, v) {
  const was = rules(), s = { ...was, [k]: v };
  const lo = () => s.smallBlind * 20, hi = () => s.smallBlind * 2000;
  if (k === "maxBuy") s.minBuy = Math.min(s.minBuy, v);
  if (k === "minBuy") s.maxBuy = Math.max(s.maxBuy, v);
  if (k === "smallBlind") { s.bigBlind = v * 2; s.minBuy = Math.min(Math.max(s.minBuy, lo()), hi()); s.maxBuy = Math.min(Math.max(s.maxBuy, s.minBuy, v * 200), hi()); }
  if (!s.tour && s.minBuy < lo()) return say(`The smallest buy-in has to be at least 10 big blinds, ${money(lo())}.`);
  if (!s.tour && s.maxBuy > hi()) return say(`The biggest buy-in can be 1,000 big blinds at most, ${money(hi())}.`);
  const change = Object.fromEntries(Object.keys(s).filter((x) => x !== "bigBlind" && s[x] !== was[x]).map((x) => [x, s[x]]));
  if (!Object.keys(change).length || !send({ t: "settings", patch: change })) return;
  S.tune = { ...S.tune, ...change, bigBlind: s.smallBlind * 2 };
  render();
}
async function create() {
  if (S.creating) return;
  S.creating = true; render();
  try {
    const r = await fetch("/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ game: "poker" }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    location.href = "/p/" + d.id;
  } catch (e) { S.creating = false; say(e.message || "That did not work. Try again."); }
}
const link = () => location.origin + location.pathname;
async function copy() {
  try { await navigator.clipboard.writeText(link()); S.copied = true; render(); setTimeout(() => { S.copied = false; render(); }, 1800); }
  catch { say(location.host + location.pathname); }
}
async function invite() { if (!navigator.share) return copy(); try { await navigator.share({ title: "Poker", text: "Come play Poker. Tap to take a seat.", url: link() }); } catch { /* closed */ } }
function pickPhoto() {
  const input = Object.assign(document.createElement("input"), { type: "file", accept: "image/*", hidden: true });
  document.body.append(input);
  input.addEventListener("cancel", () => input.remove());
  input.addEventListener("change", async () => {
    const file = input.files[0];
    input.remove();
    if (!file) return;
    try { S.photo = await shrink(file); } catch { return say("That picture did not open. Try another one."); }
    save("photo", S.photo);
    send({ t: "photo", data: S.photo });
  });
  input.click();
}

// ---- the shuffle, checked here ----
// Every card is sealed on its own. The page keeps the seals it got before the first card and compares every card
// it was shown with them. Folded hands stay secret, so nothing is claimed about cards this page never saw.
let watcher = null, watching = null, checker = null;
const BOOK = "poker.seal." + roomId;
const fairness = () => (checker ??= import("./fair.js").then((m) => (watcher = m.watchHand()), () => null));
const opened = (proof) => { for (const k of ["opened", "open", "seen", "cards"]) if (Array.isArray(proof?.[k])) return proof[k].filter((x) => x && x.card); return []; };
const laid = follow({ load: (k) => load(`${BOOK}.${k}`), save: (k, v) => save(`${BOOK}.${k}`, v) });
const lay = (g) => laid.note(g.hand, { dealing: g.phase === "deal", button: g.buttonSpot ?? -1, holes: cardsIn(g.settings.game), players: g.players, board: g.board, ...(g.boards > 1 ? { boards: [g.board, g.board2, g.board3].filter(Boolean) } : { board2: g.board2, twice: g.twice }) });
async function note4check(hand, proof) {
  if (!proof?.root && !proof?.seals) return;
  await fairness();
  if (!watcher) return;
  const seen = opened(proof);
  if (watching?.hand !== hand) {
    let was = null; try { was = JSON.parse(load(BOOK) || "null"); } catch { /* start again */ }
    const mine = was?.hand === hand ? was : null;
    watching = { hand, root: mine?.root ?? proof.root, before: mine?.before ?? !seen.length };
    if (!mine) save(BOOK, JSON.stringify(watching));
  }
  if (proof.root && proof.root !== watching.root) watching.swapped = true;
  if (proof.seals) watching.sealed = true;
  watcher.note(hand, proof.seals ? proof : null, seen);
}
async function runCheck(hand) {
  if (S.checks?.hand === hand && S.checks.checked >= opened(game()?.proof).length) return;
  await fairness();
  if (!watcher || watcher.hand !== hand || !watching?.sealed) return;
  const { before, swapped } = watching ?? {}, plan = laid.plan(hand), out = await watcher.check(plan && { slots: plan });
  S.checks = { hand, done: true, before: before && !!plan, ok: out.ok && !swapped, checked: out.checked, reason: swapped ? "The seals were changed after the deal." : out.reason };
  if (!S.checks.ok) say(`Hand ${hand} did not pass the shuffle check. Open Menu, then Check the shuffle.`);
  else render();
}

// ---- drawing ----
const btn = (label, onclick, cls = "", props = {}) => h("button", { type: "button", class: "btn " + cls, onclick, ...props }, label);
const sure = (key, label, run, cls, again = "Sure?") => btn(S.confirm === key ? again : label, () => { if (S.confirm === key) { S.confirm = null; run(); } else S.confirm = key; render(); }, cls + (S.confirm === key ? " sure" : ""), { key });
const picks = (list, cur, choose, text = money, label = "") => h("div", { class: "picks", role: "group", "aria-label": label || null }, list.map((v) => h("button", { key: String(v), type: "button", class: "pick" + (v === cur ? " on" : ""), "aria-pressed": String(v === cur), onclick: () => choose(v) }, text(v))));
const SUITS = { S: "Spades", H: "Hearts", D: "Diamonds", C: "Clubs" }, RANKS = { A: "Ace", K: "King", Q: "Queen", J: "Jack" };
const cardName = (c) => `${RANKS[c.slice(0, -1)] ?? c.slice(0, -1)} of ${SUITS[c.at(-1)]}`;

function clock(deadline, total, cls = "clock") {
  if (!deadline) return null;
  const left = Math.max(0, deadline - now());
  return h("i", { key: "c" + deadline, class: cls, init: (el) => el.animate([{ transform: `scaleX(${Math.min(1, left / total)})` }, { transform: "scaleX(0)" }], { duration: left, fill: "forwards" }) });
}
const turnMs = () => (game().settings?.turnTime || 30) * 1000;
/** Cards still in the air are not talked about yet. */
const settled = () => !table?.landed || [...game().board, ...(me()?.cards ?? [])].every((c) => !c || table.landed(c) !== false);
/** Hands are named, and winners told, once the cards they are made of have been turned up. */
const turned = (list) => !table?.landed || list.every((c) => !c || table.landed(c) !== false);
let openHand = 0;
function allOpen() {
  const g = game();
  if (openHand !== g.hand && turned([...g.board, ...(g.boards > 1 ? [...g.board2, ...(g.board3 ?? [])] : []), ...g.players.flatMap((p) => (p.shown && inHand(p) && p.cards) || [])])) openHand = g.hand;
  return openHand === g.hand;
}
/** Your best hand, named once the cards it is made of lie on the table. */
let named = { hand: 0, text: "" };
function handName() {
  const g = game(), p = me(), text = p?.handName;
  if (!text || !p.cards?.[0] || !inHand(p)) return "";
  if (named.hand !== g.hand) named = { hand: g.hand, text: "" };
  if (settled() && g.phase !== "deal") named.text = p.handName2 && p.handName2 !== text ? `${handText(text, true)}, ${handText(p.handName2, true)}` : text;
  return named.text.replace(/-(?=[\dA])/g, "-\u2060"); // a low hand like 8-4-3-2-A stays on one line
}

// ---- how often each open hand wins, once everybody is all in ----
let counter = null, chance = { hand: 0, key: "", asked: "", list: new Map(), peak: new Map() };
function count(job) {
  const got = ({ key, list }) => { if (key !== chance.asked) return; chance.key = key; chance.list = new Map(job.ids.map((id, i) => [id, list[i]])); for (const [id, c] of chance.list) chance.peak.set(id, Math.max(chance.peak.get(id) ?? 0, c.win + c.tie / 2)); render(); };
  const here = () => import("./odds.js").then((m) => got({ key: job.key, list: m.odds(job.hands, job.board, job) }));
  try {
    counter ??= new Worker("/poker/odds-worker.js", { type: "module" });
    counter.onmessage = ({ data }) => got(data);
    counter.onerror = () => { counter = { postMessage: here }; here(); }; // an old browser counts on the page
    counter.postMessage({ key: job.key, hands: job.hands, board: job.board, game: job.game, board2: job.board2 });
  } catch { counter = { postMessage: here }; here(); }
}
/** Asked for again whenever another card lies open. Until the answer is there, the last one stands. */
function noteChance() {
  const g = game();
  if (!g || chance.hand !== g.hand) chance = { hand: g?.hand ?? 0, key: "", asked: "", list: new Map(), peak: new Map() };
  if (!g || g.phase === "pay" || g.phase === "wait") { chance.list = new Map(); chance.asked = ""; return; }
  const live = g.players.filter((p) => p.state === "in" || p.state === "allin");
  // Chances belong to an all in with every hand open, and to nothing else. Laid out pairs are not counted by them.
  if (!live.some((p) => p.state === "allin") || KINDS[g.settings.game]?.set || g.boards > 2 || live.length < 2 || live.some((p) => !p.shown || !p.cards?.[0]) || !turned(live.flatMap((p) => p.cards))) return;
  const up = g.board.filter((c) => turned([c])).length, board = g.board.slice(0, up < 3 ? 0 : up);
  const up2 = g.board2?.filter((c) => turned([c])).length, board2 = g.board2 ? g.board2.slice(0, up2 < 3 ? 0 : up2) : null, key = [g.hand, ...live.map((p) => p.id + p.cards.join("")), ...board, "", ...board2 ?? []].join();
  if (key === chance.asked || g.boards > 1 && board.length !== board2.length) return;
  chance.asked = key;
  count({ key, ids: live.map((p) => p.id), hands: live.map((p) => p.cards), board, game: g.settings.game, board2 });
}
/** "68%", or "Split 96%" when sharing the pot is the likely end. */
function chanceOf(id) {
  const c = chance.list.get(id);
  if (!c) return null;
  const top = Math.max(...[...chance.list.values()].map((x) => x.win));
  return { text: chanceText(c), ahead: c.win === top && c.win > 0 };
}
const chanceText = ({ win, tie }) => (tie >= 0.995 ? "Split" : tie > win && tie >= 0.5 ? (innerWidth < 340 ? "Split" : `Split ${percent(tie)}`) : percent(win));
/** A bar as long as the chance, with the number on it. Two layers of the same letters keep it readable where the bar ends. */
const meter = (id, tag = "i", cls = "") => { const c = chanceOf(id); return h(tag, { key: "odds", class: `meter ${c.ahead ? "ahead " : ""}${cls}`, "data-odds": id }, h("span", null, c.text), h("span", { class: "over", "aria-hidden": "true" }, c.text)); };
// The numbers roll and the bars slide to their new place, once for each card.
const rolling = new Map(), ROLL = 1100, still = matchMedia("(prefers-reduced-motion: reduce)");
let rollFrame = 0;
function roll() {
  cancelAnimationFrame(rollFrame); rollFrame = 0;
  const t = performance.now(), mixed = (a, b, u) => a + (b - a) * u;
  let busy = false;
  for (const id of rolling.keys()) if (!chance.list.has(id)) rolling.delete(id);
  for (const [id, c] of chance.list) {
    let r = rolling.get(id);
    if (!r) rolling.set(id, r = { from: { win: 1 / chance.list.size, tie: 0 }, to: c, at: t });
    else if (r.to.win !== c.win || r.to.tie !== c.tie) { r.from = r.now; r.to = c; r.at = t; }
    const u = still.matches ? 1 : Math.min(1, (t - r.at) / ROLL), e = 1 - (1 - u) ** 3;
    r.now = u < 1 ? { win: mixed(r.from.win, c.win, e), tie: mixed(r.from.tie, c.tie, e) } : c;
    if (u < 1) busy = true;
    for (const el of document.querySelectorAll(`[data-odds="${CSS.escape(id)}"]`)) {
      el.style.setProperty("--w", `${(1 - r.now.win - r.now.tie / 2) * 100}%`);
      const text = u < 1 ? percent(r.now.win) : chanceText(c);
      for (const span of el.children) if (span.textContent !== text) span.firstChild.data = text;
    }
  }
  if (busy) rollFrame = requestAnimationFrame(roll);
}
/** Somebody was far ahead with everybody all in, and still lost: {id, was}. */
function badBeat(g = game()) {
  if (g.phase !== "pay" || !allOpen() || chance.hand !== g.hand) return null;
  const won = new Set((g.results ?? []).flatMap((r) => r.winners.map((w) => w.id)));
  const [id, was] = [...chance.peak].filter(([id, x]) => x >= 0.75 && !won.has(id) && player(id)).sort((a, b) => b[1] - a[1])[0] ?? [];
  return id ? { id, was: percent(was) } : null;
}

// ---- the 7-2 game and the nit game, paid one after the other once the pots are out ----
const SIDE = 4200, REST = 1300;
let sideTimer = 0;
/** Which of them is being paid right now, or -1. */
function sideAt(g = game()) {
  if (g.phase !== "pay" || !g.bonus || !g.deadline) return -1;
  const left = g.deadline - REST - now(), i = g.bonus.length - Math.ceil(left / SIDE);
  clearTimeout(sideTimer);
  if (i < g.bonus.length - 1) sideTimer = setTimeout(render, left - (g.bonus.length - 1 - i) * SIDE + 20);
  return Math.max(-1, Math.min(g.bonus.length - 1, i));
}
/** The table already knows the end of it; a plate counts only what has been pushed across so far. */
function chipsOf(p) {
  const g = game();
  if (g.phase !== "pay" || !g.bonus) return p.chips;
  return g.bonus.slice(sideAt(g) + 1).reduce((n, b) => n + b.pays.reduce((m, x) => m + (x.from === p.id ? x.amount : x.to === p.id ? -x.amount : 0), 0), p.chips);
}
function sideRow(b) {
  const sum = b.pays.reduce((n, x) => n + x.amount, 0), mine = b.id === S.you, each = b.pays[0]?.amount ?? 0, even = b.pays.every((x) => x.amount === each);
  if (b.kind === "seven") return { mine, who: mine ? "You won with 7-2" : `${nameOf(b.id)} won with 7-2`, sum: sum ? `+${money(sum)}` : "", with: !sum ? "Nobody has chips left to pay" : even && b.pays.length > 1 ? `${money(each)} from everybody` : "Paid by the others", pot: null, side: true };
  return { mine: !mine && b.pays.some((x) => x.to === S.you), who: mine ? "You are the nit" : `${nameOf(b.id)} is the nit`, sum: sum ? `-${money(sum)}` : "", with: !sum ? "No chips left to pay" : even && b.pays.length > 1 ? `${money(each)} to everybody` : "Paid to the others", pot: null, side: true };
}

const MOVES = { check: "Check", call: "Call", bet: "Bet", raise: "Raise" };
const SAID = 3200;
/** What somebody just did stands on their plate for a moment, then their chips are back. */
function noteMove(old, g) {
  const a = g.lastAct;
  if (!a || !old || old.hand !== g.hand || old.actionSeq === g.actionSeq || !MOVES[a.move]) return;
  clearTimeout(S.did.get(a.id)?.timer);
  const now = g.players.find((p) => p.id === a.id)?.bet, was = old.players.find((p) => p.id === a.id)?.bet ?? 0;
  S.did.set(a.id, { big: a.move !== "check" && bigBet(old, g, now - was) ? (a.move === "call" ? "call" : "raise") : null, word: MOVES[a.move] + (a.move === "check" || !(now > was) ? "" : " " + stack(now)), timer: setTimeout(() => { S.did.delete(a.id); render(); }, SAID) });
}
/** One plate a player: who, and one line under it. White is to act, or has just won. */
function plate(p, up) {
  const g = game(), s = seat(p.id), turn = g.turn?.id === p.id, on = inHand(p) && g.phase !== "wait", talk = S.says.get(p.id)?.text, did = S.did.get(p.id)?.word, name = p.name ?? s?.name ?? "";
  const shows = on && p.shown && p.handName && (g.phase === "showdown" || g.phase === "pay") && turned([...g.board, ...(p.cards ?? [])]) ? handText(p.handName, true) : null;
  const folded = p.state === "folded" && g.phase !== "wait", gone = s && !s.online && (turn || !on);
  const odds = chanceOf(p.id), side = sideAt(g) >= 0 && g.bonus[sideAt(g)].pays.reduce((n, x) => n + (x.to === p.id ? x.amount : x.from === p.id ? -x.amount : 0), 0), beat = badBeat(g);
  const [line, look] = side ? [(side > 0 ? "+" : "-") + money(Math.abs(side)), side > 0 ? "gain" : "loss"] : up ? [`+${money(up)}`, "gain"] : odds ? ["", "odds"] : beat?.id === p.id ? [`Was ${beat.was}`, "beat"] : talk ? [talk, "word"] : shows ? [shows, "word"] : folded ? ["Fold", "fold"] : p.state === "allin" ? ["All in", "all"] : g.phase === "set" && p.ready != null ? [p.ready ? "Done" : "Laying cards", "word"] : g.tour?.on && !on && !g.tour.in.includes(p.id) ? [outText(p.id), "word"] : p.sittingOut ? [g.tour?.on ? "Away" : "Sitting out", "word"] : gone ? ["Away", "word"]
    : p.state === "waiting" && g.phase !== "wait" ? ["Next hand", "word"] : p.chips === 0 && !on && !g.tour ? ["No chips", "word"] : did ? [did, "did"] : [stack(chipsOf(p)), "chips"];
  return h("div", { key: "n" + p.id, class: "tag" + (S.did.get(p.id)?.big ? ` big ${S.did.get(p.id).big}` : "") + (up ? " won" : turn ? " now" : !on && g.phase !== "wait" || p.sittingOut ? " off" : ""), "data-at": p.id, "data-kind": "tag" },
    s?.photo ? h("img", { key: s.photo, class: "face", src: `/photo/${S.room.id}/${s.photo}`, alt: "" }) : h("span", { key: "initial", class: "face letter", "aria-hidden": "true" }, [...name][0]?.toUpperCase() ?? ""),
    h("span", { key: "text", class: "text" }, h("span", { class: "name" }, h("b", { class: "fit" }, (s?.photo || g.nit) && slim() && !s?.bot ? name.split(" ")[0] : name), table?.flat && g.button === p.id && g.phase !== "wait" ? h("em", { class: "d", title: "Dealer" }, "D") : null, winsOf(p.id)), look === "odds" ? meter(p.id, "i", "fit line-odds") : h("i", { key: look === "beat" || look === "loss" ? look : "line", class: "fit line-" + look }, line)),
    turn ? h("span", { key: "sr", class: "sr" }, "to act") : null, turn ? clock(g.turn.deadline, turnMs()) : null);
}
/** "Out, 4th", or nothing to say about somebody who came too late. */
const outText = (id) => { const o = game().tour.out.find((x) => x.id === id); return o ? `Out, ${nth(o.place)}` : "Next one"; };
/** The nit game: one small square for each win needed, filled once it is there. */
function winsOf(id) {
  const n = game().nit, got = n?.wins[id];
  return got == null ? null : h("em", { key: "wins", class: "wins" + (got >= n.need ? " safe" : ""), title: got >= n.need ? "Safe in the nit game" : `Nit game: ${got} of ${n.need} wins` }, Array.from({ length: n.need }, (_, i) => h("i", { key: i, class: i < got ? "on" : null })));
}
function labels() {
  if (game().tour?.over && game().phase === "wait" && !(S.podiumAt > Date.now())) return [podium(game().tour, S.you)];
  const g = game(), list = [], paying = g.phase === "pay", won = new Map();
  if (paying && allOpen()) for (const r of g.results ?? []) for (const w of r.winners) won.set(w.id, (won.get(w.id) ?? 0) + w.amount);
  for (const p of g.players) {
    if (p.id !== S.you) list.push(plate(p, won.get(p.id)));
    else if (handName()) list.push(btn([chanceOf(p.id) ? meter(p.id, "strong") : null, h("b", { key: "name" }, handName())], () => open("ranks"), "handname" + (won.get(p.id) ? " won" : chanceOf(p.id) ? " withodds" : ""), { key: "hand", "data-at": p.id, "data-kind": "hand", "aria-label": `Your best hand: ${handName()}.${chanceOf(p.id) ? ` Chance to win: ${chanceOf(p.id).text}.` : ""} Show what beats what.` }));
    if (p.bet) list.push(h("div", { key: "b" + p.id, class: "stake", "data-at": p.id, "data-kind": "bet" }, table?.flat ? h("svg", { class: "chip", "aria-hidden": "true" }, h("use", { href: "#chip" })) : null, h("b", null, money(p.bet))));
  }
  // One pot, with every bet in it. When somebody is all in for less, a tap lists who can win which part.
  if (g.phase !== "wait" && !paying && allChips()) {
    const many = g.pots.length > 1, inside = [h("small", null, many ? `${g.pots.length} pots` : "Pot"), h("b", { class: "fit" }, money(allChips()))];
    list.push(many ? btn(inside, () => open("pots"), "pot", { key: "pot", "data-kind": "pot", "aria-label": `${g.pots.length} pots, ${money(allChips())} together. Show each.` }) : h("div", { key: "pot0", class: "pot", "data-kind": "pot" }, inside));
  }
  const rows = result(), room = rows && !S.last.off && spot(rows), before = lastHand();
  if (room) list.push(banner(rows, room));
  // Any game but plain Hold'em says its name and its rule on the cloth in every hand, until the flop: nobody should learn the rules from a result.
  const said = S.news?.hand === g.hand ? S.news.lines : [];
  const kind = KINDS[g.settings.game], tells = kind && inPlay() && !g.board.length && g.phase !== "pay" && (g.settings.game !== "holdem" || MODES[g.mode]);
  if (tells) list.push(h("p", { key: "game", class: "lasthand game", "data-kind": "last" }, h("strong", null, (g.every ? `Game ${g.every.i} of ${g.every.of}: ` : "") + kind.name + (g.bomb ? ", bomb pot" : "")), h("small", null, kind.line), said.map((x) => h("small", { key: x }, h("b", null, x)))));
  else if (said.length && inPlay() && !g.board.length && g.phase !== "pay") list.push(h("p", { key: "news", class: "lasthand news", "data-kind": "last" }, said.map((x, i) => h(i ? "small" : "strong", { key: x }, x))));
  else if (before) list.push(before);
  if (g.bomb && !tells && !g.board.length && g.phase !== "pay") list.push(h("p", { key: "bomb", class: "lasthand bomb", "data-kind": "last" }, h("strong", null, "Bomb pot"), h("small", null, `Everybody puts in ${money(big() * 2)}`)));
  // An empty chair asks for somebody to sit in it. One is enough.
  if (me() && !g.board2 && !(inPlay() && cardsIn(g.settings.game) > 4) && g.players.length < 5 && S.room.seats.length < 8 && !(table?.flat && low())) list.push(btn(S.copied ? "Link copied" : "Invite", invite, "empty", { key: "empty", "data-kind": "empty", "aria-label": "Empty seat. Invite a friend" }));
  return list;
}

/** Who won, how much and with what: said in the dock, so the board stays in view. */
/** Chips nobody matched never were in the pot. Said only when it explains something: after everybody else folded it does not. */
const wentBack = (g) => (g.returned && (g.phase !== "pay" || g.results?.some((r) => r.winners[0].name)) ? `${money(g.returned.amount)} ${g.returned.id === S.you ? "comes back to you" : `goes back to ${nameOf(g.returned.id)}`}` : "");

/** The rows to tell: one for each pot, or one in all when the same people win everything. */
function won4() {
  const g = game();
  if (g.phase !== "pay" || !g.results?.length || !allOpen()) return null;
  const side = sideAt(g);
  if (side >= 0) return [sideRow(g.bonus[side])];
  const all = g.boards === 3 ? "All three boards" : "Both boards", ruled = KINDS[g.settings.game]?.win === "majority";
  const by = g.results.filter((r) => !r.takes).map((r) => ({ ...r, who: r.winners.map((w) => w.id).join() })), same = by.every((r) => r.who === by[0].who);
  if (!same && by.some((r) => r.run != null || r.half) && new Set(by.map((r) => r.pot)).size > 1) { // two boards and side pots: what each player gets is all that matters
    const sums = new Map();
    for (const r of by) for (const w of r.winners) sums.set(w.id, (sums.get(w.id) ?? 0) + w.amount);
    return [...sums].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, n]) => ({ mine: id === S.you, who: id === S.you ? "You win" : `${nameOf(id)} wins`, few: null, sum: money(n), with: "", pot: null }));
  }
  const list = same ? [{ ...by[0], amount: by.reduce((n, r) => n + r.amount, 0) }] : by;
  return list.slice(0, 3).map((r, i) => {
    const mine = r.winners.some((w) => w.id === S.you), many = r.winners.length > 1, share = (same ? by : [r]).reduce((n, x) => n + (x.winners.find((w) => w.id === S.you)?.amount ?? 0), 0);
    const who = many ? (mine ? "You split it" : `${people(r.winners.map((w) => w.id))} split`) : mine ? "You win" : `${nameOf(r.winners[0].id)} wins`;
    const pot = list.length < 2 ? null : r.half ? (r.half === "low" ? "Low half" : "High half") : r.run != null ? `Board ${r.run + 1}` : r.pot === 0 || i === 0 && r.pot == null ? "Main pot" : list.length > 2 ? `Side pot ${r.pot ?? i}` : "Side pot";
    return { great: list.length < 2 && !many && isGreat(r.winners[0].name) ? r.winners[0].name.split(",")[0] : null, mine, who, few: many && !mine ? `${r.winners.length} players split` : null, sum: money(many && mine ? share : r.amount), with: same && by.length > 1 && by[0].run != null ? all : same && by.length > 1 && by[0].half ? "Both halves" : (list.length < 2 && !many && r.run == null && beaten(r.winners[0])) || (ruled && r.run == null && r.winners[0].name ? took(r.winners[0].id, r.pot) : r.winners[0].name ?? (g.players.filter(inHand).length < 2 ? bluffed(g) || "All others folded" : "")), pot };
  });
}
/** Everybody folded to a bet, and the winner turns up nothing at all. */
function bluffed(g) {
  const p = g.players.find((x) => x.id === g.results[0].winners[0].id);
  return p?.shown && g.board.length > 2 && ["bet", "raise"].includes(p.last) && /^\S+ high$/.test(p.handName ?? "") ? `It was a bluff: ${p.handName}` : "";
}
/** Which boards somebody won, where two of three take it all. */
function took(id, pot) {
  const list = [...new Set(game().results.filter((r) => r.takes && (r.pot === pot || r.pot === 0) && r.winners.length === 1 && r.winners[0].id === id).map((r) => r.run + 1))];
  if (pot || list.length < 2) return "Won two of the three boards"; // the rows are those of the main pot
  return list.length > 2 ? "Won all three boards" : `Won boards ${list.join(" and ")}`;
}
/** "Flush beats pair of 9s": against you when you were still in, or else against the best other hand that was shown. */
function beaten(w) {
  const g = game(), lost = g.players.filter((p) => p.id !== w.id && inHand(p) && p.handName && p.cards?.[0]);
  if (!w.name || !lost.length || g.board.length < 5 || g.boards > 1) return "";
  let p = lost.find((x) => x.id === S.you) ?? lost[0];
  if (p.id !== S.you && lost.length > 1) try { const o = odds(lost.map((x) => x.cards), g.board, { game: g.settings.game }); p = lost[o.findIndex((x) => x.win || x.tie)] ?? p; } catch { /* the first one will do */ }
  return why(w.name, p.handName);
}
/** Said once, in the middle of the table; the next hand never waits for it. */
function result() {
  const g = game(), rows = won4();
  if (!rows) return null;
  const lied = !g.results[0].winners[0].name && bluffed(g), key = `${g.hand}.${g.results.length}.${sideAt(g)}.${!!lied}`, beat = badBeat(g);
  if (told !== key) {
    told = key;
    sound.play(lied ? "slam" : rows.some((r) => r.mine) ? "win" : me()?.total ? "lose" : "pop");
    if (beat && !rows[0].side) sound.play("slam");
    live.textContent = (beat && !rows[0].side ? `Bad beat. ${beat.id === S.you ? "You were" : nameOf(beat.id) + " was"} ${beat.was} to win. ` : "") + rows.map((r) => `${r.pot ? r.pot + ": " : ""}${r.who} ${r.sum}${r.with ? ", " + r.with : ""}`).concat(wentBack(g) || []).join(". ");
    S.last = { hand: g.hand, off: false, main: S.last?.hand === g.hand ? S.last.main : null };
  }
  S.last.rows = rows;
  if (!rows[0].side) S.last.main = rows;
  return rows;
}
/** The free place between the shared cards and your own, clear of every plate: {x, y, w, h}, or nothing where there is none. */
function middle(rows) {
  const lines = rows.length, long = lines < 2 && !rows[0].few && rows[0].who.length > 15 ? 23 : 0;
  const b = table?.whereBoard?.(), own = S.you && table?.whereCards?.(S.you), css = getComputedStyle(app), pw = parseFloat(css.getPropertyValue("--plate")), ph = parseFloat(css.getPropertyValue("--tall")), z = zone();
  if (!b?.w || low() && table.flat) return null;
  const top = b.y + b.h / 2 + 10, bottom = (own?.w ? own.y - own.h / 2 : z.b) - 8;
  let half = Math.min(250, b.x - 8);
  for (const p of game().players) {
    if (p.id === S.you) continue;
    const at = table.where(p.id), c = table.whereCards?.(p.id);
    for (const r of [at && { x: Math.max(z.l + pw / 2, Math.min(z.r - pw / 2, at.x)), y: at.y, w: pw, h: ph }, p.cards && c]) if (r?.w && r.y + r.h / 2 > top && r.y - r.h / 2 < bottom) half = Math.min(half, Math.abs(r.x - b.x) - r.w / 2 - 5);
  }
  return half >= 50 && bottom - top >= (half < 115 ? lines < 2 ? 112 + long : 17 + lines * 42 : lines < 2 ? 78 : 22 + lines * 28) ? { x: b.x, y: top, w: Math.round(half * 2), h: bottom - top } : null;
}
/** The place for a result is chosen anew only when the table itself is laid out anew: cards that rise must not push it about. */
const layout = () => { const b = table?.whereBoard?.(), at = game().players.filter((p) => p.id !== S.you).map((p) => table?.where(p.id)); return [innerWidth, innerHeight, S.plain, app.style.getPropertyValue("--plate"), ...[b, ...at].flatMap((p) => (p ? [Math.round(p.x / 6), Math.round(p.y / 6)] : [0]))].join(); };
function spot(rows) {
  const k = rows.length + "," + layout();
  if (S.last.k !== k || !S.last.room) Object.assign(S.last, { k, room: middle(rows) });
  return S.last.room;
}
function banner(rows, room) {
  const slender = room && room.w < 230;
  return h("button", { key: "result", type: "button", class: `result n${rows.length}${rows.some((r) => r.mine) ? " good" : ""}${rows.length > 1 ? " many" : ""}${slender ? " slender" : ""}`, "data-kind": room ? "result" : null, "aria-label": `${rows.map((r) => `${r.pot ? r.pot + ": " : ""}${r.who} ${r.sum}${r.with ? ", " + r.with : ""}`).join(". ")}. Close`, onclick: () => { S.last.off = true; render(); }, style: room ? { width: room.w + "px" } : null },
    rows.map((r, i) => h("span", { key: i, class: "win" }, h("b", { class: "fit" }, r.few && (slender || r.who.length > (!room && low() ? 22 : 30)) ? r.few : rows.length > 1 ? ({ "Board 1": "Board 1: ", "Board 2": "Board 2: ", "Board 3": "Board 3: ", "High half": "High: ", "Low half": "Low: " }[r.pot] ?? "") + r.who.replace(/ wins?$/, "") : r.who), r.sum ? h("strong", { class: "fit" }, r.sum) : null, r.great ? h("em", { class: "great", "aria-label": r.great }, [...r.great].map((c, k) => h("i", { key: k, style: { "--k": String(k) } }, c === " " ? "\u00a0" : c))) : r.with && (rows.length < 2 || (room ? room.w >= 400 : innerWidth >= 700 && !low())) ? h("small", { class: "with" }, r.with) : null)));
}
const past = (r) => `${r.who.replace(/ wins?$/, " won")} ${r.sum}`;
/** The next hand has begun: what the last one came to stays readable where the shared cards will lie, until they come or it is tapped. After that it stands in the menu. */
function lastHand() {
  const g = game(), l = S.last;
  if (!l || l.off || g.phase === "pay" || g.board.length || g.hand > l.hand + 1) return null;
  const list = l.main ?? l.rows, r = list[0], how = list.length > 1 ? (/half/.test(r.pot) ? "high half of the pot" : /Board/.test(r.pot) ? r.pot.toLowerCase() : `main pot of ${list.length}`) : r.with;
  if (S.podiumAt > Date.now()) return null; // the winner's plaque is in the air there
  return h("button", { key: "lasthand", type: "button", class: "lasthand", "data-kind": "last", "aria-label": `Last hand: ${past(r)}${how ? ", " + how : ""}. Close`, onclick: () => { l.off = true; render(); } }, h("small", null, "Last hand"), h("span", null, past(r)), how ? h("small", null, how) : null);
}

function sitForm() {
  const r = rules(), list = amounts(r.minBuy, r.maxBuy), names = S.room.seats.map((s) => s.name), tour = game().tour;
  const sit = (e) => {
    e.preventDefault();
    const name = e.target.elements.name.value.trim();
    if (!name) { e.target.elements.name.focus(); return say("Type a name first."); }
    S.name = name; save("name", name);
    send({ t: "sit", name, ...(r.tour ? {} : { buyIn: S.buy }) });
  };
  return h("form", { key: "sit", class: "sit", onsubmit: sit },
    h("label", { for: "name", class: "who" }, names.length > 3 ? `${names.length} players at the table` : names.length ? `${people(S.room.seats.map((s) => s.id))} at the table` : "Take the first seat"),
    h("input", { id: "name", name: "name", maxlength: 16, autocomplete: "nickname", placeholder: "Your name", spellcheck: "false", enterkeyhint: "go", init: (el) => { el.value = S.name; } }),
    r.tour ? h("span", { class: "bring" }, tour?.on && !tour.open ? "A tournament is on. You can watch, and play the next one." : `Tournament: everybody starts with ${money(r.stack)} chips`) : null,
    !r.tour && list.length > 1 ? h("span", { class: "bring" }, "Chips to bring") : null,
    !r.tour && list.length > 1 ? picks(list, S.buy, (v) => { S.buy = v; render(); }, money, "Chips to bring") : null,
    h("button", { type: "submit", class: "btn solid go" }, "Sit down"),
    btn("New to poker? What beats what", () => open("ranks"), "text help"));
}

/** Without "deals by itself", the host begins every hand. One tap, then it rests until the table answers. */
/** Two quick taps buy in once. */
let bought = 0;
function buyIn() { if (Date.now() - bought < 1500) return; if (send({ t: "rebuy", amount: S.buy })) bought = Date.now(); }
function deal() {
  const key = moment();
  if (!game().canStart || S.sent?.key === key || !send({ t: "start" })) return;
  S.sent = { key, move: "start" };
  setTimeout(() => { if (S.sent?.key === key) { S.sent = null; render(); } }, 3500);
  render();
}

/** One plain sentence for people who listen: what happened, and what it costs. On the screen the plates and buttons say it. */
function situation(c) {
  const g = game(), p = me(), pre = g.street === "preflop";
  if (c.check) return pre ? "Nobody raised. Checking is free." : "Nobody has bet. Checking is free.";
  const from = g.players.filter((x) => x.id !== S.you && x.bet === g.toCall), who = from.find((x) => ["raise", "bet"].includes(x.last)) ?? from[0];
  const cost = c.callAmount >= p.chips ? "Calling puts you all in." : `It costs ${money(c.callAmount)} to stay in.`;
  if (pre && g.toCall <= big()) return cost;
  if (!who) return cost;
  return `${who.name} ${who.state === "allin" ? "is all in for" : who.last === "raise" ? "raised to" : "bet"} ${money(who.bet)}. ${cost}`;
}

/** Ready amounts, and all in, always there on your turn. They only change what the Raise button says. */
function sizes(c, key) {
  if (!c.canRaise) return h("p", { key: "t", class: "tell" }, c.callAmount >= me().chips ? "Calling takes all your chips." : "You cannot raise now.");
  const a = aim(), pre = game().street === "preflop";
  const list = pre ? [["2.5x", times(2.5)], ["3x", times(3)]] : [["Half pot", potRaise(0.5)], ["Pot", potRaise(1)]];
  const size = (label, v, on, run, more) => btn([h("span", { class: "fit" }, label), v ? h("small", { class: "fit" }, v) : null], run, "size" + (on ? " on" : ""), { key: label, "aria-pressed": String(!!on), "data-do": `${key}.${label}`, ...more });
  return h("div", { key: "sizes", class: "sizes", role: "group", "aria-label": raiseWord() },
    list.map(([t, v]) => size(t, money(v), !a.all && a.to === v, () => setRaise(v, { touched: true }), { disabled: v < c.min || v >= c.max })),
    upright() && !only(c) ? size("Other", "amount", S.raise.open, openRaise, { id: "other", "aria-pressed": null, "aria-expanded": String(!!S.raise.open), "aria-label": "Another amount" }) : null,
    size("All in", money(c.max), a.all, askAll, { id: "ask-all" }));
}
/** Any amount: less, slide, more, or type it. */
function slider(c) {
  const r = S.raise, a = aim();
  if (only(c)) return h("p", { key: "slide", class: "tell" }, "All in is your only raise.");
  // More room on the slider for the small amounts, where most raises are.
  const span = c.max - c.min, toPos = (v) => Math.round(1000 * Math.sqrt((v - c.min) / (span || 1))), fromPos = (x) => c.min + span * (x / 1000) ** 2;
  return h("div", { class: "slide", key: "slide" },
    btn("\u2212", () => setRaise(r.to - big(), { touched: true }), "nudge", { "aria-label": `${money(big())} less`, disabled: r.to <= c.min, key: "less" }),
    h("input", { key: "range", id: "range", type: "range", min: 0, max: 1000, step: 1, "aria-label": raiseWord(), "aria-valuetext": amountText(), init: (el) => { el.value = toPos(r.to); }, oninput: (e) => { const v = fromPos(Number(e.target.value)); setRaise(e.target.value === "1000" ? allIn : Math.min(v, c.max - UNIT), { drag: true, quiet: true, touched: true }); } }),
    btn("+", () => setRaise(r.to + big(), { touched: true }), "nudge", { "aria-label": `${money(big())} more`, disabled: a.all, key: "more" }),
    h("input", { key: "typed", id: "typed", inputmode: "numeric", maxlength: 9, autocomplete: "off", "aria-label": `${raiseWord()}, type an amount`, class: r.fixed ? "fixed" : null, init: (el) => { el.value = String(r.to); }, onfocus: (e) => e.target.select(), oninput: (e) => { Object.assign(S.raise, { typed: e.target.value, fixed: false, touched: true }); render(); }, onchange: typedDone, onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); if (!e.repeat) $("do-raise")?.click(); } } }));
}
/** Leaving the typed number settles it on an amount the table allows. */
function typedDone() {
  const c = can(), r = S.raise, a = aim();
  if (!a || r.typed == null) return;
  const n = a.all ? c.max : snap(a.to, c);
  Object.assign(r, { to: n, all: a.all, fixed: !a.all && n !== a.to, typed: null });
  render();
}
/** The slider and the number show the same amount, unless a finger or a key is on them. */
function syncRaise() {
  const r = S.raise, c = can(), range = $("range"), typed = $("typed");
  if (!r || !c?.canRaise) return;
  if (range && !r.drag) range.value = Math.round(1000 * Math.sqrt((r.to - c.min) / (c.max - c.min || 1)));
  r.drag = false;
  if (typed && r.typed == null) typed.value = String(r.to);
}
/** The first time only: one short line in the turn row, gone for good once it was read or something was played. */
const learn = (k) => { S.learned.add(k); save("poker.learned", [...S.learned].filter(Boolean).join(",")); };

/** Your cards lie as they were dealt until you change places: no hint about what would be best. */
function laying() {
  const g = game(), p = me();
  if (g.phase !== "set" || !inHand(p) || p.order || !p.cards?.[0]) return null;
  if (S.lay?.hand !== g.hand) S.lay = { hand: g.hand, order: p.cards.map((_, i) => i), pick: null };
  return S.lay;
}
function tapCard(slot) {
  const l = laying();
  if (!l) return;
  if (l.pick == null) l.pick = slot;
  else { [l.order[l.pick], l.order[slot]] = [l.order[slot], l.order[l.pick]]; l.pick = null; }
  render();
}
function layDock(l) {
  const g = game(), p = me(), names = g.setting?.names ?? {}, sent = S.sent?.key === moment();
  const done = () => { if (!sent && send({ t: "layout", hand: g.hand, order: l.order })) { S.sent = { key: moment(), move: "layout" }; setTimeout(() => { if (S.sent?.move === "layout") { S.sent = null; render(); } }, 3500); render(); } };
  return [h("div", { key: "head", class: "head mine" }, h("strong", { class: "fit" }, l.pick == null ? "Two cards for each board" : "Swap it with which card?"), btn("Done", done, "solid laid", { key: "done", id: "do-lay", disabled: sent, "data-do": "layout." + g.hand }), clock(g.setting?.deadline, 45000)),
    h("div", { key: "lay", class: "laying" }, Array.from({ length: g.boards }, (_, b) => { const pair = [l.order[b * 2], l.order[b * 2 + 1]], name = names[[...pair].sort((x, y) => x - y).join("-")]?.[b];
      return h("div", { key: b, class: "forboard", role: "group", "aria-label": `Board ${b + 1}` }, h("b", null, `Board ${b + 1}`), h("span", { class: "two" }, pair.map((c, i) => h("button", { key: c, type: "button", class: "laycard" + (l.pick === b * 2 + i ? " on" : ""), "aria-pressed": String(l.pick === b * 2 + i), "aria-label": cardName(p.cards[c]), onclick: () => tapCard(b * 2 + i) }, cardFace(p.cards[c], low() ? 48 : 58)))), h("small", { class: "fit" }, name ? handText(name, true) : "")); }))];
}

/** The game, one tap away, whenever no hand is being played. */
const change = (long) => btn(long ? `Game: ${gameName(rules().game)}. Change` : "Change game", () => { S.from = false; open("setup"); }, "line change", { key: "change", id: "change" });
const BLIND = "You are dealt in when the big blind reaches you.";
function dock() {
  const g = game(), p = me();
  if (!p) {
    if (S.barred) return [h("p", { class: "line", key: "l" }, "The host removed you. You can watch.")];
    if (S.room.seats.length >= 8) return [h("p", { class: "line", key: "l" }, "The table is full. You are watching.")];
    return [sitForm()];
  }
  if (can() && S.raise?.key !== moment()) S.raise = freshRaise();
  const c = can(), key = moment(), locked = S.sent?.key === key, done = result(), own = S.says.get(S.you)?.text, turn = g.turn?.id, cost = c?.callAmount || price();
  const mine = () => h("span", { class: "bank" }, own ? h("em", null, own) : null, table?.flat && g.button === S.you && g.phase !== "wait" ? h("i", { class: "d", title: "You are the dealer" }, "D") : null,
    p.state === "allin" ? h("b", { class: "all" }, "All in") : [h("b", null, stack(chipsOf(p))), S.bb || low() ? null : " chips"]);
  const head = (text, hot, total = turnMs(), right = mine()) => h("div", { key: "head", class: "head" + (hot ? " mine" : "") }, h("strong", { class: "fit" }, text), right, turn ? clock(g.turn.deadline, total) : null);
  const row = (...kids) => h("div", { key: "row", class: "row1" }, kids);
  const text = (t, cls = "") => h("p", { key: "t", class: "tell " + cls }, t);
  const wide = (label, run, cls, name) => h("div", { key: "moves", class: "moves" }, btn(label, run, "big wide " + cls, { key: name, "data-do": name + "." + g.hand }));
  const act2 = (label, sub, on, run, cls, name, k, one = name) => btn([h("span", { class: "fit" }, label), sub ? h("b", { class: "fit" }, sub) : null], run, "big " + cls + (locked && S.sent.move === name ? " sent" : ""), { key: name, id: "do-" + (name === "check" ? "call" : name), disabled: !on || locked, "data-key": k, "data-do": `${key}.${one}`, "aria-label": sub ? `${label} ${sub}` : null });

  const a = !locked && aim(), owes = c ? !c.check : g.phase === "bet" && p.state === "in" && price() > 0;
  const moves = h("div", { key: "moves", class: "moves" },
    act2("Fold", null, c && !c.check, () => act("fold"), "line", "fold", "F"),
    owes ? act2(cost >= p.chips ? "Call, all in" : "Call", money(Math.min(cost, p.chips)), c?.call, () => act("call"), "solid", "call", "C") : act2("Check", null, c?.check, () => act("check"), "solid", "check", "C"),
    a?.all ? act2("Yes, all in", money(c.max), true, confirmRaise, "hot", "raise", "Enter", "allin")
      : act2(a && !only(c) ? raiseWord() : g.toCall === 0 && g.phase === "bet" ? "Bet" : "Raise", a && !only(c) ? money(a.to) : null, a && !only(c), confirmRaise, "green", "raise", S.raise?.touched ? "Enter" : "R", "raise" + (S.raise?.fixed ? "." + a.to : "")));

  const T = g.tour;
  if (T?.rebuy) return [h("div", { key: "head", class: "head mine" }, h("strong", { class: "fit" }, "Out of chips. Buy in again?"), h("span", { class: "bank" }, h("b", null, until(g.deadline))), clock(g.deadline, 17000)), row(text(`${money(g.settings.stack)} new chips. The table waits for you.`)), wide(`Buy in for ${money(g.settings.stack)}`, () => send({ t: "rebuy", amount: g.settings.stack }), "solid", "rebuy")];
  if (done) {
    const beat = badBeat(g);
    if (beat && !done[0].side) { // everybody gets to say something about it
      const say2 = h("div", { key: "beat", class: "sizes beats", role: "group", "aria-label": "Say something" }, BEAT_WORDS.map((k) => btn(WORDS[k], () => send({ t: "react", k }), "size", { key: k, "data-do": `${g.hand}.react.${k}` })));
      const top = h("div", { key: "beathead", class: "head beat" }, h("strong", { class: "fit" }, beat.id === S.you ? `Bad beat. You were ${beat.was}` : `Bad beat. ${nameOf(beat.id)} was ${beat.was}`));
      return !S.last.off && !spot(done) ? [banner(done, null), h("div", { key: "moves", class: "moves" }, say2.kids)] : [top, h("div", { key: "row", class: "row1" }, say2), moves];
    }
    if (!S.last.off && !spot(done)) return [banner(done, null), g.canShow ? wide("Show my cards", () => send({ t: "show" }), "line", "show") : moves];
    return [head("Hand over"), row(g.canShow ? btn("Show my cards", () => send({ t: "show" }), "line show", { key: "show", "data-do": `${g.hand}.show` }) : wentBack(g) ? text(wentBack(g) + ".") : null), moves];
  }
  const host = S.room.hostId === S.you, pick = g.choosing;
  if (pick && !pick.game && pick.id === S.you) return [h("div", { key: "head", class: "head mine" }, h("strong", { class: "fit" }, "You deal. Pick the game"), clock(pick.deadline, 20000)),
    gamePicker({ tab: S.tab ?? 0, onTab: (i) => { S.tab = i; render(); }, players: pick.players ?? 2, onPick: (k) => send({ t: "choose", game: k }), doKey: (k) => `choose.${k}.${g.hand}` })];
  if (pick) return [head(pick.game ? `${pick.id === S.you ? "You picked" : `${nameOf(pick.id)} picks`} ${gameName(pick.game)}` : `${nameOf(pick.id)} is picking the game`), row(text(pick.game ? KINDS[pick.game].line : "Dealer's choice: a new game every hand.")), moves];
  const lay2 = laying();
  if (lay2) return layDock(lay2);
  if (g.phase === "set") { const wait = g.players.filter((x) => x.ready === false).map((x) => x.id); return [head(wait.length ? `Waiting for ${wait.length > 2 ? wait.length + " players" : people(wait)}` : "Showing hands"), row(text(p.order ? "Your cards are laid out." : "Two cards go to each board.")), moves]; }
  if (T && g.phase === "wait" && !T.on && p.sittingOut) return [head("You are sitting out"), row(text("Come back to play the next tournament.")), wide("I am back", () => send({ t: "sitout", on: false }), "solid", "back")];
  if (T && g.phase === "wait" && !T.on) {
    const n = S.room.seats.length;
    if (g.canStart && host) return [head(T.over ? "Play another one?" : "Tournament"), row(text(T.over ? "Same chips for everybody." : `${n} players, ${money(rules().stack)} chips each.`, "ask"), change()), h("div", { key: "moves", class: "moves" }, btn(T.over ? "Play again" : "Start the tournament", deal, "big solid", { key: "deal", id: "do-deal", disabled: locked, "data-do": "deal." + g.hand }))];
    if (g.canStart) return [head(T.over ? "The tournament is over" : "Tournament"), row(text(`Waiting for ${nameOf(S.room.hostId)} to start ${T.over ? "another one" : "it"}`)), moves];
  }
  if (T?.on && !inHand(p) && !T.in.includes(p.id)) { const o = T.out.find((x) => x.id === p.id); return [head(o ? `You are out, ${nth(o.place)} place` : "A tournament is on"), row(text(`${T.left} players are left. ${o && !g.settings.rebuys ? "Buying in again is off in this tournament." : "You can watch until the next one."}`)), !o && T.open && p.sittingOut ? wide("Join now", () => send({ t: "sitout", on: false }), "solid", "back") : moves]; }
  if (g.canStart && host) {
    if (p.chips === 0 && g.canRebuy) amounts(...room4(p)); // settles how much the button offers
    const go = (cls) => btn("Deal the hand", deal, "big " + cls, { key: "deal", id: "do-deal", disabled: locked, "data-do": "deal." + g.hand });
    const more = p.chips === 0 && g.canRebuy ? btn(`Buy in for ${money(S.buy)}`, buyIn, "big line", { key: "rebuy", "data-do": "rebuy." + g.hand })
      : p.chips && p.sittingOut ? btn("I am back", () => send({ t: "sitout", on: false }), "big line", { key: "back", "data-do": "back." + g.hand }) : null;
    const n = g.players.filter((x) => x.chips > 0 && !x.sittingOut).length;
    return [head(p.chips === 0 ? "You are out of chips" : p.sittingOut ? "You are sitting out" : "Ready to deal"), row(text(`${n} players are ready.`, "ask"), change()), h("div", { key: "moves", class: "moves" }, go("solid"), more)];
  }
  if (p.chips === 0 && !inHand(p) && !(T && !T.on)) {
    if (!g.canRebuy) return [head("You are out of chips"), row(text(rules().rebuy ? "You can buy in again when this hand is over." : "This table does not sell more chips. You can watch.")), moves];
    const list = amounts(...room4(p));
    return [head("You are out of chips"), row(list.length > 1 ? picks(list, S.buy, (v) => { S.buy = v; render(); }, money, "Chips to buy") : null), wide(`Buy in for ${money(S.buy)}`, buyIn, "solid", "rebuy")];
  }
  if (p.sittingOut) return [head("You are sitting out"), row(text(T?.on ? "The tournament goes on: your blinds are paid and your hands are folded." : "Your seat and your chips are safe.")), wide("I am back", () => send({ t: "sitout", on: false }), "solid", "back")];
  if (g.phase === "wait") {
    if (g.canStart) return [head("Next hand"), row(text(p.waiting ? BLIND : `Waiting for ${nameOf(S.room.hostId)} to deal`)), moves];
    return [head("Waiting for players"), row(host ? change(true) : text("The cards are dealt when two people are ready.")), h("div", { key: "moves", class: "moves" }, btn(navigator.share ? "Invite friends" : S.copied ? "Link copied" : "Copy the link", invite, "big solid", { key: "invite", "data-do": "invite" }), host && S.room.seats.length < 8 ? btn("Add a bot", () => send({ t: "addBot" }), "big line", { key: "bot", "data-do": "bot" }) : null)];
  }
  if (c && !locked) {
    const r = S.raise, hint = c.check ? "check" : "call", back = btn("Go back", dropRaise, "text back", { "data-do": key + ".back" });
    const tip = !S.learned.has(hint) && !S.missed && btn("OK", () => { learn(hint); render(); }, "text back", { "aria-label": "OK, got it" });
    const first = upright() && r?.open ? h("div", { key: "head", class: "head mine set" }, slider(c), turn ? clock(g.turn.deadline, turnMs()) : null)
      : a?.all ? head("Put in all your chips?", true, turnMs(), back)
        : tip ? head(c.check ? "Your turn. Checking is free" : "Your turn. Call to stay in", true, turnMs(), tip)
          : head(S.missed ? "The bet went up. Your turn" : "Your turn", true);
    return [first, row(sizes(c, key)), upright() || !c.canRaise ? null : h("div", { key: "exact", class: "exact" }, slider(c)), moves];
  }
  const waitFor = turn && turn !== S.you ? `${nameOf(turn)}'s turn` : { deal: "Dealing", street: "Dealing", showdown: "Showing hands" }[g.phase] ?? (locked ? { fold: "Folding", check: "Checking", call: "Calling", raise: "Raising" }[S.sent.move] : "One moment");
  if (p.state === "waiting" || p.state === "out") return [head(waitFor), row(text(p.waiting ? BLIND : "You are in from the next hand.")), moves];
  if (p.state === "folded") return [head(waitFor), row(text(wentBack(g) ? `You folded. ${wentBack(g)}.` : "You folded. Next hand soon.")), moves];
  if (p.state === "allin") return [head(g.board2 && !(g.boards > 1) ? "Two boards, half the pot each" : waitFor), row(text(wentBack(g) ? wentBack(g) + "." : `You are all in with ${money(p.total)}.`)), moves];
  if (g.phase === "bet" && !locked && (price() > 0 || !p.last || /blind/i.test(p.last))) {
    const pick = (kind, label, sub) => h("button", { key: kind, id: "early-" + kind, type: "button", class: "early" + (S.early?.kind === kind ? " on" : ""), "aria-pressed": String(S.early?.kind === kind), "data-do": `early.${kind}.${g.hand}.${g.street}.${price()}`, onclick: () => early(kind) }, h("i", { class: "box" }), h("span", null, label), sub ? h("small", null, sub) : null);
    return [head(waitFor), h("div", { key: "row", class: "row1 earlies", role: "group", "aria-label": "Choose before your turn" }, pick("fold", "Check or fold"), pick("call", "Call any")), moves];
  }
  return [head(waitFor), row(text(S.missed ? "Your early choice was dropped: the bet went up." : wentBack(g) ? wentBack(g) + "." : "")), moves];
}

const menuHead = (title, back) => h("div", { class: "menuhead" }, h("h2", null, title), btn(back && S.from ? "Back" : "Close", back && S.from ? () => { S.panel = null; S.menu = true; render(); focusPanel(); } : shut, "flat shut"));
const aside = (key, title, back, ...kids) => h("aside", { key, class: "menu", role: "dialog", "aria-modal": "true", "aria-label": title }, menuHead(title, back), can() && !S.sent ? btn("Your turn. Back to the table", shut, "solid", { key: "turn" }) : null, kids);

function menu() {
  const g = game(), host = S.room.hostId === S.you, p = me(), s = p && seat(S.you);
  const rows = g.players.map((x) => ({ ...x, net: x.chips + (g.phase === "pay" ? 0 : x.total) - (x.bought ?? 0) })).sort((a, b) => b.net - a.net);
  return aside("menu", "Table", false,
    p ? h("div", { class: "grid words", role: "group", "aria-label": "Say something" }, WORDS.map((w, k) => btn(w, () => { send({ t: "react", k }); shut(); }, "line", { key: k }))) : null,
    S.last?.rows && g.phase !== "pay" ? h("div", { class: "lastpots" }, h("b", null, "Last hand"), S.last.rows.map((r, i) => h("span", { key: i }, `${r.pot ? r.pot + ": " : ""}${past(r)}${r.with ? ", " + r.with : ""}`))) : null,
    g.tour ? standings(g.tour, g, S.you) : null,
    h("ol", null, rows.map((x) => h("li", { key: x.id }, h("b", null, x.name ?? nameOf(x.id)), h("span", null, g.tour && !x.removing ? "" : x.removing ? "Leaves after this hand" : x.net > 0 ? `Up ${money(x.net)}` : x.net < 0 ? `Down ${money(-x.net)}` : "Even"), !x.removing && host && x.id !== S.you && seat(x.id) ? sure("k" + x.id, "Remove", () => send({ t: "kick", id: x.id }), "text") : null))),
    h("div", { class: "grid" },
      btn(S.copied ? "Link copied" : "Copy link", copy, "line"),
      host && S.room.seats.length < 8 ? btn("Add a bot", () => send({ t: "addBot" }), "line") : null,
      btn(host ? "Table settings" : "Table rules", () => open("setup"), "line"),
      host && g.tour?.on ? sure("endtour", g.tour.ending ? "Ends after this hand" : "End the tournament", () => { send({ t: "endTour" }); shut(); }, "line", "End it with the chips as they are?") : null,
      g.bots?.length ? btn("The bots", () => open("bots"), "line") : null,
      btn("What beats what", () => open("ranks"), "line"),
      btn(S.checks?.ok && S.checks.checked ? `Shuffle check: hand ${S.checks.hand} passed` : "Check the shuffle", () => open("fair"), "line"),
      p && g.canRebuy && p.chips > 0 && room4(p) ? btn("Add chips", () => open("chips"), "line") : null,
      p && (p.chips > 0 || g.tour && p.sittingOut) ? p.sittingOut ? btn("I am back", () => { send({ t: "sitout", on: false }); shut(); }, "line") : p.state === "in" ? sure("out", "Sit out", () => { send({ t: "sitout", on: true }); shut(); }, "line", "Fold and sit out?") : btn("Sit out", () => { send({ t: "sitout", on: true }); shut(); }, "line") : null,
      p ? btn(s?.photo ? "Change your photo" : "Add your photo", pickPhoto, "line") : null,
      s?.photo ? btn("Take your photo off", () => { S.photo = ""; save("photo", ""); send({ t: "photo", data: null }); }, "line") : null,
      p ? sure("stand", "Leave seat", () => { send({ t: "stand" }); shut(); }, "line", p.state === "in" ? "Fold and leave?" : "Sure?") : null),
    h("div", { class: "opt" }, h("span", null, "Show chips as"), picks([false, true], S.bb, (v) => { S.bb = v; save("poker.bb", v ? "1" : "0"); render(); }, (v) => (v ? "Big blinds" : "Chips"), "Show chips as")),
    h("div", { class: "opt" }, h("span", null, "Table"), picks([false, true], S.plain, (v) => { S.plain = v; save("poker.flat", v ? "1" : "0"); pickTable(); }, (v) => (v ? "Simple" : "3D"), "Table")),
    h("div", { class: "opt" }, h("span", null, "Sound"), picks([true, false], !sound.muted, (v) => { sound.setMuted(!v); render(); }, (v) => (v ? "On" : "Off"), "Sound")),
    h("p", { class: "small" }, "These are play chips, not money."));
}

/** Several settings in one go. */
function tuneAll(patch) { if (send({ t: "settings", patch })) { S.tune = { ...S.tune, ...patch }; render(); } }
function tourRows(open, r, row, step, val) {
  const levels = (v) => (v ? `First ${v} level${v > 1 ? "s" : ""}` : "No"), mins = (v) => `${v} min`, times = (v) => (v ? `${v} time${v > 1 ? "s" : ""}` : "No"), kos = (v) => (v ? `${v} points` : "No"), places = (v) => (v > 1 ? `First ${v}` : "Winner only");
  const line = (k, label, list, text, more) => row(label, open ? step(k, label, list, text) : val(text(r[k])), more);
  return [open ? h("div", { key: "ready", class: "readymade", role: "group", "aria-label": "Ready-made tournaments" }, READY.map((x) => h("button", { key: x.name, type: "button", class: "game" + (x.wide ? " whole" : "") + (isReady(x.set, r) ? " on" : ""), "aria-pressed": String(isReady(x.set, r)), onclick: () => tuneAll(x.set) }, h("b", null, x.name), h("small", null, x.text)))) : null,
    line("stack", "Starting chips", [500, 1000, 1500, 2000, 3000, 5000, 10000], money),
    line("levelTime", "Blinds go up every", [1, 2, 3, 5, 8, 10, 15], mins),
    line("late", "Joining late", [0, 1, 2, 3, 4], levels),
    line("rebuys", "Buying in again", [0, 1, 2, 3], times, r.rebuys ? "Each player, at any point before the last hand." : null),
    line("bounty", "For a knockout", [0, 25, 50, 100], kos),
    r.bounty === 100 ? null : line("paid", "Places that win", [1, 2, 3], places),
    h("p", { key: "prizes" }, prizeLine(r, Math.max(S.room.seats.length, 2)))];
}
const inPlay = () => game().phase !== "wait";
function setup() {
  const host = S.room.hostId === S.you, r = rules(), on = !!game().tour?.on;
  const row = (label, control, more) => h("div", { class: "opt", key: label }, h("span", null, label), control, more ? h("small", null, more) : null), bb = (n) => (n ? money(n * r.smallBlind * 2) : "Off");
  const val = (v) => h("b", { class: "val" }, v), yes = (v) => (v ? "Yes" : "No"), time = (v) => (v ? `${v}s` : "None");
  const step = (k, label, ladder, text = money) => {
    const list = [...new Set([...ladder, r[k]])].sort((a, b) => a - b), i = list.indexOf(r[k]);
    return h("div", { class: "step" }, h("button", { type: "button", class: "pick", "aria-label": `${label}: less`, disabled: i === 0, onclick: () => tune(k, list[i - 1]) }, "\u2212"), h("b", null, text(r[k])), h("button", { type: "button", class: "pick", "aria-label": `${label}: more`, disabled: i === list.length - 1, onclick: () => tune(k, list[i + 1]) }, "+"));
  };
  const buys = BUYS.filter((v) => v >= r.smallBlind * 20 && v <= r.smallBlind * 2000);
  return aside("setup", host ? "Table settings" : "Table rules", true,
    host ? h("div", { key: "how", class: "ways", role: "group", "aria-label": "Play as" }, [[false, "Cash game", "Buy in and leave when you like"], [true, "Tournament", "Blinds go up until one is left"]].map(([v, name, line]) => h("button", { key: name, type: "button", class: "game way" + (r.tour === v ? " on" : ""), "aria-pressed": String(r.tour === v), disabled: on, onclick: () => tuneAll({ tour: v }) }, h("b", null, name), h("small", null, line)))) : row("Play as", val(r.tour ? "Tournament" : "Cash game")),
    on ? h("p", { key: "locked", class: "when" }, "The tournament is on. Its settings can be changed when it is over.") : null,
    r.tour ? tourRows(host && !on, r, row, step, val) : null,
    h("h3", { key: "gameh" }, "Game"),
    host ? gamePicker({ tab: S.tab ?? groupOf(r.game), onTab: (i) => { S.tab = i; render(); }, current: r.game, players: 0, onPick: (k) => tune("game", k), modes: true }) : row("Game", val(gameName(r.game)), (KINDS[r.game] ?? MODES[r.game]).line),
    host && inPlay() ? h("p", { key: "when", class: "when" }, "Changes start with the next hand.") : null,
    row(r.tour && !on ? "First blinds" : r.tour ? "Blinds now" : "Blinds", host && !on ? step("smallBlind", "Blinds", BLINDS, (v) => `${money(v)} and ${money(v * 2)}`) : val(`${money(r.smallBlind)} and ${money(r.bigBlind)}`)),
    r.tour ? null : host ? row("Buy-in from", step("minBuy", "Buy-in from", buys)) : row("Buy-in", val(r.minBuy === r.maxBuy ? money(r.minBuy) : `${money(r.minBuy)} to ${money(r.maxBuy)}`)),
    r.tour ? null : host ? row("Buy-in to", step("maxBuy", "Buy-in to", buys)) : null,
    r.tour ? null : row("Buying in again", host ? picks([true, false], r.rebuy, (v) => tune("rebuy", v), yes, "Buying in again") : val(yes(r.rebuy))),
    r.tour ? null : row("Deals by itself", host ? picks([true, false], r.autoStart, (v) => tune("autoStart", v), yes, "Deals by itself") : val(r.autoStart ? "Yes" : "No, the host deals")),
    row("Turn time", host ? picks([15, 30, 60, 0], r.turnTime, (v) => tune("turnTime", v), time, "Turn time") : val(r.turnTime ? `${r.turnTime} seconds` : "No limit")),
    h("h3", null, "Extras"),
    row("Run it twice", host ? picks([true, false], r.twice, (v) => tune("twice", v), yes, "Run it twice") : val(yes(r.twice)), "All in: two boards, half the pot on each."),
    row("Bomb pot", host ? step("bomb", "Bomb pot", [0, 3, 5, 10], (v) => (v ? `Every ${v}` : "Off")) : val(r.bomb ? `Every ${r.bomb} hands` : "Off"), `Everybody puts in ${bb(2)} and the flop comes at once.`),
    row("7-2 game", host ? step("seven", "7-2 game", [0, 1, 2, 5, 10], bb) : val(bb(r.seven)), KINDS[r.game] && (KINDS[r.game].cards > 2 || KINDS[r.game].low || KINDS[r.game].wild || KINDS[r.game].from) ? "Not in this game." : "Win with a 7 and a 2, and everybody pays you this."),
    row("Nit game", host ? step("nit", "Nit game", [0, 1, 2, 3], (v) => (v ? `${v} win${v > 1 ? "s" : ""}` : "Off")) : val(r.nit ? `${r.nit} win${r.nit > 1 ? "s" : ""}` : "Off"), `The last one without enough wins pays everybody ${bb(5)}.`),
    h("p", null, `${host ? "Changes start with the next hand." : "Only the host can change these."} When the time runs out, you check if it is free and fold if it is not.`));
}

const ALL_HANDS = [
  ["Royal flush", "10 to Ace, one suit", "10S JS QS KS AS", 5], ["Straight flush", "Five in a row, one suit", "5H 6H 7H 8H 9H", 5], ["Four of a kind", "All four of one card", "9S 9H 9D 9C KD", 4],
  ["Full house", "Three of one, two of another", "QS QH QD 4S 4C", 5], ["Flush", "Any five of one suit", "2D 6D 9D JD KD", 5], ["Straight", "Five in a row, any suits", "4C 5D 6S 7H 8C", 5],
  ["Three of a kind", "Three of one card", "7S 7H 7D 2C KS", 3], ["Two pair", "Two different pairs", "JS JD 5H 5C AS", 4], ["Pair", "Two of one card", "AH AC 3D 8S QD", 2], ["High card", "None of these", "AD 10C 8H 5S 3C", 1],
];
// Without 2s to 5s: a flush is above a full house, and the examples use cards that are in the deck.
const SHORT = [0, 1, 2, 4, 3, 5, 6, 7, 8, 9].map((i) => ({ 1: ["Straight flush", "Five in a row, one suit", "6H 7H 8H 9H 10H", 5], 3: ["Full house", "Three of one, two of another", "QS QH QD 7S 7C", 5], 4: ["Flush", "Any five of one suit", "6D 8D 9D JD KD", 5], 5: ["Straight", "Five in a row, any suits", "6C 7D 8S 9H 10C", 5], 6: ["Three of a kind", "Three of one card", "7S 7H 7D 9C KS", 3], 7: ["Two pair", "Two different pairs", "JS JD 8H 8C AS", 4], 8: ["Pair", "Two of one card", "AH AC 7D 9S QD", 2], 9: ["High card", "None of these", "AD QC 9H 8S 6C", 1] })[i] ?? ALL_HANDS[i]);
const WILD = [["Five of a kind", "Four of one card and a 2, or more 2s", "KS KH KD KC 2S", 5], ...ALL_HANDS];
function ranks() {
  const kind = KINDS[game()?.settings.game] ?? KINDS.holdem, HANDS = kind.flush ? SHORT : kind.wild ? WILD : ALL_HANDS;
  const mine = me()?.handName?.toLowerCase() ?? "", at = mine ? HANDS.findIndex(([n]) => mine.startsWith(n.toLowerCase()) || (n === "Pair" && /^(one )?pair/.test(mine)) || (n === "High card" && /^(\w+ high$|high card)/.test(mine))) : -1;
  return aside("ranks", "What beats what", true,
    h("p", null, kind.how),
    h("p", null, kind.low === "only" ? "This is the usual order. In Lowball the lowest hand wins, so you want to be at the bottom." : kind.low ? "This is the order for the best hand. For the low half, a hand like Ace, 2, 3, 4, 5 is the best there is." : "Best at the top."),
    h("ol", { class: "ranks" }, HANDS.map(([n, d, cards, k], i) => h("li", { key: n, class: i === at ? "you" : null }, h("span", { class: "mini", "aria-hidden": "true" }, cards.split(" ").map((c, j) => cardFace(c, 34, j < k ? "" : "rest", { key: c }))), h("span", { class: "txt" }, h("b", null, n, null), h("small", null, i === at ? h("em", null, "You have this now") : d))))));
}

function fair() {
  const f = S.checks, root = watching?.root;
  const verdict = !f ? "The first check runs at the end of a hand." : !f.ok ? `Hand ${f.hand} did not pass. ${f.reason}`
    : !f.checked ? `Hand ${f.hand}: you were not shown any cards, so there was nothing to check.`
      : f.before ? `Hand ${f.hand}: ${f.checked === 1 ? "the 1 card" : `all ${f.checked} cards`} you saw match the seals from before the deal, and came from the right places in the deck.`
        : `Hand ${f.hand}: all ${f.checked} cards you saw match their seals. You arrived after the deal, so this page did not have the seals beforehand.`;
  return aside("fair", "Check the shuffle", true,
    h("p", { class: "lead" }, "Before each hand every card is sealed with its own code, and this page keeps all 52 codes. When you see a card, the page checks that it is the one that was sealed."),
    h("p", { class: "verdict" + (f && !f.ok ? " bad" : "") }, verdict),
    root ? h("section", null, h("p", { class: "small" }, `One code for the whole deck, hand ${watching.hand}. It is the same on every screen, so you can compare it with a friend.`), h("code", { class: "seal" }, root.match(/.{1,8}/g).join(" "))) : null,
    h("p", { class: "small" }, "Folded cards stay secret, so nobody can check those."), h("p", null, h("a", { href: "/fair", target: "_blank", rel: "noopener" }, "How the cards are dealt")));
}

function pots() {
  const g = game();
  return aside("pots", "Pots", false,
    h("p", null, "Somebody is all in. They can only win as much from each player as they put in themselves, so the rest goes into a side pot for the others."),
    h("ol", null, g.pots.map((p, i) => h("li", { key: i, class: "potrow" }, h("b", null, i ? (g.pots.length > 2 ? `Side pot ${i}` : "Side pot") : "Main pot", h("small", null, p.ids.length ? `Between ${people(p.ids)}` : "")), h("strong", null, money(p.amount))))));
}
function chips() {
  const p = me(), lim = p && room4(p);
  if (!lim || !game().canRebuy) return aside("chips", "Add chips", true, h("p", null, "You can add chips between hands, or once you have folded."));
  const list = amounts(...lim);
  return aside("chips", "Add chips", true, h("p", null, `You have ${money(p.chips)}. This table allows up to ${money(rules().maxBuy)}.`), list.length > 1 ? picks(list, S.buy, (v) => { S.buy = v; render(); }, money, "Chips to add") : null, btn(`Add ${money(S.buy)}`, () => { if (send({ t: "rebuy", amount: S.buy })) shut(); }, "solid big"));
}

/** Which game this is, and what is special about the hand. */
function about(g) {
  const w = g.nit?.wins[S.you], mode = g.mode && g.mode !== g.settings.game && MODES[g.mode] ? MODES[g.mode].name : null;
  return [g.every ? `${g.every.i} of ${g.every.of}: ${gameName(g.settings.game)}` : mode && innerWidth >= 375 ? `${mode}: ${gameName(g.settings.game)}` : gameName(g.settings.game), g.bomb ? "Bomb pot" : null, w == null ? null : w >= g.nit.need ? "Nit game: safe" : `Nit game: ${w} of ${g.nit.need}`].filter(Boolean).join(", ");
}
const note = () => (S.note ? h("p", { key: "note", class: "note", role: "alert" }, S.note) : null);
/** Who the bots are, how they feel, and what each has noticed about you. Nothing here comes from anybody's cards. */
function minds() {
  const g = game(), list = g.bots ?? [], mine = !!me();
  return aside("bots", "The bots", true,
    h("p", null, mine ? "They remember what everybody at the table could see: your bets, your folds and the hands you showed. Never your hidden cards." : "They remember what everybody at the table could see. Never hidden cards."),
    h("ul", { class: "minds" }, list.map((b) => h("li", { key: b.id }, h("div", null, h("b", null, nameOf(b.id)), h("span", null, b.style)), h("p", null, b.line), h("dl", null, h("dt", null, "Mood"), h("dd", { class: b.mood === "Calm" ? null : "hot" }, b.mood), b.read ? [h("dt", { key: "t" }, "On you"), h("dd", { key: "d" }, b.read)] : null)))),
    list.length ? null : h("p", null, "There is no bot at this table."));
}
const PANELS = { setup, ranks, fair, pots, chips, bots: minds };
function view() {
  if (!roomId) return [h("main", { key: "home", class: "home" }, h("h1", null, "POKER"), h("div", { class: "homedock" }, h("p", null, "Hold'em, Omaha and more with your friends, at one table."), btn(S.creating ? "Creating" : "Create a table", create, "solid big", { disabled: S.creating }), h("small", null, "2 to 8 players. Play chips, no sign-up."), h("a", { href: "/", class: "all" }, "All games"))), note()];
  if (S.gone) return [h("main", { key: "gone", class: "gone" }, h("h1", null, "This table is gone"), h("p", null, "Tables close after a day without players."), btn("Create a table", create, "solid big")), note()];
  if (!S.room) return [h("main", { key: "wait", class: "gone" }, h("p", null, S.conn === "lost" ? "Cannot reach the table. Trying again." : "Opening the table"))];
  const g = game(), modal = S.menu || S.panel;
  return [
    h("header", { key: "bar", class: "bar", inert: !!modal }, h("span", { class: "mark" }, h("img", { src: "/site/logo.svg", alt: "", width: 26, height: 26 }), "Poker"), h("p", { class: "rules", "data-hand": g.hand }, h("b", { "aria-label": `Small blind ${money(g.settings.smallBlind)}, big blind ${money(g.settings.bigBlind)}` }, `Blinds ${money(g.settings.smallBlind)} / ${money(g.settings.bigBlind)}`), h("span", null, g.tour ? [tourLine(g.tour, innerWidth < 700), g.tour.on && g.every && innerWidth >= 700 ? `. Game ${g.every.i} of ${g.every.of}: ${gameName(g.settings.game)}` : null] : about(g))),
      h("div", { class: "tools" }, btn(navigator.share ? "Invite" : S.copied ? "Copied" : "Copy link", invite, "flat ask"), btn(S.room.hostId === S.you ? "Settings" : "Rules", () => { S.from = false; S.menu = false; open("setup"); }, "flat", { id: "settings", "aria-haspopup": "dialog" }), btn("Menu", () => { S.panel = null; S.menu = true; render(); focusPanel(); }, "flat", { id: "menu", "aria-haspopup": "dialog" }))),
    h("div", { key: "labels", class: "labels" + (table?.inAir?.() ? " air" : ""), inert: !!modal }, labels()),
    h("section", { key: "dock", class: "dock" + (me() ? (can() && !S.sent && !S.barred) || (game().choosing?.id === S.you && !game().choosing.game) || laying() || game().tour?.rebuy ? " now" : "" : " sitting"), inert: !!modal, "aria-label": "Your move" }, dock()),
    S.menu ? menu() : PANELS[S.panel]?.() ?? null, note(),
  ];
}

// ---- one tap, one decision ----
// Every button that acts carries data-do: the one thing it does at this one moment. A tap counts only if the finger went
// down on that same thing, and only once it has been on the screen long enough to be read.
const born = new WeakMap(), READ = 280;
let press = null;
const fresh = (el) => performance.now() - (born.get(el)?.at ?? 0) < (born.get(el)?.first ? 0 : READ);
function mark() {
  const t = performance.now();
  for (const el of document.querySelectorAll("[data-do]")) { const b = born.get(el), d = el.dataset.do; if (!b || b.d !== d || b.off !== el.disabled) born.set(el, { d, at: t, off: el.disabled }); }
}
addEventListener("pointerdown", (e) => { const el = e.target.closest?.("[data-do]"); press = el && !fresh(el) ? el.dataset.do : null; }, true);
addEventListener("click", (e) => {
  const el = e.target.closest?.("[data-do]");
  if (!el) return;
  const tapped = e.detail > 0 || e.pointerType, good = tapped ? press === el.dataset.do : !fresh(el);
  press = null;
  if (!good) { e.stopPropagation(); e.preventDefault(); }
}, true);

function render() {
  document.title = can() && !S.sent ? "Your turn. Poker" : "Poker";
  const back = document.activeElement?.id;
  if (S.room) noteChance();
  patch(app, view().filter(Boolean));
  roll(); plateSize(); squeeze(); syncRaise(); mark(); place();
  if (back && document.activeElement === document.body) $(back)?.focus({ preventScroll: true });
}

/** Long names and big stacks get narrower letters, never dots, as far as the typeface goes. */
const widths = new Map(), WIDTHS = ["100%", "88%", "75%", "62%"], SMALLER = ["14px", "13px"];
document.fonts?.ready.then(() => { widths.clear(); if (S.room) render(); });
const line = document.createRange();
function fits(el) { line.selectNodeContents(el); return line.getBoundingClientRect().width <= el.clientWidth + (el.closest(".name, .head") ? -0.2 : 0.6) && el.scrollWidth <= el.clientWidth; }
function squeeze() {
  const els = [...document.querySelectorAll(".fit")], room = els.map((el) => [el.clientWidth, el.textContent, el.closest(".name") ? "" : getComputedStyle(el).fontSize]);
  els.forEach((el, i) => {
    const key = room[i].join("|");
    if (!room[i][0]) return;
    if (el.closest(".name")) {
      if (!widths.has(key)) { let at = ["62%", "13px"]; search: for (const size of ["", ...SMALLER]) for (const w of size ? ["62%"] : WIDTHS) { el.style.setProperty("font-stretch", w); if (size) el.style.setProperty("font-size", size); else el.style.removeProperty("font-size"); if (fits(el)) { at = [w, size]; break search; } } widths.set(key, at); }
      const [w, size] = widths.get(key); el.style.setProperty("font-stretch", w); if (size) el.style.setProperty("font-size", size); else el.style.removeProperty("font-size");
      return;
    }
    if (!widths.has(key)) { if (widths.size > 800) widths.clear(); widths.set(key, WIDTHS.find((w) => { el.style.setProperty("font-stretch", w); return fits(el); }) ?? "62%"); }
    if (el.style.getPropertyValue("font-stretch") !== widths.get(key)) el.style.setProperty("font-stretch", widths.get(key));
  });
}

// ---- labels on the table ----
/** The table says how much room it keeps for a plate; without that, the stylesheet does. */
function plateSize() {
  const other = game()?.players.find((p) => p.id !== S.you), room = other && !table?.flat ? table?.wherePlate?.(other.id) : null;
  for (const [k, v] of [["--plate", room?.w], ["--tall", room?.h]]) if (v) app.style.setProperty(k, v + "px"); else app.style.removeProperty(k);
  // On a low screen your own place is beside your cards: there the name of your hand gets two short lines.
  const mine = room && S.you && table.where(S.you), c = mine?.cards;
  app.classList.toggle("tallpot", !!table?.whereTotal && !!table.tall?.());
  app.classList.toggle("beside", !!c && Math.abs(mine.x - (c.x + c.w / 2)) > c.w / 2);
}
/** A free place in the top row, for the empty chair. */
function chair(w, h2) {
  const rows = game().players.filter((p) => p.id !== S.you).map((p) => table.where(p.id)).filter(Boolean), view = zone(), y = Math.max(view.t + h2 / 2 + 4, Math.min(...rows.map((r) => r.y), Infinity) === Infinity ? 0 : Math.min(...rows.map((r) => r.y)));
  const free = [(view.l + view.r) / 2, view.r - w * 0.75, view.l + w * 0.75].find((x) => rows.every((r) => Math.abs(r.x - x) > w + 8 || Math.abs(r.y - y) > h2 * 2.6));
  return free == null ? null : { x: free, y };
}
/** Plates, bets and the pot stand where the table says. A plate always touches its cards and never moves; when a number would touch something, the number steps aside. */
function place() {
  if (!table || !game()) return;
  if (game().phase === "pay" && S.last?.rows && !S.last.off && S.last.hand === game().hand && S.last.k !== S.last.rows.length + "," + layout() && !S.last.soon) { S.last.soon = true; setTimeout(() => { S.last.soon = false; render(); }, 60); }
  const els = [...document.querySelectorAll(".labels > *")], view = zone();
  const size = els.map((el) => [el.offsetWidth, el.offsetHeight]);
  const rect = (x, y, w, h2) => ({ l: x - w / 2, r: x + w / 2, t: y - h2 / 2, b: y + h2 / 2 });
  const hit = (a, b) => a.l < b.r + 2 && b.l < a.r + 2 && a.t < b.b + 1 && b.t < a.b + 1;
  const taken = [], b = table.whereBoard?.();
  if (b?.w) taken.push(rect(b.x, b.y, b.w, b.h));
  // Faces that can be read stay readable: your own cards, and every hand that is shown.
  for (const p of game().players) if (p.cards?.[0]) { const c = table.whereCards?.(p.id); if (c?.w) taken.push(rect(c.x, c.y, c.w - 4, c.h - 4)); }
  const want = els.map((el, i) => {
    const id = el.dataset.at, kind = el.dataset.kind, [w, h2] = size[i];
    let at = null, order = 9;
    if (kind === "tag") {
      at = table.where(id); order = 0;
      const c = at && !table.flat && !table.wherePlate && at.cards;
      // The edge of the plate lies just over the edge of the cards.
      if (c && Math.abs(at.x - (c.x + c.w / 2)) < c.w) at = { ...at, y: at.y > c.y + c.h / 2 ? c.y + c.h - 3 + h2 / 2 : c.y + 3 - h2 / 2 };
    }
    else if (kind === "pot") { order = 2; const own = table.whereTotal; at = own ? own() : table.wherePot(0);
      if (at && own) at = { x: table.tall?.() ? at.x : at.x - 32 + w / 2, y: table.tall?.() ? at.y + (h2 - 20) / 2 : at.y }; // beside the chips on a wide table, under them on an upright one
      else if (at && b?.w) at = { x: b.x, y: b.y - b.h / 2 - h2 / 2 - 5 }; }
    else if (kind === "bet") {
      at = table.whereBet(id); order = id === S.you ? 1 : 3;
      // The place is meant for a short number: a longer one grows away from its chips.
      if (at && table.wherePlate) at = { ...at, x: at.x + (table.where(id)?.edge === "right" ? -1 : 1) * Math.max(0, w - 42) / 2 };
    }
    else if (kind === "hand") { at = table.where(id); order = 0; }
    else if (kind === "result") { const r = S.last?.room; at = r && { x: r.x, y: r.y + h2 / 2 + Math.max(0, r.h - h2) * 0.3 }; order = 1; }
    else if (kind === "last") { at = b?.w ? { x: b.x, y: b.y } : null; order = -1; }
    else if (kind === "podium") { order = -2; at = { x: (view.l + view.r) / 2, y: (view.t + view.b) / 2 }; }
    else if (kind === "empty") { order = 8; at = chair(w, h2); }
    // Your hand is named right under your cards. When the camera leans in and they touch by a few pixels, it stays there.
    return { el, at, order, w, h2, stay: (kind === "hand" && innerHeight >= 640) || ["tag", "result", "last", "empty", "podium"].includes(kind) || at?.moving };
  }).sort((p, q) => p.order - q.order);
  for (const { el, at, w, h2, stay } of want) {
    el.style.setProperty("visibility", at ? "visible" : "hidden");
    if (at && el.dataset.kind === "tag") el.style.setProperty("transform-origin", `${at.x < (view.l + view.r) * 0.35 ? "left" : at.x > (view.l + view.r) * 0.65 ? "right" : "center"} ${at.y > (view.t + view.b) / 2 ? "bottom" : "top"}`);
    if (!at) continue;
    const fit = (x, y) => rect(Math.max(view.l + w / 2, Math.min(view.r - w / 2, x)), Math.max(view.t + h2 / 2, Math.min(view.b - h2 / 2, y)), w, h2);
    const over = (r) => taken.reduce((n, t) => n + (hit(r, t) ? (Math.min(r.r, t.r) - Math.max(r.l, t.l) + 2) * (Math.min(r.b, t.b) - Math.max(r.t, t.t) + 1) : 0), 0);
    let best = fit(at.x, at.y), least = over(best);
    if (least > 0 && !stay) {
      search: for (let d = 4; d <= 110; d += 4) for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) {
        const r = fit(at.x + dx * d, at.y + dy * d);
        const n = over(r);
        if (n < least) { best = r; least = n; }
        if (!n) break search;
      }
    }
    taken.push(best);
    el.style.setProperty("transform", `translate(${Math.round(best.l)}px,${Math.round(best.t)}px)`);
  }
}
/** The part of the screen that belongs to the table. The dock always keeps the same room, so the table never jumps. */
const low = () => innerHeight < 480 && innerWidth > innerHeight;
function zone() {
  const top = !low() && innerHeight < 640 ? 44 : 48;
  if (low()) return { l: 4, t: top, r: innerWidth - sideWidth() - 4, b: innerHeight - 4 };
  return { l: 4, t: top, r: innerWidth - 4, b: innerHeight - dockSpace() - 2 };
}
const sideWidth = () => Math.max(268, Math.min(320, innerWidth * 0.34));
function dockSpace() {
  if (S.room && !me() && !S.barred && S.room.seats.length < 8) return innerWidth >= 700 ? 160 : innerHeight < 640 ? 234 : 284;
  return innerWidth >= 700 ? 172 : innerHeight < 640 ? 158 : 178;
}
function fit() {
  if (!table) return;
  const w = innerWidth, hh = innerHeight;
  if (!roomId) return table.resize(w, hh, Math.min(150, hh * 0.2), ($("app").querySelector(".homedock")?.offsetHeight ?? 0) + 16);
  const z = zone(), tw = low() ? z.r : w;
  canvas.style.setProperty("width", tw + "px");
  table.resize(tw, hh, z.t, hh - z.b);
}
function show() {
  if (game() && table) { fit(); table.sync(game(), S.you); }
  render();
}

// ---- news from the table ----
function onMessage(m) {
  if (m.now) S.skew = m.now - Date.now();
  switch (m.t) {
    case "welcome": S.you = m.id; S.conn = "open"; S.sent = null; worn = false; break;
    case "noroom": S.gone = true; net.stop(); return render();
    case "kicked": S.barred = true; return say("The host removed you.");
    case "error": S.sent = null; S.tune = null; return say(m.message);
    case "seals": return void note4check(m.hand, m);
    case "react": {
      clearTimeout(S.says.get(m.id)?.timer);
      S.says.set(m.id, { text: WORDS[m.k], timer: setTimeout(() => { S.says.delete(m.id); render(); }, 2400) });
      sound.play("pop");
      return render();
    }
    case "state": {
      if (m.room.game && !m.room.game.board) return location.replace((m.room.game.dealer ? "/b/" : "/r/") + roomId);
      const old = game();
      S.room = m.room; S.you = m.room.youId ?? S.you; S.tune = null;
      const g = game(), p = me(), key = moment();
      if (S.sent && S.sent.key !== key) S.sent = null;
      if (S.raise?.key !== key || !can()?.canRaise) S.raise = freshRaise();
      if (old && (moment(old) !== key || old.street !== g.street)) S.missed = false;
      if (old && old.hand !== g.hand) S.did.clear();
      noteMove(old, g);
      if (old) { const lines = news(old, g, nameOf); if (lines.length) S.news = { hand: g.phase === "wait" || g.phase === "pay" ? g.hand + 1 : g.hand, lines }; }
      if (old && g.tour?.over && g.phase === "wait" && !(old.tour?.over && old.phase === "wait") && !table?.flat) { S.podiumAt = Date.now() + 3300; setTimeout(render, 3350); } // the winner is given their plaque first
      if (S.panel === "pots" && g.pots.length < 2) S.panel = null;
      settleEarly();
      if (p && !worn) { worn = true; if (S.photo && !seat(S.you)?.photo) send({ t: "photo", data: S.photo }); }
      if (g.hand && g.proof) lay(g);
      if (g.hand && g.proof) note4check(g.hand, g.proof).then(() => { if (g.phase === "pay") runCheck(g.hand); });
      if (can() && !S.sent && heard !== key) {
        heard = key; sound.play("turn"); live.textContent = `Your turn. ${situation(can())}`;
        try { if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(40); } catch { /* not allowed */ }
      }
      show();
    }
  }
}

const typing = (el) => el?.matches?.("input:not([type=range])");
addEventListener("keydown", (e) => {
  if (e.key === "Escape") { if (S.menu || S.panel) shut(); else if (S.raise?.touched) dropRaise(); return; }
  if ((S.menu || S.panel) && e.key === "Tab") {
    const all = [...document.querySelectorAll(".menu button:not(:disabled), .menu input")], a = document.activeElement, end = e.shiftKey ? all[0] : all.at(-1);
    if (!all.includes(a) || a === end) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0])?.focus(); }
    return;
  }
  if (e.repeat && !/^Arrow/.test(e.key)) { if (e.key === "Enter" && !typing(e.target)) e.preventDefault(); return; }
  if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey || !me() || S.menu || S.panel) return;
  const k = e.key.toLowerCase(), press4 = (id) => { const el = $(id); if (el && !el.disabled) { e.preventDefault(); el.click(); } };
  if (k === "f") press4("do-fold");
  else if (k === "c") press4("do-call");
  else if (k === "r") { e.preventDefault(); openRaise(); }
  else if (k === "a") { e.preventDefault(); askAll(); }
  else if ((S.raise?.touched || S.raise && e.target.matches?.("[type=range]")) && !S.sent && /^arrow/.test(k)) { e.preventDefault(); if (!only()) setRaise(S.raise.to + (k === "arrowup" || k === "arrowright" ? big() : -big()), { touched: true }); }
  else if (k === "enter" && S.raise?.touched && !e.target.closest?.("button:not(#do-raise)")) { e.preventDefault(); press4("do-raise"); }
});
for (const t of ["pointerdown", "keydown"]) addEventListener(t, sound.unlock, { passive: true });
// A phone keyboard is not a new screen: the table stays where it is while somebody types.
addEventListener("resize", () => { if (typing(document.activeElement) && innerWidth < 700) return; fit(); render(); });
addEventListener("focusout", (e) => { if (typing(e.target)) setTimeout(() => { fit(); render(); }, 250); });

// ---- which table ----
const hooks = { onFrame: () => place(), onChange: () => render(), sound: sound.felt ?? sound.play };
let flat = null, scene = null, making = null;
function useTable(t) {
  table = t; window.__scene = t;
  canvas.hidden = t !== scene; flatRoot.hidden = t !== flat;
  app.classList.toggle("flat", t === flat);
  if (roomId) show(); else { fit(); homeTable(); render(); }
}
async function pickTable() {
  flat ??= createFlat(flatRoot, hooks);
  if (S.plain) return useTable(flat);
  if (scene) return useTable(scene);
  const slow = setTimeout(() => { if (!scene) useTable(flat); }, 1500);
  try {
    making ??= import("./scene.js").then((m) => m.createScene(canvas, hooks));
    scene = await making;
    canvas.addEventListener("webglcontextlost", () => { scene = making = null; useTable(flat); }, { once: true });
    if (!S.plain) useTable(scene);
  } catch (e) { console.info("3D is not available:", e.message); useTable(flat); }
  clearTimeout(slow);
}
/** The front page: one hand, dealt once. */
function homeTable() {
  const p = (id, spot, cards) => ({ id, name: "", spot, chips: 1000, bet: 0, total: 100, state: "in", sittingOut: false, bought: 1000, cards, shown: false, handName: null, last: null });
  const v = (board, cards) => ({ hand: 1, phase: "bet", street: board.length ? "river" : "preflop", actionSeq: 1, settings: OLD, button: "you", blinds: {}, board, pots: [{ amount: 760, ids: ["you"] }], toCall: 0, turn: null, players: [p("you", 0, cards)], can: null, results: null });
  table.sync(v(["QS", "JS", "10S", "2H", "7D"], ["AS", "KS"]), "you");
}

startClock(() => S.skew);
render();
if (roomId) net = connect(roomId, { message: onMessage, lost: () => { S.conn = "lost"; if (S.room) say("Connection lost. Reconnecting."); else render(); } });
pickTable();
