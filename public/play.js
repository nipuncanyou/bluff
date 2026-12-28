import { h } from "./vdom.js";
import { S, act, now, seconds, moves, nameOf, wide, roomy, short, tight, isHost, mySeat, online } from "./state.js";
import { RANKS, rankName, claim, cards, place } from "./words.js";
import { btn, card, handCard, topbar, sitForm } from "./parts.js";

const verb = (id, you, other) => (id === S.youId ? you : other);

/* Seats run clockwise from the viewer: up the left, along the top, down the right. */
function ring(g) {
  const at = g.players.findIndex((p) => p.id === S.youId);
  const others = at < 0 ? g.players : [...g.players.slice(at + 1), ...g.players.slice(0, at)];
  const n = others.length;
  const phone = !roomy.matches && !short.matches;
  const side = n < (phone ? 4 : 3) ? 0 : n < 6 ? 1 : n < 8 ? 2 : 3;
  return { left: others.slice(0, side), top: others.slice(side, n - side), right: others.slice(n - side) };
}

function seat(p, g) {
  const info = S.room.seats.find((s) => s.id === p.id);
  const turn = g.phase === "turn" && g.turnId === p.id;
  const last = g.plays.findLast((x) => x.playerId === p.id);
  let mark = "";
  if (p.status === "out") mark = place(p.place);
  else if (p.status === "left") mark = "Left";
  else if (p.status === "pending") mark = "Last play";
  else if (info && !info.online && !info.bot) mark = "Offline";
  else if (g.passedIds.includes(p.id)) mark = "Passed";
  else if (last) mark = `Played ${last.count}`;
  const off = p.status === "out" || p.status === "left";
  return h("div", { key: p.id, class: "seat" + (turn ? " turn" : "") + (off ? " off" : "") + (g.lastPlay?.playerId === p.id ? " claims" : "") },
    h("span", { class: "who" }, p.name),
    h("span", { class: "row" },
      off ? null : h("b", { class: "count", "aria-label": cards(p.count) }, p.count),
      h("span", { class: "mark-text" }, mark)),
    turn ? timeBar(g) : null);
}

function timeBar(g) {
  if (!g.deadline || S.room.paused) return null;
  const total = S.room.settings.timer * 1000;
  const part = Math.max(0, Math.min(1, (g.deadline - now()) / total));
  return h("i", { class: "time", style: { transform: `scaleX(${part.toFixed(3)})` } });
}

const rnd = (a, b) => {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
};

function pile(g) {
  const out = [];
  g.plays.slice(0, -1).slice(-9).forEach((p) => {
    for (let i = 0; i < Math.min(p.count, 4); i++) {
      const s = Number(p.id) || String(p.id).length;
      out.push(h("i", { key: `${p.id}.${i}`, class: "back", style: {
        transform: `translate(-50%,-50%) translate(${(rnd(s, i) * 46).toFixed(1)}%,${(rnd(i + 3, s) * 9).toFixed(1)}%) rotate(${(rnd(s + 9, i) * 38).toFixed(1)}deg)`,
      } }));
    }
  });
  if (g.lastPlay) {
    const n = g.lastPlay.count;
    for (let i = 0; i < n; i++) {
      const k = i - (n - 1) / 2;
      out.push(h("i", { key: `${g.lastPlay.id}.top.${i}`, class: "back fresh", style: {
        transform: `translate(-50%,-50%) translate(${(k * Math.min(42, 170 / n)).toFixed(1)}%,0) rotate(${(k * Math.min(6, 26 / n)).toFixed(1)}deg)`,
      } }));
    }
  }
  return h("div", { class: "pile", "aria-hidden": "true" }, out);
}

function centre(g) {
  const p = g.lastPlay;
  const ladder = g.mode === "ladder";
  return h("div", { class: "centre", key: "centre" },
    p
      ? h("p", { class: "claim", key: "c" + p.id },
          h("span", { class: "says" }, `${nameOf(p.playerId)} ${verb(p.playerId, "say", "says")}`),
          h("strong", null, claim(p.count, p.rank)))
      : h("p", { class: "claim", key: "lead" + g.turnId },
          h("span", { class: "says" }, `${nameOf(g.turnId)} ${verb(g.turnId, "lead", "leads")}`),
          h("strong", null, ladder && g.rank ? rankName(g.rank, 2) : g.turnId === S.youId ? "Pick a rank" : "New rank")),
    h("div", { class: "heap", key: "heap" },
      pile(g),
      h("p", { class: "tally" },
        g.pileCount ? `${g.pileCount} in the pile` : "Pile is empty",
        g.asideCount ? h("span", null, `${g.asideCount} out of play`) : null)));
}

function reveal(r) {
  const n = r.cards.length;
  return h("div", { class: "reveal" + (r.bluff ? " lie" : ""), key: "reveal" },
    h("strong", { class: "verdict" }, r.bluff ? "Bluff" : "Not a bluff"),
    h("p", null, `${nameOf(r.playerId)} said ${claim(n, r.rank)}. ${nameOf(r.callerId)} called.`),
    h("div", { class: "shown" + (n > 6 ? " many" : "") }, r.cards.map((c) => card(c))),
    h("p", { class: "takes" }, `${nameOf(r.takerId)} ${verb(r.takerId, "take", "takes")} ${cards(r.taken)}`));
}

function status(g, m) {
  let title;
  let side = "";
  if (S.room.paused) title = "Paused";
  else if (g.phase === "reveal") { title = "Next round"; side = String(seconds(g.reveal.endsAt)); }
  else {
    title = m.mine ? "Your turn" : `${nameOf(g.turnId)} to play`;
    if (g.deadline) side = String(Math.min(S.room.settings.timer, seconds(g.deadline)));
  }
  return h("div", { class: "status" + (m.mine && !S.room.paused ? " mine" : "") },
    h("strong", null, title),
    g.hand ? h("span", { class: "own" }, S.selected.size ? `${S.selected.size} of ${cards(g.hand.length)}` : cards(g.hand.length)) : null,
    side ? h("b", { class: "clock" }, side) : null,
    m.mine ? timeBar(g) : null);
}

function hand(g) {
  const list = g.hand || [];
  const size = short.matches ? { w: 46, h: 64, step: 27, row: 41 }
    : tight.matches ? { w: 50, h: 68, step: 27, row: 40 }
    : wide.matches ? { w: 74, h: 104, step: 38, row: 58 }
    : { w: 56, h: 78, step: 29, row: 46 };
  const W = Math.max(0, S.handWidth);
  const LIFT = 12;
  const out = [];
  let height = 0;
  if (W && list.length) {
    const fit = Math.max(1, Math.floor((W - size.w) / size.step) + 1);
    const rows = Math.ceil(list.length / fit);
    const per = Math.ceil(list.length / rows);
    const step = Math.min(size.w + 4, per > 1 ? (W - size.w) / (per - 1) : 0);
    list.forEach((id, i) => {
      const r = Math.floor(i / per);
      const inRow = Math.min(per, list.length - r * per);
      const left = (W - (step * (inRow - 1) + size.w)) / 2 + (i % per) * step;
      const covered = (inRow - 1 > i % per && step < size.w) || r < rows - 1;
      out.push(handCard(id, S.selected.has(id), covered, { left: `${left.toFixed(1)}px`, top: `${LIFT + r * size.row}px` }));
    });
    height = LIFT + (rows - 1) * size.row + size.h;
  }
  return h("div", { class: "hand", key: "hand", role: "group", "aria-label": "Your cards", init: act.watchHand },
    h("div", { class: "cards", style: { height: `${height}px` } }, out));
}

function rankPad() {
  return h("div", { class: "ranks", role: "group", "aria-label": "Rank to claim", key: "ranks" },
    h("span", { class: "say" }, "Say"),
    RANKS.map((r) => h("button", {
      key: r, type: "button", class: S.rank === r ? "on" : "", "aria-pressed": String(S.rank === r),
      "aria-label": rankName(r, 2), onclick: () => act.pick(r),
    }, r)));
}

function idle(g, m) {
  const me = g.players.find((p) => p.id === S.youId);
  if (g.phase === "reveal") return ["Cards are shown", "The next round starts by itself."];
  if (m.lead) return [`Say ${rankName(g.rank, 2)}`, "Pick the cards to put down."];
  if (me?.status === "out") return [`You finished ${place(me.place)}`, "Watch the rest of the game."];
  if (me?.status === "left" || !me) return ["You are watching", "Sit down to join the next game."];
  if (me.status === "pending") return ["Your last cards are down", "You are out unless somebody calls it."];
  if (g.lastPlay?.playerId === S.youId) return [`You said ${claim(g.lastPlay.count, g.lastPlay.rank)}`, "The others can call it."];
  if (g.lastPlay) return ["No call for you here", `Only ${nameOf(g.turnId)} can call this one.`];
  return [`${nameOf(g.turnId)} leads`, g.mode === "same" ? "They name the rank for this round." : "You can call once they play."];
}

function dock(g, m) {
  let main;
  if (S.room.paused) {
    main = h("div", { class: "idle", key: "paused" },
      h("div", null, h("b", null, "Game paused"), h("span", null, isHost() ? "Timers are stopped." : `${nameOf(S.room.hostId)} can resume it.`)),
      isHost() ? btn("Resume", () => act.send({ t: "pause", on: false }), "solid") : null);
  } else if (m.needsRank) {
    main = rankPad();
  } else if (m.call) {
    const p = g.lastPlay;
    const total = S.room.settings.window * 1000;
    const part = g.windowEndsAt && total ? Math.max(0, Math.min(1, (g.windowEndsAt - now()) / total)) : 0;
    main = h("button", { key: "call", type: "button", class: "call", onpointerdown: () => act.arm(p.id), onclick: () => act.call() },
      h("span", { class: "words" }, h("strong", null, "Call bluff"), h("span", null, `${nameOf(p.playerId)} said ${claim(p.count, p.rank)}`)),
      m.wait ? h("b", { class: "clock", "aria-hidden": "true" }, m.wait) : null,
      part ? h("i", { class: "time", style: { transform: `scaleX(${part.toFixed(3)})` } }) : null);
  } else {
    const [a, b] = idle(g, m);
    main = h("div", { class: "idle", key: "idle" }, h("div", null, h("b", null, a), h("span", null, b)));
  }

  let low;
  if (!mySeat()) {
    low = sitForm("Sit for the next game");
  } else if (g.hand && g.players.some((p) => p.id === S.youId && p.status === "in")) {
    const n = S.selected.size;
    const rank = m.needsRank ? S.rank : g.rank;
    let label = n ? `Play ${n}` : "Play";
    if (m.mine && !S.room.paused) {
      if (m.wait) label = `Play in ${m.wait}`;
      else if (!n) label = "Pick cards";
      else if (!rank) label = "Pick a rank";
      else label = `Play ${claim(n, rank)}`;
    }
    low = h("div", { class: "pair", key: "pair" },
      g.mode === "same" ? btn("Pass", act.pass, "line", { disabled: !m.pass, onpointerdown: null }) : null,
      btn(label, act.play, "solid", { disabled: !(m.play && n && rank) }));
  }
  return h("div", { class: "dock" }, main, low);
}

export function playView() {
  const g = S.room.game;
  const m = moves();
  const r = ring(g);
  const col = (cls, list) => h("div", { class: "seats " + cls, key: cls }, list.map((p) => seat(p, g)));
  return h("div", { class: "play" + (g.hand?.length ? "" : " nohand"), key: "play" },
    topbar(),
    h("section", { class: `table n${r.top.length} s${r.left.length}`, "aria-label": "Table" },
      col("left", r.left), col("top", r.top), col("right", r.right),
      g.phase === "reveal" ? reveal(g.reveal) : centre(g)),
    status(g, m),
    hand(g),
    dock(g, m));
}
