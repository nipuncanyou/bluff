// Many tables at once, straight on the server, no browser: no phase may last longer than its clock allows.
//   node test/bj-hang.mjs [seconds] [tables]
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import WebSocket from "ws";
import { startServer } from "../src/server.js";
const secs = Number(process.argv[2] ?? 60), tables = Number(process.argv[3] ?? 14), dataDir = mkdtempSync(path.join(tmpdir(), "bj-hang-")), server = await startServer({ port: 0, dataDir });
const faults = [], base = `localhost:${server.port}`, socks = []; let rounds = 0;
async function table(n) {
  const { id } = await (await fetch(`http://${base}/api/rooms`, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"game":"blackjack"}' })).json();
  let key = "", since = Date.now(), log = [], state = null;
  const person = (name, turn) => new Promise((ok) => {
    const ws = new WebSocket(`ws://${base}/ws?room=${id}`), send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)); let done = "";
    socks.push(ws); ws.on("error", (e) => faults.push(e.message)); ws.on("open", () => send({ t: "hello" }));
    ws.on("message", (raw) => {
      const m = JSON.parse(raw); if (m.t === "welcome") send({ t: "sit", name }); if (m.t === "error" || m.error) log.push(`${name}: ${m.text ?? m.message ?? m.error}`);
      if (m.t !== "state") return; ok(send); const g = m.room.game, me = g.players.find((p) => p.id === m.room.youId); if (!me) return;
      const k = [g.round, g.phase, g.turn?.id, g.turn?.h, g.dealer.length, g.dealer.includes(null), g.can.deal, g.players.map((p) => p.hands.map((h) => h.cards.length)), me.bet, me.said].join();
      if (name === "Nia") { state = g; if (k !== key) { if (g.phase === "bet" && !key.includes(",bet,")) rounds++; log.push(`${((Date.now() - since) / 1000).toFixed(1)}s ${key}`); key = k; since = Date.now(); } }
      if (done === k) return; done = k; setTimeout(() => turn(g, me, send), 60 + Math.random() * 500);
    });
  });
  const play = (g, me, send) => { if (g.can.insure) send({ t: "insure", yes: Math.random() < 0.5 }); else if (g.can.hit) send({ t: "act", move: g.can.split ? "split" : Math.random() < 0.5 ? "hit" : "stand" }); };
  const nia = await person("Nia", (g, me, send) => { if (n % 2 && g.can.dealer && !g.dealerId) send({ t: "dealer", on: true }); else if (g.can.deal) send({ t: "deal" }); else if (g.can.rebuy) send({ t: "rebuy" }); else if (g.phase === "bet" && !me.bet && g.dealerId !== me.id && Math.random() < 0.8) send({ t: "bet", amount: 10, hands: 1 + n % 3, pair: 10, three: 0 }); else play(g, me, send); });
  // Dev often sits a round out.
  await person("Dev", (g, me, send) => { if (g.phase === "bet" && !me.bet && Math.random() < 0.3) send({ t: "bet", amount: 10, hands: 2 }); else play(g, me, send); });
  nia({ t: "addBot" }); nia({ t: "addBot" });
  let told = false; const t = setInterval(() => { const age = Date.now() - since; if (age > 32000 && !told && (state?.phase !== "bet" || state.players.some((p) => p.bet))) { told = true; faults.push(`table ${n} stood still ${age} ms in ${key}\n   ${log.slice(-8).join("\n   ")}`); } }, 500); t.unref();
}
await Promise.all(Array.from({ length: tables }, (_, n) => table(n)));
await new Promise((r) => setTimeout(r, secs * 1000));
console.log(rounds, "rounds at", tables, "tables"); console.log(faults.length ? "FAULTS\n" + faults.join("\n") : "Never stood still");
socks.forEach((s) => s.terminate()); await server.close(); rmSync(dataDir, { recursive: true, force: true }); process.exit(faults.length ? 1 : 0);
