import { h, patch } from "../vdom.js";
import { connect } from "../net.js";
import { load, save } from "../store.js";
import * as sound from "../sound.js";
import { shrink } from "../photo.js";
import { createFlat, face } from "./flat.js";
import { layout } from "./layout.js";
import { checkRoll } from "./fair.js";
import { TIMES, bidText, least, matches, suggest } from "./rules.js";

const $ = (id) => document.getElementById(id);
const canvas = $("table"), flatRoot = $("flat"), app = $("app"), live = $("live");
const roomId = /^\/d\/([^/]+)/.exec(location.pathname)?.[1] ?? null;
const WORDS = ["Liar", "Trust me", "No way", "Too easy", "Hurry up", "Ouch"];
const S = {
  room: null, you: null, conn: "", gone: null, barred: false, skew: 0, note: "", confirm: null, copied: false, creating: false,
  menu: false, panel: null, from: false, says: new Map(), name: load("name") || "", photo: load("photo") || "",
  pick: null, // {key, count, face, touched}: the bid on the button, tied to one decision
  sent: null, // {key, move}: a move the table has not answered yet
  plain: load("dice.flat") === "1", check: null, tune: null,
};
let net = null, table = null, L = null, noteTimer = 0, worn = false, heard = "";

const game = () => S.room?.game;
const player = (id) => game()?.players.find((p) => p.id === id);
const me = () => (S.you ? player(S.you) : null);
const seat = (id) => S.room.seats.find((s) => s.id === id);
const nameOf = (id) => player(id)?.name ?? seat(id)?.name ?? "Somebody";
const now = () => Date.now() + S.skew;
const host = () => !!me() && S.room.hostId === S.you;
const can = () => (S.barred ? null : game()?.can ?? null);
const last = (g = game()) => g.bids.at(-1) ?? null;
const key = (g = game()) => (g ? `${g.game}.${g.round}.${g.seq}` : "");
const rules = () => ({ ...S.room.settings, ...S.tune });
const plural = (n) => `${n} ${n === 1 ? "die" : "dice"}`;
const low = () => innerHeight < 480 && innerWidth > innerHeight;

function say(text) { S.note = text; clearTimeout(noteTimer); noteTimer = setTimeout(() => { S.note = ""; render(); }, 3600); render(); }
function send(m) { if (net?.send(m)) return true; say("Reconnecting. Try again in a moment."); return false; }

/** How far a reveal has come: "call", "lift", "count" or "told", and how many dice are counted. */
function progress(g = game()) {
  const r = g.reveal;
  if (!r) return null;
  const t = g.phase === "over" ? Infinity : now(), counted = r.steps.filter((s) => s.at <= t).length;
  return { stage: t >= r.verdictAt ? "told" : t < g.phaseAt + TIMES.call ? "call" : t < g.phaseAt + TIMES.call + TIMES.lift ? "lift" : "count", counted };
}
/** Dice on a plate. The one that was lost goes when the result is told. */
function left(p) { const g = game(), c = g.reveal; return g.phase === "reveal" && now() >= c.verdictAt + 1500 ? p.dice + (c.loser === p.id ? -1 : c.gains === p.id ? 1 : 0) : p.dice; }

// ---- your move ----
function act(move) {
  const c = can(), k = key(), p = S.pick;
  if (!c?.[move] || S.sent?.key === k || (move === "bid" && p?.key !== k)) return;
  if (!send({ t: "act", move, seq: game().seq, ...(move === "bid" ? { count: p.count, face: p.face } : {}) })) return;
  S.sent = { key: k, move };
  // The same tap can safely be sent again: the table drops anything meant for an earlier moment.
  setTimeout(() => { if (S.sent?.key === k) { S.sent = null; render(); } }, 3500);
  render();
}
function newPick() { const g = game(), b = can()?.bid ? suggest(me().hand, last(), g.total, g.settings.ones) : null; S.pick = b && { key: key(), ...b, touched: false }; }
function setPick(count, side) {
  const g = game();
  if (!S.pick || S.sent) return;
  // Only bids that can be made are ever on the button.
  Object.assign(S.pick, { face: side, count: Math.max(least(last(), side), Math.min(g.total, count)) });
  live.textContent = `Your bid: ${bidText(S.pick)}. Not sent yet.`;
  render();
}
const more = (by) => { if (S.pick) { S.pick.touched = true; setPick(S.pick.count + by, S.pick.face); } };
const pickFace = (side) => { const n = least(last(), side); if (n <= game().total) setPick(S.pick.touched ? Math.max(n, S.pick.count) : n, side); };

// ---- other things to do ----
function open(panel) { S.from = S.menu; S.menu = false; S.confirm = null; S.panel = panel; render(); focusPanel(); }
function shut() { const had = S.menu || S.panel; S.menu = false; S.panel = null; S.confirm = null; render(); if (had) $("menu")?.focus({ preventScroll: true }); }
const focusPanel = () => document.querySelector(".menu .shut")?.focus({ preventScroll: true });
function tune(k, v) { if (rules()[k] === v || !send({ t: "settings", patch: { [k]: v } })) return; S.tune = { ...S.tune, [k]: v }; render(); }
async function create() {
  if (S.creating) return;
  S.creating = true; render();
  try {
    const r = await fetch("/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ game: "dice" }) }), d = await r.json();
    if (!r.ok) throw new Error(d.error);
    location.href = "/d/" + d.id;
  } catch (e) { S.creating = false; say(e.message || "That did not work. Try again."); }
}
const link = () => location.origin + location.pathname;
async function copy() {
  try { await navigator.clipboard.writeText(link()); S.copied = true; render(); setTimeout(() => { S.copied = false; render(); }, 1800); }
  catch { say(location.host + location.pathname); }
}
async function invite() { if (!navigator.share) return copy(); try { await navigator.share({ title: "Liar's Dice", text: "Come play Liar's Dice. Tap to take a seat.", url: link() }); } catch { /* closed */ } }
function pickPhoto() {
  const input = Object.assign(document.createElement("input"), { type: "file", accept: "image/*", hidden: true });
  document.body.append(input);
  input.addEventListener("cancel", () => input.remove());
  input.addEventListener("change", async () => {
    const file = input.files[0]; input.remove();
    if (!file) return;
    try { S.photo = await shrink(file); } catch { return say("That picture did not open. Try another one."); }
    save("photo", S.photo); send({ t: "photo", data: S.photo });
  });
  input.click();
}

// ---- the roll, checked here ----
// The page keeps the seal it was given before it saw a die, and its own dice. When the cups are up it works the seal out again.
const BOOK = "dice.seal." + roomId;
let book = null; // {label, seal, early, hand}
try { book = JSON.parse(load(BOOK) || "null"); } catch { /* start again */ }
function keepSeal(label, seal, early) { if (!label || book?.label === label) return; book = { label, seal, early, hand: null }; save(BOOK, JSON.stringify(book)); }
async function check() {
  const g = game(), p = g?.proof, mine = me()?.hand;
  if (!p) return;
  keepSeal(p.label, p.seal, !p.salt);
  if (book.label === p.label && !p.salt && mine && !book.hand) { book.hand = mine; save(BOOK, JSON.stringify(book)); }
  if (!p.salt || S.check?.label === p.label) return;
  const { seal, early, hand } = book;
  S.check = { label: p.label, busy: true };
  const out = await checkRoll(p, seal, hand && { id: S.you, dice: hand });
  S.check = { label: p.label, seal, early, mine: !!hand, ...out };
  if (!out.ok) say("This round did not pass the dice check. Open Menu, then Check the dice."); else render();
}

// ---- drawing ----
const btn = (label, onclick, cls = "", props = {}) => h("button", { type: "button", class: "btn " + cls, onclick, ...props }, label);
const sure = (k, label, run, cls, again = "Sure?") => btn(S.confirm === k ? again : label, () => { if (S.confirm === k) { S.confirm = null; run(); } else S.confirm = k; render(); }, cls + (S.confirm === k ? " sure" : ""), { key: k });
const picks = (list, cur, choose, text, label) => h("div", { class: "picks", role: "group", "aria-label": label }, list.map((v) => h("button", { key: String(v), type: "button", class: "choice" + (v === cur ? " on" : ""), "aria-pressed": String(v === cur), onclick: () => choose(v) }, text(v))));
const bidOf = (b) => [String(b.count), h("i", { key: "x" }, "\u00D7"), face(b.face, "", { key: "f" })];
function clock() {
  const g = game(), d = g.turn?.deadline;
  if (!d) return null;
  const rest = Math.max(0, d - now()), all = g.settings.turnTime * 1000;
  return h("i", { key: "c" + g.seq, class: "clock", init: (el) => el.animate([{ transform: `scaleX(${Math.min(1, rest / all)})` }, { transform: "scaleX(0)" }], { duration: rest, fill: "forwards" }) });
}

/** One plate a player: the name, and a small square for every die. White is to act, red has just lost a die. */
function plate(p) {
  const g = game(), s = seat(p.id), at = L?.seats.get(p.id)?.plate;
  if (!at) return null;
  const run = g.phase !== "lobby", r = g.reveal, told = g.phase === "reveal" && progress().stage === "told", turn = g.phase === "bid" && g.turn.id === p.id;
  const n = left(p), lost = told && r.loser === p.id, won = (g.phase === "over" && g.winner === p.id) || (told && r.gains === p.id), talk = S.says.get(p.id)?.text;
  const word = talk ?? (p.left ? "Left" : !run ? (s?.online === false ? "Away" : s?.bot ? "Bot" : "Ready") : p.state === "wait" ? "Next game" : p.state === "out" || n === 0 ? "Out" : s && !s.online && turn ? "Away" : null);
  const show = word && at.short && !talk && !run ? null : word;
  return h("div", { key: "n" + p.id, class: "tag" + (at.short ? " short" : "") + (lost ? " lost" : turn || won ? " now" : run && (p.state !== "in" || p.left) ? " off" : ""), style: { width: at.w + "px", height: at.h + "px", transform: `translate(${Math.round(at.x - at.w / 2)}px,${Math.round(at.y - at.h / 2)}px)` } },
    s?.photo && !at.short ? h("img", { key: s.photo, class: "photo", src: `/photo/${S.room.id}/${s.photo}`, alt: "" }) : null,
    h("span", { key: "t", class: "text" }, talk && at.short ? null : h("b", { class: "fit" }, p.name ?? nameOf(p.id)), show ? h("span", { key: "w", class: "sub" + (talk && at.short ? "" : "") }, show)
      : run ? h("span", { key: "d", class: "sub", role: "img", "aria-label": plural(n) }, at.short ? String(n) : Array.from({ length: Math.max(g.settings.dice, n) }, (_, i) => h("i", { key: i, class: "pip" + (i < n ? "" : " lost") }))) : null),
    turn ? h("span", { key: "sr", class: "sr" }, "to act") : null, turn ? clock() : null);
}

/** The middle of the table: the bid, or the count, as large as there is room for. */
function middle() {
  const g = game(), m = L?.mid;
  if (!m) return null;
  let kids = [], r = g.reveal, p = progress();
  const b = last(), narrow = m.w < 200, roomy = m.h > 128;
  const fit = (chars) => Math.max(26, Math.min(narrow ? 50 : 120, m.w / chars * 1.62, (m.h - 4) / 2.1));
  let size = fit(narrow ? 4.4 : 6);
  if (g.phase === "lobby") kids = [h("span", { key: "t", class: "title" }, S.room.seats.length < 2 ? "Waiting for players" : "Ready to roll")];
  else if (g.phase === "roll") kids = [h("span", { key: "r" + g.round, class: "title" }, `Round ${g.round}`), h("span", { key: "s", class: "small" }, `${nameOf(g.turn.id) === me()?.name ? "You start" : nameOf(g.turn.id) + " starts"}`)];
  else if (g.phase === "bid") kids = b ? [h("span", { key: "w", class: "who fit" }, b.id === S.you ? "You said" : `${nameOf(b.id)} says`), h("span", { key: "b" + g.bids.length, class: "say new", role: "img", "aria-label": bidText(b) }, bidOf(b)), h("span", { key: "a", class: "all" }, `${plural(g.total)} in all`)]
    : [h("span", { key: "n", class: "title" }, "No bid yet"), h("span", { key: "a", class: "all" }, `${plural(g.total)} in all`)];
  else if (g.phase === "over" && g.winner) { size = fit(7); kids = [h("span", { key: "o", class: "title" }, g.winner === S.you ? "You win the game" : `${g.winnerName} wins the game`)]; }
  else if (p.stage === "call") { size = Math.min(fit(4.2), m.w / (r.kind === "exact" ? 4.3 : 3.4)); kids = [roomy || !narrow ? h("span", { key: "w", class: "who fit" }, r.caller === S.you ? "You say" : `${nameOf(r.caller)} says`) : null, h("span", { key: "l", class: "liar" }, r.kind === "exact" ? "EXACT" : "LIAR"), h("span", { key: "o", class: "of" }, roomy ? h("span", { key: "to" }, "to") : null, bidOf(r.bid))]; }
  else {
    const there = p.counted >= r.bid.count, told = p.stage === "told", bad = told && !there;
    size = Math.min(size, (m.h - 34) / 1.4);
    kids = [h("span", { key: "c" + p.counted, class: "count" + (p.counted ? " new" : "") + (there ? " there" : bad ? " short" : ""), role: "status" }, String(p.counted)), h("span", { key: "o", class: "of" }, h("span", { key: "bid" }, "Bid "), bidOf(r.bid))];
  }
  return h("div", { key: "mid", class: "mid", style: { width: Math.round(m.w) + "px", height: Math.round(m.h) + "px", transform: `translate(${Math.round(m.x - m.w / 2)}px,${Math.round(m.y - m.h / 2)}px)`, "--say": Math.floor(size) + "px" } }, kids);
}

/** What the count came to, in plain words. */
function verdict(r) {
  const n = r.count, it = r.bid, there = n === 1 ? "There is 1" : n === 0 ? "There are none" : `There are ${n}`, who = (id, one, two) => (id === S.you ? `You ${one}` : `${nameOf(id)} ${two}`);
  const why = r.kind === "exact" ? (r.right ? "Exactly right." : "Not exact.") : r.right ? "It was a lie." : "The bid was good.";
  return [`${there}. ${why}`, r.loser ? `${who(r.loser, "lose", "loses")} a die.` : `${who(r.gains, "win", "wins")} a die back.`, it];
}

function dock() {
  const g = game(), p = me(), wrap = (cls, ...kids) => h("section", { key: "dock", class: "dock " + cls, inert: !!(S.menu || S.panel), "aria-label": "Your move" }, h("div", { class: "inner" }, kids));
  const head = (text, side, tick) => h("div", { key: "head", class: "head" }, h("strong", { class: "fit" }, text), side ? h("span", null, side) : null, tick ? clock() : null);
  const story = (...kids) => h("div", { key: "story", class: "story" }, kids);
  const line = (text, cls = "") => h("p", { key: text, class: cls }, text);
  const moves = (...kids) => h("div", { key: "moves", class: "moves" }, kids);
  const go = (label, run, cls, name) => btn(label, run, "big " + cls, { key: name, id: "do-" + name, "data-do": name + "." + key() });
  const rest = (text) => h("div", { key: "moves", class: "wait" }, text);
  if (!p) {
    if (S.barred || S.room.seats.length >= 8) { const why = S.barred ? "The host removed you. You can watch." : "The table is full. You are watching."; return wrap("", head(g.phase === "bid" ? `${nameOf(g.turn.id)}'s turn` : "Watching"), story(line(why)), rest("Watching")); }
    const names = S.room.seats.map((s) => s.name), sit = (e) => {
      e.preventDefault();
      const name = e.target.elements.name.value.trim();
      if (!name) { e.target.elements.name.focus(); return say("Type a name first."); }
      S.name = name; save("name", name); send({ t: "sit", name });
    };
    return wrap("sitting", h("form", { key: "sit", class: "sit", onsubmit: sit },
      h("label", { for: "name" }, !names.length ? "Take the first seat" : names.length > 2 ? `${names.length} players at the table` : `${names.join(" and ")} ${names.length > 1 ? "are" : "is"} at the table`),
      h("input", { id: "name", name: "name", maxlength: 16, autocomplete: "nickname", placeholder: "Your name", spellcheck: "false", enterkeyhint: "go", init: (el) => { el.value = S.name; } }),
      h("button", { type: "submit", class: "btn solid go" }, "Sit down"), btn("How to play", () => open("howto"), "text help")));
  }
  const bot = host() && S.room.seats.length < 8 ? go("Add a bot", () => send({ t: "addBot" }), "line", "bot") : null, set = `${g.settings.dice} dice each${g.settings.ones ? ", ones are wild" : ""}${g.settings.exact ? ", exact is on" : ""}.`;
  if (g.phase === "lobby") {
    const n = S.room.seats.length, start = host() ? go("Start", () => send({ t: "start" }), "solid", "start") : null;
    if (n < 2) return wrap("", head("Invite somebody"), story(line("You need at least 2 players. Send the link, or add a bot to try it out."), line(set, "dim")), moves(go(navigator.share ? "Invite" : S.copied ? "Link copied" : "Copy link", invite, "solid", "invite"), bot));
    return wrap("", head(`${n} players`), story(line(host() ? "Start when everybody is here." : `${nameOf(S.room.hostId)} starts the game.`), line(set, "dim"), btn("How to play", () => open("howto"), "text", { key: "how" })), host() ? moves(start, bot) : rest("Waiting for the start"));
  }
  if (g.phase === "over") return wrap("", head(g.winner === S.you ? "You win" : `${g.winnerName} wins`), story(line(g.winner === S.you ? "You are the last one with dice." : `${g.winnerName} is the last one with dice.`), S.room.seats.length < 2 ? line("You need somebody to play with.", "dim") : null),
    host() ? moves(S.room.seats.length > 1 ? go("Play again", () => send({ t: "start" }), "solid", "start") : null, bot) : rest(`Waiting for ${nameOf(S.room.hostId)}`));
  if (g.phase === "reveal") {
    const r = g.reveal, at = progress(), who = r.caller === S.you ? "You say" : `${nameOf(r.caller)} says`, text = at.stage === "told" ? verdict(r) : null;
    return wrap("", head(`${who} ${r.kind === "exact" ? "exact" : "liar"}`), text ? story(line(text[0], "lead"), line(text[1], "lead")) : story(line(`${r.bidder === S.you ? "You" : nameOf(r.bidder)} said ${bidText(r.bid)}.`, "lead"), line(g.settings.ones && r.bid.face !== 1 ? `Every ${r.bid.face} counts, and every 1.` : `Every ${r.bid.face} counts.`, "dim")), rest(text ? `Next round soon` : at.stage === "count" ? "Counting" : "Cups up"));
  }
  const c = can();
  if (c && S.sent?.key !== key()) {
    if (c.bid && S.pick?.key !== key()) newPick();
    const k = S.pick, held = k ? p.hand.filter((d) => matches(d, k.face, g.settings.ones)).length : 0, b = last();
    const row = moves(c.liar ? go("Liar", () => act("liar"), "hot", "liar") : null, c.exact ? go("Exact", () => act("exact"), "line", "exact") : null,
      k ? btn(["Bid ", ...bidOf(k)], () => act("bid"), "big solid", { key: "bid", id: "do-bid", "data-do": "bid." + key(), "aria-label": `Bid ${bidText(k)}` }) : null);
    row.props.class = "moves" + (c.liar && k ? " uneven" + (c.exact ? " three" : "") : "");
    if (!k) return wrap("now", head("Your turn", null, true), story(line("There is no higher bid left. You have to call.")), row);
    return wrap("now", head(b ? "Your turn" : "You start", `You hold ${held || "none"} of these`, true),
      h("div", { key: "step", class: "step", role: "group", "aria-label": "How many" }, btn("\u2212", () => more(-1), "", { key: "less", id: "less", "aria-label": "One less", disabled: k.count <= least(b, k.face) }), h("div", { key: "pick", class: "pick" }, bidOf(k)), btn("+", () => more(1), "", { key: "more", id: "more", "aria-label": "One more", disabled: k.count >= g.total })),
      h("div", { key: "faces", class: "faces", role: "group", "aria-label": "Which face" }, [1, 2, 3, 4, 5, 6].map((v) => h("button", { key: v, type: "button", class: "face" + (v === k.face ? " on" : ""), "aria-label": `${v}s`, "aria-pressed": String(v === k.face), disabled: least(b, v) > g.total, onclick: () => pickFace(v) }, face(v)))), row);
  }
  const said = [...g.bids].reverse().map((b, i) => h("span", { key: g.bids.length - i, class: "bid" + (i ? "" : " last") }, b.id === S.you ? "You" : nameOf(b.id), h("span", { class: "sr" }, bidText(b)), bidOf(b)));
  const text = g.phase === "roll" ? "Rolling" : S.sent?.key === key() ? "One moment" : `${nameOf(g.turn.id)}'s turn`;
  if (p.state !== "in") {
    const still = g.players.filter((x) => x.state === "in" && !x.left).length, why = p.state === "out" ? `You are out. ${still} still in.` : "You play from the next game.";
    return wrap("", head(text), story(line(why), said.slice(0, 4)), host() && g.onlyBots ? moves(go("New game", () => send({ t: "start" }), "solid", "start"), bot) : rest(g.onlyBots ? "The bots finish this one" : "Watching"));
  }
  return wrap("", head(text), story(g.phase === "roll" ? line(g.round > 1 ? changeText() : "Look at your dice. Nobody else can see them.") : said.length ? said : line("No bid yet.")), rest(g.phase === "roll" ? "Dice down" : "Wait for your turn"));
}
/** What the last round did, while the next one is rolled. */
function changeText() { const c = game().change, p = c && player(c.id); return !c ? "" : c.by > 0 ? `${c.id === S.you ? "You won" : nameOf(c.id) + " won"} a die back.` : `${c.id === S.you ? "You lost" : nameOf(c.id) + " lost"} a die${p?.state === "out" ? " and " + (c.id === S.you ? "are" : "is") + " out" : ""}.`; }

const menuHead = (title, back) => h("div", { class: "menuhead" }, h("h2", null, title), btn(back && S.from ? "Back" : "Close", back && S.from ? () => { S.panel = null; S.menu = true; render(); focusPanel(); } : shut, "flat shut"));
const aside = (k, title, back, ...kids) => h("aside", { key: k, class: "menu", role: "dialog", "aria-modal": "true", "aria-label": title }, menuHead(title, back), can() && !S.sent ? btn("Your turn. Back to the table", shut, "solid", { key: "turn" }) : null, kids);
function menu() {
  const g = game(), p = me(), s = p && seat(S.you), busy = ["roll", "bid", "reveal"].includes(g.phase), rows = [...S.room.seats].sort((a, b) => b.stats.wins - a.stats.wins);
  return aside("menu", "Table", false,
    p ? h("div", { class: "grid words", role: "group", "aria-label": "Say something" }, WORDS.map((w, k) => btn(w, () => { send({ t: "react", k }); shut(); }, "line", { key: k }))) : null,
    h("ol", null, rows.map((x) => h("li", { key: x.id }, h("b", null, x.name), h("span", null, `${x.stats.wins} ${x.stats.wins === 1 ? "win" : "wins"}`), host() && x.id !== S.you ? sure("k" + x.id, "Remove", () => send({ t: "kick", id: x.id }), "text") : null))),
    h("div", { class: "grid" },
      btn(S.copied ? "Link copied" : "Copy link", copy, "line"), host() && S.room.seats.length < 8 ? btn("Add a bot", () => send({ t: "addBot" }), "line") : null,
      btn(host() ? "Table settings" : "Table rules", () => open("setup"), "line"), btn("How to play", () => open("howto"), "line"), btn(S.check?.ok ? `Dice check: round ${S.check.label.split(".")[1]} passed` : "Check the dice", () => open("fair"), "line"),
      p ? btn(s?.photo ? "Change your photo" : "Add your photo", pickPhoto, "line") : null, s?.photo ? btn("Take your photo off", () => { S.photo = ""; save("photo", ""); send({ t: "photo", data: null }); }, "line") : null,
      host() && busy ? sure("end", "End this game", () => { send({ t: "endGame" }); shut(); }, "line") : null,
      p ? sure("stand", "Leave seat", () => { send({ t: "stand" }); shut(); }, "line", busy && p.state === "in" ? "Give up and leave?" : "Sure?") : null),
    h("div", { class: "opt" }, h("span", null, "Table"), picks([false, true], S.plain, (v) => { S.plain = v; save("dice.flat", v ? "1" : "0"); pickTable(); }, (v) => (v ? "Simple" : "3D"), "Table")),
    h("div", { class: "opt" }, h("span", null, "Sound"), picks([true, false], !sound.muted, (v) => { sound.setMuted(!v); render(); }, (v) => (v ? "On" : "Off"), "Sound")));
}
function setup() {
  const r = rules(), on = host(), busy = ["roll", "bid", "reveal"].includes(game().phase), yes = (v) => (v ? "On" : "Off"), time = (v) => (v ? `${v}s` : "None");
  const row = (k, label, list, text, hint) => h("div", { class: "opt", key: k }, h("span", null, label, hint ? h("small", null, hint) : null), on ? picks(list, r[k], (v) => tune(k, v), text, label) : h("b", { class: "val" }, text(r[k])));
  return aside("setup", on ? "Table settings" : "Table rules", true,
    row("dice", "Dice each", [3, 4, 5], String, "Fewer dice, shorter games"),
    row("ones", "Ones are wild", [true, false], yes, "A 1 counts as any face"),
    row("exact", "Exact", [true, false], yes, "Right wins a die back, wrong loses one"),
    row("turnTime", "Turn time", [15, 30, 60, 0], time),
    h("p", { class: "small" }, `${on ? (busy ? "Changes start with the next game." : "") : "Only the host can change these."} When the time runs out, a move is made for you.`.trim()));
}
function howto() {
  const o = S.room ? (game().settings ?? rules()) : { ones: true, exact: false, dice: 5 }, show = (list, v) => list.map((d, i) => face(d, matches(d, v, o.ones) ? "" : "no", { key: i }));
  return aside("howto", "How to play", true, h("div", { class: "rules" },
    h("p", { class: "lead" }, "Be the last one with dice."),
    h("section", null, h("h3", null, "1. Look"), h("p", null, `Everybody rolls ${o.dice} dice under a cup. You see only your own.`)),
    h("section", null, h("h3", null, "2. Bid"), h("p", null, "Say how many dice of one face you think lie under all the cups together. Each bid must be higher: more dice of any face, or as many dice of a higher face."), h("div", { class: "example" }, bidOf({ count: 3, face: 4 }), h("span", null, "then"), bidOf({ count: 3, face: 5 }), h("span", null, "or"), bidOf({ count: 4, face: 2 }))),
    h("section", null, h("h3", null, "3. Or say liar"), h("p", null, "If you do not believe the last bid, call it. All cups go up and the dice are counted. As many as the bid, or more: you lose a die. Fewer: the bidder loses one.")),
    h("section", null, h("h3", null, o.ones ? "Ones are wild" : "Ones are ordinary here"), h("p", null, o.ones ? "A 1 counts as any face. You can also bid ones: they are the lowest face, and then only real ones count." : "A 1 counts only as a 1. It is the lowest face."), h("div", { class: "example" }, show([5, 1, 3, 5, 2], 5), h("span", null, `${o.ones ? "Three" : "Two"} 5s`))),
    o.exact ? h("section", null, h("h3", null, "Exact"), h("p", null, "Say this if you think the bid is exactly right, not one more or less. Right: you win a die back, up to the number everybody began with. Wrong: you lose one.")) : null,
    h("p", null, "Whoever lost the die starts the next round. If somebody leaves, their dice stay until the round is over.")));
}
function fair() {
  const f = S.check, seal = book?.seal, text = !f || f.busy ? "The first check runs when the cups go up." : !f.ok ? `Round ${f.label.split(".")[1]} did not pass. ${f.reason}`
    : f.early ? `Round ${f.label.split(".")[1]}: all ${f.dice} dice match the seal from before the first bid${f.mine ? ", and yours are the ones you saw" : ""}.` : `Round ${f.label.split(".")[1]}: all ${f.dice} dice match their seal. You came after the cups were up, so this page did not have the seal beforehand.`;
  return aside("fair", "Check the dice", true,
    h("p", { class: "lead" }, "Every roll is sealed with a code before anybody sees a die. When the cups go up, this page works the code out again from the dice on the table. If one die had been changed, it would not fit."),
    h("p", { class: "verdict" + (f && !f.busy && !f.ok ? " bad" : "") }, text),
    seal ? h("section", null, h("p", { class: "small" }, `The code of round ${book.label.split(".")[1]}. It is the same on every screen, so you can compare it with a friend.`), h("code", { class: "seal" }, seal.match(/.{1,8}/g).join(" "))) : null,
    h("p", { class: "small" }, "Each die is rolled on its own by the server's random source, with a new secret every round."), h("p", null, h("a", { href: "/fair", target: "_blank", rel: "noopener" }, "How the site keeps it fair")));
}

const note = () => (S.note ? h("p", { key: "note", class: "note", role: "alert" }, S.note) : null);
const PANELS = { setup, howto, fair };
function view() {
  if (!roomId) return [h("main", { key: "home", class: "home", inert: !!S.panel }, h("h1", null, "LIAR'S", h("br"), "DICE"), h("div", { class: "homedock" }, h("p", null, "Everybody rolls in secret. Somebody is lying."), btn(S.creating ? "Creating" : "Create a table", create, "solid big", { disabled: S.creating }), h("small", null, "2 to 8 players. No sign-up."), btn("How to play", () => open("howto"), "text"), h("a", { href: "/", class: "others" }, "All games"))), S.panel ? PANELS[S.panel]() : null, note()];
  if (S.gone) return [h("main", { key: "gone", class: "gone" }, h("h1", null, "This table is gone"), h("p", null, "Tables close after a day without players."), btn("Create a table", create, "solid big")), note()];
  if (!S.room) return [h("main", { key: "wait", class: "gone" }, h("p", null, S.conn === "lost" ? "Cannot reach the table. Trying again." : "Opening the table"))];
  const g = game(), modal = !!(S.menu || S.panel);
  return [
    h("header", { key: "bar", class: "bar", inert: modal }, h("span", { class: "mark" }, h("img", { src: "/site/logo.svg", alt: "", width: 26, height: 26 }), "Liar's Dice"), h("p", { class: "info fit" }, g.phase === "lobby" || g.phase === "over" ? "" : `Round ${g.round}${g.settings.ones ? " · 1s are wild" : ""}`),
      h("div", { class: "tools" }, btn(navigator.share ? "Invite" : S.copied ? "Copied" : "Copy link", invite, "flat"), btn("Menu", () => { S.panel = null; S.menu = true; render(); focusPanel(); }, "flat", { id: "menu", "aria-haspopup": "dialog" }))),
    h("div", { key: "labels", class: "labels" + (L?.plate.w > 130 ? " wide" : ""), inert: modal }, g.players.filter((p) => p.id !== S.you).map(plate), middle()),
    dock(), S.menu ? menu() : S.panel ? PANELS[S.panel]() : null, note(),
  ];
}

// ---- one tap, one decision ----
// Every button that acts carries data-do: the one thing it does at this one moment. A tap counts only if the finger went
// down on that same thing, and only once it has been on the screen long enough to be read.
const born = new WeakMap(), READ = 280;
let press = null;
const tooNew = (el) => performance.now() - (born.get(el)?.at ?? 0) < READ;
function mark() { const t = performance.now(); for (const el of document.querySelectorAll("[data-do]")) { const b = born.get(el), d = el.dataset.do; if (!b || b.d !== d || b.off !== el.disabled) born.set(el, { d, at: t, off: el.disabled }); } }
addEventListener("pointerdown", (e) => { const el = e.target.closest?.("[data-do]"); press = el && !tooNew(el) ? el.dataset.do : null; }, true);
addEventListener("click", (e) => {
  const el = e.target.closest?.("[data-do]");
  if (!el) return;
  const good = e.detail > 0 || e.pointerType ? press === el.dataset.do : !tooNew(el);
  press = null;
  if (!good) { e.stopPropagation(); e.preventDefault(); }
}, true);

function render() {
  document.title = can() && !S.sent ? "Your turn. Liar's Dice" : "Liar's Dice";
  const back = document.activeElement?.id;
  patch(app, view().filter(Boolean));
  squeeze(); mark();
  if (back && document.activeElement === document.body) $(back)?.focus({ preventScroll: true });
}
/** Long names get narrower letters, then smaller ones, never dots. */
const line = document.createRange(), SQUEEZE = [["100%", ""], ["85%", ""], ["72%", ""], ["62%", ""], ["62%", "14px"], ["62%", "13px"], ["62%", "12px"]];
function squeeze() {
  for (const el of document.querySelectorAll(".fit")) {
    const k = [el.clientWidth, el.textContent, el.parentElement.className, innerWidth].join("|");
    if (el._fit === k) continue;
    el._fit = k; line.selectNodeContents(el);
    for (const [w, size] of SQUEEZE) { el.style.setProperty("font-stretch", w); if (size && parseFloat(size) < 17) el.style.setProperty("font-size", size); else el.style.removeProperty("font-size"); if (line.getBoundingClientRect().width <= el.clientWidth + 0.4) break; }
  }
}
document.fonts?.ready.then(() => { for (const el of document.querySelectorAll(".fit")) el._fit = null; render(); });

// ---- the room on the screen ----
const sideWidth = () => Math.max(284, Math.min(340, innerWidth * 0.37));
/** The part of the screen that belongs to the table. The bar at the bottom always keeps the same room, so the table never jumps. */
function zone() {
  if (low()) { app.style.setProperty("--side", sideWidth() + "px"); return { l: 0, t: 48, r: innerWidth - sideWidth(), b: innerHeight }; }
  const wide = innerWidth >= 700, small = innerHeight <= 640;
  return { l: 0, t: small ? 44 : 48, r: innerWidth, b: innerHeight - (wide && !small ? 40 + 56 + 56 + 32 : small ? 32 + 46 + 44 + 48 + 22 + (wide ? 0 : 0) : 40 + 56 + 50 + 60 + 36 + safe) };
}
const safe = (() => { const el = document.createElement("i"); el.style.setProperty("position", "fixed"); el.style.setProperty("height", "env(safe-area-inset-bottom)"); document.body.append(el); const n = el.offsetHeight; el.remove(); return n; })();
/** On the front page: between the title and the buttons. */
function homeZone() { if (low()) return { l: 0, t: 8, r: innerWidth * 0.52, b: innerHeight - 4 }; const t = document.querySelector(".home h1")?.getBoundingClientRect().bottom ?? 200, b = document.querySelector(".homedock")?.getBoundingClientRect().top ?? innerHeight - 260; return { l: 0, t: t - 4, r: innerWidth, b: Math.max(t + 110, b - 18) }; }
let placed = "";
function fit() {
  if (!table) return;
  const g = roomId ? game() : HOME;
  if (!g) return;
  const z = roomId ? zone() : homeZone();
  L = layout(g.players, roomId ? S.you : "you", z);
  const k = JSON.stringify([innerWidth, innerHeight, z, g.players.map((p) => p.id), S.you, table.flat]);
  if (k !== placed) { placed = k; table.place(innerWidth, innerHeight, L); }
}
function show() { if (game() && table) { table.sync(game(), S.you); fit(); } render(); }

// ---- sounds, and drawing again at each moment of a roll or a reveal ----
let cues = [], cued = "";
function plan() {
  const g = game(), k = `${g.game}.${g.round}.${g.phase}`;
  if (cued === k) return;
  cued = k; cues.forEach(clearTimeout); cues = [];
  const at = (t, name, how) => { const wait = t - now(); if (wait > -60) cues.push(setTimeout(() => { if (name && !document.hidden) sound.play(name, how); render(); }, Math.max(0, wait))); };
  const t = g.phaseAt, r = g.reveal;
  if (g.phase === "roll") { at(t + 760, "diceShake", 0.95); at(t + TIMES.slam, "cupSlam"); if (me()?.state === "in") at(t + 2470, "diceRoll"); }
  if (g.phase === "reveal") {
    at(t, "cupSlam"); at(t + TIMES.call, "cupLift"); at(t + TIMES.call + TIMES.lift);
    r.steps.forEach((s, i) => at(s.at, "dieCount", Math.max(0, 12 - Math.max(0, r.bid.count - 1 - i))));
    at(r.verdictAt, r.loser === S.you ? "lose" : r.caller === S.you || r.bidder === S.you ? "win" : "pop"); at(r.verdictAt + 1520);
    cues.push(setTimeout(() => { live.textContent = verdict(r).slice(0, 2).join(" "); }, Math.max(0, r.verdictAt - now())));
  }
  if (g.phase === "over") at(Math.max(t, now()), g.winner === S.you ? "jackpot" : "over");
}

// ---- news from the table ----
async function elsewhere() { try { const d = await (await fetch("/api/rooms/" + roomId)).json(), to = { bluff: "/r/", blackjack: "/b/", poker: "/p/" }[d.game]; if (to) location.replace(to + roomId); } catch { /* stay */ } }
function onMessage(m) {
  if (m.now) S.skew = S.skew && Math.abs(m.now - Date.now() - S.skew) < 400 ? S.skew : m.now - Date.now(); // small wobble of the network must not shake the table
  switch (m.t) {
    case "welcome": S.you = m.id; S.conn = "open"; S.sent = null; worn = false; break;
    case "noroom": S.gone = true; net.stop(); return render();
    case "kicked": S.barred = true; return say("The host removed you.");
    case "error": S.sent = null; S.tune = null; return say(m.message);
    case "seal": return keepSeal(m.label, m.seal, true);
    case "react": {
      clearTimeout(S.says.get(m.id)?.timer);
      S.says.set(m.id, { text: WORDS[m.k], timer: setTimeout(() => { S.says.delete(m.id); render(); }, 2400) });
      sound.play("pop");
      return render();
    }
    case "state": {
      if (!Array.isArray(m.room.game?.bids)) return elsewhere();
      const old = game();
      S.room = m.room; S.you = m.room.youId ?? S.you; S.tune = null;
      const g = game(), k = key(), b = last();
      if (S.sent && S.sent.key !== k) S.sent = null;
      if (S.pick && S.pick.key !== k) S.pick = null;
      if (me() && !worn) { worn = true; if (S.photo && !seat(S.you)?.photo) send({ t: "photo", data: S.photo }); }
      check(); show(); plan();
      if (old && b && old.game === g.game && old.round === g.round && g.bids.length > old.bids.length) { table?.knock(b.id); sound.play("cupKnock"); if (!can()) live.textContent = `${nameOf(b.id)} bids ${bidText(b)}.`; }
      if (can() && !S.sent && heard !== k) {
        heard = k; sound.play("turn"); live.textContent = `Your turn. ${b ? `The bid is ${bidText(b)}.` : "Make the first bid."}`;
        try { if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(40); } catch { /* not allowed */ }
      }
    }
  }
}

const typing = (el) => el?.matches?.("input");
addEventListener("keydown", (e) => {
  if (e.key === "Escape") return shut();
  if ((S.menu || S.panel) && e.key === "Tab") {
    const all = [...document.querySelectorAll(".menu button:not(:disabled)")], a = document.activeElement, end = e.shiftKey ? all[0] : all.at(-1);
    if (!all.includes(a) || a === end) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0])?.focus(); }
    return;
  }
  if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey || !can() || S.sent || S.menu || S.panel) return;
  const k = e.key.toLowerCase(), press4 = (id) => { const el = $(id); if (el && !el.disabled && !e.repeat) { e.preventDefault(); el.click(); } };
  if (k === "l") press4("do-liar");
  else if (k === "e") press4("do-exact");
  else if (k === "enter" && !e.target.closest?.("button")) press4("do-bid");
  else if (S.pick && (k === "arrowup" || k === "arrowdown")) { e.preventDefault(); more(k === "arrowup" ? 1 : -1); }
  else if (S.pick && /^[1-6]$/.test(k)) pickFace(Number(k));
});
for (const t of ["pointerdown", "keydown"]) addEventListener(t, sound.unlock, { passive: true });
// A phone keyboard is not a new screen: the table stays where it is while somebody types.
addEventListener("resize", () => { if (typing(document.activeElement) && innerWidth < 700) return; fit(); render(); });
addEventListener("focusout", (e) => { if (typing(e.target)) setTimeout(() => { fit(); render(); }, 250); });

// ---- which table ----
let flat = null, scene = null, making = null;
function useTable(t) {
  table = t; window.__scene = t; placed = "";
  canvas.hidden = t !== scene; flatRoot.hidden = t !== flat;
  if (roomId) show(); else { table.sync(HOME, "you"); fit(); render(); }
}
async function pickTable() {
  flat ??= createFlat(flatRoot, { now });
  if (S.plain) return useTable(flat);
  if (scene) return useTable(scene);
  const slow = setTimeout(() => { if (!scene) useTable(flat); }, 1500);
  try {
    making ??= import("./scene.js").then((m) => m.createScene(canvas, { now }));
    scene = await making;
    canvas.addEventListener("webglcontextlost", () => { scene = making = null; useTable(flat); }, { once: true });
    if (!S.plain) useTable(scene);
  } catch (e) { console.info("3D is not available:", e.message); scene = null; useTable(flat); }
  clearTimeout(slow);
}
/** The front page: one table, rolled once. */
const HOME = (() => {
  const p = (id, spot, hand) => ({ id, spot, state: "in", dice: 5, place: null, left: false, hand, name: "" });
  return { phase: "roll", game: 1, round: 1, seq: 1, phaseAt: Date.now() + 700, endsAt: null, settings: { ones: true, dice: 5 }, total: 15, players: [p("you", 0, [1, 5, 5, 3, 5]), p("a", 1, null), p("b", 2, null)], turn: { id: "you" }, bids: [], reveal: null, can: null, proof: null };
})();

render();
if (roomId) net = connect(roomId, { message: onMessage, lost: () => { S.conn = "lost"; if (S.room) say("Connection lost. Reconnecting."); else render(); } });
pickTable();
