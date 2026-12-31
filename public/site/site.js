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
    const r = await fetch("/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(kind ? { game, settings: { game: kind, ...(tour ? { tour } : null), ...(tour && kind === "every" ? { stack: 5000, levelTime: 10, rebuys: 3, late: 4, paid: 3 } : null) } } : { game }) }), d = await r.json();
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
