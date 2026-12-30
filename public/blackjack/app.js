import { h, patch } from "../vdom.js";
import { connect } from "../net.js";
import { load, save } from "../store.js";
import * as sound from "../sound.js";
import { shrink } from "../photo.js";
import * as Scene from "./scene.js";
import { bestMove } from "./best.js";
const { CHIPS, createScene } = Scene;

const canvas = document.getElementById("table"), app = document.getElementById("app"), live = document.getElementById("live");
const roomId = /^\/b\/([^/]+)/.exec(location.pathname)?.[1] ?? null;
const WORDS = ["Liar", "Trust me", "No way", "Too easy", "Hurry up", "Ouch"];
const S = { room: null, you: null, conn: "", gone: null, draft: [], side: { pair: 0, three: 0 }, count: 1, aim: "bet", tips: load("bj-tips") !== "off", menu: false, panel: null, words: false, note: "", says: new Map(), confirm: null, skew: 0, busy: false, copied: false, table3d: true, name: load("name") || "", photo: load("photo") || "", creating: false, buy: 0, tune: null, checks: {} };
let net = null, scene = null, noteTimer = 0, worn = false, shoutFor = "", heard = "";

const money = (n) => n.toLocaleString("en-US");
const rank = (c) => c.slice(0, -2);
function score(cards) {
  const low = cards.reduce((n, c) => n + (rank(c) === "A" ? 1 : Math.min(10, Number(rank(c)) || 10)), 0);
  const soft = low <= 11 && cards.some((c) => rank(c) === "A");
  return { total: soft ? low + 10 : low, soft };
}
const game = () => S.room?.game;
const me = () => game()?.players.find((p) => p.id === S.you);
const seat = (id) => S.room.seats.find((s) => s.id === id);
const draftSum = () => S.draft.reduce((a, b) => a + b, 0);
const draftCost = (count = S.count, each = draftSum()) => (each + S.side.pair + S.side.three) * count;
const noDraft = () => { S.draft = []; S.side = { pair: 0, three: 0 }; S.aim = "bet"; };
const now = () => Date.now() + S.skew;
const can = () => game()?.can ?? {};

// A table that sends no settings is an older one: one fixed buy-in, no player dealer.
const OLD = { minBuy: 1000, maxBuy: 1000, minBet: 10, maxBet: 5000, rebuy: true, turnTime: 25, playerDealer: false, hands: 1, sideBets: false };
const rules = () => ({ ...OLD, ...game()?.settings, ...S.tune });
const decks = () => game()?.decks ?? game()?.settings?.decks ?? null;
const dealerId = () => game()?.dealerId ?? null;
const dealing = () => !!S.you && dealerId() === S.you;
const dealerName = () => (dealerId() ? seat(dealerId())?.name ?? "The dealer" : "The dealer");
const tens = (n) => Math.floor(n / 10) * 10;
/** The most one hand can be bet when this many are played. */
const most = (p, count = S.count) => Math.max(0, Math.min(can().bet ?? Math.min(p.chips, rules().maxBet), tens(p.chips / count), tens((game().coverLeft ?? Infinity) / count)));
const SIDES = { pair: "Pairs", three: "21+3" };
const HITS = { perfect: "Perfect pair", coloured: "Coloured pair", mixed: "Mixed pair", suited: "Suited three of a kind", straightflush: "Straight flush", trips: "Three of a kind", straight: "Straight", flush: "Flush" };
const STEPS = [100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000];
/** A few buy-ins inside the table's limits, with a sensible one to start on. */
function amounts() {
  const { minBuy: lo, maxBuy: hi } = rules(), def = Math.min(hi, Math.max(lo, 1000));
  const between = STEPS.filter((v) => v > def && v < hi);
  const list = [...new Set([lo, def, between[Math.floor((between.length - 1) / 2)], hi])].filter(Boolean).sort((a, b) => a - b);
  if (!list.includes(S.buy)) S.buy = def;
  return list;
}

/** The chips to bet with: the usual four, and the big ones when the limit and your chips reach them. Five at most. */
function chipRow(p) {
  const reach = Math.min(p.chips, rules().maxBet);
  const row = [...(Scene.BIG_CHIPS ?? []).filter(([v]) => v <= reach), ...CHIPS.filter(([v]) => v >= 10)].sort((a, b) => a[0] - b[0]);
  return row.slice(-5);
}
const face = (v) => (v >= 1000 ? `${v / 1000}K` : String(v));

function say(text) { S.note = text; clearTimeout(noteTimer); noteTimer = setTimeout(() => { S.note = ""; render(); }, 3600); render(); }
const send = (m) => { if (!net?.send(m)) say("Reconnecting. Try again in a moment."); };
/** One tap, one message: the button rests until the table answers. */
function once(m) { if (S.busy) return; S.busy = true; send(m); render(); setTimeout(() => { if (S.busy) { S.busy = false; render(); } }, 900); }

// ---- doing things ----
function chip(v) {
  const p = me(), g = game(), r = rules();
  if (!p) return;
  if (S.aim !== "bet") {
    if (S.side[S.aim] + v > draftSum()) return say(draftSum() ? "A side bet can be as big as the bet on your hand, not bigger." : "Put chips on your hand first.");
    if (draftCost() + v * S.count > p.chips) return say("You do not have that many chips.");
    S.side[S.aim] += v;
    return show();
  }
  if (draftSum() + v > most(p)) {
    return say(g.coverLeft != null && tens(g.coverLeft / S.count) <= Math.min(p.chips / S.count, r.maxBet) ? `You can bet up to ${money(tens(g.coverLeft / S.count))}${S.count > 1 ? " on each hand" : ""}. That is your share of what ${dealerName()}'s bank can cover.` : p.chips < r.maxBet * S.count ? "You do not have that many chips." : `The most you can bet is ${money(r.maxBet)}${S.count > 1 ? " on each hand" : ""}.`);
  }
  if (draftCost() + v * S.count > p.chips) return say("You do not have that many chips.");
  S.draft.push(v);
  show();
}
/** How many hands to play this round. */
function setHands(n) {
  const p = me();
  if (n > (can().hands ?? 1)) return say(`This shoe has cards for ${can().hands} of your hands right now.`);
  if (draftSum() > most(p, n) || draftCost(n) > p.chips) return say(`Your chips do not cover that bet on ${n} hands.`);
  S.count = n;
  show();
}
/** The row for the side bets, opened and closed. */
function sideRow(on) {
  if (on && !draftSum()) return say("Put chips on your hand first.");
  S.aim = on ? "pair" : "bet";
  render();
}
const clearBet = () => { noDraft(); if (me()?.bet) send({ t: "bet", amount: 0 }); show(); };
function bet(plan) { if (plan?.amount) send({ t: "bet", ...plan }); }
/** What was bet last time, cut down to what is possible now. */
function again(p) {
  const r = rules();
  let hands = Math.max(1, Math.min(p.boxes ?? 1, can().hands || 1)), pair = r.sideBets ? p.pair ?? 0 : 0, three = r.sideBets ? p.three ?? 0 : 0;
  if ((p.last + pair + three) * hands > p.chips) pair = three = 0;
  while (hands > 1 && Math.min(p.last, most(p, hands)) < p.last) hands--;
  const amount = Math.min(p.last, most(p, hands));
  return { amount, hands, pair: Math.min(pair, amount), three: Math.min(three, amount) };
}
function insure(yes) { if (can().insure) once({ t: "insure", yes }); }
function move(m) { if (can()[m]) once({ t: "act", move: m }); }
function deal() { if (can().deal) once({ t: "deal" }); }
const rebuy = () => once(game().settings ? { t: "rebuy", amount: S.buy } : { t: "refill" });
function open(panel) { S.menu = false; S.words = false; S.confirm = null; S.panel = panel; render(); }
const shut = () => { S.menu = false; S.panel = null; S.confirm = null; render(); };

const LADDER = { minBuy: [100, 200, 500, 1000, 2000, 5000, 10000], maxBuy: [500, 1000, 2000, 5000, 10000, 20000, 50000, 100000], minBet: [10, 20, 50, 100, 200, 500, 1000], maxBet: [50, 100, 200, 500, 1000, 2000, 5000, 10000] };
/** The host changes one thing; anything that no longer fits moves with it. */
function tune(k, v) {
  const was = rules(), s = { ...was, [k]: v };
  if ((k === "minBet" || k === "maxBet") && v > s.maxBuy) return say(`A bet cannot be bigger than the biggest buy-in, ${money(s.maxBuy)}.`);
  if (k === "minBuy") s.maxBuy = Math.max(s.maxBuy, v);
  if (k === "maxBuy") s.minBuy = Math.min(s.minBuy, v);
  if (k === "minBet") s.maxBet = Math.max(s.maxBet, v);
  s.maxBet = Math.min(s.maxBet, s.maxBuy);
  s.minBet = Math.min(s.minBet, s.maxBet);
  const change = Object.fromEntries(Object.keys(s).filter((key) => s[key] !== was[key]).map((key) => [key, s[key]]));
  if (!Object.keys(change).length) return;
  S.tune = { ...S.tune, ...change };
  send({ t: "settings", patch: change });
  render();
}

async function create() {
  if (S.creating) return;
  S.creating = true; render();
  try {
    const r = await fetch("/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ game: "blackjack" }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    location.href = "/b/" + d.id;
  } catch (e) { S.creating = false; say(e.message || "That did not work. Try again."); }
}
async function copy() {
  try { await navigator.clipboard.writeText(location.href); S.copied = true; render(); setTimeout(() => { S.copied = false; render(); }, 1800); }
  catch { say(location.host + location.pathname); }
}
async function invite() { if (!navigator.share) return copy(); try { await navigator.share({ title: "Blackjack", text: "Come play Blackjack. Tap to take a seat.", url: location.href }); } catch { /* closed */ } }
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
// The page keeps the seal it was shown before a shoe was played and every card it saw from that shoe,
// so the check at the end is made against its own memory and not against what the table says later.
const BOOK = "fair." + roomId;
let book = {};
try { book = JSON.parse(load(BOOK) || "{}") || {}; } catch { book = {}; }
function remember(g) {
  const f = g.fair;
  if (!f?.seal || f.shoeNo == null) return;
  const shown = [...g.dealer, ...g.players.flatMap((p) => p.hands.flatMap((x) => x.cards))].filter(Boolean);
  const before = new Set(book.shown ?? []);
  // The seal is kept from the first moment this page saw the shoe, and never replaced.
  const page = (book[f.shoeNo] ??= { seal: f.seal, decks: g.decks ?? null, whole: g.shoe ? g.shoe.left === g.shoe.total : false, rounds: [] });
  // One list per round. A card still lying there from the hand before belongs to the shoe it came from.
  let round = page.rounds.find((x) => x.n === g.round);
  for (const c of shown) {
    if (before.has(c) || page.rounds.some((x) => x.cards.includes(c))) continue;
    if (!round) page.rounds.push(round = { n: g.round, cards: [] });
    round.cards.push(c);
  }
  book.shown = shown;
  for (const k of Object.keys(book)) if (k !== "shown" && Number(k) < f.shoeNo - 2) delete book[k];
  save(BOOK, JSON.stringify(book));
  if (f.last?.seal) verify(f.last);
}
async function verify(last) {
  if (S.checks[last.shoeNo]) return;
  S.checks[last.shoeNo] = { done: false };
  const mine = book[last.shoeNo];
  let out;
  try {
    const { check } = await import("./fair.js");
    out = await check(last, mine?.rounds.map((x) => x.cards) ?? [], mine ? (mine.decks ? { seal: mine.seal, decks: mine.decks } : mine.seal) : null);
  } catch { out = { ok: false, reason: "The check could not run in this browser." }; }
  S.checks[last.shoeNo] = { done: true, ok: !!out?.ok, reason: out?.reason || "", saw: out?.matched ?? 0, here: !!mine, whole: !!mine?.whole };
  if (!out?.ok) say(`Shoe ${last.shoeNo} did not pass the check. Open Menu, then Check the shuffle.`);
  else render();
}

// ---- drawing ----
const btn = (label, onclick, cls = "", props = {}) => h("button", { type: "button", class: "btn " + cls, onclick, ...props }, label);
const sure = (key, label, run, cls) => btn(S.confirm === key ? "Sure?" : label, () => { if (S.confirm === key) { S.confirm = null; run(); } else S.confirm = key; render(); }, cls + (S.confirm === key ? " sure" : ""), { key });
const picks = (list, cur, choose, text = money, label = "") => h("div", { class: "picks", role: "group", "aria-label": label || null }, list.map((v) => h("button", { key: String(v), type: "button", class: "pick" + (v === cur ? " on" : ""), "aria-pressed": String(v === cur), onclick: () => choose(v) }, text(v))));
const RESULT = { blackjack: "Blackjack", win: "Win", push: "Push", lose: "Lose", bust: "Bust" };

const seen = (cards) => cards.filter((c) => c && (!scene || scene.landed(c)));
function pill(cards, h2) {
  const c = seen(cards);
  if (!c.length) return null;
  const { total, soft } = score(c);
  const bj = h2 && c.length === 2 && total === 21 && h2.alone;
  return bj ? (h2.short ? "BJ" : "Blackjack") : total > 21 ? `Bust ${total}` : soft && total < 21 && !h2?.over && !h2?.short ? `${total - 10} or ${total}` : String(total);
}

function labels() {
  const g = game(), list = [], did = dealerId(), bank = did && g.players.find((p) => p.id === did);
  const d = pill(g.dealer);
  if (d || (did && did !== S.you)) {
    list.push(h("div", { key: "dealer", class: "pill dealer" + (did ? " named" : ""), "data-at": "dealer" },
      h("small", null, !did ? "Dealer" : did === S.you ? "You deal" : `${dealerName()} deals`), d ? h("b", null, d) : bank && did !== S.you ? h("i", null, `Bank ${money(bank.chips)}`) : null));
  }
  if (can().dealer && g.phase === "bet" && me()) list.push(h("button", { key: "take", type: "button", class: "btn take", "data-at": "dealerseat", onclick: () => open("dealer") }, "Be the dealer"));
  for (const p of g.players) {
    const s = seat(p.id), mine = p.id === S.you, turn = g.turn?.id === p.id;
    const n = p.hands.length, told = !scene || scene.results, tall = !scene || scene.tall, tiny = innerHeight < 640;
    // More hands than there is room to read at somebody else's seat: the one being played, and at the end what they came to.
    const crowd = !mine && !S.flat && n > (tiny ? 1 : tall ? (g.phase === "pay" && told ? 1 : 2) : 3), short = n > (tall ? 3 : 5) || (!mine && n > 1 && tall);
    p.hands.forEach((x, k) => {
      const text = pill(x.cards, { alone: !x.split, over: x.over, short });
      const live = turn && g.turn.h === k;
      if (!text || (crowd && !live)) return;
      const r = told ? x.result : null;
      list.push(h("div", { key: `t${p.id}${k}`, class: "pill" + (r ? " r-" + r : "") + (live ? " now" : "") + (n > 3 && tiny ? " many" : ""), "data-at": p.id, "data-hand": k, "data-kind": "total" }, S.flat ? h("small", null, s?.name ?? "") : null, h("b", null, r ? `${short && r === "blackjack" ? "BJ" : RESULT[r]}${(r === "win" || r === "blackjack") && !mine && n === 1 ? " +" + money(x.paid - x.bet) : ""}` : text)));
    });
    if (crowd && g.phase === "pay" && told && p.hands.some((x) => seen(x.cards).length)) {
      const net = p.hands.reduce((m, x) => m + x.paid - x.bet, 0);
      list.push(h("div", { key: "sum" + p.id, class: "pill " + (net > 0 ? "r-win" : net < 0 ? "r-lose" : ""), "data-at": p.id, "data-hand": Math.floor(n / 2), "data-kind": "total" }, h("b", null, net ? (net > 0 ? "+" : "\u2212") + money(Math.abs(net)) : "Even")));
    }
    if (g.phase === "side") (p.extras ?? []).forEach((x, k) => {
      const won = x.pairPaid + x.threePaid;
      if (won) list.push(h("div", { key: `x${p.id}${k}`, class: "pill r-win", "data-at": p.id, "data-hand": k, "data-kind": "extra" }, h("b", null, !tall && !tiny && p.extras.length === 1 ? `${HITS[x.pairHit ?? x.threeHit]} ` : null, `+${money(won - (x.pairPaid ? x.pair : 0) - (x.threePaid ? x.three : 0))}`)));
    });
    const bet = g.phase === "pay" ? p.hands.reduce((m, x) => m + x.bet, 0) : p.staked ?? p.bet;
    if (bet && !mine) list.push(h("div", { key: "b" + p.id, class: "stake", "data-at": p.id, "data-kind": "bet" }, money(bet)));
    if (!mine && s) list.push(h("div", { key: "n" + p.id, class: "tag" + (turn ? " now" : "") + (s.online ? "" : " off") + (S.says.has(p.id) ? " says" : ""), "data-at": p.id, "data-kind": "tag" },
      s.photo ? h("img", { key: s.photo, class: "face", src: `/photo/${S.room.id}/${s.photo}`, alt: "" }) : null,
      h("span", null, h("b", null, s.name), h("i", null, S.says.get(p.id)?.text ?? (!s.online ? "Away" : p.id === did ? "Dealer" : g.phase === "insure" && p.said ? "Insured" : money(p.chips))))));
  }
  return list;
}

const chipArt = ([v, base, mark]) => h("svg", { viewBox: "0 0 100 100", class: "chip", "aria-hidden": "true" },
  h("use", { href: "#chip-edge", fill: base, color: mark }), h("use", { href: "#chip-ring", color: mark }));

function clock(deadline, total) {
  if (!deadline) return null;
  const left = Math.max(0, deadline - now());
  return h("i", { key: "c" + deadline, class: "clock", init: (el) => el.animate([{ transform: `scaleX(${Math.min(1, left / total)})` }, { transform: "scaleX(0)" }], { duration: left, fill: "forwards" }) });
}

/** Your own result, settled: what the dock says in place of the buttons. */
function result() {
  const g = game(), p = me();
  if (g.phase !== "pay" || !(S.flat || scene?.results)) return null;
  let big, net, kind = null;
  if (g.voided) {
    // The hand was called off: every bet went back.
    if (!dealing() && !p?.hands.length) return null;
    return h("div", { key: "void" + g.round, class: "shout void" }, h("strong", null, "Hand called off"), h("span", null, "Bets returned"));
  }
  if (dealing()) {
    if (!g.players.some((x) => x.hands.length)) return null;
    net = -g.players.reduce((n, x) => n + x.hands.reduce((m, y) => m + y.paid - y.bet, 0) + (x.extras ?? []).reduce((m, y) => m + y.insPaid - y.ins, 0), 0);
    big = net > 0 ? "Bank wins" : net < 0 ? "Bank pays" : "Bank even";
  } else {
    if (!p?.hands.length) return null;
    const r = p.hands.map((x) => x.result);
    net = p.hands.reduce((n, x) => n + x.paid - x.bet, 0) + (p.extras ?? []).reduce((n, x) => n + x.pairPaid + x.threePaid + x.insPaid - x.pair - x.three - x.ins, 0);
    big = r.length === 1 && r[0] === "blackjack" && net > 0 ? "Blackjack" : r.every((x) => x === "bust") && net < 0 ? "Bust" : net > 0 ? "You win" : net < 0 ? (r.every((x) => x === "win" || x === "push" || x === "blackjack") ? "You are down" : "Dealer wins") : r.every((x) => x === "push") ? "Push" : "Even";
    kind = big === "Blackjack" ? "blackjack" : net > 0 ? "win" : net < 0 ? "lose" : "push";
  }
  const key = `${S.room.id}${g.round}`;
  if (shoutFor !== key) {
    shoutFor = key;
    sound.play(big === "Blackjack" ? "jackpot" : net > 0 ? "win" : net < 0 ? "lose" : "pass");
    if (kind && scene) {
      // The table marks the moment. Older scenes only know the blackjack burst and a shake.
      if (typeof scene.win === "function") scene.win(kind);
      else if (kind === "blackjack") scene.burst?.();
      else if (kind === "lose") scene.shake?.(0.03);
    }
    live.textContent = `${big}. ${net > 0 ? "Up" : net < 0 ? "Down" : "Even"} ${net ? Math.abs(net) : ""}`;
  }
  return h("div", { key: "shout" + key, class: "shout" + (net > 0 ? " good" : net < 0 ? " bad" : "") }, h("strong", null, big), net ? h("span", null, (net > 0 ? "+" : "\u2212") + money(Math.abs(net))) : null, why() ? h("small", null, why()) : null);
}

/** Why the round ended as it did, in a few words. */
function why() {
  const g = game(), p = me();
  if (!p?.hands.length || dealing()) return "";
  if (p.hands.length > 1) {
    const n = (...list) => p.hands.filter((x) => list.includes(x.result)).length, won = n("win", "blackjack"), lost = n("lose", "bust"), even = n("push");
    return [won && `${won} won`, lost && `${lost} lost`, even && `${even} even`].filter(Boolean).join(", ");
  }
  const x = p.hands[0], mine = score(x.cards).total, d = score(g.dealer.filter(Boolean)), natural = d.total === 21 && g.dealer.length === 2;
  if (x.result === "blackjack") return "Pays 3 to 2";
  if (x.result === "bust") return `${mine} is over 21`;
  if (x.result === "push") return natural ? "You both have a blackjack" : `You both have ${mine}`;
  if (x.result === "lose") return natural ? "The dealer has a blackjack" : `Dealer ${d.total}, you ${mine}`;
  return d.total > 21 ? `The dealer went over with ${d.total}` : `You ${mine}, dealer ${d.total}`;
}

function sitForm() {
  const list = game().settings ? amounts() : [];
  const names = S.room.seats.map((s) => s.name);
  const sit = (e) => {
    e.preventDefault();
    const name = e.target.elements.name.value.trim();
    if (!name) return say("Type a name first.");
    S.name = name; save("name", name);
    send(game().settings ? { t: "sit", name, buyIn: S.buy } : { t: "sit", name });
  };
  return h("form", { key: "sit", class: "sit" + (list.length > 1 ? " buys" : ""), onsubmit: sit },
    h("label", { for: "name", class: "who" }, names.length ? `${names.join(", ")} at the table` : "Take the first seat"),
    h("input", { id: "name", name: "name", maxlength: 16, autocomplete: "nickname", placeholder: "Your name", spellcheck: "false", enterkeyhint: "go", init: (el) => { el.value = S.name; } }),
    list.length > 1 ? h("span", { class: "bring" }, "Chips to bring") : null,
    list.length > 1 ? picks(list, S.buy, (v) => { S.buy = v; render(); }, money, "Chips to bring") : null,
    h("button", { type: "submit", class: "btn solid" }, "Sit down"));
}

function dock() {
  const g = game(), p = me(), r = rules();
  if (!p) {
    if (S.barred) return [h("p", { class: "line", key: "l" }, "The host removed you. You can watch.")];
    if (S.room.seats.length >= 6) return [h("p", { class: "line", key: "l" }, "The table is full. You are watching.")];
    return [sitForm()];
  }
  const own = S.says.get(S.you)?.text, staked = g.phase === "pay" ? p.hands.reduce((n, x) => n + x.bet, 0) : p.staked ?? p.bet, turnMs = r.turnTime ? r.turnTime * 1000 : 1e9, up = p.chips + (p.out ?? 0) - (p.bought ?? p.chips);
  const head = (text, total, hot) => h("div", { key: "head", class: "head" + (hot ? " mine" : "") }, h("strong", null, text),
    h("span", { class: "bank" }, own ? h("em", null, own) : dealing() ? [up ? h("i", { class: "roomy" }, up > 0 ? `Up ${money(up)}` : `Down ${money(-up)}`) : null, "Bank "] : staked ? h("i", { class: "staked" }, "Bet ", h("b", null, money(staked))) : null, h("b", null, money(p.chips)), dealing() ? null : " chips"), clock(g.deadline, total));
  const body = (...kids) => h("div", { key: "body", class: "body" }, kids);
  const moves = (cls, ...kids) => h("div", { class: "moves " + cls, key: "m" + cls }, kids);
  const idle = (text) => btn(text, null, "line big wide", { disabled: true, key: "idle" });
  const done = result();

  if (dealing()) {
    const step = can().deal, bets = g.players.some((x) => x.bet);
    const next = { start: "Deal the cards", turn: "Turn the card", draw: "Draw a card" }[step];
    const wait = { bet: bets ? "Waiting for the last bets" : "Waiting for bets", deal: "Dealing", side: "Side bets are settled", insure: "Insurance is open", play: `${seat(g.turn?.id)?.name ?? "Somebody"}'s turn`, wait: "Your card is next", dealer: "Your cards", pay: "Paying out" }[g.phase];
    if (done) return [head("You are the dealer", 1e9), body(done)];
    return [head("You are the dealer", turnMs, !!step), body(
      g.phase === "bet" ? moves("side", sure("stopdeal", "Stop dealing", () => send({ t: "dealer", on: false }), "")) : null,
      moves("last", step ? btn(next, deal, "solid big wide", { disabled: S.busy, key: "go" }) : idle(wait)))];
  }
  if (g.phase === "bet") {
    if (p.chips < r.minBet && !p.bet) {
      if (!(can().rebuy ?? r.rebuy)) return [head("You are out of chips", 15000), body(h("p", { class: "line", key: "l" }, "This table does not sell more chips. You can watch, or leave your seat from the menu."))];
      const list = game().settings ? amounts() : [];
      return [head("You are out of chips", 15000), body(list.length > 1 ? picks(list, S.buy, (v) => { S.buy = v; render(); }, money, "Chips to get") : null,
        moves("last", btn(`Get ${money(game().settings ? S.buy : 1000)} more`, rebuy, "solid big", { disabled: S.busy })))];
    }
    if (p.bet) return [head(g.players.some((x) => !x.bet && x.id !== dealerId() && seat(x.id)?.online) ? "Bet placed" : dealerId() ? `Waiting for ${dealerName()}` : "Dealing", 15000), body(moves("last", btn("Change bet", () => { noDraft(); send({ t: "bet", amount: 0 }); }, "line big")))];
    const sum = draftSum(), top = most(p), one = most(p, 1), same = again(p), tight = g.coverLeft != null && top === tens(g.coverLeft / S.count), side = S.aim !== "bet", each = S.count > 1 ? " a hand" : "";
    if (one < r.minBet) return [head("No room to bet", 15000), body(h("p", { class: "line", key: "l" }, dealerId() ? `${dealerName()}'s bank cannot cover another bet this hand. You are in next hand.` : "This shoe is nearly done. You are in from the next hand."))];
    const total = (b) => (b.amount + b.pair + b.three) * b.hands;
    const cell = (key, label, value, on, run, name) => h("button", { key, type: "button", class: "spot" + (on ? " on" : ""), "aria-pressed": String(!!on), "aria-label": name, onclick: run }, h("small", null, label), h("b", null, value));
    const aim = (k) => cell(k, `${SIDES[k]}, ${Math.max(...(g.pays?.[k] ?? [0]))} to 1`, S.side[k] ? money(S.side[k]) : "Add", S.aim === k, () => { S.aim = k; render(); }, `Put chips on ${SIDES[k]}, now ${S.side[k]}`);
    // One thing at a time: how many hands, or the side bets. Side bets stay out of the way until somebody wants them.
    const spots = side ? h("div", { key: "sides", class: "spots" }, aim("pair"), aim("three"), cell("done", "Side bets", "Done", false, () => sideRow(false), "Close the side bets"))
      : r.hands > 1 || r.sideBets ? h("div", { key: "spots", class: "spots" }, r.hands > 1 ? Array.from({ length: r.hands }, (_, i) => cell("h" + (i + 1), i ? "Hands" : "Hand", String(i + 1), S.count === i + 1, () => setHands(i + 1), `Play ${i + 1} ${i ? "hands" : "hand"}`)) : null,
        r.sideBets ? cell("open", "Side bets", S.side.pair + S.side.three ? money(S.side.pair + S.side.three) : "Add", false, () => sideRow(true), "Side bets") : null) : null;
    const limit = (v) => (side ? S.side[S.aim] + v > sum || draftCost() + v * S.count > p.chips : sum + v > top || draftCost() + v * S.count > p.chips);
    return [spots, head(side ? (S.aim === "pair" ? "Two cards match" : "With dealer's card") : tight ? `Bet up to ${money(top)}${each}` : "Place your bet", 15000), body(
      h("div", { class: "chips", key: "chips" }, chipRow(p).map((c) => h("button", { key: c[0], type: "button", class: "chipbtn", disabled: limit(c[0]), "aria-label": `Add ${c[0]}`, onclick: () => chip(c[0]) }, chipArt(c), h("b", { style: { color: c[2] } }, face(c[0]))))),
      moves("last", sum ? btn("Clear", clearBet, "line big", { key: "clear" }) : null,
        sum >= r.minBet ? btn(`Bet ${money(draftCost())}`, () => bet({ amount: sum, hands: S.count, ...S.side }), "solid big wide", { key: "bet" })
          : sum ? btn(`At least ${money(r.minBet)}`, null, "line big wide", { disabled: true, key: "idle" })
            : same.amount >= r.minBet ? btn(`Same bet, ${money(total(same))}`, () => { noDraft(); bet(same); }, "solid big wide", { key: "same" }) : idle("Tap chips to bet")))].filter(Boolean);
  }
  if (g.phase === "side" && p.extras?.some((x) => x.pair + x.three)) {
    // Every side bet of yours that came in, and what it won. The rest of the hand goes on after this.
    const hits = p.extras.flatMap((x) => [x.pairPaid && [x.pairHit, x.pairPaid - x.pair], x.threePaid && [x.threeHit, x.threePaid - x.three]]).filter(Boolean), won = hits.reduce((n, x) => n + x[1], 0);
    const key = `side${S.room.id}${g.round}`;
    if (shoutFor !== key) { shoutFor = key; sound.play(won ? "win" : "pass"); live.textContent = won ? `${hits.map((x) => HITS[x[0]]).join(", ")}. Up ${won}` : "No side bet came in"; }
    return [head("Side bets", 1e9), body(h("div", { key, class: "shout small" + (won ? " good" : "") }, h("strong", null, won ? (hits.length > 1 ? `${hits.length} side bets win` : HITS[hits[0][0]]) : "No side bet win"), won ? h("span", null, "+" + money(won)) : null))];
  }
  if (g.phase === "insure" && p.hands.length) {
    const n = can().insure, half = p.hands.reduce((m, x) => m + x.bet / 2, 0), bj = p.hands.every((x) => score(x.cards).total === 21);
    if (n) return [head("Insurance?", 12000, true), body(
      moves("first", btn(`Insure for ${money(n)}`, () => insure(true), S.tips ? "line big" : "solid big", { disabled: S.busy, "data-key": "I" }), btn(["No thanks", S.tips ? h("small", { key: "tip", class: "tip" }, "Best move") : null], () => insure(false), S.tips ? "solid big" : "line big", { disabled: S.busy, "data-key": "N" })),
      h("p", { class: "hint", key: "hint" }, bj ? "You have a blackjack. With insurance you win your bet either way." : S.tips ? "The dealer shows an ace. Insurance pays 2 to 1 if it is a blackjack." : "The dealer shows an ace. Insurance pays 2 to 1 if it is a blackjack."))];
    return [head("Insurance?", 12000), body(moves("last", idle(p.said ? `Insured for ${money(half)}` : p.said === false ? "No insurance" : "Not enough chips to insure")))];
  }
  if (can().hit) {
    const cards = p.hands[g.turn.h].cards, tip = S.tips && !S.busy && seen(cards).length === cards.length && g.dealer[0] ? bestMove(cards, g.dealer[0], can()) : null;
    const key = (k) => ({ disabled: S.busy, "data-key": k });
    const act = (m, label, cls, props) => btn([label, tip === m ? h("small", { key: "tip", class: "tip" }, "Best move") : null], () => move(m), cls, { key: m, ...props });
    return [head(p.hands.length > 1 ? `Hand ${g.turn.h + 1} of ${p.hands.length}` : "Your turn", turnMs, true), body(
      moves("first", act("hit", "Hit", "solid big", key("H")), act("stand", "Stand", "hot big", key("S"))),
      moves("last", act("double", "Double", "line big", { ...key("D"), disabled: S.busy || !can().double }), act("split", "Split", "line big", { ...key("P"), disabled: S.busy || !can().split })))];
  }
  if (done) return [head("Paying out", 1e9), body(done)];
  const d = dealerId() ? dealerName() : "Dealer";
  const text = { deal: "Dealing", side: "Side bets", insure: "Insurance is open", play: `${seat(g.turn?.id)?.name ?? "Somebody"}'s turn`, wait: `${d} next`, dealer: `${d} plays`, pay: "Paying out" }[g.phase];
  return [head(p.hands.length ? text : "You are in next hand", g.phase === "play" ? turnMs : 1e9), body()];
}

const menuHead = (title) => h("div", { class: "menuhead" }, h("h2", null, title), btn("Close", shut, "flat"));

function menu() {
  const g = game(), host = S.room.hostId === S.you, p = me(), s = p && seat(S.you), did = dealerId();
  const live2 = g.phase === "pay" || g.phase === "bet";
  const rows = g.players.map((x) => ({ ...x, net: x.chips + (x.out ?? 0) - (x.bought ?? 1000 * (1 + (x.refills ?? 0))) + (live2 ? 0 : x.staked ?? x.hands.reduce((n, y) => n + y.bet, 0)) })).sort((a, b) => b.net - a.net);
  const n = decks();
  return h("aside", { key: "menu", class: "menu" }, menuHead("Table"),
    h("ol", null, rows.map((x) => h("li", { key: x.id }, h("b", null, seat(x.id)?.name ?? x.name ?? "", x.id === did ? h("i", null, " deals") : null), h("span", null, x.net > 0 ? `Up ${money(x.net)}` : x.net < 0 ? `Down ${money(-x.net)}` : "Even"), host && x.id !== S.you ? sure("k" + x.id, "Remove", () => send({ t: "kick", id: x.id }), "text") : null))),
    btn(S.copied ? "Link copied" : "Copy link", copy, "line"),
    g.settings ? btn(host ? "Table setup" : "Table rules", () => open("setup"), "line") : null,
    rules().sideBets && g.pays ? btn("Side bets", () => open("sides"), "line") : null,
    g.fair ? btn("Check the shuffle", () => open("fair"), "line") : null,
    can().dealer && p ? btn("Be the dealer", () => open("dealer"), "line") : null,
    dealing() && g.phase === "bet" ? sure("stopdeal2", "Stop dealing", () => { send({ t: "dealer", on: false }); S.menu = false; }, "line") : null,
    host && S.room.seats.length < 6 ? btn("Add a bot", () => send({ t: "addBot" }), "line") : null,
    p ? btn(s.photo ? "Change your photo" : "Add your photo", pickPhoto, "line") : null,
    s?.photo ? btn("Take your photo off", () => { S.photo = ""; save("photo", ""); send({ t: "photo", data: null }); }, "line") : null,
    p ? btn(S.tips ? "Best move is shown" : "Best move is hidden", () => { S.tips = !S.tips; save("bj-tips", S.tips ? "on" : "off"); render(); }, "line") : null,
    btn(sound.muted ? "Sound is off" : "Sound is on", () => { sound.setMuted(!sound.muted); render(); }, "line"),
    p ? sure("stand", "Leave seat", () => { send({ t: "stand" }); S.menu = false; }, "line") : null,
    h("p", null, `Get closer to 21 than the dealer without going over. Blackjack pays 3 to 2. The dealer stands on 17. When the dealer shows an ace you can insure half your bet. If your time runs out, you stand.${n ? ` ${n} decks in the shoe.` : ""} These are play chips, not money.`));
}

function setup() {
  const host = S.room.hostId === S.you, r = rules();
  const row = (label, control) => h("div", { class: "row", key: label }, h("span", null, label), control);
  const yes = (v) => (v ? "Yes" : "No");
  const time = (v) => (v ? `${v}s` : "None");
  const stepper = (k, label) => {
    const list = [...new Set([...LADDER[k], r[k]])].sort((a, b) => a - b), i = list.indexOf(r[k]);
    return h("div", { class: "step" }, h("button", { type: "button", class: "pick", "aria-label": `${label}: less`, disabled: i === 0, onclick: () => tune(k, list[i - 1]) }, "\u2212"),
      h("b", null, money(r[k])), h("button", { type: "button", class: "pick", "aria-label": `${label}: more`, disabled: i === list.length - 1, onclick: () => tune(k, list[i + 1]) }, "+"));
  };
  const say2 = (v) => h("b", { class: "val" }, v);
  return h("aside", { key: "setup", class: "menu" }, menuHead(host ? "Table setup" : "Table rules"),
    row("Decks", host ? picks([2, 4, 6, 8], r.decks, (v) => tune("decks", v), String, "Decks") : say2(String(r.decks))),
    host ? row("Smallest buy-in", stepper("minBuy", "Smallest buy-in")) : row("Chips to sit down", say2(r.minBuy === r.maxBuy ? money(r.minBuy) : `${money(r.minBuy)} to ${money(r.maxBuy)}`)),
    host ? row("Biggest buy-in", stepper("maxBuy", "Biggest buy-in")) : null,
    host ? row("Smallest bet", stepper("minBet", "Smallest bet")) : row("Bets", say2(`${money(r.minBet)} to ${money(r.maxBet)}`)),
    host ? row("Biggest bet", stepper("maxBet", "Biggest bet")) : null,
    row("Buy more chips when out", host ? picks([true, false], r.rebuy, (v) => tune("rebuy", v), yes, "Buy more chips when out") : say2(yes(r.rebuy))),
    row("Turn time", host ? picks([15, 25, 40, 0], r.turnTime, (v) => tune("turnTime", v), time, "Turn time") : say2(r.turnTime ? `${r.turnTime} seconds` : "No limit")),
    row("Hands per player", host ? picks([1, 2, 3], r.hands, (v) => tune("hands", v), String, "Hands per player") : say2(r.hands > 1 ? `Up to ${r.hands}` : "1")),
    row("Side bets", host ? picks([true, false], r.sideBets, (v) => tune("sideBets", v), yes, "Side bets") : say2(yes(r.sideBets))),
    row("Players can deal", host ? picks([true, false], r.playerDealer, (v) => tune("playerDealer", v), yes, "Players can deal") : say2(yes(r.playerDealer))),
    game().decks && game().decks !== r.decks ? h("p", { class: "lead", key: "later" }, `This shoe has ${game().decks} decks. ${r.decks} decks start with the next shoe.`) : null,
    h("p", null, host ? "Changes start with the next hand. When the time for a turn runs out, that player stands." : "Only the host can change these. Changes start with the next hand. When the time for a turn runs out, that player stands."));
}

function fair() {
  const g = game(), f = g.fair, last = f?.last, c = last && S.checks[last.shoeNo];
  const seal = (text) => h("code", { class: "seal" }, text.match(/.{1,8}/g).join(" "));
  const verdict = !last ? null : !c?.done ? "Checking it now." : !c.ok ? `It did not pass. ${c.reason}`
    : !c.here ? "The published cards fit their seal. You were not at this table when that shoe began, so this page never saw the seal beforehand and had no cards of yours to compare."
      : c.whole ? `The cards fit the seal this page was shown before the first bet, and the ${c.saw} cards you saw came out in that sealed order.`
        : `The cards fit the seal this page was shown when you arrived, and the ${c.saw} cards you saw came out in that sealed order. You joined part way through that shoe, so the hands before you are not covered.`;
  return h("aside", { key: "fair", class: "menu" }, menuHead("Check the shuffle"),
    h("p", null, "Before the first bet of a shoe, the table fixes the order of every card and shows its seal: a fingerprint that only that order can make. When the shoe ends, the whole order is published. This page then checks that it matches the seal, and that every card you saw came from it."),
    f?.seal ? h("section", { key: "now" }, h("h3", null, `This shoe, number ${f.shoeNo}`), g.shoe ? h("p", null, `${g.shoe.left} of ${g.shoe.total} cards left${decks() ? `, ${decks()} decks` : ""}.`) : null, h("p", { class: "small" }, "Its seal"), seal(f.seal)) : h("p", { key: "none" }, "This table does not publish its shuffle."),
    last ? h("section", { key: "last" }, h("h3", null, `The shoe before, number ${last.shoeNo}`), h("p", { class: "verdict" + (c?.done ? (c.ok ? " good" : " bad") : "") }, verdict), h("p", { class: "small" }, "Its seal"), seal(last.seal))
      : f?.seal ? h("p", { key: "wait" }, "The check runs by itself when this shoe ends.") : null), h("p", null, h("a", { href: "/fair", target: "_blank", rel: "noopener" }, "How the cards are dealt"));
}

/** What the side bets pay at this table. */
function sides() {
  const g = game(), n = decks();
  const table = (list) => h("ol", null, list.filter(([, pays]) => pays).map(([label, pays]) => h("li", { key: label }, h("b", null, label), h("span", null, `${pays} to 1`))));
  const [p1, p2, p3] = g.pays.pair, [t1, t2, t3, t4, t5] = g.pays.three;
  return h("aside", { key: "sides", class: "menu" }, menuHead("Side bets"),
    h("section", { key: "p" }, h("h3", null, "Pairs"), h("p", null, "Your first two cards match."), table([["Same card and suit", p1], ["Same colour", p2], ["Red and black", p3]])),
    h("section", { key: "t" }, h("h3", null, "21+3"), h("p", null, "Your first two cards and the dealer's open card make a poker hand."), table([["Three the same, same suit", n > 2 ? t1 : 0], ["Straight flush", t2], ["Three of a kind", t3], ["Straight", t4], ["Flush", t5]])),
    h("p", null, `Side bets are paid right after the deal, whatever happens to your hand. The house pays them, also when a player deals. With ${n} decks the house keeps less than 4 percent of them over time.`));
}

function becomeDealer() {
  const p = me();
  return h("aside", { key: "dealer", class: "menu" }, menuHead("Be the dealer"),
    h("p", { class: "lead" }, "You deal the cards and place no bet. Your chips are the bank: they pay the winners and take the losing bets."),
    h("p", null, `The cards and the rules stay the same whoever deals. You bring ${money(p?.chips ?? 0)} chips, and players can only bet what that can cover.`),
    btn("Be the dealer", () => { send({ t: "dealer", on: true }); shut(); }, "solid big"),
    btn("Not now", shut, "line"));
}

/** Always there, quietly: what is in the shoe and what can be bet. */
function strip() {
  const g = game(), r = rules(), n = decks(), left = g.coverLeft;
  return h("p", { class: "rules" },
    n ? h("span", { key: "d", class: g.shuffled ? "new" : "" }, g.shuffled ? `New shoe, ${n} decks` : `${n} decks`) : null,
    h("span", { key: "b" }, `Bets ${money(r.minBet)} to ${money(r.maxBet)}`),
    left != null && left < r.maxBet && g.phase === "bet" && !dealing() ? h("span", { key: "c", class: "new" }, `${money(left)} left to bet`) : null);
}

function view() {
  if (!roomId) return [h("main", { key: "home", class: "home" }, h("h1", null, "BLACKJACK"), h("div", { class: "homedock" }, h("p", null, "Beat the dealer with your friends at one table."), btn(S.creating ? "Creating" : "Create a table", create, "solid big", { disabled: S.creating }), h("small", null, "1 to 6 players. Play chips, no sign-up."), h("a", { class: "games", href: "/" }, "All games"))), note()];
  if (S.gone) return [h("main", { key: "gone", class: "gone" }, h("h1", null, "This table is gone"), h("p", null, "Tables close after a day without players."), btn("Create a table", create, "solid big")), note()];
  if (!S.room) return [h("main", { key: "wait", class: "gone" }, h("p", null, S.conn === "lost" ? "Cannot reach the table. Trying again." : "Opening the table"))];
  return [
    h("header", { key: "bar", class: "bar" }, h("span", { class: "mark" }, h("img", { src: "/site/logo.svg", alt: "", width: 26, height: 26 }), "Blackjack"), strip(), h("div", { class: "tools" }, btn(navigator.share ? "Invite" : S.copied ? "Link copied" : "Copy link", navigator.share ? invite : copy, "flat"), me() ? btn("React", () => { S.words = !S.words; render(); }, "flat", { "aria-expanded": String(S.words) }) : null, btn("Menu", () => { S.panel = null; S.menu = !S.menu; render(); }, "flat"))),
    h("div", { key: "labels", class: "labels" }, labels()),
    S.words ? h("div", { key: "words", class: "words" }, WORDS.map((w, k) => h("button", { key: k, type: "button", onclick: () => { S.words = false; send({ t: "react", k }); render(); } }, w))) : null,
    h("section", { key: "dock", class: "dock" }, dock()),
    S.menu ? menu() : S.panel === "setup" ? setup() : S.panel === "fair" ? fair() : S.panel === "sides" && game().pays ? sides() : S.panel === "dealer" ? becomeDealer() : null, note(),
  ];
}
const note = () => (S.note ? h("p", { key: "note", class: "note", role: "alert" }, S.note) : null);

function render() { patch(app, view().filter(Boolean)); place(); }

/** Labels follow the things on the table. A label with nowhere to go stays out of sight. */
function place() {
  if (!scene || !game()) return;
  for (const el of document.querySelectorAll("[data-at]")) {
    const id = el.dataset.at, kind = el.dataset.kind;
    let to = null;
    if (id === "dealerseat") {
      const mid = scene.where("mid"), d = scene.where("dealer");
      if (mid && d) to = `translate(${Math.round(mid.x)}px,${Math.round(d.y)}px) translate(-50%,-50%)`;
    } else {
      const at = scene.where(id, Number(el.dataset.hand) || 0), p = id === "dealer" ? at : at?.[kind];
      // Short, wide screens: names and totals stand beside the cards.
      if (at?.side && innerHeight < 480 && innerWidth > innerHeight && kind !== "bet" && kind !== "extra") to = `translate(${Math.round(at.edge.x)}px,${Math.round(at.edge.y)}px) translate(${at.side < 0 ? "-100%" : "0"},${kind === "tag" ? "-100%" : "0"})`;
      else if (p && id === "dealer") to = `translate(${Math.round(Math.min(p.x, innerWidth - el.offsetWidth - 4))}px,${Math.round(Math.max(p.y, barSpace() + el.offsetHeight / 2 + 6))}px) translate(0,-50%)`; // never under the bar, also while the camera is close
      else if (at && kind === "extra") { const w = el.offsetWidth / 2 + 4; to = `translate(${Math.round(Math.max(w, Math.min(innerWidth - w, at.extra.x)))}px,${Math.round(at.extra.y)}px) translate(-50%,-50%)`; }
      else if (p) { const w = el.offsetWidth / 2 + 4; to = `translate(${Math.round(Math.max(w, Math.min(innerWidth - w, p.x)))}px,${Math.round(p.y)}px) translate(-50%,${kind === "total" ? "-104%" : "0"})`; }
    }
    el.style.setProperty("visibility", to ? "visible" : "hidden");
    if (to) el.style.setProperty("transform", to);
  }
  // Two labels never share a spot: the dealer's total steps up, and a bet amount under a total gives way.
  const box = (el) => el.getBoundingClientRect(), hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const tags = [...document.querySelectorAll(".tag")].map(box);
  // A total that lands on a neighbour's name sits a little lower, on its own cards.
  for (const el of document.querySelectorAll(".pill:not(.dealer)")) { const a = box(el), over = tags.filter((b) => hit(a, b)); if (over.length) el.style.setProperty("transform", `${el.style.getPropertyValue("transform")} translate(0,${Math.round(Math.max(...over.map((b) => b.bottom)) - a.top + 2)}px)`); }
  const pills = [...document.querySelectorAll(".pill:not(.dealer)")].map(box), d = document.querySelector(".pill.dealer");
  if (d) { const a = box(d), over = pills.filter((b) => hit(a, b)); if (over.length) d.style.setProperty("transform", `${d.style.getPropertyValue("transform")} translate(0,${Math.round(Math.min(...over.map((b) => b.top)) - a.bottom - 4)}px)`); }
  for (const el of document.querySelectorAll(".stake")) if ([...pills, ...tags].some((b) => hit(box(el), b))) el.style.setProperty("visibility", "hidden");
}
function fit() {
  if (!scene) return;
  const d = document.querySelector(".homedock");
  scene.resize(innerWidth, innerHeight, roomId ? barSpace() : Math.min(130, innerHeight * 0.18), roomId ? dockSpace() : (d?.offsetHeight ?? 0) + 24);
}
/** Room for the bar and for the dock at its tallest, so the camera does not move when the buttons change. */
const barSpace = () => (innerWidth >= 700 || innerHeight < 480 ? 52 : innerHeight < 640 ? 62 : 76);
function dockSpace() {
  const low = innerHeight < 480, narrow = innerWidth < 700;
  if (S.room && !me() && !S.barred && S.room.seats.length < 6) return low ? 108 : !narrow ? 124 : innerHeight < 640 ? 212 : 236;
  return low ? 100 : !narrow ? 132 : innerHeight < 640 ? 154 : 204;
}

function show() {
  if (game() && scene) { fit(); scene.sync(game(), S.you, game().phase === "bet" ? { chips: S.draft, hands: S.count, ...S.side } : {}); }
  render();
}

// ---- news from the table ----
function onMessage(m) {
  if (m.now) S.skew = m.now - Date.now();
  switch (m.t) {
    case "welcome": S.you = m.id; S.conn = "open"; worn = false; break;
    case "noroom": S.gone = true; net.stop(); return render();
    case "kicked": S.barred = true; return say("The host removed you.");
    case "error": S.busy = false; S.tune = null; return say(m.message);
    case "react": {
      clearTimeout(S.says.get(m.id)?.timer);
      S.says.set(m.id, { text: WORDS[m.k], timer: setTimeout(() => { S.says.delete(m.id); render(); }, 2400) });
      sound.play("pop");
      return render();
    }
    case "state": {
      if (m.room.game && !m.room.game.dealer) return location.replace("/r/" + roomId); // a Bluff table
      const old = game();
      S.room = m.room; S.you = m.room.youId; S.busy = false; S.tune = null;
      const g = game(), p = me();
      if (g.phase !== "bet" || p?.bet) noDraft();
      // A new round starts with as many hands as the one before; never more than the shoe or the table allows.
      if (p && (!old || old.phase !== "bet") && g.phase === "bet") S.count = p.boxes ?? 1;
      S.count = Math.max(1, Math.min(S.count, g.settings?.hands ?? 1, g.can.hands || S.count));
      if (!g.settings?.sideBets) { S.side = { pair: 0, three: 0 }; S.aim = "bet"; }
      if (p && !worn) { worn = true; if (S.photo && !seat(S.you).photo) send({ t: "photo", data: S.photo }); }
      if (S.panel === "dealer" && !g.can.dealer) S.panel = null;
      remember(g);
      const key = `${g.round}${g.phase === "insure"}${g.turn?.id}${g.turn?.h}${g.can.deal ?? ""}${g.dealer.length}`;
      if ((g.can.hit || g.can.deal || g.can.insure) && heard !== key) { heard = key; sound.play("turn"); live.textContent = g.can.insure ? "The dealer shows an ace. Insurance?" : g.can.hit ? "Your turn" : { start: "Deal the cards", turn: "Turn the card", draw: "Draw a card" }[g.can.deal]; try { if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(40); } catch { /* not allowed */ } }
      if (old && old.phase !== "bet" && g.phase === "bet" && p && !dealing()) live.textContent = "Place your bet";
      show();
      if (old?.phase === "insure" && g.phase === "play" && p?.extras?.some((x) => x.ins)) say("The dealer has no blackjack. The insurance is lost.");
      if (old) {
        const fresh = g.fair && old.fair ? g.fair.shoeNo !== old.fair.shoeNo : g.shuffled && !old.shuffled;
        const was = old.dealerId ?? null, is = g.dealerId ?? null;
        if (was !== is) say(is === S.you ? "You are the dealer now. Your chips are the bank." : is ? `${dealerName()} is the dealer now.` : "The house deals again.");
        else if (fresh) say(`New shoe. ${decks() ? decks() + " decks" : "The cards are"} shuffled${g.fair ? " and sealed" : ""}.`);
      }
    }
  }
}

addEventListener("keydown", (e) => {
  if (e.target.matches("input") || e.metaKey || e.ctrlKey || e.altKey || !me()) return;
  const k = e.key.toLowerCase(), m = { h: "hit", s: "stand", d: "double", p: "split" }[k];
  if (m && !S.menu && !S.panel) move(m);
  if ((k === "i" || k === "n") && !S.menu && !S.panel) insure(k === "i");
  if ((k === " " || k === "enter") && !e.target.closest("button") && !S.menu && !S.panel) deal();
  if (k === "escape") { S.words = false; shut(); }
});
for (const t of ["pointerdown", "keydown"]) addEventListener(t, sound.unlock, { passive: true });
addEventListener("resize", () => { fit(); render(); });

render();
if (roomId) net = connect(roomId, { message: onMessage, lost: () => { S.conn = "lost"; if (S.room) say("Connection lost. Reconnecting."); else render(); } });
try {
  scene = await createScene(canvas, { onFrame: place, onChange: render, sound: sound.felt ?? sound.play });
  window.__scene = scene;
} catch (e) {
  console.warn("3D is not available", e.message);
  S.flat = true; canvas.hidden = true; app.classList.add("flat"); render();
  if (roomId) say("This browser cannot draw the 3D table. The numbers still work.");
}
if (scene) {
  fit();
  if (roomId) show();
  else {
    const hand = (cards) => [{ id: "you", spot: 0, chips: 0, bet: 0, hands: cards ? [{ cards, bet: 760, result: null }] : [] }];
    scene.sync({ phase: "bet", round: 0, dealer: [], players: hand(null), turn: null }, "you");
    setTimeout(() => scene.sync({ phase: "deal", round: 1, dealer: ["9H0", null], players: hand(["AS0", "KH0"]), turn: null }, "you"), 350);
  }
}
