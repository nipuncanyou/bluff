// The games page as a hand of cards. Tap or drag a card to play it to the middle, where its back has the way in.
import { h, patch } from "/vdom.js";
import { PIPS } from "/pips.js";
import { GAMES } from "./games.js";

const ID = /^[a-hjkmnp-z2-9]{8}$/; // what a table code looks like
const root = document.getElementById("app"), live = document.getElementById("live"), table = document.getElementById("table"), pitch = document.querySelector(".pitch");
const S = { open: null, busy: false, wrong: "" };
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const EASE = "cubic-bezier(.2, .75, .25, 1)";

/* ---- Where every card lies. One card's width follows from the screen and the size of the hand. ---- */
let L;
function layout() {
  const vw = document.documentElement.clientWidth, vh = innerHeight - table.offsetTop, n = GAMES.length;
  const side = vh < 440 && vw >= 560, wide = !side && vw >= 1200; // side: a phone on its side, the hand on the right
  const left = side ? vw * .5 : wide ? 255 : 0, right = wide ? vw - 255 : vw, room = right - left - 16;
  const cap = side ? vh * .52 : wide ? Math.min(vh * .4, 340) : 300;
  let w, m, a, rows = 1; // more rows once the edge of a card gets too thin to read or to tap
  for (; ; rows++) {
    m = Math.ceil(n / rows);
    a = m > 1 ? (wide ? 9 : 8) : 0;
    w = Math.min(cap, room / (1 + 1.4 * Math.sin(a * Math.PI / 180) + (m - 1) * .28));
    if (m === 1 || w >= 140) break;
  }
  const hgt = w * 1.4, rise = hgt * .91, shown = hgt * (wide || side ? .92 : .88);
  const step = m > 1 ? Math.min((room - w - hgt * Math.sin(a * Math.PI / 180)) / (m - 1), w * .8) : 0;
  pitch.style.setProperty("width", side ? left - 24 + "px" : null);
  pitch.style.setProperty("margin", side ? "0 0 0 12px" : null);
  const said = pitch.offsetHeight + 12, least = said + 116 + (rows - 1) * rise + shown;
  // On a tall screen a single row steps down: each card also lies lower than the one before, so the pictures look over its shoulder
  const drop = side || wide || m < 2 || rows > 1 ? 0 : Math.max(0, Math.min(w * .42, (vh - least - 6) / (m - 1)));
  const need = (rows - 1) * rise + shown + drop * (m - 1), height = Math.max(vh, side ? need + 20 : least);
  const top = height - need;
  const cards = GAMES.map((_, i) => {
    const row = Math.floor(i / m), of = Math.min(m, n - row * m), k = i % m;
    const t = of > 1 ? (k / (of - 1)) * 2 - 1 : 0, lean = m > 1 ? (of - 1) / (m - 1) : 0;
    return { x: (left + right) / 2 + (k - (of - 1) / 2) * step - w / 2, y: top + row * rise + k * drop + (drop > w * .1 ? 0 : t * t * lean * w * .09), r: t * a * lean };
  });
  // The face-down card: in the open felt between the words and the hand, or beside the hand on a wide table.
  const gap = side ? height - said - 16 : top - said - 8, jw = wide ? 205 : Math.max(178, Math.min(204, gap * 1.35)), jh = wide ? 146 : Math.max(84, Math.min(jw / 1.4, gap - 20));
  const join = wide ? { x: vw - 235, y: height - jh - 60, w: jw, h: jh, r: 5 }
    : { x: (side ? left / 2 : vw / 2) - jw / 2, y: said + (gap - jh) / 2, w: jw, h: jh, r: -4 };
  const pw = side ? left - 20 : Math.min(vw - 32, wide ? 480 : 360);
  L = { vw, vh, w, hgt, cards, join, height, top, side, wide, rows, play: { x: side ? 12 : (vw - pw) / 2, w: pw } };
}

/* ---- Pictures of cards ---- */
const seats = (g) => `${g.seats[0]} to ${g.seats[1]} players`;
const seat = (down, style) => h("svg", { class: down ? "down" : null, style }, h("use", { href: "#seat" }));
const face = (g) => h("span", { class: "face " + g.suit, "aria-hidden": "true" },
  h("span", { class: "strip" },
    h("span", { class: "index" }, h("b", null, g.name[0]), h("span", { class: "count" }, g.seats.join("-"))),
    h("span", { class: "words" }, h("span", { class: "name", style: { "font-size": Math.min(.125, 1.08 / g.name.length) + "em" } }, g.name), h("span", { class: "kind" }, g.kind))),
  g.art ? h("img", { class: "art", src: g.art, alt: "", draggable: "false" })
    : h("span", { class: "art pips" }, PIPS[Math.min(10, Math.max(2, g.seats[1]))].map(([x, y]) => seat(y > 50, { left: 20 + x * .6 + "%", top: 12 + y * .76 + "%" }))));

const view = () => [
  h("ul", { key: "hand", class: "hand" + (L.height <= L.vh ? " still" : ""), "aria-label": "Games", style: { "--w": L.w + "px", translate: `0 ${L.sink || 0}px` } }, GAMES.map((g, i) => {
    const c = L.cards[i];
    return h("li", { key: g.id }, h("button", { type: "button", id: "card-" + g.id, class: "card" + (S.open === g.id ? " gone" : ""), disabled: S.busy, "aria-label": `${g.name}, ${g.kind}, ${seats(g)}. Turn over`,
      style: { left: c.x + "px", top: c.y + "px", rotate: c.r + "deg", "--fx": L.vw / 2 - c.x - L.w / 2 + "px", "--fy": -c.y - L.hgt * 1.3 + "px", "--at": 60 + i * Math.min(110, 700 / GAMES.length) + "ms" },
      onclick: () => play(g.id), onpointerdown: grab }, face(g)));
  })),
  h("button", { key: "join", type: "button", id: "card-join", class: "turn" + (S.open === "join" ? " gone" : ""), disabled: S.busy,
    style: { left: L.join.x + "px", top: L.join.y + "px", width: L.join.w + "px", height: L.join.h + "px", rotate: L.join.r + "deg", "--fx": "0px", "--fy": -L.join.y - 260 + "px", "--at": "0ms", visibility: S.open === "join" || (S.open && L.covered) ? "hidden" : "visible" },
    onclick: () => play("join") }, h("span", null, "Join a friend", h("small", null, "Got a link or a code?"))),
  S.open ? middle() : null,
].filter(Boolean);

function middle() {
  const g = GAMES.find((x) => x.id === S.open), at = { left: L.play.x + "px", width: L.play.w + "px", top: (L.playTop ?? 0) + "px", "--w": L.play.w + "px" };
  const foot = (first) => h("p", { class: "foot" }, first, h("button", { type: "button", class: "home", onclick: () => back() }, "Put it back"));
  const note = S.wrong ? h("p", { id: "wrong", class: "note", role: "alert" }, S.wrong) : null;
  if (!g) return h("section", { key: "play-join", class: "play code", "aria-labelledby": "played", style: at },
    h("span", { class: "side was", "aria-hidden": "true" }),
    h("div", { class: "side up" }, h("form", { class: "panel", novalidate: true, onsubmit: join },
      h("h2", { id: "played", tabindex: "-1" }, "Join a friend"),
      h("label", { for: "code" }, "Paste their link or type the table code."),
      h("input", { id: "code", name: "code", type: "text", autocomplete: "off", autocapitalize: "none", spellcheck: "false", maxlength: "200", placeholder: "Link or code", enterkeyhint: "go",
        "aria-invalid": S.wrong ? "true" : null, "aria-describedby": S.wrong ? "wrong" : null, oninput: () => { if (S.wrong) { S.wrong = ""; render(); } } }),
      note, h("button", { type: "submit", class: "act", disabled: S.busy }, S.busy ? "Looking" : "Join the table"), foot(h("span")))));
  return h("section", { key: "play-" + g.id, class: "play " + g.suit, "aria-labelledby": "played", style: at },
    h("span", { class: "side was", "aria-hidden": "true" }, face(g)),
    h("div", { class: "side up" }, h("div", { class: "panel" },
      h("h2", { id: "played", tabindex: "-1" }, g.name),
      h("p", { class: "facts" }, `${g.kind}, ${seats(g)}`),
      h("ul", { class: "how" }, g.how.map((t) => h("li", null, t))),
      note, h("button", { type: "button", class: "act", disabled: S.busy, onclick: () => create(g) }, S.busy ? "Creating" : `Create a ${g.name} table`),
      foot(h("a", { href: g.page }, `Go to ${g.name}`)))));
}

/** Draws, then measures the card in the middle and lets the hand sink if they would touch. */
function render() {
  const settle = () => {
    const box = root.querySelector(".play");
    L.sink = 0; L.covered = false; delete L.playTop;
    if (box) {
      const tall = box.offsetHeight, free = L.side ? Math.min(L.height, L.vh) : L.top;
      L.playTop = Math.max(4, (free - tall) / 2);
      if (!L.side) L.sink = Math.max(0, L.playTop + tall + 12 + L.w * .06 - L.top);
      L.covered = L.play.x + L.play.w > L.join.x && L.playTop + tall > L.join.y;
    }
    table.style.setProperty("height", Math.max(L.height + (L.rows > 1 ? L.sink : 0), (L.playTop ?? 0) + (box?.offsetHeight ?? 0) + (L.side ? 8 : 110)) + "px");
  };
  pitch.classList.toggle("off", !!S.open); table.classList.toggle("tight", L.side); table.classList.toggle("wide", L.wide);
  patch(root, view()); settle(); patch(root, view());
}

/* ---- Moving cards ---- */
const spot = (id) => {
  if (id === "join") return { x: L.join.x + L.join.w / 2, y: L.join.y + L.join.h / 2, w: L.join.w, h: L.join.h, r: L.join.r };
  const c = L.cards[GAMES.findIndex((g) => g.id === id)];
  return { x: c.x + L.w / 2, y: c.y + L.hgt / 2 + (L.sink || 0), w: L.w, h: L.hgt, r: c.r };
};
/** A card leaves the hand for the middle and turns over on the way. from: where the finger let go of it. */
function play(id, from = spot(id)) {
  if (S.busy || S.open === id) return;
  if (S.open) back(false);
  S.open = id; S.wrong = ""; render();
  const box = root.querySelector(".play"), w = box.offsetWidth, tall = box.offsetHeight;
  // Straight away, inside the tap, or phones do not bring up the keyboard
  document.getElementById(id === "join" ? "code" : "played").focus({ preventScroll: true });
  const seen = scrollY; // the page may have been scrolled to a long hand
  scrollTo(0, 0);
  if (calm.matches) return;
  const dx = from.x - L.play.x - w / 2, dy = from.y - seen - L.playTop - tall / 2;
  const way = (k, turn, size = 1) => `perspective(1400px) translate(${dx * k}px, ${dy * k}px) rotate(${from.r * k}deg) scale(${(1 + (from.w / w - 1) * k) * size}, ${(1 + (from.h / tall - 1) * k) * size}) rotateY(${turn}deg)`;
  box.animate([{ transform: way(1, 180), easing: "cubic-bezier(.5, 0, .8, .7)" }, { transform: way(.4, 90, 1.08), offset: .46, easing: "cubic-bezier(.2, .4, .3, 1)" }, { transform: way(0, 0) }], { duration: 460 });
}
/** The card in the middle goes home. */
function back(focus = true) {
  if (!S.open || S.busy) return;
  const id = S.open, w = L.play.w, tall = root.querySelector(".play").offsetHeight, x = L.play.x + w / 2, y = L.playTop + tall / 2;
  S.open = null; S.wrong = ""; render();
  const el = document.getElementById("card-" + id), to = spot(id);
  if (focus) el.focus({ preventScroll: true });
  if (!calm.matches) fly(el, x - to.x, y - to.y, to.r, `scale(${Math.min(1.6, w / to.w)}) rotateY(90deg)`, 260);
}
/** From an offset on the felt to where the element lies. Its own turn is undone first, so the offset is in screen directions. */
const fly = (el, dx, dy, r, also, ms) => el.animate([{ transform: `perspective(1400px) rotate(${-r}deg) translate(${dx}px, ${dy}px) ${also}` }, { transform: `perspective(1400px) rotate(${-r}deg) rotate(${r}deg)` }], { duration: ms, easing: EASE });

/* Dragging: the card follows the finger. Let go above the hand and it is played, otherwise it slides home. */
let dragged = false;
function grab(e) {
  dragged = false;
  if (e.button || S.busy || (e.pointerType !== "mouse" && L.height > L.vh)) return;
  const el = e.currentTarget, id = el.id.slice(5), x0 = e.clientX, y0 = e.clientY;
  let dx = 0, dy = 0;
  const move = (m) => {
    if (m.pointerId !== e.pointerId) return;
    dx = m.clientX - x0; dy = m.clientY - y0;
    if (!dragged && Math.hypot(dx, dy) < 9) return;
    if (!dragged) { dragged = true; el.setPointerCapture(e.pointerId); el.classList.add("held"); }
    el.style.setProperty("translate", `${dx}px ${dy}px`);
  };
  const done = (u) => {
    if (u.pointerId !== e.pointerId) return;
    el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", done); el.removeEventListener("pointercancel", done);
    if (!dragged) return;
    el.style.removeProperty("translate"); el.classList.remove("held");
    const s = spot(id);
    if (u.type === "pointerup" && dy < -50) play(id, { ...s, x: s.x + dx, y: s.y + dy });
    else if (!calm.matches) fly(el, dx, dy, s.r, `rotate(${s.r}deg)`, 200);
    setTimeout(() => { dragged = false; }); // after the click that follows a drag
  };
  el.addEventListener("pointermove", move); el.addEventListener("pointerup", done); el.addEventListener("pointercancel", done);
}
root.addEventListener("click", (e) => { if (dragged) { e.stopPropagation(); e.preventDefault(); } }, true);
addEventListener("keydown", (e) => { if (e.key === "Escape") back(); });

/* ---- Tables ---- */
const say = (text) => { S.busy = false; S.wrong = text; render(); };
async function create(g) {
  if (S.busy) return;
  S.busy = true; S.wrong = ""; render();
  try {
    const res = await fetch("/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ game: g.id }) });
    const made = await res.json().catch(() => ({}));
    if (!res.ok || !ID.test(made.id)) throw new Error(made.error || "");
    location.href = g.table + made.id;
  } catch (e) {
    say(e.message && !(e instanceof TypeError) ? e.message : "Could not create a table. Try again.");
    root.querySelector(".act").focus();
  }
}
// Coming back with the browser's back button must not leave the buttons switched off.
addEventListener("pageshow", (e) => { if (e.persisted) { S.busy = false; render(); } });

/** A table code out of what was typed or pasted: the code itself, or one of this site's own table links.
 *  A link wins over a bare code, so "Come play https://here/r/abcd2345" works. Null for anything else. */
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
  if (S.busy) return;
  const input = document.getElementById("code");
  const fail = (text) => { say(text); input.focus(); };
  if (!input.value.trim()) return fail("Paste a table link or code first.");
  const id = codeFrom(input.value);
  if (!id) return fail("That is not a table link or code from this site.");
  S.busy = true; S.wrong = ""; render();
  try {
    const res = await fetch("/api/rooms/" + id);
    if (res.status === 404) return fail("That table is gone, or the code is wrong.");
    const found = res.ok ? await res.json() : null, g = GAMES.find((x) => x.id === found?.game);
    if (!g) return fail("Could not open that table. Try again.");
    location.href = g.table + id;
  } catch { fail("Could not reach the tables. Try again."); }
}

const place = () => { layout(); render(); };
place();
document.fonts.ready.then(place);
let last = innerWidth;
addEventListener("resize", () => {
  if (S.open === "join" && innerWidth === last) return; // only the phone's keyboard coming or going
  last = innerWidth; place();
});
