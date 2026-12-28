import { h } from "./vdom.js";
import { S, act, isHost, mySeat, nameOf, online } from "./state.js";
import { btn, photoOf, confirmBtn, copyBtn, topbar, sitForm, themes } from "./parts.js";
import { cards, place } from "./words.js";

/* Phones have a share sheet: straight to WhatsApp instead of copy and paste. */
const canShare = !!navigator.share && matchMedia("(pointer: coarse)").matches;

const OPTIONS = [
  ["mode", "Rank", [["same", "Same all round"], ["ladder", "Climbs every play"]]],
  ["decks", "Decks", [["auto", "Auto"], [1, "1"], [2, "2"], [3, "3"]]],
  ["callers", "Who can call", [["anyone", "Anyone"], ["next", "Next player"]]],
  ["window", "Seconds to call", [[0, "Off"], [2, "2"], [3, "3"], [5, "5"], [10, "10"]]],
  ["timer", "Seconds per turn", [[0, "Off"], [15, "15"], [30, "30"], [60, "60"]]],
  ["end", "Game ends", [["last", "One player left"], ["first", "First one out"]]],
];

const NOTES = {
  same: "The leader names a rank and everyone after claims the same one. You can pass.",
  ladder: "Aces, then twos, then threes, up to kings and round again. No passing.",
};

function settings() {
  const now = S.room.settings;
  const host = isHost();
  return h("section", { class: "settings", key: "settings" },
    h("h2", null, "Rules"),
    OPTIONS.map(([key, label, opts]) => {
      if (key === "window" && now.callers === "next") return null;
      const list = opts.some(([v]) => v === now[key]) ? opts : [...opts, [now[key], String(now[key])]].sort((a, b) => a[0] - b[0]);
      if (!host) {
        return h("div", { class: "setting read", key }, h("span", null, label), h("b", null, list.find(([v]) => v === now[key])[1]));
      }
      return h("fieldset", { class: "setting", key },
        h("legend", null, label),
        h("div", { class: "choice" }, list.map(([v, text]) =>
          h("label", { key: v },
            h("input", {
              type: "radio", name: key, value: v, checked: now[key] === v,
              onchange: () => act.send({ t: "settings", settings: { [key]: v } }),
            }),
            h("span", null, text)))));
    }),
    h("p", { class: "note", key: "note" }, NOTES[now.mode]));
}

function players() {
  const { seats, watchers } = S.room;
  return h("section", { class: "players", key: "players" },
    h("h2", null, "Players", h("span", null, `${seats.length} of 10`)),
    seats.length
      ? h("ol", null, seats.map((s) => h("li", { key: s.id },
          photoOf(s.id),
          h("b", null, s.name),
          h("span", { class: "tag" }, [
            s.id === S.youId && "You", s.id === S.room.hostId && "Host", s.bot && "Bot", !s.bot && !s.online && "Offline",
          ].filter(Boolean).join(", ")),
          s.id === S.youId ? btn(s.photo ? "Change photo" : "Add photo", act.photo, "text") : null,
          isHost() && s.id !== S.youId
            ? confirmBtn("kick" + s.id, "Remove", "Sure?", () => act.send({ t: "kick", id: s.id }), "text", { "aria-label": `${S.confirm === "kick" + s.id ? "Yes, remove" : "Remove"} ${s.name}` }) : null)))
      : h("p", { class: "note" }, "Nobody is sitting yet. The first to sit runs the table."),
    h("div", { class: "under" },
      isHost() && seats.length < 10 ? btn("Add a bot", () => act.send({ t: "addBot" }), "line") : null,
      watchers ? h("span", { class: "note" }, `${watchers} watching`) : null));
}

function results(g) {
  const list = [...g.results].sort((a, b) => a.place - b.place);
  const first = list[0];
  return h("section", { class: "results", key: "results" },
    h("h1", null, first.id === S.youId ? "You win" : `${first.name} wins`),
    h("ol", null, list.map((r) => h("li", { key: r.id, class: r.id === S.youId ? "you" : "" },
      h("b", { class: "pos" }, place(r.place)),
      photoOf(r.id),
      h("span", { class: "who" }, r.name),
      h("span", { class: "left" }, r.cards ? `${cards(r.cards)} left` : g.players.find((p) => p.id === r.id)?.status === "left" ? "Left early" : "Out")))),
    S.room.awards?.length ? h("dl", { class: "awards" }, S.room.awards.map((a, i) => h("div", { key: a.title, style: { "--i": i } },
      h("dt", null, a.title), h("dd", null, h("b", null, nameOf(a.id)), h("span", null, a.text))))) : null);
}

export function lobbyView() {
  const g = S.room.game;
  const over = g?.phase === "over" && g.results;
  const n = S.room.seats.length;
  const me = mySeat();
  let foot = null;
  if (isHost()) {
    foot = [
      btn(over ? "Play again" : "Start game", () => act.send({ t: "start" }), "solid big", { disabled: n < 2 || !online() }),
      n < 2 ? h("p", { class: "note" }, "Needs 2 players. Send the link or add a bot.") : null,
    ];
  } else if (me) {
    foot = h("p", { class: "wait" }, `${nameOf(S.room.hostId)} starts the ${over ? "next " : ""}game`);
  } else if (over) {
    foot = sitForm("Sit for the next game");
  }
  return h("div", { class: "lobby" + (over ? " over" : ""), key: "lobby" },
    topbar(!!over),
    h("main", { class: "sheet" },
      h("div", { class: "first", key: "first" },
        over ? results(g) : null,
        !me && !over ? h("section", { class: "join", key: "join" }, h("h1", null, "Take a seat"), sitForm("Name")) : null,
        over ? null : h("section", { class: "invite", key: "invite" },
          h("h2", null, "Invite link"),
          h("div", { class: "field" }, h("output", null, location.host + location.pathname), copyBtn(me ? "solid" : "line")),
          canShare ? btn("Send to friends", act.share, "line wide") : null),
        players(),
        themes("Table colour, only for you")),
      settings()),
    foot ? h("footer", { class: "foot" }, foot) : null);
}
