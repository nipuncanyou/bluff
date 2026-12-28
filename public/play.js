import { h } from "./vdom.js";
import { S, act, now, seconds, moves, nameOf, wide, roomy, short, tight, isHost, mySeat, online, leadRank, quick, handNow } from "./state.js";
import { REACTIONS, RANKS, rankOf, rankName, claim, cards, place } from "./words.js";
import { turnAt, verdictAt } from "./motion.js";
import { btn, photoOf, wordRow, turned, handCard, topbar, sitForm } from "./parts.js";

const verb = (id, you, other) => (id === S.youId ? you : other);

/* The cards somebody else is holding, seen from the back. */
function held(count) {
  const n = Math.min(count, 9);
  const mid = (n - 1) / 2;
  return h("span", { class: "held", "aria-hidden": "true" }, Array.from({ length: n }, (_, i) =>
    h("i", { key: i, class: "back", style: { transform: `translateX(${((i - mid) * 34).toFixed(0)}%) rotate(${((mid - i) * 5).toFixed(1)}deg)` } })));
}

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
  const count = S.hold?.counts[p.id] ?? p.count;
  return h("div", { key: p.id, "data-seat": p.id, class: "seat" + (turn ? " turn" : "") + (off ? " off" : "") + (g.lastPlay?.playerId === p.id ? " claims" : "") + (info?.photo ? " pic" : "") },
    photoOf(p.id),
    h("span", { class: "who" }, p.name),
    h("span", { class: "row" },
      off ? null : h("b", { key: "n" + count, class: "count", "aria-label": cards(count) }, count),
      h("span", { class: "mark-text" }, mark)),
    turn ? timeBar(g) : null,
    S.says.has(p.id) ? h("b", { key: "say" + S.says.get(p.id).n, class: "shout" }, REACTIONS[S.says.get(p.id).k]) : null,
    off ? null : held(count));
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
      out.push(h("i", { key: `${p.id}.${i}`, class: "back", "data-play": p.id, style: {
        transform: `translate(-50%,-50%) translate(${(rnd(s, i) * 46).toFixed(1)}%,${(rnd(i + 3, s) * 9).toFixed(1)}%) rotate(${(rnd(s + 9, i) * 38).toFixed(1)}deg)`,
      } }));
    }
  });
  if (g.lastPlay) {
    const n = g.lastPlay.count;
    for (let i = 0; i < n; i++) {
      const k = i - (n - 1) / 2;
      out.push(h("i", { key: `${g.lastPlay.id}.${i}`, class: "back", "data-play": g.lastPlay.id, style: {
        transform: `translate(-50%,-50%) translate(${(k * Math.min(42, 170 / n)).toFixed(1)}%,0) rotate(${(k * Math.min(6, 26 / n)).toFixed(1)}deg)`,
      } }));
    }
  }
  return h("div", { class: "pile", "aria-hidden": "true" }, out);
}

/* Set as large as the words allow: short claims print bigger. */
const big = (text) => h("strong", { style: { "--n": text.length } }, text);

function centre(g) {
  const p = g.lastPlay;
  const ladder = g.mode === "ladder";
  return h("div", { class: "centre", key: "centre" },
    p
      ? h("p", { class: "claim", key: "c" + p.id },
          h("span", { class: "says" }, `${nameOf(p.playerId)} ${verb(p.playerId, "say", "says")}`),
          big(claim(p.count, p.rank)))
      : h("p", { class: "claim", key: "lead" + g.turnId },
          h("span", { class: "says" }, `${nameOf(g.turnId)} ${verb(g.turnId, "lead, true or not", "leads")}`),
          big(ladder && g.rank ? rankName(g.rank, 2) : g.turnId === S.youId ? "Pick cards" : "New rank")),
    h("div", { class: "heap", key: "heap" },
      pile(g),
      h("p", { class: "tally" },
        g.pileCount ? `${g.pileCount} in the pile` : "Pile is empty",
        g.asideCount ? h("span", null, `${g.asideCount} out of play`) : null)));
}

function reveal(r) {
  const n = r.cards.length;
  // Cards that were what the player said turn first, so it is open until the last one.
  const honest = (c) => rankOf(c) === r.rank;
  const order = [...r.cards.filter(honest), ...r.cards.filter((c) => !honest(c))];
  const mine = r.takerId === S.youId;
  const said = `${nameOf(r.callerId)} ${verb(r.callerId, "call", "calls")}`;
  return h("div", { class: "reveal" + (r.bluff ? " lie" : "") + (n > 6 ? " many" : ""), key: "reveal", style: { "--d": `${verdictAt(n)}ms` } },
    h("div", { class: "flip" },
      h("div", { class: "word" },
        h("span", { class: "calls", "aria-hidden": "true", style: { "--n": said.length } }, said),
        h("strong", { class: "verdict" }, r.bluff ? "Bluff" : "True")),
      h("div", { class: "shown", style: { "--k": n } }, order.map((c, i) => {
        const t = turned(c, turnAt(i, n));
        t.props.class += honest(c) ? " honest" : " fake";
        return t;
      })),
      h("div", { class: "why" },
        h("p", null, `${nameOf(r.playerId)} said ${claim(n, r.rank)}. ${nameOf(r.callerId)} called.`),
        h("p", { class: "takes" }, mine ? `${cards(r.taken)} ${r.taken === 1 ? "goes" : "go"} into your hand` : `${nameOf(r.takerId)} takes ${cards(r.taken)}`))));
}

/* Quick picks: every card of a rank in one tap, and clear. */
function tools(g) {
  if (!g.hand?.length || S.room.paused || g.phase !== "turn") return null;
  const q = quick(g);
  return h("div", { class: "quick", key: "quick" },
    q ? h("button", { key: "all", type: "button", disabled: !!q.done, "aria-label": `Pick ${q.label.toLowerCase()}`, onclick: () => act.take(q.cards) }, q.label) : null,
    S.selected.size ? h("button", { key: "none", type: "button", "aria-label": "Clear picked cards", onclick: act.clear }, "Clear") : null);
}

/* The panel covers the seats while cards are shown, so the newest word takes the status row. */
function overheard() {
  const [id, { k, n }] = [...S.says].at(-1);
  return h("b", { key: "heard" + n, class: "shout" }, h("i", null, nameOf(id)), REACTIONS[k]);
}

function status(g, m) {
  const shown = g.phase === "reveal";
  const mine = shown ? null : S.says.get(S.youId);
  let title;
  let side = "";
  if (S.room.paused) title = "Paused";
  else if (g.phase === "reveal") { title = ending(g) ? "Game over" : "Next round"; side = String(seconds(g.reveal.endsAt)); }
  else {
    title = m.mine ? "Your turn" : `${nameOf(g.turnId)} to play`;
    if (g.deadline) side = String(Math.min(S.room.settings.timer, seconds(g.deadline)));
  }
  return h("div", { class: "status" + (m.mine && !S.room.paused ? " mine" : "") },
    h("strong", null, title),
    shown && S.says.size ? overheard() : null,
    tools(g),
    mine ? h("b", { key: "say" + mine.n, class: "shout own" }, REACTIONS[mine.k]) : g.hand && (roomy.matches || !S.selected.size) ? h("span", { class: "own" }, S.selected.size ? `${S.selected.size} picked` : S.back.size && !S.hold ? `${cards(g.hand.length)}, ${S.back.size} new` : cards(handNow(g).length)) : null,
    side ? h("b", { class: "clock" }, side) : null,
    m.mine ? timeBar(g) : null);
}

/* The hand is held like real cards: one stack per rank, stacks fanned left to right.
   Suits do not matter in Bluff, so how many of each rank you hold is what you read first.
   The biggest cards that fit the free space win, in one row or more. */
const TILT = 6.6 * Math.PI / 180;
const LIFT = 12;

function layout(sizes, W, max, w, rows, { tuck = false, narrow = 0.42, force = false } = {}) {
  const per = Math.ceil(sizes.length / rows);
  const lines = [];
  for (let i = 0; i < sizes.length; i += per) lines.push(sizes.slice(i, i + per));
  const tall = Math.round(w * 1.4);
  const deep = lines.map((l) => Math.max(...l) - 1);
  const layers = deep.reduce((a, b) => a + b, 0);
  const swing = (tall + Math.max(...deep) * w * 0.3) * Math.sin(TILT); // how far a tilted end stack leans out
  const step = per > 1 ? Math.min(w * 0.82, (W - w - 2 * swing - 6) / (per - 1)) : 0;
  if (!force && per > 1 && step < Math.max(narrow ? 23 : 20, w * narrow)) return null;
  const turn = per > 1 ? Math.min(2.2, 13 / (per - 1)) : 0; // degrees between neighbours
  const drop = (t) => (step * turn * Math.PI / 180) * t * t / 2;
  const sag = drop((per - 1) / 2);
  const show = Math.max(36, w * 0.54); // keeps rank and suit clear of the row in front
  const above = LIFT + (lines.length - 1) * (show + sag);
  // Tucked: the front row runs past the bottom edge, like cards held in a fist.
  const least = Math.max(42, w * 0.7) + sag;
  const seen = tuck ? Math.max(least, Math.min(tall + sag + 4, max - above - layers * 20)) : tall + sag + 4;
  const fixed = above + seen;
  const room = layers ? (max - fixed) / layers : 0;
  if (!force && (fixed > max || (layers && room < 17))) return null;
  return { w, tall, per, deep, step, turn, drop, sag, show, seen, strip: layers ? Math.max(17, Math.min(w * 0.34, room)) : 0 };
}

function pick(sizes, W, max, largest) {
  const tries = [[56, {}], [50, { tuck: true }], [44, { tuck: true, narrow: 0 }]];
  for (const [smallest, how] of tries) {
    for (let w = largest; w >= smallest; w -= 2) {
      for (let rows = 1; rows <= 3 && rows <= sizes.length; rows++) {
        const l = layout(sizes, W, max, w, rows, how);
        if (l) return l;
      }
    }
  }
  return layout(sizes, W, max, 46, max < 130 ? 1 : Math.min(2, sizes.length), { tuck: true, force: true });
}

function fan(list, W) {
  const stacks = [];
  for (const id of list) {
    if (stacks.length && rankOf(stacks.at(-1)[0]) === rankOf(id)) stacks.at(-1).push(id);
    else stacks.push([id]);
  }
  const max = S.handMax || innerHeight * 0.26;
  const l = pick(stacks.map((s) => s.length), W, max, wide.matches ? 92 : roomy.matches ? 92 : 78);
  const out = [];
  let y = LIFT;
  for (let r = 0; r < l.deep.length; r++) {
    const line = stacks.slice(r * l.per, (r + 1) * l.per);
    y += l.deep[r] * l.strip;
    const mid = (line.length - 1) / 2;
    const left = (W - (l.step * (line.length - 1) + l.w)) / 2;
    line.forEach((stack, i) => stack.forEach((id, j) => {
      const under = stack.length - 1 - j;
      const on = S.selected.has(id);
      out.push(handCard(id, on, under > 0, S.back.has(id), {
        left: `${(left + i * l.step).toFixed(1)}px`,
        top: `${(y + l.drop(i - mid) - under * l.strip).toFixed(1)}px`,
        "transform-origin": `50% ${(l.tall + under * l.strip).toFixed(1)}px`,
        transform: `rotate(${((i - mid) * l.turn).toFixed(2)}deg)${on ? ` translateY(-${stack.length > 1 ? 0 : LIFT}px)` : ""}`,
      }));
    }));
    y += r < l.deep.length - 1 ? l.show + l.sag : l.seen;
  }
  return { out, small: l.w < 60, style: { height: `${Math.floor(y)}px`, "--cw": `${l.w}px`, "--strip": `${l.strip.toFixed(1)}px` } };
}

function hand(g) {
  const list = handNow(g);
  const { out, small, style } = list.length && S.handWidth ? fan(list, S.handWidth) : { out: [], style: { height: "0px" } };
  return h("div", { class: "hand", key: "hand", role: "group", "aria-label": "Your cards", init: act.watchHand },
    h("div", { class: "cards" + (small ? " small" : ""), style }, out));
}

function rankPad() {
  const said = leadRank();
  return h("div", { class: "ranks", role: "group", "aria-label": "Rank to claim", key: "ranks" },
    h("span", { class: "say" }, "Say"),
    RANKS.map((r) => h("button", {
      key: r, type: "button", class: said === r ? "on" : "", "aria-pressed": String(said === r),
      "aria-label": rankName(r, 2), onclick: () => act.pick(r),
    }, r)));
}

/* Said only once the verdict has been seen, or it would give the call away. */
const ending = (g) => g.phase === "reveal" && !S.hold &&
  (g.players.filter((p) => p.status === "in" || p.status === "pending").length < 2 || (S.room.settings.end === "first" && g.players.some((p) => p.status === "out")));

function idle(g, m) {
  const me = g.players.find((p) => p.id === S.youId);
  if (!online()) return ["Reconnecting", "Your seat and cards are kept."];
  if (ending(g)) return ["Game over", "Results are next."];
  if (g.phase === "reveal") return ["Cards are shown", "The next round starts by itself."];
  if (m.lead) return [`Say ${rankName(g.rank, 2)}`, "Pick the cards to put down."];
  if (me?.status === "out") return [`You finished ${place(me.place)}`, "Watch the rest of the game."];
  if (me?.status === "left" || !me) return ["You are watching", mySeat() ? "You are in the next game." : "Sit down to join the next game."];
  if (me.status === "pending") return ["Your last cards are down", "You are out unless somebody calls it."];
  if (g.lastPlay?.playerId === S.youId) return [`You said ${claim(g.lastPlay.count, g.lastPlay.rank)}`, "The others can call it."];
  if (g.lastPlay && g.players.find((p) => p.id === g.lastPlay.playerId)?.status === "left") return [`${nameOf(g.lastPlay.playerId)} left the game`, "Nobody can call this one."];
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
      h("span", { class: "words" }, h("strong", null, "Call bluff"), h("span", null, g.players.find((x) => x.id === p.playerId)?.status === "pending"
        ? "Call now or they go out"
        : `${nameOf(p.playerId)} said ${claim(p.count, p.rank)}`)),
      m.wait ? h("b", { key: "w" + m.wait, class: "clock", "aria-hidden": "true" }, m.wait) : null,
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
    const rank = m.needsRank ? leadRank() : g.rank;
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
    h("section", { class: `table n${r.top.length} s${r.left.length}${g.players.length < 7 ? " few" : ""}`, "aria-label": "Table" },
      h("div", { class: "print", key: "print", "aria-hidden": "true" }),
      col("left", r.left), col("top", r.top), col("right", r.right),
      g.phase === "reveal" ? reveal(g.reveal) : centre(g),
      S.words ? wordRow() : null),
    status(g, m),
    hand(g),
    dock(g, m));
}
