import { h, patch } from "../vdom.js";
import { connect } from "../net.js";
import { load, save } from "../store.js";
import * as sound from "../sound.js";
import { shrink } from "../photo.js";
import { CHIPS, createScene } from "./scene.js";

const canvas = document.getElementById("table"), app = document.getElementById("app"), live = document.getElementById("live");
const roomId = /^\/b\/([^/]+)/.exec(location.pathname)?.[1] ?? null;
const WORDS = ["Liar", "Trust me", "No way", "Too easy", "Hurry up", "Ouch"];
const S = { room: null, you: null, conn: "", gone: null, draft: [], menu: false, words: false, note: "", says: new Map(), confirm: null, skew: 0, busy: false, copied: false, table3d: true, name: load("name") || "", photo: load("photo") || "", creating: false };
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
const now = () => Date.now() + S.skew;

function say(text) { S.note = text; clearTimeout(noteTimer); noteTimer = setTimeout(() => { S.note = ""; render(); }, 3200); render(); }
const send = (m) => { if (!net?.send(m)) say("Reconnecting. Try again in a moment."); };

// ---- doing things ----
function chip(v) {
  const p = me();
  if (!p || draftSum() + v > Math.min(p.chips, 5000)) return say(p?.chips < 5000 ? "You do not have that many chips." : "The most you can bet is 5,000.");
  S.draft.push(v);
  show();
}
const clearBet = () => { S.draft = []; if (me()?.bet) send({ t: "bet", amount: 0 }); show(); };
function bet(amount) { if (!amount) return; send({ t: "bet", amount }); }
function move(m) { if (S.busy || !game()?.can[m]) return; S.busy = true; send({ t: "act", move: m }); render(); setTimeout(() => { if (S.busy) { S.busy = false; render(); } }, 900); }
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

// ---- drawing ----
const btn = (label, onclick, cls = "", props = {}) => h("button", { type: "button", class: "btn " + cls, onclick, ...props }, label);
const sure = (key, label, run, cls) => btn(S.confirm === key ? "Sure?" : label, () => { if (S.confirm === key) { S.confirm = null; run(); } else S.confirm = key; render(); }, cls + (S.confirm === key ? " sure" : ""), { key });
const RESULT = { blackjack: "Blackjack", win: "Win", push: "Push", lose: "Lose", bust: "Bust" };

const seen = (cards) => cards.filter((c) => c && (!scene || scene.landed(c)));
function pill(cards, h2) {
  const c = seen(cards);
  if (!c.length) return null;
  const { total, soft } = score(c);
  const bj = h2 && c.length === 2 && total === 21 && h2.alone;
  return bj ? "Blackjack" : total > 21 ? `Bust ${total}` : soft && total < 21 && !h2?.over ? `${total - 10} or ${total}` : String(total);
}

function labels() {
  const g = game(), list = [];
  const d = pill(g.dealer);
  if (d) list.push(h("div", { key: "dealer", class: "pill dealer", "data-at": "dealer" }, h("small", null, "Dealer"), h("b", null, d)));
  for (const p of g.players) {
    const s = seat(p.id), mine = p.id === S.you, turn = g.turn?.id === p.id;
    p.hands.forEach((x, k) => {
      const text = pill(x.cards, { alone: p.hands.length === 1, over: x.over });
      if (!text) return;
      const r = !scene || scene.results ? x.result : null;
      list.push(h("div", { key: `t${p.id}${k}`, class: "pill" + (r ? " r-" + r : "") + (turn && g.turn.h === k ? " now" : ""), "data-at": p.id, "data-hand": k, "data-kind": "total" }, S.flat ? h("small", null, s?.name ?? "") : null, h("b", null, r ? `${RESULT[r]}${r === "win" ? " +" + money(x.paid - x.bet) : ""}` : text)));
    });
    const bet = p.hands.reduce((n, x) => n + x.bet, 0) || p.bet || (mine && g.phase === "bet" ? draftSum() : 0);
    if (bet && !mine) list.push(h("div", { key: "b" + p.id, class: "stake", "data-at": p.id, "data-kind": "bet" }, money(bet)));
    if (!mine && s) list.push(h("div", { key: "n" + p.id, class: "tag" + (turn ? " now" : "") + (s.online ? "" : " off") + (S.says.has(p.id) ? " says" : ""), "data-at": p.id, "data-kind": "tag" },
      s.photo ? h("img", { key: s.photo, class: "face", src: `/photo/${S.room.id}/${s.photo}`, alt: "" }) : null,
      h("span", null, h("b", null, s.name), h("i", null, S.says.get(p.id)?.text ?? (s.online ? money(p.chips) : "Away")))));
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

function dock() {
  const g = game(), p = me();
  if (!p) {
    if (S.barred) return [h("p", { class: "line", key: "l" }, "The host removed you. You can watch.")];
    if (S.room.seats.length >= 6) return [h("p", { class: "line", key: "l" }, "The table is full. You are watching.")];
    return [h("form", { key: "sit", class: "sit", onsubmit: (e) => { e.preventDefault(); const name = e.target.elements.name.value.trim(); if (!name) return say("Type a name first."); S.name = name; save("name", name); send({ t: "sit", name }); } },
      h("label", { for: "name" }, S.room.seats.length ? `${S.room.seats.map((s) => s.name).join(", ")} at the table` : "Take the first seat"),
      h("div", { class: "field" }, h("input", { id: "name", name: "name", maxlength: 16, autocomplete: "nickname", placeholder: "Your name", spellcheck: "false", enterkeyhint: "go", init: (el) => { el.value = S.name; } }), h("button", { type: "submit", class: "btn solid" }, "Sit down")))];
  }
  const own = S.says.get(S.you)?.text, staked = p.hands.reduce((n, x) => n + x.bet, 0) || p.bet;
  const head = (text, total) => h("div", { key: "head", class: "head" + (g.turn?.id === S.you ? " mine" : "") }, h("strong", null, text), h("span", { class: "bank" }, own ? h("em", null, own) : staked ? ["Bet ", h("b", null, money(staked)), h("i", { class: "gap" })] : null, h("b", null, money(p.chips)), " chips"), clock(g.deadline, total));
  if (g.phase === "bet") {
    if (p.chips < 10 && !p.bet) return [head("You are out of chips", 15000), h("div", { class: "moves", key: "m" }, btn("Get 1,000 more", () => send({ t: "refill" }), "solid big"))];
    if (p.bet) return [head(g.players.some((x) => !x.bet && seat(x.id)?.online) ? "Waiting for the others" : "Dealing", 15000), h("div", { class: "moves", key: "m" }, btn("Change bet", () => { S.draft = []; send({ t: "bet", amount: 0 }); }, "line big"))];
    const sum = draftSum(), again = Math.min(p.last, p.chips - p.chips % 10);
    return [head("Place your bet", 15000),
      h("div", { class: "chips", key: "chips" }, CHIPS.filter(([v]) => v >= 10).reverse().map((c) => h("button", { key: c[0], type: "button", class: "chipbtn", disabled: sum + c[0] > Math.min(5000, p.chips), "aria-label": `Add ${c[0]}`, onclick: () => chip(c[0]) }, chipArt(c), h("b", { class: "v" + c[0] }, c[0])))),
      h("div", { class: "moves", key: "m" }, sum ? btn("Clear", clearBet, "line big") : null,
        sum ? btn(`Bet ${money(sum)}`, () => bet(sum), "solid big wide") : again >= 10 ? btn(`Same bet, ${money(again)}`, () => { S.draft = []; bet(again); }, "solid big wide") : btn("Tap chips to bet", null, "line big wide", { disabled: true }))];
  }
  if (g.can.hit) return [head(p.hands.length > 1 ? g.turn.h ? "Second hand" : "First hand" : "Your turn", 25000),
    h("div", { class: "moves", key: "m" }, btn("Hit", () => move("hit"), "solid big", { disabled: S.busy }), btn("Stand", () => move("stand"), "hot big", { disabled: S.busy }),
      g.can.double ? btn("Double", () => move("double"), "line big", { disabled: S.busy }) : null, g.can.split ? btn("Split", () => move("split"), "line big", { disabled: S.busy }) : null)];
  const text = { deal: "Dealing", play: `${seat(g.turn?.id)?.name ?? "Somebody"} is playing`, wait: "Dealer next", dealer: "Dealer plays", pay: "Paying out" }[g.phase];
  return [head(p.hands.length ? text : `${text}. You are in next hand`, g.phase === "play" ? 25000 : 1e9)];
}

function menu() {
  const host = S.room.hostId === S.you, p = me(), s = p && seat(S.you);
  const rows = game().players.map((x) => ({ ...x, net: x.chips + x.bet * (game().phase === "bet" ? 0 : 0) - 1000 * (1 + x.refills) + (game().phase === "pay" || game().phase === "bet" ? 0 : x.hands.reduce((n, y) => n + y.bet, 0)) })).sort((a, b) => b.net - a.net);
  return h("aside", { key: "menu", class: "menu" }, h("div", { class: "menuhead" }, h("h2", null, "Table"), btn("Close", () => { S.menu = false; render(); }, "flat")),
    h("ol", null, rows.map((x) => h("li", { key: x.id }, h("b", null, seat(x.id)?.name ?? ""), h("span", null, x.net > 0 ? `Up ${money(x.net)}` : x.net < 0 ? `Down ${money(-x.net)}` : "Even"), host && x.id !== S.you ? sure("k" + x.id, "Remove", () => send({ t: "kick", id: x.id }), "text") : null))),
    btn(S.copied ? "Link copied" : "Copy link", copy, "line"),
    host && S.room.seats.length < 6 ? btn("Add a bot", () => send({ t: "addBot" }), "line") : null,
    p ? btn(s.photo ? "Change your photo" : "Add your photo", pickPhoto, "line") : null,
    s?.photo ? btn("Take your photo off", () => { S.photo = ""; save("photo", ""); send({ t: "photo", data: null }); }, "line") : null,
    btn(sound.muted ? "Sound is off" : "Sound is on", () => { sound.setMuted(!sound.muted); render(); }, "line"),
    p ? sure("stand", "Leave seat", () => { send({ t: "stand" }); S.menu = false; }, "line") : null,
    h("p", null, "Get closer to 21 than the dealer without going over. Blackjack pays 3 to 2. The dealer stands on 17. These are play chips, not money."));
}

/** The big word when your own hand is settled. */
function shout() {
  const g = game(), p = me();
  if (!p?.hands.length || g.phase !== "pay" || !scene?.results) return null;
  const net = p.hands.reduce((n, x) => n + x.paid - x.bet, 0), r = p.hands.map((x) => x.result);
  const big = r.includes("blackjack") ? "Blackjack" : r.every((x) => x === "bust") ? "Bust" : net > 0 ? "You win" : net < 0 ? "Dealer wins" : "Push";
  const key = `${S.room.id}${g.round}`;
  if (shoutFor !== key) {
    shoutFor = key;
    sound.play(big === "Blackjack" ? "jackpot" : net > 0 ? "win" : net < 0 ? "lose" : "pass");
    if (big === "Blackjack") scene.burst(); else if (net < 0) scene.shake(0.03);
    live.textContent = `${big}. ${net > 0 ? "Up" : net < 0 ? "Down" : "Even"} ${net ? Math.abs(net) : ""}`;
  }
  return h("div", { key: "shout" + key, "data-at": "mid", class: "shout" + (net > 0 ? " good" : net < 0 ? " bad" : "") }, h("strong", null, big), net ? h("span", null, (net > 0 ? "+" : "\u2212") + money(Math.abs(net))) : null);
}

function view() {
  if (!roomId) return [h("main", { key: "home", class: "home" }, h("h1", null, "BLACKJACK"), h("div", { class: "homedock" }, h("p", null, "Beat the dealer with your friends at one table."), btn(S.creating ? "Creating" : "Create a table", create, "solid big", { disabled: S.creating }), h("small", null, "1 to 6 players. Play chips, no sign-up."))), note()];
  if (S.gone) return [h("main", { key: "gone", class: "gone" }, h("h1", null, "This table is gone"), h("p", null, "Tables close after a day without players."), btn("Create a table", create, "solid big")), note()];
  if (!S.room) return [h("main", { key: "wait", class: "gone" }, h("p", null, S.conn === "lost" ? "Cannot reach the table. Trying again." : "Opening the table"))];
  return [
    h("header", { key: "bar", class: "bar" }, h("span", { class: "mark" }, "BLACKJACK"), h("div", null, btn(navigator.share ? "Invite" : S.copied ? "Link copied" : "Copy link", navigator.share ? invite : copy, "flat"), me() ? btn("React", () => { S.words = !S.words; render(); }, "flat", { "aria-expanded": String(S.words) }) : null, btn("Menu", () => { S.menu = !S.menu; render(); }, "flat"))),
    h("div", { key: "labels", class: "labels" }, labels()),
    shout(),
    S.words ? h("div", { key: "words", class: "words" }, WORDS.map((w, k) => h("button", { key: k, type: "button", onclick: () => { S.words = false; send({ t: "react", k }); render(); } }, w))) : null,
    h("section", { key: "dock", class: "dock" }, dock()),
    S.menu ? menu() : null, note(),
  ];
}
const note = () => (S.note ? h("p", { key: "note", class: "note", role: "alert" }, S.note) : null);

function render() { patch(app, view().filter(Boolean)); place(); }

/** Labels follow the things on the table. */
function place() {
  if (!scene || !game()) return;
  for (const el of document.querySelectorAll("[data-at]")) {
    const id = el.dataset.at, kind = el.dataset.kind, at = scene.where(id, Number(el.dataset.hand) || 0);
    if (id === "mid") { if (at) el.style.setProperty("top", Math.round(at.y) + "px"); continue; }
    // Short, wide screens: names and totals stand beside the cards.
    if (at?.side && innerHeight < 480 && innerWidth > innerHeight && kind !== "bet") {
      el.style.setProperty("transform", `translate(${Math.round(at.edge.x)}px,${Math.round(at.edge.y)}px) translate(${at.side < 0 ? "-100%" : "0"},${kind === "tag" ? "-100%" : "0"})`);
      continue;
    }
    const p = id === "dealer" ? at : at?.[kind];
    if (!p) continue;
    const w = el.offsetWidth / 2 + 4;
    el.style.setProperty("transform", `translate(${Math.round(id === "dealer" ? p.x : Math.max(w, Math.min(innerWidth - w, p.x)))}px,${Math.round(p.y)}px) ${id === "dealer" ? "translate(0,-50%)" : `translate(-50%,${kind === "total" ? "-104%" : "0"})`}`);
  }
}
function fit() {
  if (!scene) return;
  const d = document.querySelector(".dock, .homedock");
  scene.resize(innerWidth, innerHeight, roomId ? 52 : Math.min(130, innerHeight * 0.18), roomId ? dockSpace() : (d?.offsetHeight ?? 0) + 24);
}
/** Room for the tallest dock, so the camera does not move when the buttons change. */
const dockSpace = () => (innerHeight < 480 ? 108 : innerHeight < 640 ? 164 : innerWidth < 700 ? 196 : 176);

function show() {
  if (game() && scene) { fit(); scene.sync(game(), S.you, game().phase === "bet" ? S.draft : []); }
  render();
}

// ---- news from the table ----
function onMessage(m) {
  if (m.now) S.skew = m.now - Date.now();
  switch (m.t) {
    case "welcome": S.you = m.id; S.conn = "open"; worn = false; break;
    case "noroom": S.gone = true; net.stop(); return render();
    case "kicked": S.barred = true; return say("The host removed you.");
    case "error": S.busy = false; return say(m.message);
    case "react": {
      clearTimeout(S.says.get(m.id)?.timer);
      S.says.set(m.id, { text: WORDS[m.k], timer: setTimeout(() => { S.says.delete(m.id); render(); }, 2400) });
      sound.play("pop");
      return render();
    }
    case "state": {
      if (m.room.game && !m.room.game.dealer) return location.replace("/r/" + roomId); // a Bluff table
      const old = game();
      S.room = m.room; S.you = m.room.youId; S.busy = false;
      const g = game(), p = me();
      if (p?.bet && g.phase === "bet") S.draft = [];
      if (g.phase !== "bet") S.draft = [];
      if (p && !worn) { worn = true; if (S.photo && !seat(S.you).photo) send({ t: "photo", data: S.photo }); }
      const key = `${g.round}${g.turn?.id}${g.turn?.h}`;
      if (g.can.hit && heard !== key) { heard = key; sound.play("turn"); live.textContent = "Your turn"; try { if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(40); } catch { /* not allowed */ } }
      if (old && old.phase !== "bet" && g.phase === "bet" && p) live.textContent = "Place your bet";
      show();
    }
  }
}

addEventListener("keydown", (e) => {
  if (e.target.matches("input") || e.metaKey || e.ctrlKey || e.altKey || !me()) return;
  const k = e.key.toLowerCase(), m = { h: "hit", s: "stand", d: "double", p: "split" }[k];
  if (m) move(m);
  if (k === "escape") { S.menu = S.words = false; render(); }
});
for (const t of ["pointerdown", "keydown"]) addEventListener(t, sound.unlock, { passive: true });
addEventListener("resize", () => { fit(); render(); });

render();
if (roomId) net = connect(roomId, { message: onMessage, lost: () => { S.conn = "lost"; if (S.room) say("Connection lost. Reconnecting."); else render(); } });
try {
  scene = await createScene(canvas, { onFrame: place, onChange: render, sound: sound.play });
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
