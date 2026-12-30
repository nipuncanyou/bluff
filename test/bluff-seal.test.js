import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Room, Rooms } from "../src/rooms.js";
import { checkShoe } from "../src/fair.js";

test("Bluff: the seal goes out before the cards, and the deck stays secret until the game is over", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "bluff-seal-")), rooms = new Rooms({ dataDir: dir });
  try {
    const room = new Room(rooms, "abcdefgh", {}), got = [], ids = ["a", "b", "c"];
    for (const id of ids) { const m = { id, send: (t) => got.push({ id, text: t }) }; room.members.add(m); assert.equal(room.handle(m, { t: "sit", name: "P" + id }), undefined); }
    const [host] = room.members;
    assert.match(room.handle(host, { t: "rename", name: "Bot Asha" }), /only for bots/);
    got.length = 0;
    assert.equal(room.handle(host, { t: "start" }), undefined);
    assert.equal(JSON.parse(got[0].text).t, "seal");
    assert.ok(checkShoe(room.fair));
    const n = ids.length, lead = ids.indexOf(room.game.leaderId);
    ids.forEach((id, i) => assert.deepEqual([...room.game.players[i].hand].sort(), room.fair.cards.filter((_, k) => (lead + k) % n === i).sort()));
    for (const id of [...ids, "watcher"]) { const text = JSON.stringify(room.view(id)); assert.ok(!text.includes(room.fair.salt)); assert.equal(room.view(id).fair.last, null); }
    assert.ok(got.every((x) => !x.text.includes(room.fair.salt)));
    const again = Room.fromJSON(rooms, JSON.parse(JSON.stringify(room)));
    assert.equal(again.fair.seal, room.fair.seal);
    room.game.phase = "over"; room.game.results = [];
    assert.equal(room.view("a").fair.last.salt, room.fair.salt);
    for (const r of [room, again]) { clearTimeout(r.sendTimer); clearTimeout(r.timer); r.members.clear(); }
  } finally { clearInterval(rooms.sweeper); rmSync(dir, { recursive: true, force: true }); }
  setTimeout(() => process.exit(), 50).unref();
});
