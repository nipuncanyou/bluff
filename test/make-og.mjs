// Draws public/og.png, the picture shown when a table link is shared.
import { setup } from "./ui-kit.mjs";
const k = await setup();
const p = await (await k.browser.newContext({ viewport: { width: 1200, height: 630 }, reducedMotion: "reduce" })).newPage();
await p.goto(k.base + "/bluff"); await p.evaluate(() => document.fonts.ready);
await p.addStyleTag({ url: "/style.css" });
await p.evaluate(() => {
  const s = document.querySelector(".sample"), h = document.querySelector("h1"), home = document.querySelector(".home");
  home.replaceChildren(h, s);
  const set = (el, o) => Object.assign(el.style, o);
  set(home, { display: "block", padding: "0", margin: "0", maxWidth: "none", height: "630px", position: "relative", overflow: "hidden", background: "var(--table)" });
  set(h, { fontSize: "262px", position: "absolute", left: "0", right: "0", textAlign: "center", top: "34px", margin: "0", padding: "0" });
  set(s, { position: "absolute", left: "0", right: "0", top: "290px" }); s.style.setProperty("--cw", "250px"); s.querySelector("p").remove();
});
await p.waitForTimeout(300);
await p.screenshot({ path: new URL("../public/og.png", import.meta.url).pathname });
await k.done();
