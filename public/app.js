import { h, patch } from "./vdom.js";
import { S, act, moves, now, wide, roomy, short, tight, playing, online, nameOf } from "./state.js";
import { connect } from "./net.js";
import { save } from "./store.js";
import { claim, cards, place, rankName } from "./words.js";
import * as sound from "./sound.js";
import { btn, card, topbar } from "./parts.js";
import { lobbyView } from "./lobby.js";
import { playView } from "./play.js";
import { panelView } from "./panel.js";

const root = document.getElementById("app");
const live = document.getElementById("live");
let net = null;
let opener = null;

/* Screens */

function homeView() {
  return h("main", { class: "home", key: "home" },
    h("h1", null, "BLUFF"),
    h("div", { class: "sample", "aria-hidden": "true" }, card("KS0"), card("KH0"), card("4C0")),
    h("div", { class: "pitch" },
      h("p", { class: "what" }, "Put cards face down, say what they are, and get rid of your hand before anyone else."),
      btn(S.creating ? "Creating" : "Create a table", act.create, "solid big", { disabled: S.creating }),
      h("p", { class: "note" }, "2 to 10 players. No sign-up.")),
    h("section", { class: "how" },
      h("h2", null, "How it works"),
      h("ol", null,
        h("li", null, "The leader puts cards face down and names a rank, true or not."),
        h("li", null, "Everyone after that adds cards and claims the same rank, or passes."),
        h("li", null, "Call bluff on the last play and its cards are turned over."),
        h("li", null, "If it was a lie, the liar takes the pile. If it was true, the caller does."))));
}

const message = (title, text, extra) => h("main", { class: "message", key: "message" },
  h("span", { class: "mark" }, "BLUFF"), h("h1", null, title), text ? h("p", null, text) : null,
  title ? btn("Create a table", act.create, "solid big", { disabled: S.creating }) : null, extra);

function view() {
  if (!S.roomId) return [homeView(), notice()];
  if (S.gone === "noroom") return [message("This table is gone", "Tables close after a day without players."), notice()];
  if (S.gone === "kicked") return [message("You were removed", "The host took you off this table. You can still watch.", btn("Watch the table", enter, "line big")), notice()];
  if (!S.room) {
    return [h("main", { class: "message", key: "wait" }, h("span", { class: "mark" }, "BLUFF"),
      h("p", null, S.conn === "lost" ? "Cannot reach the table. Trying again." : "Opening the table"))];
  }
  const covered = S.drawer && !wide.matches;
  return [
    h("div", { class: "room", key: "room", inert: covered }, playing() ? playView() : lobbyView()),
    panelView(),
    notice(),
    S.showLink ? linkBox() : null,
  ];
}

function notice() {
  const text = S.room && S.conn === "lost" ? "Connection lost. Reconnecting." : S.notice;
  return text ? h("div", { class: "notice", key: "notice" }, text) : null;
}

const linkBox = () => h("div", { class: "drawer mid", key: "link" },
  h("div", { class: "linkbox", role: "dialog", "aria-label": "Invite link" },
    h("p", null, "Copy this link and send it."),
    h("input", { readonly: true, "aria-label": "Invite link", init: (el) => { el.value = location.href; setTimeout(() => { el.focus(); el.select(); }); }, onclick: (e) => e.target.select() }),
    btn("Done", () => { S.showLink = false; render(); }, "solid")));

let lastShape = "";
export function render() {
  const ends = [...document.querySelectorAll("[data-end]")].map((el) => [el, el.scrollHeight - el.scrollTop - el.clientHeight < 40]);
  patch(root, view().filter(Boolean));
  for (const [el, stick] of ends) if (stick && el.isConnected) el.scrollTop = el.scrollHeight;
  const g = S.room?.game;
  const shape = g ? [innerWidth, innerHeight, S.handWidth, g.phase, g.lastPlay?.id, g.hand?.length, g.players.length, g.turnId].join() : "";
  if (shape !== lastShape) { lastShape = shape; if (measureHand()) patch(root, view().filter(Boolean)); }
  const mine = S.room && moves().mine && !S.room.paused;
  const title = mine ? "Your turn | Bluff" : "Bluff";
  if (document.title !== title) document.title = title;
}

/* How much height the hand may use: what is left once the table has the least it needs.
   Kept at the smallest value seen for this screen and table, so cards never jump about in play. */
let fitKey = "";
function measureHand() {
  const el = document.querySelector(".play .hand");
  const g = S.room?.game;
  if (!el || !g?.hand?.length) return false;
  const key = [innerWidth, innerHeight, g.players.length].join();
  const before = fitKey === key ? S.handMax : 0;
  let free;
  if (short.matches) free = 116;
  else {
    const table = document.querySelector(".table");
    el.style.display = "none";
    table.style.flex = "0 0 auto";
    table.style.height = "min-content";
    free = [...table.parentNode.children].reduce((left, c) => {
      if (c === el) return left;
      const m = getComputedStyle(c);
      return left - c.getBoundingClientRect().height - parseFloat(m.marginTop) - parseFloat(m.marginBottom);
    }, table.parentNode.clientHeight);
    table.style.flex = "";
    table.style.height = "";
    el.style.display = "";
  }
  free = Math.floor(free);
  fitKey = key;
  if (before && free >= before) return false;
  S.handMax = Math.max(90, free);
  return S.handMax !== before;
}

/* Actions used by the views */

let noticeTimer = 0;
function say(text) {
  S.notice = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { S.notice = ""; render(); }, 2600);
  live.textContent = text;
  render();
}

act.send = (m) => {
  const ok = !!net?.send(m);
  if (!ok) say("Not connected yet. Try again in a moment.");
  return ok;
};

act.create = async () => {
  if (S.creating) return;
  S.creating = true;
  render();
  try {
    const res = await fetch("/api/rooms", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    if (!res.ok) throw new Error(String(res.status));
    const { id } = await res.json();
    history.pushState(null, "", "/r/" + id);
    S.barred = false;
    S.creating = false;
    enter();
  } catch {
    S.creating = false;
    say("Could not create a table. Try again.");
  }
};

act.sit = (raw) => {
  const name = raw.trim().slice(0, 16);
  if (!name) { document.getElementById("name")?.focus(); return say("Type a name first."); }
  S.name = name;
  save("name", name);
  if (act.send({ t: "sit", name })) document.activeElement?.blur();
};

act.rename = (raw) => {
  const name = raw.trim().slice(0, 16);
  if (!name) return say("Type a name first.");
  S.name = name;
  save("name", name);
  if (act.send({ t: "rename", name })) say("Name changed");
};

let copyTimer = 0;
act.copy = async () => {
  let ok = false;
  try {
    await navigator.clipboard.writeText(location.href);
    ok = true;
  } catch {
    const box = document.createElement("textarea");
    box.value = location.href;
    box.className = "sr";
    document.body.append(box);
    box.select();
    try { ok = document.execCommand("copy"); } catch { /* shown below */ }
    box.remove();
  }
  if (!ok) { S.showLink = true; return render(); }
  S.copied = true;
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => { S.copied = false; render(); }, 2000);
  live.textContent = "Link copied";
  render();
};

act.toggle = (id) => {
  if (S.selected.has(id)) S.selected.delete(id);
  else if (S.selected.size >= S.room.game.maxPlay) return say(`${S.room.game.maxPlay} cards at most`);
  else S.selected.add(id);
  render();
};

act.pick = (r) => { S.rank = r; render(); };

act.play = () => {
  const g = S.room?.game;
  const m = moves();
  if (!m.play || !S.selected.size) return;
  if (m.needsRank && !S.rank) return;
  const list = g.hand.filter((c) => S.selected.has(c));
  act.send({ t: "act", action: m.needsRank ? { type: "play", cards: list, rank: S.rank } : { type: "play", cards: list } });
};

act.pass = () => { if (moves().pass) act.send({ t: "act", action: { type: "pass" } }); };

// A tap only counts for the play that was on screen when the finger went down.
let armed = null;
act.arm = (id) => { armed = id; };
act.call = () => {
  const p = S.room?.game?.lastPlay;
  if (!moves().call) return;
  const stale = armed !== null && armed !== p.id;
  armed = null;
  if (stale) return say("A new play came in. Look again.");
  act.send({ t: "act", action: { type: "call", playId: p.id } });
};

let confirmTimer = 0;
act.confirm = (key) => {
  S.confirm = key;
  clearTimeout(confirmTimer);
  if (key) confirmTimer = setTimeout(() => { S.confirm = null; render(); }, 4000);
  render();
};

act.mute = () => { sound.unlock(); sound.setMuted(!sound.muted); render(); };
act.toEnd = (el) => queueMicrotask(() => { el.scrollTop = el.scrollHeight; });
act.tab = (id) => { S.tab = id; if (id === "chat") S.unread = 0; render(); };
act.open = (tab) => {
  opener = document.activeElement;
  S.drawer = true;
  act.tab(tab);
  document.querySelector(".shut")?.focus();
};
act.close = () => { S.drawer = false; render(); opener?.focus?.(); };

const handSize = new ResizeObserver(([e]) => {
  const w = Math.floor(e.contentRect.width);
  if (w && w !== S.handWidth) { S.handWidth = w; render(); }
});
act.watchHand = (el) => { handSize.disconnect(); handSize.observe(el); };

/* Messages from the server */

const skew = [];
function setClock(at) {
  if (!Number.isFinite(at)) return;
  skew.push(at - Date.now());
  if (skew.length > 10) skew.shift();
  S.offset = Math.max(...skew); // the least delayed message is the closest
}

function describe(e) {
  const you = (id, a, b) => `${nameOf(id)} ${id === S.youId ? a : b}`;
  switch (e.type) {
    case "play": return `${you(e.playerId, "say", "says")} ${claim(e.count, e.rank)}.`;
    case "pass": return `${you(e.playerId, "pass", "passes")}.`;
    case "aside": return "Everyone passed. The pile is out of play.";
    case "call": return `${you(e.callerId, "call", "calls")}. ${e.bluff ? "Bluff" : "Not a bluff"}. ${you(e.takerId, "take", "takes")} ${cards(e.taken)}.`;
    case "out": return `${you(e.playerId, "finish", "finishes")} ${place(e.place)}.`;
    case "left": return `${you(e.playerId, "leave", "leaves")} the game.`;
    case "over": return "Game over.";
    default: return "";
  }
}

function onEvent(e) {
  if (e.type === "play") sound.play("card");
  else if (e.type === "pass") sound.play("pass");
  else if (e.type === "call") { sound.play("call"); sound.play(e.bluff ? "bluff" : "truth"); }
  else if (e.type === "over") sound.play("over");
  const text = describe(e);
  if (text) live.textContent = text;
}

function onState(room) {
  const before = S.room?.game;
  const wasMine = S.room && moves().mine;
  const wasLead = S.room && moves().needsRank;
  S.room = room;
  S.youId = room.youId ?? S.youId;
  const g = room.game;
  const held = new Set(g?.hand || []);
  for (const id of S.selected) if (!held.has(id)) S.selected.delete(id);
  const m = moves();
  if (!m.needsRank || !wasLead) S.rank = null;
  if (m.mine && !wasMine) {
    sound.play("turn");
    live.textContent = m.lead ? "Your turn to lead." : `Your turn. The rank is ${rankName(g.rank, 2)}.`;
  }
  if (!before && g) S.selected.clear();
}

function onMessage(m) {
  setClock(m.now);
  switch (m.t) {
    case "welcome": S.youId = m.id; break;
    case "state": S.conn = "open"; onState(m.room); break;
    case "event": if (S.room) onEvent(m.event); return;
    case "chat": {
      if (!S.room) return;
      const { t, ...entry } = m;
      const list = S.room.chat;
      if (!list.some((c) => c.at === entry.at && c.id === entry.id && c.text === entry.text)) S.room.chat = [...list, entry].slice(-60);
      const seen = S.tab === "chat" && (wide.matches || S.drawer);
      if (!seen && entry.id !== S.youId) { S.unread++; live.textContent = `${entry.name}: ${entry.text}`; }
      break;
    }
    case "error": return say(m.message);
    case "kicked": S.gone = "kicked"; S.barred = true; net.stop(); break;
    case "noroom": S.gone = "noroom"; net.stop(); break;
    default: return;
  }
  render();
}

function enter() {
  net?.stop();
  const id = location.pathname.match(/^\/r\/([a-z0-9]+)\/?$/i)?.[1];
  Object.assign(S, { roomId: id || null, room: null, youId: null, conn: "connecting", gone: null, drawer: false, unread: 0, rank: null, tab: "chat" });
  S.selected.clear();
  skew.length = 0;
  net = id ? connect(id, { message: onMessage, lost: () => { S.conn = "lost"; render(); } }) : null;
  render();
}

/* Keyboard, clocks, layout */

addEventListener("keydown", (e) => {
  sound.unlock();
  if (e.key === "Escape") {
    if (S.showLink) { S.showLink = false; render(); } else if (S.drawer) act.close();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || !playing()) return;
  if (S.showLink || (S.drawer && !wide.matches)) return;
  const el = e.target;
  if (el.closest?.("input, textarea, select")) return;
  const key = e.key.toLowerCase();
  if (key === "p") act.pass();
  else if (key === "b") { armed = null; act.call(); }
  else if (key === "enter" && (!el.closest?.("button, a") || el.closest(".hand, .ranks"))) { e.preventDefault(); act.play(); }
});
addEventListener("pointerdown", sound.unlock, { passive: true });
addEventListener("popstate", enter);
addEventListener("resize", () => render());
wide.addEventListener("change", () => { S.drawer = false; render(); });
for (const q of [short, tight, roomy]) q.addEventListener("change", render);

setInterval(() => {
  const g = S.room?.game;
  if (g && !S.room.paused && online() && (g.deadline || g.windowEndsAt || g.phase === "reveal")) render();
}, 200);

enter();
