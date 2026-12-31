// The two things these pages can do: make a table, and find one by its link or code.
const TABLE = { bluff: "/r/", blackjack: "/b/", poker: "/p/", teenpatti: "/t/", dice: "/d/" };
const box = document.getElementById("say"), create = document.getElementById("create"), join = document.getElementById("join");
let timer;
function say(text) { box.textContent = text; box.hidden = false; clearTimeout(timer); timer = setTimeout(() => { box.hidden = true; }, 6000); }
const trouble = (e) => say(e instanceof TypeError || !e.message ? "Cannot reach the site. Check your connection and try again." : e.message);

create?.addEventListener("click", async () => {
  if (create.disabled) return;
  const game = document.body.dataset.game, kind = document.querySelector("#kinds input:checked")?.value, tour = document.querySelector("#ways input:checked")?.value === "tour";
  create.disabled = true; create.textContent = "Creating";
  try {
    const r = await fetch("/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(kind ? { game, settings: { game: kind, ...(tour ? { tour } : null), ...(tour && kind === "every" ? JSON.parse(create.dataset.every) : null) } } : { game }) }), d = await r.json();
    if (!r.ok) throw new Error(d.error);
    location.href = TABLE[game] + d.id;
  } catch (e) { create.disabled = false; create.textContent = "Create a table"; trouble(e); }
});
// Coming back with the browser's own button: the page may still be as it was left.
addEventListener("pageshow", () => { if (create) { create.disabled = false; create.textContent = "Create a table"; } });

join?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = join.elements.code.value.trim().toLowerCase().replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").pop();
  if (!code) { join.elements.code.focus(); return say("Paste the link or the code first."); }
  if (!/^[a-hjkmnp-z2-9]{8}$/.test(code)) return say("That is not a table code. It has 8 letters and numbers.");
  try {
    const r = await fetch("/api/rooms/" + code), d = await r.json();
    if (!r.ok) throw new Error(r.status === 404 ? "No table has that code. It may have closed." : d.error);
    location.href = TABLE[d.game] + code;
  } catch (err) { trouble(err); }
});

// The Poker page: one kind of game at a time, and the table as it will be opened.
const kinds = document.getElementById("kinds");
if (kinds) {
  const tabs = document.querySelector(".tabs"), at = (id) => document.getElementById(id), groups = [...kinds.children];
  const show = (n) => { groups.forEach((g, i) => g.classList.toggle("on", i === n)); for (const b of tabs.children) b.setAttribute("aria-pressed", String(+b.dataset.tab === n)); };
  const tell = () => {
    const kind = kinds.querySelector("input:checked"), tour = document.querySelector("#ways input:checked").value === "tour", way = tour ? (kind.value === "every" ? "every" : "tour") : "cash";
    at("t-game").textContent = kind.dataset.name; at("t-most").textContent = `2 to ${kind.dataset.most}`;
    at("t-way").textContent = tour ? "Tournament" : "Cash game";
    at("picked").firstElementChild.textContent = kind.dataset.name; at("picked").lastElementChild.textContent = tour ? "Tournament" : "Cash game";
    for (const d of document.querySelectorAll("[data-lines]")) d.hidden = d.dataset.lines !== way;
  };
  tabs.hidden = false; kinds.classList.add("tabbed");
  tabs.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) show(+b.dataset.tab); });
  document.addEventListener("change", tell); addEventListener("pageshow", () => { tell(); show(groups.findIndex((g) => g.querySelector("input:checked"))); });
}
