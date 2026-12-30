import { h, patch } from "../vdom.js";
import { connect } from "../net.js";
import { load, save } from "../store.js";
import * as sound from "../sound.js";
import { shrink } from "../photo.js";
import { cardFace } from "../poker/flat.js";
import { createFlat } from "./flat.js";
import { lie } from "./layout.js";
import { follow } from "../poker/laid.js";

const $ = (id) => document.getElementById(id);
const canvas = $("table"), flatRoot = $("flat"), app = $("app"), live = $("live");
const roomId = /^\/t\/([^/]+)/.exec(location.pathname)?.[1] ?? null;
const WORDS = ["Liar", "Trust me", "No way", "Too easy", "Hurry up", "Ouch"];
const BASE = { variation: "classic", boot: 10, potLimit: 200, turnTime: 30, buyIn: 1000 };
const S = {
  room: null, you: null, conn: "", gone: null, barred: false, skew: 0, note: "", confirm: null, copied: false, creating: false,
  menu: false, panel: null, from: false, says: new Map(), name: load("name") || "", photo: load("photo") || "", tune: null,
  sent: null, // {key, move}: a move the table has not answered yet
  looking: 0, // the hand whose cards were just asked for
  last: null, // {hand, rows}: how the last hand ended, for the menu
  plain: load("teenpatti.flat") === "1", checks: null,
};
let net = null, table = null, noteTimer = 0, worn = false, heard = "", told = "";

const money = (n) => Number(n).toLocaleString("en-US");
const game = () => S.room?.game;
const player = (id) => game()?.players.find((p) => p.id === id);
const me = () => (S.you ? player(S.you) : null);
const seat = (id) => S.room.seats.find((s) => s.id === id);
const nameOf = (id) => player(id)?.name ?? seat(id)?.name ?? "Somebody";
const who = (id) => (id === S.you ? "You" : nameOf(id));
const now = () => Date.now() + S.skew;
const rules = () => ({ ...BASE, ...game()?.settings, ...game()?.nextSettings, ...S.tune });
const can = () => (S.barred ? null : game()?.can ?? null);
const moment = (g = game()) => (g ? `${g.hand}.${g.actionSeq}.${g.phase}` : ""); // one decision, and only that one
const live4 = (p) => !!p && (p.state === "in" || p.state === "allin");
const low = () => innerHeight < 480 && innerWidth > innerHeight;
const people = (ids) => { const n = ids.map(who); return n.length < 2 ? n[0] ?? "" : `${n.slice(0, -1).join(", ")} and ${n.at(-1) === "You" ? "you" : n.at(-1)}`; };
const NAMES = { classic: "Classic", muflis: "Muflis", ak47: "AK47", joker: "Joker" };
/** The variation in one plain line, said on the table all the time. */
const ruleLine = (g) => ({ classic: "Best hand wins", muflis: "Lowest hand wins", ak47: "A K 4 7 are wild", joker: g.wildRank ? `Every ${g.wildRank} is wild` : "One drawn card is wild" })[g.settings.variation];

function say(text) { S.note = text; clearTimeout(noteTimer); noteTimer = setTimeout(() => { S.note = ""; render(); }, 3600); render(); }
function send(m) { if (net?.send(m)) return true; say("Reconnecting. Try again in a moment."); return false; }

// ---- your move ----
function act(move, amount) {
  const key = moment();
  if (!can() || S.sent?.key === key) return;
  if (!send({ t: "act", move, ...(amount ? { amount } : {}), hand: game().hand, seq: game().actionSeq })) return;
  S.sent = { key, move };
  setTimeout(() => { if (S.sent?.key === key) { S.sent = null; render(); } }, 3500); // the same tap can safely be sent again
  render();
}
/** Asks for your own cards. Until the table answers, this page does not know them either. */
function lookNow() {
  const g = game();
  if (!g?.canLook || S.looking === g.hand || !send({ t: "look", hand: g.hand })) return;
  S.looking = g.hand;
  setTimeout(() => { if (S.looking === g.hand && !me()?.seen) { S.looking = 0; table?.peek?.(0, false); render(); } }, 3500);
  render();
}

// ---- lifting your cards with a finger ----
let pull = null;
function startPull(e) { if (e.button) return; pull = { y: e.clientY, k: 0, moved: false }; try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* gone already */ } }
function movePull(e) {
  if (!pull) return;
  const far = pull.y - e.clientY, tall = table?.plan()?.mine?.h ?? 120;
  if (Math.abs(far) > 5) pull.moved = true;
  pull.k = Math.max(0, Math.min(1, far / (tall * 0.55)));
  if (pull.moved) table?.peek?.(pull.k);
}
function endPull(e) {
  if (!pull) return;
  const { k, moved } = pull;
  pull = null;
  if (moved && k >= 0.5 && e.type === "pointerup") return lookNow();
  if (moved) table?.peek?.(0, false);
  else if (e.type === "pointerup") lookNow();
}

// ---- other things to do ----
const focusPanel = () => document.querySelector(".menu .shut")?.focus({ preventScroll: true });
function open(panel) { S.from = S.menu; S.menu = false; S.confirm = null; S.panel = panel; render(); focusPanel(); }
function shut() { const had = S.menu || S.panel; S.menu = false; S.panel = null; S.confirm = null; render(); if (had) $("menu")?.focus({ preventScroll: true }); }
const BOOTS = [5, 10, 25, 50, 100, 250, 500], LIMITS = [50, 100, 200, 500, 0], TIMES = [15, 30, 60, 0], BUYS = [100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000];
/** The host changes one thing; a buy-in that no longer fits the boot moves with it. */
function tune(k, v) {
  const was = rules(), s = { ...was, [k]: v };
  if (k === "boot") s.buyIn = BUYS.find((b) => b >= v * 100) ?? v * 100;
  const change = Object.fromEntries(Object.keys(BASE).filter((x) => s[x] !== was[x]).map((x) => [x, s[x]]));
  if (!Object.keys(change).length || !send({ t: "settings", patch: change })) return;
  S.tune = { ...S.tune, ...change };
  render();
}
async function create() {
  if (S.creating) return;
  S.creating = true; render();
  try {
    const r = await fetch("/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ game: "teenpatti" }) }), d = await r.json();
    if (!r.ok) throw new Error(d.error);
    location.href = "/t/" + d.id;
  } catch (e) { S.creating = false; say(e.message || "That did not work. Try again."); }
}
const link = () => location.origin + location.pathname;
async function copy() {
  try { await navigator.clipboard.writeText(link()); S.copied = true; render(); setTimeout(() => { S.copied = false; render(); }, 1800); } catch { say(location.host + location.pathname); }
}
async function invite() { if (!navigator.share) return copy(); try { await navigator.share({ title: "Teen Patti", text: "Come play Teen Patti. Tap to take a seat.", url: link() }); } catch { /* closed */ } }
function pickPhoto() {
  const input = Object.assign(document.createElement("input"), { type: "file", accept: "image/*", hidden: true });
  document.body.append(input);
  input.addEventListener("cancel", () => input.remove());
  input.addEventListener("change", async () => {
    const file = input.files[0];
    input.remove();
    if (!file) return;
    try { S.photo = await shrink(file); } catch { return say("That picture did not open. Try another one."); }
    save("photo", S.photo); send({ t: "photo", data: S.photo });
  });
  input.click();
}

// ---- the shuffle, checked here: this page keeps the seals from before the deal and compares every card it is shown ----
let watcher = null, watching = null, checker = null;
const BOOK = "teenpatti.seal." + roomId;
const fairness = () => (checker ??= import("../poker/fair.js").then((m) => (watcher = m.watchHand()), () => null));
const laid = follow({ load: (k) => load(`${BOOK}.${k}`), save: (k, v) => save(`${BOOK}.${k}`, v) });
const lay = (g) => laid.note(g.hand, { dealing: g.phase === "deal", button: g.dealerSpot ?? -1, holes: 3, players: g.players, extra: g.joker });
async function note4check(hand, proof) {
  if (!proof?.root) return;
  await fairness();
  if (!watcher) return;
  const seen = proof.seen ?? [];
  if (watching?.hand !== hand) {
    let was = null; try { was = JSON.parse(load(BOOK) || "null"); } catch { /* start again */ }
    const mine = was?.hand === hand ? was : null;
    watching = { hand, root: mine?.root ?? proof.root, before: mine?.before ?? !seen.length };
    if (!mine) save(BOOK, JSON.stringify(watching));
  }
  if (proof.root !== watching.root) watching.swapped = true;
  if (proof.seals) watching.sealed = true;
  watcher.note(hand, proof.seals ? proof : null, seen);
}
async function runCheck(hand) {
  if (S.checks?.hand === hand && S.checks.checked >= (game()?.proof?.seen.length ?? 0)) return;
  await fairness();
  if (!watcher || watcher.hand !== hand || !watching?.sealed) return;
  const { before, swapped } = watching, plan = laid.plan(hand), out = await watcher.check(plan && { slots: plan });
  S.checks = { hand, before: before && !!plan, ok: out.ok && !swapped, checked: out.checked, reason: swapped ? "The seals were changed after the deal." : out.reason };
  if (!S.checks.ok) say(`Hand ${hand} did not pass the shuffle check. Open Menu, then Check the shuffle.`); else render();
}

// ---- drawing ----
const btn = (label, onclick, cls = "", props = {}) => h("button", { type: "button", class: "btn " + cls, onclick, ...props }, label);
const sure = (key, label, run, cls, again = "Sure?") => btn(S.confirm === key ? again : label, () => { if (S.confirm === key) { S.confirm = null; run(); } else S.confirm = key; render(); }, cls + (S.confirm === key ? " sure" : ""), { key });
const picks = (list, cur, choose, text = money, label = "") => h("div", { class: "picks", role: "group", "aria-label": label || null }, list.map((v) => h("button", { key: String(v), type: "button", class: "pick" + (v === cur ? " on" : ""), "aria-pressed": String(v === cur), onclick: () => choose(v) }, text(v))));
function clock(deadline) {
  if (!deadline) return null;
  const left = Math.max(0, deadline - now()), total = (game().settings.turnTime || 30) * 1000;
  return h("i", { key: "c" + deadline, class: "clock", init: (el) => el.animate([{ transform: `scaleX(${Math.min(1, left / total)})` }, { transform: "scaleX(0)" }], { duration: left, fill: "forwards" }) });
}
const settled = (id) => table?.settled?.(id) !== false;
/** Hands are named, and winners told, once their cards lie open. */
let openHand = 0;
function allOpen() {
  const g = game();
  if (openHand !== g.hand && g.players.every((p) => !p.shown || settled(p.id))) openHand = g.hand;
  return openHand === g.hand;
}
/** "7 counts as Q" for every wild card that stands for another card. */
const stands = (p) => (p?.hand && p.cards?.[0] ? p.hand.as.map((c, i) => (c.slice(0, -1) !== p.cards[i].slice(0, -1) ? `${p.cards[i].slice(0, -1)} counts as ${c.slice(0, -1)}` : null)).filter(Boolean).join(", ") : "");
const DID = { bet: (l) => `${l.blind ? "Blind" : "Bet"} ${money(l.amount)}`, double: (l) => `Double ${money(l.amount)}`, show: (l) => `Show ${money(l.amount)}`, side: () => "Side show", accept: () => "Accepted", decline: () => "Said no" };

/** One plate a player: who, how much, and the thing that matters most here: BLIND or SEEN. */
function plate(p, up) {
  const g = game(), s = seat(p.id), turn = g.turn?.id === p.id, on = live4(p) && g.phase !== "wait", talk = S.says.get(p.id)?.text, l = p.last, shows = on && p.cards?.[0] && p.hand && settled(p.id);
  const [line, look] = up ? [`+${money(up)}`, "gain"] : talk ? [talk, "word"] : shows ? [p.hand.name, "word"] : p.state === "allin" && g.phase !== "pay" ? ["All in", "all"] : on && l && DID[l.move] && g.phase !== "deal" ? [DID[l.move](l), "did"] : [p.chips ? money(p.chips) : "No chips", "chips"];
  const band = p.state === "packed" && g.phase !== "wait" ? ["Packed", "none"] : on ? (p.seen ? ["Seen", "seen"] : ["Blind", "blind"]) : p.sittingOut ? ["Sitting out", "none"] : s && !s.online ? ["Away", "none"] : p.state === "waiting" && g.phase !== "wait" ? ["Next hand", "none"] : ["Ready", "none"];
  const name = p.name ?? s?.name ?? "";
  return h("div", { key: "n" + p.id, class: "tag" + (up ? " won" : turn ? " now" : !on && g.phase !== "wait" || p.sittingOut ? " off" : ""), "data-at": p.id, "data-kind": "tag" },
    s?.photo ? h("img", { key: s.photo, class: "face", src: `/photo/${S.room.id}/${s.photo}`, alt: "" }) : null,
    h("span", { key: "text", class: "text" },
      h("span", { class: "name" }, h("b", { class: "fit" }, name), g.dealer === p.id && g.phase !== "wait" ? h("em", { class: "d", title: "Dealer" }, "D") : null),
      h("i", { class: "fit line-" + look }, line), h("i", { class: "band " + band[1] }, band[0])),
    turn ? h("span", { key: "sr", class: "sr" }, "to act") : null, turn ? clock(g.turn.deadline) : null);
}
function labels() {
  const g = game(), list = [], won = new Map(), p = me();
  if (g.phase === "pay" && allOpen()) for (const r of g.results ?? []) for (const w of r.winners) won.set(w.id, (won.get(w.id) ?? 0) + w.amount);
  list.push(h("div", { key: "rule", class: "rule", "data-kind": "rule" }, h("b", { class: "fit" }, NAMES[g.settings.variation]), h("span", { class: "fit" }, ruleLine(g))));
  if (g.pot) list.push(h("div", { key: "pot", class: "pot", "data-kind": "pot" }, h("small", null, g.pots.length > 1 ? `${g.pots.length} pots` : "Pot"), h("b", { class: money(g.pot).length > 6 ? "long" : null }, money(g.pot))));
  for (const x of g.players) if (x.id !== S.you) list.push(plate(x, won.get(x.id)));
  if (p && lie(p, S.you) !== "none") {
    const blind = !p.cards?.[0], note = stands(p);
    if (blind && g.canLook && !S.barred) list.push(h("button", { key: "lift", type: "button", id: "lift", class: "lift", "data-kind": "lift", "aria-label": "Your cards. Lift them to look", disabled: S.looking === g.hand, onpointerdown: startPull, onpointermove: movePull, onpointerup: endPull, onpointercancel: endPull, onclick: (e) => { if (!e.detail) lookNow(); } }));
    if (blind) list.push(h("div", { key: "own", class: "own blind", "data-kind": "own" }, h("b", null, "Blind"), low() ? null : h("span", null, "Nobody has seen these, not even you")));
    else if (p.hand && settled(p.id)) list.push(btn([h("b", null, p.hand.name), note && !(low() || innerWidth < 360) ? h("span", null, note) : null], () => open("ranks"), "own seen" + (won.get(p.id) ? " won" : ""), { key: "own2", "data-kind": "own", "aria-label": `You have ${p.hand.detail}. ${note} Show what beats what.` }));
  }
  return list;
}

/** How the hand ended: one row for each pot, or one in all when the same people win everything. */
function ended() {
  const g = game();
  if (g.phase !== "pay" || !g.results?.length || !allOpen()) return null;
  const by = new Map(), muflis = g.settings.variation === "muflis";
  for (const r of g.results) { const ids = r.winners.map((w) => w.id), k = ids.join() + r.tie, was = by.get(k); by.set(k, { ...r, ids, amount: r.amount + (was?.amount ?? 0), pot: was?.pot ?? r.pot, beat: was?.beat ?? r.beat }); }
  const list = [...by.values()], rows = list.map(({ ids, winners, amount, beat, tie, pot }) => {
    const mine = ids.includes(S.you), many = ids.length > 1, w = winners[0], as = stands(player(w.id)), same = w.name === beat?.name, name = same ? w.detail : w.name;
    const why = !w.name ? "Everybody else packed" : tie === "payer" ? `Equal hands. ${g.payer === S.you ? "You" : nameOf(g.payer)} paid for the show, so ${g.payer === S.you ? "you lose" : "they lose"}`
      : many ? `Equal hands share: ${w.name}` : list.length > 1 || !beat ? w.name : `${name}${as && !same ? ` (${as})` : ""} ${muflis ? "is lower than" : "beats"} ${same ? beat.detail : beat.name}`;
    return { mine, title: many ? `${people(ids)} share` : mine ? "You win" : `${nameOf(ids[0])} wins`, sum: money(amount), why, pot: list.length < 2 ? "" : pot ? "Side pot" : "Main pot" };
  });
  if (told !== String(g.hand)) {
    told = String(g.hand);
    sound.play(rows.some((r) => r.mine) ? "win" : me()?.total ? "lose" : "pop");
    live.textContent = rows.map((r) => `${r.pot} ${r.title} ${r.sum}. ${r.why}.`).join(" ");
  }
  S.last = { hand: g.hand, rows };
  return rows;
}
const banner = (rows) => h("div", { key: "result", class: `result${rows.some((r) => r.mine) ? " good" : ""}${rows.length > 1 ? " many" : ""}` }, rows.map((r, i) => h("p", { key: i, class: "win" }, h("b", { class: "fit" }, `${r.pot ? r.pot + ": " : ""}${r.title} ${r.sum}`), h("small", { class: rows.length > 1 ? "fit" : null }, r.why))));

function sitForm() {
  const ids = S.room.seats.map((s) => s.id);
  const sit = (e) => {
    e.preventDefault();
    const name = e.target.elements.name.value.trim();
    if (!name) { e.target.elements.name.focus(); return say("Type a name first."); }
    S.name = name; save("name", name); send({ t: "sit", name });
  };
  return h("form", { key: "sit", class: "sit", onsubmit: sit },
    h("label", { for: "name", class: "who" }, ids.length > 3 ? `${ids.length} players at the table` : ids.length ? `${people(ids)} at the table` : "Take the first seat"),
    h("input", { id: "name", name: "name", maxlength: 16, autocomplete: "nickname", placeholder: "Your name", spellcheck: "false", enterkeyhint: "go", init: (el) => { el.value = S.name; } }),
    h("button", { type: "submit", class: "btn solid go" }, `Sit down with ${money(rules().buyIn)}`),
    btn("New to Teen Patti? How it works", () => open("ranks"), "text help"));
}

/** What is happening, the one extra choice there is right now, and the big buttons. Always in the same three places. */
function dock() {
  const g = game(), p = me();
  if (!p) return S.barred ? [h("p", { class: "full", key: "l" }, "The host removed you. You can watch.")] : S.room.seats.length >= 8 ? [h("p", { class: "full", key: "l" }, "The table is full. You are watching.")] : [sitForm()];
  const c = can(), key = moment(), locked = S.sent?.key === key, turn = g.turn?.id, done = ended(), host = S.room.hostId === S.you, own = S.says.get(S.you)?.text;
  const head = (text, hot) => h("div", { key: "head", class: "head" }, h("strong", { class: "fit" }, text), h("span", { class: "bank" }, own ? h("em", null, own) : g.dealer === S.you && g.phase !== "wait" ? h("em", { class: "d", title: "You are the dealer" }, "D") : null, p.state === "allin" && g.phase !== "pay" ? h("b", { class: "all" }, "All in") : h("b", null, money(p.chips)), low() || innerWidth < 360 ? null : " chips"), hot || turn ? clock(g.turn?.deadline) : null);
  const row = (...kids) => h("div", { key: "row", class: "row1" }, kids), text = (t, cls = "") => h("p", { key: "t", class: "tell " + cls }, t);
  const moves = (...kids) => h("div", { key: "moves", class: "moves" }, kids);
  const big = (name, label, sub, run, cls, k, on = true) => btn([h("span", { class: "fit" }, label), sub ? h("b", { class: "fit" }, sub) : null], run, "big " + cls + (locked && S.sent.move === name ? " sent" : ""), { key: name, id: "do-" + name, disabled: !on || locked, "data-key": k, "data-do": `${key}.${name}`, "aria-label": sub ? `${label} ${sub}` : null });
  const wide = (label, run, name, cls = "solid") => moves(btn(label, run, "big " + cls, { key: name, "data-do": `${name}.${g.hand}` }));
  const lookBtn = g.canLook && live4(p) ? btn(S.looking === g.hand ? "Lifting" : "See my cards", lookNow, "line look", { key: "look", id: "do-look", disabled: S.looking === g.hand, "data-key": "L", "data-do": "look." + g.hand }) : null;
  const idle = moves(big("pack", "Pack", null, null, "line", "P", false), big("bet", p.seen ? "Bet" : "Blind", live4(p) ? money(g.stake * (p.seen ? 2 : 1)) : null, null, "solid", "B", false), big("double", "Double", live4(p) ? money(g.stake * (p.seen ? 4 : 2)) : null, null, "accent", "D", false));

  if (done) return [banner(done), g.canShow || lookBtn ? moves(lookBtn && btn(h("span", { class: "fit" }, "See my cards"), lookNow, "big line", { key: "look2", "data-do": "look." + g.hand }), g.canShow ? btn(h("span", { class: "fit" }, "Show my cards"), () => send({ t: "show" }), "big line", { key: "show", "data-do": "show." + g.hand }) : null) : moves(h("p", { key: "next", class: "tell mid" }, p.chips ? "Next hand in a moment" : "You are out of chips"))];
  if (!live4(p) && p.chips === 0) return [head("You are out of chips"), row(text(g.canRebuy ? "Play chips cost nothing." : "You can buy in when this hand is over.")), g.canRebuy ? wide(`Take ${money(rules().buyIn)} more`, () => send({ t: "rebuy" }), "rebuy") : idle];
  if (p.sittingOut && !live4(p)) return [head("You are sitting out"), row(text("Your seat and your chips are safe.")), wide("I am back", () => send({ t: "sitout", on: false }), "back")];
  if (g.phase === "wait") {
    if (g.players.filter((x) => x.chips > 0 && !x.sittingOut).length >= 2) return [head("Next hand"), row(text("The cards are dealt in a moment.")), idle];
    return [head("Waiting for players"), row(text("The cards are dealt when two people are ready.")), moves(btn(navigator.share ? "Invite friends" : S.copied ? "Link copied" : "Copy the link", invite, "big solid", { key: "invite", "data-do": "invite" }), host && S.room.seats.length < 8 ? btn("Add a bot", () => send({ t: "addBot" }), "big line", { key: "bot", "data-do": "bot" }) : null)];
  }
  if (g.side?.step === "compare" && g.players.some((x) => x.id !== S.you && x.cards?.[0] && [g.side.asker, g.side.target].includes(x.id)) && [g.side.asker, g.side.target].includes(S.you)) {
    const other = g.side.asker === S.you ? g.side.target : g.side.asker, lost = g.side.loser === S.you;
    if (!settled(other)) return [head("Side show"), row(text(`Only you and ${nameOf(other)} see this.`)), idle];
    return [head(lost ? "You lose the side show" : "You win the side show"), row(text(`You: ${p.hand.name}. ${nameOf(other)}: ${player(other).hand.name}.`, "ask")), moves(h("p", { key: "w", class: "tell mid" }, lost ? "Your hand is packed" : `${nameOf(other)} packs`))];
  }
  if (c?.answer && !locked) return [head(`${nameOf(c.answer)} asks for a side show`, true), row(text("Only you two compare. The lower hand packs.", "ask")), moves(big("decline", "No", null, () => act("decline"), "line", "N"), big("accept", "Compare", null, () => act("accept"), "solid", "Y"))];
  if (c && !c.answer && !locked) {
    const others = g.players.filter((x) => x.id !== S.you && live4(x)), extra = c.show && c.bet ? btn(["Show ", h("b", null, money(c.show))], () => act("show", c.show), "line extra", { key: "show", id: "do-show", "data-key": "S", "data-do": key + ".show" }) : c.side ? btn([`Side show with ${nameOf(c.side.id)} `, h("b", null, money(c.side.cost))], () => act("side", c.side.cost), "line extra fit", { key: "side", id: "do-side", "data-key": "S", "data-do": key + ".side" }) : null;
    const hint = lookBtn || extra ? null : text(others.length > 1 ? "You have looked, so you pay double." : "");
    return [head(p.seen ? "Your turn" : "Your turn, blind", true), row(lookBtn, extra, hint),
      c.bet ? moves(big("pack", "Pack", null, () => act("pack"), "line", "P"), big("bet", c.allIn ? "All in" : p.seen ? "Bet" : "Blind", money(c.bet), () => act("bet", c.bet), "solid", "B"), big("double", "Double", money(c.double ?? g.stake * (p.seen ? 4 : 2)), () => act("double", c.double), "accent", "D", !!c.double))
        : moves(big("pack", "Pack", null, () => act("pack"), "line", "P"), big("show", c.allIn ? "All in, show" : "Show", money(c.show), () => act("show", c.show), "solid", "S"))];
  }
  const title = locked ? "One moment" : g.side?.step === "compare" ? "Side show" : g.side ? (g.side.asker === S.you ? `Asking ${nameOf(g.side.target)}` : `${nameOf(g.side.asker)} asks ${nameOf(g.side.target)}`) : turn ? `${nameOf(turn)}'s turn` : g.phase === "deal" ? "Dealing" : g.phase === "show" ? { show: `${who(g.payer)} paid for the show`, limit: "Pot limit reached", allin: "All in. Hands open" }[g.reason] : "One moment";
  const story = g.side?.step === "compare" ? `${people([g.side.asker, g.side.target])} compare in private.` : g.side ? "A side show: the lower hand packs." : p.state === "packed" ? "You packed. Next hand soon." : p.state === "waiting" || p.state === "out" ? "You are in from the next hand." : p.state === "allin" ? "You are all in and stay to the end." : p.seen || !["deal", "play"].includes(g.phase) ? "" : "Looking doubles what you pay.";
  return [head(title), row(p.state === "in" ? lookBtn : null, text(story)), idle];
}

// ---- menu and its pages ----
const menuHead = (title, back) => h("div", { class: "menuhead" }, h("h2", null, title), btn(back && S.from ? "Back" : "Close", back && S.from ? () => { S.panel = null; S.menu = true; render(); focusPanel(); } : shut, "flat shut"));
const aside = (key, title, back, ...kids) => h("aside", { key, class: "menu", role: "dialog", "aria-modal": "true", "aria-label": title }, menuHead(title, back), can() && !S.sent ? btn("Your turn. Back to the table", shut, "solid", { key: "turn" }) : null, kids);
function menu() {
  const g = game(), host = S.room.hostId === S.you, p = me(), s = p && seat(S.you), l = S.last;
  const rows = g.players.map((x) => ({ ...x, net: x.chips + (g.phase === "pay" ? 0 : x.total) - x.bought })).sort((a, b) => b.net - a.net);
  return aside("menu", "Table", false,
    p ? h("div", { class: "grid words", role: "group", "aria-label": "Say something" }, WORDS.map((w, k) => btn(w, () => { send({ t: "react", k }); shut(); }, "line", { key: k }))) : null,
    l ? h("div", { class: "lastpots" }, h("b", null, `Hand ${l.hand}`), l.rows.map((r, i) => h("span", { key: i }, `${r.pot ? r.pot + ": " : ""}${r.title} ${r.sum}. ${r.why}.`))) : null,
    h("ol", null, rows.map((x) => h("li", { key: x.id }, h("b", null, x.name ?? nameOf(x.id)), h("span", null, x.removing ? "Leaves after this hand" : x.net > 0 ? `Up ${money(x.net)}` : x.net < 0 ? `Down ${money(-x.net)}` : "Even"), !x.removing && host && x.id !== S.you && seat(x.id) ? sure("k" + x.id, "Remove", () => send({ t: "kick", id: x.id }), "text") : null))),
    h("div", { class: "grid" },
      btn(S.copied ? "Link copied" : "Copy link", copy, "line"),
      host && S.room.seats.length < 8 ? btn("Add a bot", () => send({ t: "addBot" }), "line") : null,
      btn(host ? "Table settings" : "Table rules", () => open("setup"), "line"),
      btn("How to play", () => open("ranks"), "line"),
      btn(S.checks?.ok && S.checks.checked ? `Shuffle check: hand ${S.checks.hand} passed` : "Check the shuffle", () => open("fair"), "line"),
      p && g.canRebuy && p.chips > 0 ? btn(`Refill to ${money(rules().buyIn)}`, () => { if (send({ t: "rebuy" })) shut(); }, "line") : null,
      p && p.chips > 0 ? p.sittingOut ? btn("I am back", () => { send({ t: "sitout", on: false }); shut(); }, "line") : p.state === "in" ? sure("out", "Sit out", () => { send({ t: "sitout", on: true }); shut(); }, "line", "Pack and sit out?") : btn("Sit out", () => { send({ t: "sitout", on: true }); shut(); }, "line") : null,
      p ? btn(s?.photo ? "Change your photo" : "Add your photo", pickPhoto, "line") : null,
      s?.photo ? btn("Take your photo off", () => { S.photo = ""; save("photo", ""); send({ t: "photo", data: null }); }, "line") : null,
      p ? sure("stand", "Leave seat", () => { send({ t: "stand" }); shut(); }, "line", p.state === "in" ? "Pack and leave?" : "Sure?") : null),
    h("div", { class: "opt" }, h("span", null, "Table"), picks([false, true], S.plain, (v) => { S.plain = v; save("teenpatti.flat", v ? "1" : "0"); pickTable(); }, (v) => (v ? "Simple" : "3D"), "Table")),
    h("div", { class: "opt" }, h("span", null, "Sound"), picks([true, false], !sound.muted, (v) => { sound.setMuted(!v); render(); }, (v) => (v ? "On" : "Off"), "Sound")),
    h("p", { class: "small" }, "These are play chips, not money."));
}
const ABOUT = { classic: "The best three cards win.", muflis: "Turned round: the lowest hand wins. A trail is the worst you can have.", ak47: "Every A, K, 4 and 7 is wild and counts as whatever helps you most.", joker: "One card is drawn before the betting. All cards of that rank are wild." };
function setup() {
  const host = S.room.hostId === S.you, r = rules(), val = (v) => h("b", { class: "val" }, v), row = (label, control) => h("div", { class: "opt", key: label }, h("span", null, label), control);
  const step = (k, label, ladder) => { const list = [...new Set([...ladder, r[k]])].sort((a, b) => a - b), i = list.indexOf(r[k]); return h("div", { class: "step" }, h("button", { type: "button", class: "pick", "aria-label": `${label}: less`, disabled: i === 0, onclick: () => tune(k, list[i - 1]) }, "\u2212"), h("b", null, money(r[k])), h("button", { type: "button", class: "pick", "aria-label": `${label}: more`, disabled: i === list.length - 1, onclick: () => tune(k, list[i + 1]) }, "+")); };
  const limit = (v) => (v ? money(v * r.boot) : "None"), time = (v) => (v ? `${v}s` : "None");
  return aside("setup", host ? "Table settings" : "Table rules", true,
    host ? h("div", { class: "games", role: "group", "aria-label": "Variation" }, Object.keys(NAMES).map((v) => h("button", { key: v, type: "button", class: "gamepick" + (r.variation === v ? " on" : ""), "aria-pressed": String(r.variation === v), onclick: () => tune("variation", v) }, h("b", null, NAMES[v]), h("span", null, ABOUT[v])))) : h("p", { class: "lead" }, `${NAMES[r.variation]}. ${ABOUT[r.variation]}`),
    row("Boot, paid by everybody", host ? step("boot", "Boot", BOOTS) : val(money(r.boot))),
    row("Buy-in", host ? step("buyIn", "Buy-in", BUYS.filter((v) => v >= r.boot * 10 && v <= r.boot * 1000)) : val(money(r.buyIn))),
    h("div", { class: "opt tall", key: "limit" }, h("span", null, "Pot limit: then all hands open"), host ? picks(LIMITS, r.potLimit, (v) => tune("potLimit", v), limit, "Pot limit") : val(limit(r.potLimit))),
    h("div", { class: "opt tall", key: "time" }, h("span", null, "Time for a turn"), host ? picks(TIMES, r.turnTime, (v) => tune("turnTime", v), time, "Time for a turn") : val(time(r.turnTime))),
    h("p", null, `${host ? "Changes start with the next hand." : "Only the host can change these."} When the time runs out, your hand is packed.`));
}
const HANDS = [["Trail", "Three of one rank. Aces are best", "AS AH AD", 6], ["Pure sequence", "Three in a row, one suit", "KH QH JH", 5], ["Sequence", "Three in a row, any suits", "9C 8D 7S", 4], ["Colour", "Three of one suit", "AD 9D 4D", 3], ["Pair", "Two of one rank", "QS QC 6H", 2], ["High card", "None of these", "KC 9H 3S", 1]];
function ranks() {
  const mine = me()?.cards?.[0] ? me().hand?.kind : 0, v = game()?.settings.variation ?? "classic", list = v === "muflis" ? [...HANDS].reverse() : HANDS;
  return aside("ranks", "How to play", true,
    h("ol", { class: "how" },
      h("li", null, h("b", null, "1"), h("span", null, "Everybody pays the boot into the pot and gets three cards, face down.")),
      h("li", null, h("b", null, "2"), h("span", null, "Play blind and bets are cheap. Lift your cards and you know what you have, but every bet costs double.")),
      h("li", null, h("b", null, "3"), h("span", null, "On your turn: pack and be out, bet, or double. The next player has to match.")),
      h("li", null, h("b", null, "4"), h("span", null, "Looked, and the player before you has too? Ask for a side show. Only you two compare, and the lower hand packs. In a tie the asker packs.")),
      h("li", null, h("b", null, "5"), h("span", null, "When two are left, pay for a show and open both hands. In a tie the one who paid loses."))),
    h("h3", null, v === "muflis" ? "Muflis: lowest at the top, and it wins" : "What beats what, best at the top"),
    h("ol", { class: "ranks" }, list.map(([n, d, cards, k]) => h("li", { key: n, class: k === mine ? "you" : null }, h("span", { class: "mini", "aria-hidden": "true" }, cards.split(" ").map((c) => cardFace(c, 40, "", { key: c }))), h("span", { class: "txt" }, h("b", null, n), h("small", null, k === mine ? h("em", null, "You have this now") : d))))),
    h("p", null, "Sequences: A K Q is the highest, then A 2 3, then K Q J down to 4 3 2. Suits never break a tie."),
    h("p", null, h("b", null, `${NAMES[v]}. `), ABOUT[v]),
    v === "ak47" || v === "joker" ? h("p", null, "The table tries every card a wild card could be and takes your best hand. A hand with wild cards is worth the same as one without, so it can tie.") : null,
    h("p", null, h("b", null, "Short of chips? "), "You go all in with what you have and stay to the end. From each player you can win at most what you put in. The rest is a side pot for the others."),
    h("p", null, h("b", null, "Pot limit. "), "When the pot reaches it, every hand is opened. Equal hands share, also after an all in."));
}
function fair() {
  const f = S.checks, root = watching?.root;
  const verdict = !f ? "The first check runs at the end of a hand." : !f.ok ? `Hand ${f.hand} did not pass. ${f.reason}` : !f.checked ? `Hand ${f.hand}: you were not shown any cards, so there was nothing to check.` : f.before ? `Hand ${f.hand}: the ${f.checked} cards you saw match the seals from before the deal, and came from the right places in the deck.` : `Hand ${f.hand}: the ${f.checked} cards you saw match their seals. You arrived after the deal, so this page did not have the seals beforehand.`;
  return aside("fair", "Check the shuffle", true,
    h("p", { class: "lead" }, "Before each hand every card is sealed with its own code, and this page keeps all 52 codes. When you see a card, the page checks that it is the one that was sealed."),
    h("p", { class: "verdict" + (f && !f.ok ? " bad" : "") }, verdict),
    root ? h("section", null, h("p", { class: "small" }, `One code for the whole deck, hand ${watching.hand}. It is the same on every screen, so you can compare it with a friend.`), h("code", { class: "seal" }, root.match(/.{1,8}/g).join(" "))) : null,
    h("p", { class: "small" }, "Cards nobody showed stay secret. Your own cards are not sent to your screen before you look."), h("p", null, h("a", { href: "/fair", target: "_blank", rel: "noopener" }, "How the cards are dealt")));
}

const note = () => (S.note ? h("p", { key: "note", class: "note", role: "alert" }, S.note) : null);
const PANELS = { setup, ranks, fair };
function view() {
  if (!roomId) return [h("main", { key: "home", class: "home" }, h("h1", null, "TEEN PATTI"), h("div", { class: "homedock" }, h("p", null, "Three cards. Play them blind, or look and pay double."), btn(S.creating ? "Creating" : "Create a table", create, "solid big", { disabled: S.creating }), h("small", null, "2 to 8 players. Play chips, no sign-up."), h("a", { href: "/", class: "allgames" }, "All games"))), note()];
  if (S.gone) return [h("main", { key: "gone", class: "gone" }, h("h1", null, "This table is gone"), h("p", null, "Tables close after a day without players."), btn("Create a table", create, "solid big")), note()];
  if (!S.room) return [h("main", { key: "wait", class: "gone" }, h("p", null, S.conn === "lost" ? "Cannot reach the table. Trying again." : "Opening the table"))];
  const g = game(), modal = S.menu || S.panel, mine = can() && !S.sent && !S.barred;
  return [
    h("header", { key: "bar", class: "bar", inert: !!modal }, h("span", { class: "mark" }, h("img", { src: "/site/logo.svg", alt: "", width: 26, height: 26 }), "Teen Patti"), h("p", { class: "rules" }, h("b", null, `Boot ${money(g.settings.boot)}`), h("span", null, g.limit ? `Pot limit ${money(g.limit)}` : "No pot limit")),
      h("div", { class: "tools" }, btn(navigator.share ? "Invite" : S.copied ? "Copied" : "Copy link", invite, "flat"), btn("Menu", () => { S.panel = null; S.menu = true; render(); focusPanel(); }, "flat", { id: "menu", "aria-haspopup": "dialog" }))),
    h("div", { key: "labels", class: "labels", inert: !!modal }, labels()),
    h("section", { key: "dock", class: "dock" + (me() ? (mine ? " now" : "") : " sitting"), inert: !!modal, "aria-label": "Your move" }, dock()),
    S.menu ? menu() : PANELS[S.panel]?.() ?? null, note(),
  ];
}

// ---- one tap, one decision: a tap counts only if the finger went down on that same thing, after there was time to read it ----
const born = new WeakMap(), READ = 280;
let press = null;
const fresh = (el) => performance.now() - (born.get(el)?.at ?? 0) < READ;
function mark() { const t = performance.now(); for (const el of document.querySelectorAll("[data-do]")) { const b = born.get(el), d = el.dataset.do; if (!b || b.d !== d || b.off !== el.disabled) born.set(el, { d, at: t, off: el.disabled }); } }
addEventListener("pointerdown", (e) => { const el = e.target.closest?.("[data-do]"); press = el && !fresh(el) ? el.dataset.do : null; }, true);
addEventListener("click", (e) => {
  const el = e.target.closest?.("[data-do]");
  if (!el) return;
  const good = e.detail > 0 || e.pointerType ? press === el.dataset.do : !fresh(el);
  press = null;
  if (!good) { e.stopPropagation(); e.preventDefault(); }
}, true);

function render() {
  document.title = can() && !S.sent ? "Your turn. Teen Patti" : "Teen Patti";
  const back = document.activeElement?.id;
  patch(app, view().filter(Boolean));
  place(); squeeze(); mark();
  if (back && document.activeElement === document.body) $(back)?.focus({ preventScroll: true });
}
/** Long names and big stacks get narrower letters, never dots, as far as the typeface goes. */
const widths = new Map(), ruler = document.createRange();
document.fonts?.ready.then(() => { widths.clear(); if (S.room) render(); });
function squeeze() {
  for (const el of document.querySelectorAll(".fit")) {
    const css = getComputedStyle(el), room = el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight), key = `${el.className}|${room}|${el.textContent}`;
    if (room <= 0) continue;
    if (!widths.has(key)) {
      if (widths.size > 900) widths.clear();
      let at = ["62%", "13px"];
      search: for (const size of ["", "15px", "14px", "13px", "12px"]) for (const w of size ? ["62%"] : ["100%", "88%", "75%", "62%"]) {
        el.style.setProperty("font-stretch", w); if (size) el.style.setProperty("font-size", size); else el.style.removeProperty("font-size");
        ruler.selectNodeContents(el);
        if (ruler.getBoundingClientRect().width <= room + 0.5) { at = [w, size]; break search; }
      }
      widths.set(key, at);
    }
    const [w, size] = widths.get(key);
    el.style.setProperty("font-stretch", w); if (size) el.style.setProperty("font-size", size); else el.style.removeProperty("font-size");
  }
}

/** Labels stand where the plan of the table says, and nowhere else. */
function place() {
  const G = game() && table?.plan();
  for (const el of document.querySelectorAll(".labels > *")) {
    const kind = el.dataset.kind, at = G && (kind === "tag" ? G.seats.get(el.dataset.at) : kind === "lift" ? G.mine : kind === "own" ? G.name : G[kind]);
    el.style.setProperty("visibility", at ? "visible" : "hidden");
    if (!at) continue;
    if (kind === "tag") { el.style.setProperty("width", G.P.w + "px"); el.style.setProperty("height", G.P.h + "px"); }
    if (kind === "lift") { el.style.setProperty("width", at.w + "px"); el.style.setProperty("height", at.h + "px"); }
    if (kind === "rule") el.style.setProperty("width", at.w + "px");
    const w = kind === "tag" ? G.P.w : kind === "lift" ? at.w : el.offsetWidth, h2 = kind === "tag" ? G.P.h : kind === "lift" ? at.h : el.offsetHeight;
    el.style.setProperty("transform", `translate(${Math.round(at.x - w / 2)}px,${Math.round(at.y - h2 / 2)}px)`);
  }
}
const sideWidth = () => Math.max(268, Math.min(320, innerWidth * 0.34));
function dockSpace() {
  if (S.room && !me() && !S.barred && S.room.seats.length < 8) return innerWidth >= 700 ? 132 : innerHeight < 640 ? 166 : 196;
  return innerWidth >= 700 ? 150 : innerHeight < 640 ? 160 : 182;
}
function fit() {
  if (!table) return;
  const w = innerWidth, hh = innerHeight, top = !low() && hh < 640 ? 46 : 52;
  if (!roomId) {
    const half = low() ? Math.round(w * 0.56) : w;
    canvas.style.setProperty("width", half + "px");
    return table.resize(half, hh, low() ? 78 : hh < 640 ? 58 : Math.min(170, hh * 0.17), low() ? 14 : (app.querySelector(".homedock")?.offsetHeight ?? 150) + (hh < 640 ? 34 : 60));
  }
  const tw = low() ? w - sideWidth() - 6 : w;
  canvas.style.setProperty("width", tw + "px");
  table.resize(tw, hh, top, low() ? 6 : dockSpace());
}
function show() { if (game() && table) { table.sync(game(), S.you); fit(); } render(); }

// ---- news from the table ----
function onMessage(m) {
  if (m.now) S.skew = m.now - Date.now();
  switch (m.t) {
    case "welcome": S.you = m.id; S.conn = "open"; S.sent = null; S.looking = 0; worn = false; break;
    case "noroom": S.gone = true; net.stop(); return render();
    case "kicked": S.barred = true; return say("The host removed you.");
    case "error": S.sent = null; S.tune = null; S.looking = 0; return say(m.message);
    case "seals": return void note4check(m.hand, m);
    case "react": {
      clearTimeout(S.says.get(m.id)?.timer);
      S.says.set(m.id, { text: WORDS[m.k], timer: setTimeout(() => { S.says.delete(m.id); render(); }, 2400) });
      sound.play("pop");
      return render();
    }
    case "state": {
      const g = m.room.game;
      if (g?.game !== "teenpatti") return location.replace((!g ? "/r/" : g.board ? "/p/" : g.dealer ? "/b/" : "/r/") + roomId);
      S.room = m.room; S.you = m.room.youId ?? S.you; S.tune = null;
      const p = me(), key = moment();
      if (S.sent && S.sent.key !== key) S.sent = null;
      if (S.looking && (S.looking !== g.hand || p?.seen)) S.looking = 0;
      if (p && !worn) { worn = true; if (S.photo && !seat(S.you)?.photo) send({ t: "photo", data: S.photo }); }
      if (g.hand && g.proof) lay(g);
      if (g.hand && g.proof) note4check(g.hand, g.proof).then(() => { if (g.phase === "pay") runCheck(g.hand); });
      const mine = can() && `${g.hand}.${g.turn.id}.${g.pot}.${g.side?.step}`;
      if (mine && !S.sent && heard !== mine) {
        heard = mine; sound.play("turn");
        live.textContent = can().answer ? `${nameOf(can().answer)} asks you for a side show.` : `Your turn. ${p.seen ? "You have looked." : "You are playing blind."} ${can().bet ? `A bet costs ${money(can().bet)}.` : `The show costs ${money(can().show)}.`}`;
        try { if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(40); } catch { /* not allowed */ }
      }
      show();
    }
  }
}

const typing = (el) => el?.matches?.("input");
addEventListener("keydown", (e) => {
  if (e.key === "Escape") { if (S.menu || S.panel) shut(); return; }
  if ((S.menu || S.panel) && e.key === "Tab") {
    const all = [...document.querySelectorAll(".menu button:not(:disabled)")], a = document.activeElement, end = e.shiftKey ? all[0] : all.at(-1);
    if (!all.includes(a) || a === end) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0])?.focus(); }
    return;
  }
  if (e.repeat || typing(e.target) || e.metaKey || e.ctrlKey || e.altKey || !me() || S.menu || S.panel) return;
  const ids = { p: ["do-pack"], b: ["do-bet"], d: ["do-double"], l: ["do-look"], s: ["do-show", "do-side"], y: ["do-accept"], n: ["do-decline"] }[e.key.toLowerCase()];
  const el = ids?.map($).find((x) => x && !x.disabled);
  if (el) { e.preventDefault(); el.click(); }
});
for (const t of ["pointerdown", "keydown"]) addEventListener(t, sound.unlock, { passive: true });
// A phone keyboard is not a new screen: the table stays where it is while somebody types.
addEventListener("resize", () => { if (typing(document.activeElement) && innerWidth < 700) return; fit(); render(); });
addEventListener("focusout", (e) => { if (typing(e.target)) setTimeout(() => { fit(); render(); }, 250); });

// ---- which table ----
const hooks = { onChange: () => render(), sound: sound.felt };
let flat = null, scene = null, making = null;
function useTable(t) {
  table = t; window.__scene = t;
  canvas.hidden = t !== scene; flatRoot.hidden = t !== flat;
  if (roomId) { fit(); show(); } else { homeTable(); fit(); render(); }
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
/** The front page: one hand on the table. You have looked, the others play blind. */
function homeTable() {
  const p = (id, spot, seen, cards = [null, null, null]) => ({ id, name: "", spot, chips: 1000, total: 100, state: "in", seen, shown: false, sittingOut: false, bought: 1000, cards, hand: null, last: null });
  table.sync({ game: "teenpatti", hand: 1, phase: "play", actionSeq: 1, settings: BASE, pot: 780, pots: [], stake: 40, dealer: "a", joker: null, turn: null, lastAct: null, players: [p("you", 0, true, ["AS", "AH", "AD"]), p("a", 1, false), p("b", 2, true)], can: null, results: null, returned: [] }, "you");
}

render();
if (roomId) net = connect(roomId, { message: onMessage, lost: () => { S.conn = "lost"; if (S.room) say("Connection lost. Reconnecting."); else render(); } });
pickTable();
