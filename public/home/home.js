// The front page: every game side by side, each one its picture and its name. The one that is picked fills the screen,
// a strip moves on to the others, and the button to press never moves.
import { h, patch } from "../vdom.js";
import { GAMES } from "./games.js";

const ID = /^[a-hjkmnp-z2-9]{8}$/; // what a table code looks like
const root = document.getElementById("app"), live = document.getElementById("live");
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const WIDE = "(min-aspect-ratio: 5/4)"; // the same line as in style.css
const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const THROW = parseInt(token("--throw")), LAND = parseInt(token("--land")), STOP = token("--stop");

const hashed = () => GAMES.findIndex((g) => "#" + g.id === location.hash);
let made = 0; // how many pictures have been laid down
const S = {
  at: hashed(),         // the game on stage, or -1: all of them, side by side
  pile: [],             // the pictures on stage: one at rest, two while one is being thrown
  busy: "", trouble: "", // creating a table
  asking: false, looking: false, wrong: "", // joining one
};
S.pile.push({ n: 0, i: S.at });

/* ---- What is drawn ---- */

const picture = (g, part, cls, eager) => h("picture", null,
  h("source", { media: WIDE, srcset: `/home/${g.art}-wide${part}.webp` }),
  h("img", { class: cls, src: `/home/${g.art}-tall${part}.webp`, alt: "", draggable: "false", fetchpriority: eager ? "high" : null }));

/* All the games, side by side. A column has the shape of a phone, so it takes the tall picture, and a band the wide one. */
const few = GAMES.length < 6;
const half = (g, part, cls) => h("picture", null,
  few ? h("source", { media: WIDE, srcset: `/home/${g.art}-tall${part}.webp` }) : null,
  h("img", { class: cls, src: `/home/${g.art}-wide${part}.webp`, alt: "", draggable: "false" }));
const wall = (n) => h("article", { key: "shot" + n, style: { "--n": String(GAMES.length) }, class: "shot wall" + (few ? "" : " many") + (S.asking && S.at < 0 ? " asking" : ""), "data-n": n, inert: S.at >= 0 }, h("div", { class: "panels" }, GAMES.map((g, i) =>
  h("button", { key: g.id, type: "button", class: "panel", style: { "background-color": g.ground }, "aria-label": `${g.name}. ${g.kind}. ${g.players}.`, onclick: () => pick(i) },
    half(g, "", "plate"), h("span", { class: "label" }, h("b", { class: "title" }, g.name)), half(g, "-last", "last")))));

const shot = ({ n, i }) => {
  if (i < 0) return wall(n);
  const g = GAMES[i], on = i === S.at;
  return h("article", { key: "shot" + n, class: "shot", "data-n": n, style: { "background-color": g.ground }, inert: !on,
    ...(on ? { id: "stage-" + g.id, role: "tabpanel", "aria-labelledby": "tab-" + g.id } : {}) },
    picture(g, "", "plate", !n),
    h("div", { class: "words" },
      h("h2", { class: "title" }, g.name),
      h("p", { class: "facts" }, h("span", null, g.kind), h("span", null, g.players + ". No sign-up, play chips only."))),
    picture(g, "-last", "last", !n)); // over the words: it lies on top of everything
};

const tile = (g, i) => {
  const on = i === S.at;
  return h("button", { key: g.id, type: "button", class: "tile", role: "tab", id: "tab-" + g.id, "aria-selected": String(on), "aria-controls": on ? "stage-" + g.id : null, tabindex: on ? "0" : "-1",
    // After a tap or a click the page has the keys again, so Enter creates. Someone moving by keyboard keeps their place.
    onclick: (e) => { pick(i); if (e.detail) e.currentTarget.blur(); } },
    h("img", { src: `/home/${g.art}-tile.webp`, alt: "", width: "240", height: "160", draggable: "false" }), h("span", null, g.name));
};

const choosing = () => [
  S.trouble ? h("p", { key: "say", class: "say", role: "alert" }, S.trouble) : null,
  h("div", { key: "strip", class: "strip", role: "tablist", "aria-label": "Games" }, GAMES.map(tile)),
  h("button", { key: "go", type: "button", class: "press go", disabled: !!S.busy, onclick: create }, S.busy ? "Creating" : "Create table", h("span", { class: "sr" }, ` for ${GAMES[S.at].name}`)),
  h("button", { key: "ask", type: "button", class: "press", id: "ask", onclick: () => ask(true) }, "Join", h("span", { class: "sr" }, " a friend's table")),
];
const joining = () => h("form", { key: "join", class: "join", novalidate: true, onsubmit: join },
  h("div", { class: "ask" + (S.wrong ? " bad" : "") },
    h("label", { for: "code", id: "asked", role: S.wrong ? "alert" : null }, S.wrong || "Paste your friend's link or table code"),
    h("button", { type: "button", onclick: () => ask(false) }, "Back")),
  h("input", { id: "code", name: "code", type: "text", autocomplete: "off", autocapitalize: "none", spellcheck: "false", enterkeyhint: "go", maxlength: "200", placeholder: "Link or code",
    "aria-invalid": S.wrong ? "true" : null, oninput: () => { if (S.wrong) { S.wrong = ""; render(); } } }),
  h("button", { type: "submit", class: "press go", disabled: S.looking }, S.looking ? "Looking" : "Join"));

const view = () => [
  h("main", { key: "stage", class: "stage", onpointerdown: down, onpointermove: move, onpointerup: up, onpointercancel: up }, S.pile.map(shot)),
  S.at < 0 ? h("header", { key: "all", class: "top all" }, h("h1", null, "Card table"), S.asking ? null : h("a", { href: "/fair" }, "Fair play"), S.asking ? null : h("button", { type: "button", id: "ask", onclick: () => ask(true) }, "Join", h("span", { class: "sr" }, " a friend's table")))
  : h("header", { key: "top", class: "top" }, h("h1", { class: "sr" }, "Card table"), h("button", { type: "button", class: "back", onclick: all }, "All games"), h("p", null, h("span", { class: "keys", "aria-hidden": "true" }, "\u2190 \u2192 choose, Enter creates"), h("a", { href: GAMES[S.at].page }, `About ${GAMES[S.at].name}`))),
  ...(S.at < 0 && !S.asking ? [] : [h("div", { key: "dock", class: "dock" }, S.asking ? joining() : choosing())]),
];
function render() { patch(root, [].concat(view())); fit(); }

/** Every title fills the same column: the letters get wider or narrower, and only a very long name gets lower. */
function fit() {
  for (const el of root.querySelectorAll(".title")) {
    const room = Math.floor(el.parentNode.clientWidth * 0.985), as = `${room} ${innerHeight} ${document.fonts.status}`;
    if (el.fitted === as) continue;
    el.fitted = as;
    el.style.removeProperty("font-size");
    const wide = (pc) => { el.style.setProperty("font-stretch", pc + "%"); const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect().width / scale; };
    const scale = el.offsetWidth ? el.getBoundingClientRect().width / el.offsetWidth || 1 : 1;
    let lo = 62, hi = el.closest(".wall") ? 100 : 125;
    if (wide(hi) <= room) continue;
    const least = wide(lo);
    if (least > room) { el.style.setProperty("font-size", parseFloat(getComputedStyle(el).fontSize) * room / least + "px"); continue; }
    for (let k = 0; k < 9; k++) { const mid = (lo + hi) / 2; if (wide(mid) > room) hi = mid; else lo = mid; }
    wide(lo);
  }
}

/* ---- Moving through the games ---- */

const el = (n) => root.querySelector(`.shot[data-n="${n}"]`);
const around = (i) => i === -2 ? GAMES.length - 1 :  (i + GAMES.length) % GAMES.length;
const reach = () => innerWidth + 24;
const thrown = (x) => `translateX(${x}px) rotate(${(x / reach() * 5).toFixed(3)}deg)`; // the further out, the more it is turned
let flying = null; // the throw under way

/** Lays game i on the pile, `x` pixels away from its place. */
function lay(i, x) {
  land();
  S.pile.push({ n: ++made, i }); render();
  el(made).style.setProperty("transform", thrown(x));
}
/** Whatever is under way is where it belongs, now, and only the chosen picture is left. */
function land() {
  flying?.cancel(); flying = null;
  if (S.pile.length > 1) { S.pile = [S.pile.find((p) => p.i === S.at && p.n === Math.max(...S.pile.filter((q) => q.i === S.at).map((q) => q.n)))]; render(); }
  el(S.pile[0].n).style.removeProperty("transform");
}
/** The picture that lies `x` away is thrown home (or back out, to `out`), and stops dead. */
function send(x, out = 0) {
  const top = el(S.pile.at(-1).n), left = Math.abs(x - out) / reach();
  if (calm.matches) return land();
  if (!out) arrive(top, THROW * 0.5);
  flying = top.animate([{ transform: thrown(x) }, { transform: thrown(out) }], { duration: Math.max(140, THROW * Math.sqrt(left)), easing: STOP, fill: "forwards" });
  flying.onfinish = land;
}
/** The last card, or the last chips, come onto the table. */
async function arrive(top, wait) {
  const last = top.querySelector(".last"), g = GAMES[S.at];
  if (calm.matches || !last) return;
  const slide = last.animate([{ transform: g.from }, { transform: "none" }], { duration: LAND, delay: wait, easing: STOP, fill: "backwards" });
  if (last.complete && last.naturalWidth) return;
  slide.pause(); // not here yet: it comes when it can be seen
  await last.decode().catch(() => {});
  slide.play();
}

/** Chooses game i. dir: 1 when it comes from the right. x: how far away it already lies under a finger. */
function choose(i, dir, x) {
  if (x === undefined) { if (i === S.at) return; lay(i, dir * reach()); x = dir * reach(); }
  const first = S.at < 0;
  S.at = i; S.trouble = "";
  history[first ? "pushState" : "replaceState"](null, "", "#" + GAMES[i].id); // Back goes to all the games
  render(); show(); send(x);
  if (S.asking || !document.activeElement?.closest?.(".strip")) live.textContent = `${GAMES[i].name}. ${GAMES[i].kind}. ${GAMES[i].players}.`;
}
const pick = (i) => { if (!S.busy) choose(i, i > S.at ? 1 : -1); };
/** Back to all the games. */
function all() {
  if (S.busy) return;
  history.pushState(null, "", location.pathname);
  lineUp(); root.querySelector(".panel").focus({ preventScroll: true });
}
function lineUp() { land(); S.at = -1; S.trouble = ""; S.asking = false; S.pile = [{ n: ++made, i: -1 }]; render(); }
const go = (dir) => { if (!S.busy) choose(around(S.at + dir), dir); };
/** Brings the chosen tile, and a part of the next, into the strip. */
function show(how = calm.matches ? "auto" : "smooth") {
  const strip = root.querySelector(".strip"), t = strip?.children[S.at];
  if (t && strip.scrollWidth > strip.clientWidth) strip.scrollTo({ left: t.offsetLeft - strip.offsetLeft - (strip.clientWidth - t.offsetWidth) / 2, behavior: how });
}

/* A finger pulls the next picture over the table. */
let hold = null;
function down(e) { if (e.isPrimary && e.button === 0 && !S.busy && S.at >= 0 && GAMES.length > 1) hold = { id: e.pointerId, x: e.clientX, y: e.clientY, dir: 0, dx: 0, at: e.timeStamp, v: 0 }; }
function move(e) {
  if (!hold || e.pointerId !== hold.id) return;
  const dx = e.clientX - hold.x, dy = e.clientY - hold.y;
  if (!hold.dir) {
    if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy)) return;
    e.currentTarget.setPointerCapture(hold.id);
  }
  const dir = dx < 0 ? 1 : -1; // pulled left, the next one comes from the right
  if (dir !== hold.dir) { hold.dir = dir; lay(around(S.at + dir), dir * reach()); }
  const dt = e.timeStamp - hold.at;
  if (dt > 0) hold.v = (dx - hold.dx) / dt;
  hold.at = e.timeStamp; hold.dx = dx;
  // The picture runs ahead of the finger, so a short pull on a phone shows enough of it.
  hold.lies = dir * Math.max(0, reach() - Math.abs(dx) * 1.6);
  el(made).style.setProperty("transform", thrown(hold.lies));
}
function up(e) {
  if (!hold || e.pointerId !== hold.id) return;
  const { dir, dx, v, lies, at } = hold;
  hold = null;
  if (!dir) return;
  addEventListener("click", swallow, { capture: true, once: true }); setTimeout(() => removeEventListener("click", swallow, { capture: true }), 60);
  const flick = e.timeStamp - at < 90 && v * dir < -0.35;
  if (e.type === "pointerup" && (Math.abs(dx) > Math.min(110, innerWidth * 0.22) || flick)) choose(S.pile.at(-1).i, dir, lies);
  else send(lies, dir * reach());
}
const swallow = (e) => { e.preventDefault(); e.stopPropagation(); }; // a pull that ends on a link is not a tap on it

/* Keys: arrows move, Enter creates, wherever nothing else has the keys. */
addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat && e.key === "Enter") return;
  if (e.key === "Escape" && S.asking) return ask(false);
  if (e.target.matches?.("input")) return;
  const tab = e.target.matches?.(".tile"), to = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (to) { e.preventDefault(); go(to); }
  else if (tab && (e.key === "Home" || e.key === "End")) { e.preventDefault(); pick(e.key === "Home" ? 0 : GAMES.length - 1); }
  else if (e.key === "Enter" && e.target === document.body && !S.asking) return create();
  if (tab) document.getElementById("tab-" + GAMES[S.at].id)?.focus({ preventScroll: true });
});

/* A real gamepad: left and right move, the lower button creates. Asked only while one is connected. */
let pad = 0, held = new Set();
function poll() {
  pad = 0;
  const all = [...navigator.getGamepads()].filter(Boolean);
  if (!all.length) return;
  const now = new Set();
  for (const p of all) {
    if (p.buttons[14]?.pressed || p.buttons[4]?.pressed || p.axes[0] < -0.6) now.add("left");
    if (p.buttons[15]?.pressed || p.buttons[5]?.pressed || p.axes[0] > 0.6) now.add("right");
    if (p.buttons[0]?.pressed) now.add("go");
  }
  const fresh = (k) => now.has(k) && !held.has(k);
  if (document.hasFocus() && !S.asking) { if (fresh("left")) go(-1); if (fresh("right")) go(1); if (fresh("go")) create(); }
  held = now;
  pad = requestAnimationFrame(poll);
}
addEventListener("gamepadconnected", () => { pad ||= requestAnimationFrame(poll); });

/* ---- Tables ---- */

async function create() {
  if (S.busy || S.at < 0) return;
  const g = GAMES[S.at];
  S.busy = g.id; S.trouble = ""; render();
  try {
    const res = await fetch("/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ game: g.id }) });
    const table = await res.json().catch(() => ({}));
    if (!res.ok || !ID.test(table.id)) throw new Error(table.error || "");
    location.href = g.table + table.id;
  } catch (e) {
    S.busy = "";
    S.trouble = e.message && !(e instanceof TypeError) ? e.message : "Could not create a table. Try again.";
    render();
  }
}

function ask(on) {
  S.asking = on; S.wrong = ""; S.trouble = ""; S.looking = false; render();
  if (on) document.getElementById("code").focus();
  else { document.getElementById("ask").focus({ preventScroll: true }); show("auto"); }
}

/** A table code out of what was typed or pasted: the code itself, or one of this site's own table links. 
 *  A link wins over a bare code, and nothing from another site is taken. */
export function codeFrom(text, host = location.host) {
  const words = text.trim().split(/\s+/).slice(0, 40);
  const linked = (word) => {
    let url;
    try { url = new URL(/^https?:\/\//i.test(word) ? word : "https://" + word); } catch { return null; }
    if (url.host !== host || url.username || url.password) return null;
    const path = GAMES.map((g) => g.table).find((t) => url.pathname.startsWith(t));
    const id = path ? url.pathname.slice(path.length).replace(/\/$/, "") : "";
    return ID.test(id) ? id : null;
  };
  return words.map(linked).find(Boolean) ?? words.map((w) => w.toLowerCase()).find((w) => ID.test(w)) ?? null;
}

async function join(e) {
  e.preventDefault();
  if (S.looking) return;
  const input = document.getElementById("code");
  const fail = (text) => { S.looking = false; S.wrong = text; if (S.asking) { render(); input.focus(); } };
  if (!input.value.trim()) return fail("Paste a table link or code first.");
  const id = codeFrom(input.value);
  if (!id) return fail("That is not a table link or code from this site.");
  S.looking = true; S.wrong = ""; render();
  try {
    const res = await fetch("/api/rooms/" + id);
    if (!S.asking) return; // went back while it was looking
    if (res.status === 404) return fail("That table is gone, or the code is wrong.");
    const found = res.ok ? await res.json() : null, g = GAMES.find((x) => x.id === found?.game);
    if (!g) return fail("Could not open that table. Try again.");
    location.href = g.table + id;
  } catch { fail("Could not reach the tables. Try again."); }
}

/* ---- The page itself ---- */

// Coming back with the browser's back button must not leave the buttons switched off.
addEventListener("pageshow", (e) => { if (e.persisted) { S.busy = ""; S.looking = false; render(); } });
addEventListener("hashchange", () => { const i = hashed(); if (i !== S.at) i < 0 ? lineUp() : pick(i); });
addEventListener("resize", () => { if (hold) return; land(); fit(); show("auto"); });
// A phone's keyboard lies over the page: the controls rise with it.
visualViewport?.addEventListener("resize", () => { const up = innerHeight - visualViewport.height; root.querySelector(".dock")?.style.setProperty("bottom", (S.asking && visualViewport.scale === 1 && up > 80 ? up : 0) + "px"); });

render(); show("auto");
document.fonts.ready.then(fit);
const first = el(0), plate = first.querySelector(".plate");
if (S.at >= 0) arrive(first, 0);
else if (!calm.matches) first.querySelectorAll(".last").forEach(async (last, i) => { // the last card of each, one after another
  const slide = last.animate([{ transform: GAMES[i].from }, { transform: "none" }], { duration: LAND, delay: 160 + i * 140, easing: STOP, fill: "backwards" });
  if (!last.complete) { slide.pause(); await last.decode().catch(() => {}); slide.play(); }
});
// The other pictures are fetched once the first is there, so that a swipe never shows an empty stage.
const fetchRest = () => { const kind = matchMedia(WIDE).matches ? "wide" : "tall"; for (const g of S.at < 0 ? GAMES.slice(0, 3) : [1, -1].map((by) => GAMES[around(S.at + by)])) for (const part of ["", "-last"]) new Image().src = `/home/${g.art}-${kind}${part}.webp`; };
plate.complete ? fetchRest() : plate.addEventListener("load", fetchRest, { once: true });
