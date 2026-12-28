// Seat photos through the real picker: node test/ui-photo.mjs <picture>
import { setup, watch } from "./ui-kit.mjs";
const k = await setup();
let bad = 0;
const check = (n, ok, more = "") => { if (!ok) bad++; console.log(ok ? "ok " : "BAD", n, more); };
const mk = async (w, h) => { const c = await k.browser.newContext({ viewport: { width: w, height: h }, isMobile: w < 1000, hasTouch: w < 1000, deviceScaleFactor: 2 }); const p = await c.newPage(); p.problems = watch(p); return p; };
const [a, b] = [await mk(375, 812), await mk(1280, 640)];
let file = process.argv[2];
if (!file) { const t = await mk(300, 600); await t.goto(k.base + "/bluff"); file = { name: "x.png", mimeType: "image/png", buffer: await t.screenshot() }; await t.context().close(); }
const sit = async (p, n) => { await p.locator("#name").fill(n); await p.getByRole("button", { name: "Sit down" }).click(); await p.locator(".players li b", { hasText: n }).waitFor(); };
const loaded = (p, sel) => p.waitForFunction((s) => { const e = document.querySelector(s); return e && e.complete && e.naturalWidth === 112; }, sel, { timeout: 5000 }).then(() => true, () => false);
const choose = async (p, f) => { const [c] = await Promise.all([p.waitForEvent("filechooser"), p.getByRole("button", { name: /Add photo|Change photo/ }).click()]); await c.setFiles(f); };
await a.goto(k.base + "/bluff"); await a.getByRole("button", { name: "Create a table" }).click(); await a.waitForURL(/\/r\//); await sit(a, "Big Daddy");
await b.goto(a.url()); await sit(b, "Riya");
await choose(a, file);
check("own photo shows", await loaded(a, ".players .photo")); check("friend sees it", await loaded(b, ".players .photo"));
await a.waitForTimeout(200); await a.screenshot({ path: "test/shots/ph-lobby.png" });
await choose(b, { name: "x.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a picture") });
await b.getByText("did not open").first().waitFor(); check("a broken file is explained", true);
await a.reload(); check("still there after refresh", await loaded(a, ".players .photo"));
for (let i = 0; i < 2; i++) { await a.getByRole("button", { name: "Add a bot" }).click(); await a.waitForTimeout(150); }
await a.getByRole("button", { name: "Start game" }).click(); await b.locator(".hand button").first().waitFor();
check("on the seat in the game", await loaded(b, ".seat .photo")); await b.waitForTimeout(1800); await b.screenshot({ path: "test/shots/ph-game.png" });
const url = await b.locator(".seat .photo").getAttribute("src");
// A new table: the photo comes back by itself.
const c = await a.context().newPage(); c.problems = watch(c);
await c.goto(k.base + "/bluff"); await c.getByRole("button", { name: "Create a table" }).click(); await c.waitForURL(/\/r\//); await sit(c, "Big Daddy");
check("remembered at the next table", await loaded(c, ".players .photo"));
await c.getByRole("button", { name: "Menu" }).click(); await c.getByRole("button", { name: "Take your photo off" }).click(); await c.waitForTimeout(300);
await c.screenshot({ path: "test/shots/ph-menu.png" });
check("taken off", (await c.locator(".photo").count()) === 0); check("and forgotten on the device", !(await c.evaluate(() => localStorage.getItem("bluff.photo"))));
check("other tables untouched", (await b.request.get(k.base + url)).status() === 200);
const noise = [a, b, c].flatMap((p) => p.problems); check("console is clean", !noise.length, noise.join(" | "));
await k.done(); process.exit(bad ? 1 : 0);
