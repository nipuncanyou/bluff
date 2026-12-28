// What a first-time player is told, at the moments a play review found confusing.
import { setup, room, openFixture, audit } from "./ui-kit.mjs";
const k = await setup();
let bad = 0;
const check = (n, ok, more = "") => { if (!ok) bad++; console.log(ok ? "ok " : "BAD", n, more); };
const HAND = ["KS0", "KH0", "4C0", "7D0", "7S0", "9H0"];
const make = (g, seats = {}, extra = {}) => { const r = room(4, { rank: "K", hand: 6, counts: [6, 9, 9, 9], can: {}, ...g }, extra); if (r.game.hand) r.game.hand = g.mine || HAND; for (const [i, x] of Object.entries(seats)) Object.assign(r.game.players[i], x); return r; };
const kings = { id: 1, playerId: "p1", count: 1, rank: "K" };
const mine = { turnId: "p0", can: { play: true, pass: true, call: true }, plays: [kings] };
await Promise.all([[375, 812], [375, 640], [320, 568], [1280, 640]].map(async ([width, height]) => {
  const at = `${width}x${height}`;
  const p = await openFixture(k.browser, k.base, { width, height }, () => make({ turnId: "p0", rank: null, isLead: true, can: { play: true } }));
  const state = async (r) => { p.sock.send(JSON.stringify({ t: "state", now: Date.now(), room: r })); await p.waitForTimeout(250); };
  const event = (e) => p.sock.send(JSON.stringify({ t: "event", event: e }));
  const has = async (sel, re) => { const t = await p.locator(sel).first().innerText().catch(() => "(none)"); return [re.test(t.replace(/\s+/g, " ")), t.replace(/\s+/g, " ")]; };
  const say = async (n, sel, re) => { const [ok, t] = await has(sel, re); check(`${at} ${n}`, ok, ok ? "" : t); };
  const clean = async (n) => { const f = await audit(p, true); check(`${at} ${n} layout`, !f.length, f.join(" | ")); };

  await say("lead: one instruction, lying allowed", ".claim", /You lead, true or not pick cards/i); await clean("lead");
  await p.screenshot({ path: `test/shots/first-lead-${at}.png` });

  await state(make(mine));
  const box = await p.getByRole("button", { name: "Pick my ks" }).boundingBox();
  await p.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2); await p.waitForTimeout(150);
  check(`${at} double tap keeps the pick`, (await p.locator(".hand .card.on").count()) === 2, `${await p.locator(".hand .card.on").count()} picked`);
  await p.screenshot({ path: `test/shots/first-picked-${at}.png` }); await clean("picked");
  await p.getByRole("button", { name: "Clear picked cards" }).click(); check(`${at} clear`, (await p.locator(".hand .card.on").count()) === 0);

  await state(make(mine, { 1: { status: "pending", count: 0 } }));
  await say("last cards warning", ".call", /Call now or they go out/i); check(`${at} warning not cut`, await p.locator('.call .words span').evaluate((e) => e.scrollWidth <= e.clientWidth)); await clean("warning");
  await p.screenshot({ path: `test/shots/first-last-${at}.png` });

  await state(make({ ...mine, can: { play: true, pass: true, call: false } }, { 1: { status: "left", count: 0 } }));
  await say("left player's play", ".dock .idle", /Riya left the game Nobody can call/i);

  event({ type: "timeout", playerId: "p0" }); event({ type: "play", playerId: "p0", count: 1, rank: "K", playId: 2 });
  await state(make({ turnId: "p1", plays: [kings, { id: 2, playerId: "p0", count: 1, rank: "K" }], mine: HAND.slice(1) }));
  await p.waitForTimeout(400); check(`${at} timeout is explained`, (await p.getByText("Time ran out. 1 King was played for you.").count()) > 0);
  event({ type: "timeout", playerId: "p2" }); event({ type: "pass", playerId: "p2" }); await p.waitForTimeout(3000);
  check(`${at} others' timeouts are not yours`, (await p.locator(".notice:visible").count()) === 0 || !/Time ran/.test(await p.locator(".notice").first().innerText()));

  event({ type: "aside", count: 2 }); await state(make({ turnId: "p1", rank: null, isLead: true, asideCount: 2, mine: HAND.slice(1) })); await p.waitForTimeout(350);
  await say("all passed", ".moment", /Everyone passed pile is gone/i);
  await p.waitForTimeout(1500);

  // The last reveal: nothing about the result until the verdict has landed.
  await state(make(mine, { 2: { status: "out", place: 1, count: 0 }, 3: { status: "out", place: 2, count: 0 }, 1: { status: "pending", count: 0 } }));
  await state(make({ phase: "reveal", reveal: { callerId: "p0", playerId: "p1", rank: "K", cards: ["KS1"], bluff: false, takerId: "p0", taken: 1, endsAt: Date.now() + 5000 } }, { 1: { status: "out", place: 3, count: 0 }, 2: { status: "out", place: 1, count: 0 }, 3: { status: "out", place: 2, count: 0 } }));
  await say("no early game over", ".status strong", /Next round/i); await p.waitForTimeout(2000);
  await say("then game over", ".status strong", /Game over/i); await say("results next", ".dock .idle", /Results are next/i);

  const over = make({ phase: "over", results: [["p1", 1, 0], ["p0", 2, 5], ["p2", 3, 0]].map(([id, place, cards]) => ({ id, name: { p0: "Aarav", p1: "Riya", p2: "Dev" }[id], place, cards })) }, { 2: { status: "left", count: 0 } });
  await state(over);
  check(`${at} quitter is not a finisher`, /3rd\s*Dev\s*Left early/i.test(await p.locator(".results ol").innerText()));
  await p.getByRole("button", { name: "Remove Riya" }).click(); await p.waitForTimeout(100);
  check(`${at} remove asks first`, !p.sent.some((m) => m.t === "kick")); await p.getByRole("button", { name: "Yes, remove Riya" }).click();
  check(`${at} then removes`, p.sent.some((m) => m.t === "kick" && m.id === "p1"));
  check(`${at} no page errors`, !p.problems.length, p.problems.join(" | "));
  await p.context().close();
}));
await k.done();
process.exit(bad ? 1 : 0);
