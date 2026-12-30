import { h } from "./vdom.js";
import { S, act, wide, isHost, mySeat, playing } from "./state.js";
import { btn, confirmBtn, copyBtn, themes } from "./parts.js";
import { muted } from "./sound.js";
import * as seal from "./seal.js";

const TABS = [["chat", "Chat"], ["log", "Log"], ["scores", "Scores"], ["game", "Game"]];
const clock = (at) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function chat() {
  const list = S.room.chat;
  return [
    h("div", { class: "scroll", key: "chat", init: act.toEnd, "data-end": "1" },
      list.length
        ? list.map((c, i) => h("p", { key: `${c.at}.${c.id}.${i}`, class: "msg" },
            h("b", null, c.id === S.youId ? "You" : c.name), " ", h("time", null, clock(c.at)), h("span", null, c.text)))
        : h("p", { class: "note" }, "No messages yet.")),
    mySeat()
      ? h("form", { class: "field talk", key: "talk", onsubmit: (e) => {
          e.preventDefault();
          const box = e.target.elements.text;
          const text = box.value.trim();
          if (text && act.send({ t: "chat", text })) box.value = "";
        } },
        h("input", { name: "text", maxlength: 200, placeholder: "Message", "aria-label": "Message", autocomplete: "off", enterkeyhint: "send" }),
        h("button", { type: "submit", class: "btn line" }, "Send"))
      : h("p", { class: "note talk", key: "sitfirst" }, "Sit down to chat."),
  ];
}

const log = () => h("div", { class: "scroll", key: "log", init: act.toEnd, "data-end": "1" },
  (S.hold?.log || S.room.log).length
    ? (S.hold?.log || S.room.log).map((l, i) => h("p", { key: `${l.at}.${i}`, class: "entry" }, h("time", null, clock(l.at)), h("span", null, l.text)))
    : h("p", { class: "note" }, "Nothing has happened yet."));

const scores = () => h("div", { class: "scroll", key: "scores" },
  h("table", null,
    h("thead", null, h("tr", null, h("th", { scope: "col" }, "Player"), h("th", { scope: "col" }, "Won"),
      h("th", { scope: "col" }, "Good calls"), h("th", { scope: "col" }, "Caught"))),
    h("tbody", null, [...(S.hold?.seats || S.room.seats)].sort((a, b) => b.stats.wins - a.stats.wins).map((s) =>
      h("tr", { key: s.id }, h("th", { scope: "row" }, s.name), h("td", null, `${s.stats.wins}/${s.stats.games}`),
        h("td", null, `${s.stats.goodCalls}/${s.stats.calls}`), h("td", null, s.stats.caught))))),
  h("p", { class: "note" }, "Won is out of games played. Good calls is out of calls made."));

function game() {
  const me = mySeat();
  const host = isHost();
  const others = S.room.seats.filter((s) => s.id !== S.youId);
  return h("div", { class: "scroll menu", key: "game" },
    h("div", { class: "stack", key: "a" },
      copyBtn("line"),
      btn(muted ? "Sound is off" : "Sound is on", act.mute, "line", { "aria-pressed": String(!muted) }),
      host && playing() ? btn(S.room.paused ? "Resume game" : "Pause game", () => act.send({ t: "pause", on: !S.room.paused }), "line") : null,
      host && playing() ? confirmBtn("end", "End game", "Tap again to end the game", () => act.send({ t: "endGame" }), "line") : null),
    themes("Table colour, only for you"),
    me ? h("form", { class: "sit", key: "rename", onsubmit: (e) => { e.preventDefault(); act.rename(e.target.elements.nick.value); } },
      h("label", { for: "nick" }, "Your name"),
      h("div", { class: "field" },
        h("input", { id: "nick", name: "nick", maxlength: 16, autocomplete: "off", init: (el) => { el.value = me.name; } }),
        h("button", { type: "submit", class: "btn line" }, "Change"))) : null,
    me ? h("div", { class: "stack", key: "photo" },
      btn(me.photo ? "Change your photo" : "Add your photo", act.photo, "line"),
      me.photo ? btn("Take your photo off", act.noPhoto, "line") : null,
      h("p", { class: "note" }, "Shown on your seat, only at tables you sit at.")) : null,
    host && others.length ? h("section", { key: "people" },
      h("h2", null, "Players"),
      h("ol", { class: "people" }, others.map((s) => h("li", { key: s.id },
        h("b", null, s.name),
        s.photo ? confirmBtn("pic" + s.id, "Photo off", "Sure?", () => act.send({ t: "photoOff", id: s.id }), "text") : null,
        s.bot ? null : confirmBtn("host" + s.id, "Make host", "Sure?", () => act.send({ t: "makeHost", id: s.id }), "text"),
        confirmBtn("kick" + s.id, "Remove", "Sure?", () => act.send({ t: "kick", id: s.id }), "text"))))) : null,
    S.room.fair ? h("section", { key: "seal", class: "sealed" },
      h("h2", null, "Check the shuffle"),
      h("p", null, seal.verdict()),
      seal.code() ? h("code", null, seal.code().match(/.{1,8}/g).join(" ")) : null,
      h("p", null, h("a", { href: "/fair", target: "_blank", rel: "noopener" }, "How the cards are dealt"))) : null,
    h("section", { key: "keys", class: "keys" },
      h("h2", null, "Keys"),
      h("p", null, h("kbd", null, "Enter"), " play"), h("p", null, h("kbd", null, "P"), " pass"), h("p", null, h("kbd", null, "B"), " call bluff"),
      h("p", null, h("kbd", null, "S"), " quick pick"), h("p", null, h("kbd", null, "Esc"), " clear picked cards"),
      h("p", null, h("kbd", null, "2"), " to ", h("kbd", null, "0"), ", J Q K A", " name a rank")),
    h("div", { class: "stack", key: "z" },
      me ? confirmBtn("stand", "Leave seat", playing() ? "Tap again, your cards go out" : "Tap again to leave", () => act.send({ t: "stand" }), "line") : null));
}

export function panelView() {
  const body = { chat, log, scores, game }[S.tab]();
  const tabs = h("div", { class: "tabs", role: "group", "aria-label": "Panel" }, TABS.map(([id, label]) =>
    h("button", { key: id, type: "button", class: S.tab === id ? "on" : "", "aria-pressed": String(S.tab === id), onclick: () => act.tab(id) },
      label, id === "chat" && S.unread ? h("b", { class: "num" }, S.unread) : null)));
  if (wide.matches) return h("aside", { class: "panel", key: "panel" }, tabs, body);
  if (!S.drawer) return null;
  return h("div", { class: "drawer", key: "drawer", onclick: (e) => { if (e.target === e.currentTarget) act.close(); } },
    h("aside", { class: "panel", role: "dialog", "aria-modal": "true", "aria-label": "Chat, log, scores and game menu" },
      h("div", { class: "head" }, tabs, btn("Close", act.close, "flat shut")), body));
}
