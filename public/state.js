import { load } from "./store.js";

export const S = {
  roomId: null,
  room: null,
  youId: null,
  conn: "connecting", // connecting | open | lost
  barred: false,
  gone: null,         // "noroom" | "kicked"
  offset: 0,
  selected: new Set(),
  rank: null,
  name: load("name") || "",
  drawer: false,
  tab: "chat",
  unread: 0,
  notice: "",
  copied: false,
  showLink: false,
  confirm: null,
  handWidth: 0,
  handMax: 0, // free height for the hand, measured by app.js
  creating: false,
};

// Filled in by app.js, so the views never import it back.
export const act = {};

export const now = () => Date.now() + S.offset;
export const seconds = (at) => Math.max(0, Math.ceil((at - now()) / 1000));
export const wide = matchMedia("(min-width: 1100px) and (min-height: 560px)");
export const roomy = matchMedia("(min-width: 700px) and (min-height: 480px)");
export const tight = matchMedia("(max-height: 700px) and (max-width: 699px)");
export const short = matchMedia("(max-height: 479px)");

export const isHost = () => !!S.room && S.room.hostId === S.youId;
export const mySeat = () => S.room?.seats.find((s) => s.id === S.youId);
export const playing = () => !!S.room?.game && S.room.game.phase !== "over";
export const online = () => S.conn === "open";

export function nameOf(id) {
  if (id === S.youId) return "You";
  const g = S.room.game?.players.find((p) => p.id === id);
  return g?.name || S.room.seats.find((s) => s.id === id)?.name || "Someone";
}

// Everything the player may do right now, worked out in one place.
export function moves() {
  const g = S.room?.game;
  const none = { mine: false, lead: false, play: false, pass: false, call: false, wait: 0 };
  if (!g || g.phase !== "turn") return none;
  const live = online() && !S.room.paused;
  const mine = g.turnId === S.youId;
  const wait = g.windowEndsAt ? seconds(g.windowEndsAt) : 0;
  return {
    mine,
    lead: mine && g.isLead,
    needsRank: mine && g.isLead && g.mode === "same",
    play: live && mine && g.can.play && !wait,
    pass: live && mine && g.can.pass && !wait,
    call: live && g.can.call && !!g.lastPlay,
    wait,
  };
}
