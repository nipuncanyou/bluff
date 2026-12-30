// HTTP and WebSocket front door. Checks everything that comes in, then hands it to rooms.js.
import http from "node:http";
import { realpathSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { BlackjackRoom } from "./blackjack-room.js";
import { DiceRoom } from "./dice-room.js";
import { PokerRoom } from "./poker-room.js";
import { TeenpattiRoom } from "./teenpatti-room.js";
import { MAX_OPEN, MAX_SOCKETS, Room, Rooms, makeClock, newToken, validToken } from "./rooms.js";

const PUBLIC = fileURLToPath(new URL("../public/", import.meta.url));
const MAX_BYTES = 8 * 1024;
const HELLO_WAIT = 10_000;
const HEARTBEAT = 20_000;
const MAX_BUFFER = 256 * 1024;
const MAX_CLIENTS = 800; // with MAX_BUFFER this keeps slow readers inside 512 MB of memory
const MAX_PER_IP = 150; // a whole hostel can share one address
const MAX_TABS = 8; // sockets for one player at one table
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".woff": "font/woff", ".txt": "text/plain; charset=utf-8",
};

/** Browsers always send Origin on WebSockets; it must name the host they connected to. */
function originOk(req) {
  const origin = req.headers.origin;
  if (origin === undefined) return true; // not a browser
  try {
    const from = new URL(origin);
    // Parsing Host with the same scheme drops a default port from both sides.
    return /^https?:$/.test(from.protocol) && new URL(`${from.protocol}//${req.headers.host}`).host === from.host;
  } catch {
    return false;
  }
}

/** The visitor's address, or null when there is nothing to tell people apart by (local use).
 *  Proxy headers count only when the proxy itself is on a private network, as on Render. */
function visitor(req) {
  const peer = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
  if (!/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|f[cd])/i.test(peer)) return peer;
  const said = req.headers["cf-connecting-ip"] ?? req.headers["x-forwarded-for"]?.split(",")[0];
  return said?.trim().slice(0, 64) || null;
}

function securityHeaders(req) {
  // Older Safari does not count ws: as 'self', so the host is named as well.
  const host = /^[a-z0-9.-]+(:\d{1,5})?$/i.test(req.headers.host ?? "") ? ` ws://${req.headers.host} wss://${req.headers.host}` : "";
  const headers = {
    "Content-Security-Policy": `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; manifest-src 'self'; connect-src 'self'${host}; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  };
  if (req.headers["x-forwarded-proto"] === "https") headers["Strict-Transport-Security"] = "max-age=31536000";
  return headers;
}

function reply(req, res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Length": Buffer.byteLength(body), "Cache-Control": "no-store", ...headers });
  res.end(req.method === "HEAD" ? undefined : body);
}
const replyJson = (req, res, status, value, headers) =>
  reply(req, res, status, JSON.stringify(value), { "Content-Type": TYPES[".json"], ...headers });

/** Turns a URL path into a file inside public, or null. */
function publicFile(pathname) {
  let name;
  try { name = decodeURIComponent(pathname); } catch { return null; }
  if (name.includes("\0") || name.includes("\\")) return null;
  if (name.split("/").some((part) => part.startsWith("."))) return null;
  const file = path.join(PUBLIC, name);
  return file.startsWith(PUBLIC) ? file : null;
}

async function serveFile(req, res, file) {
  const type = file && TYPES[path.extname(file)];
  let info = null;
  if (type) info = await stat(file).catch(() => null);
  if (!info?.isFile()) return reply(req, res, 404, "Not found", { "Content-Type": TYPES[".txt"] });
  const etag = `"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}"`;
  const headers = { "Cache-Control": type.startsWith("font/") ? "public, max-age=604800" : "no-cache", ETag: etag };
  if (req.headers["if-none-match"] === etag) { res.writeHead(304, headers); return res.end(); }
  reply(req, res, 200, await readFile(file), { "Content-Type": type, ...headers });
}

/** Reads a small body. Resolves null when it is too big, leaving the request open so we can answer. */
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size <= MAX_BYTES) return chunks.push(chunk);
      resolve(null);
      if (size > 1024 * 1024) req.destroy();
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
    req.on("close", () => reject(new Error("request closed early")));
  });
}

async function createRoom(req, res, rooms, mayCreate) {
  if (!originOk(req)) return replyJson(req, res, 403, { error: "Wrong origin." });
  if (!mayCreate(visitor(req))) return replyJson(req, res, 429, { error: "Too many new tables from here. Wait a minute." });
  const text = await readBody(req);
  if (text === null) return replyJson(req, res, 413, { error: "That request is too big." }, { Connection: "close" });
  let body = {};
  if (text.trim()) {
    try { body = JSON.parse(text); } catch { return replyJson(req, res, 400, { error: "That is not valid JSON." }); }
  }
  const room = rooms.create(body?.settings, ["blackjack", "poker", "teenpatti", "dice"].includes(body?.game) ? body.game : "bluff");
  if (!room) return replyJson(req, res, 503, { error: "The server is full. Try again later." });
  replyJson(req, res, 201, { id: room.id });
}

async function onRequest(req, res, rooms, mayCreate) {
  for (const [k, v] of Object.entries(securityHeaders(req))) res.setHeader(k, v);
  // Taken from the raw target: URL parsing would quietly resolve ".." first.
  const pathname = req.url.split(/[?#]/, 1)[0];
  if (pathname === "/api/rooms") {
    if (req.method !== "POST") return replyJson(req, res, 405, { error: "Use POST." }, { Allow: "POST" });
    return createRoom(req, res, rooms, mayCreate);
  }
  // Which game a table code belongs to, so the home page can send a pasted code to the right place.
  const code = /^\/api\/rooms\/([a-hjkmnp-z2-9]{8})$/.exec(pathname);
  if (code) {
    if (req.method !== "GET" && req.method !== "HEAD") return replyJson(req, res, 405, { error: "Use GET." }, { Allow: "GET, HEAD" });
    const room = rooms.get(code[1]);
    return room ? replyJson(req, res, 200, { game: room.constructor.kind }) : replyJson(req, res, 404, { error: "No table has that code." });
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    return reply(req, res, 405, "Method not allowed", { "Content-Type": TYPES[".txt"], Allow: "GET, HEAD" });
  }
  if (pathname === "/healthz") return reply(req, res, 200, "ok", { "Content-Type": TYPES[".txt"] });
  if (pathname === "/") return serveFile(req, res, path.join(PUBLIC, "home/index.html"));
  if (/^\/fair\/?$/.test(pathname)) return serveFile(req, res, path.join(PUBLIC, "fair/index.html"));
  if (/^\/bluff\/?$/.test(pathname) || /^\/r\/[^/]+\/?$/.test(pathname)) return serveFile(req, res, path.join(PUBLIC, "index.html"));
  if (/^\/blackjack\/?$/.test(pathname) || /^\/b\/[^/]+\/?$/.test(pathname)) return serveFile(req, res, path.join(PUBLIC, "blackjack/index.html"));
  if (/^\/poker\/?$/.test(pathname) || /^\/p\/[^/]+\/?$/.test(pathname)) return serveFile(req, res, path.join(PUBLIC, "poker/index.html"));
  if (/^\/dice\/?$/.test(pathname) || /^\/d\/[^/]+\/?$/.test(pathname)) return serveFile(req, res, path.join(PUBLIC, "dice/index.html"));
  if (/^\/teenpatti\/?$/.test(pathname) || /^\/t\/[^/]+\/?$/.test(pathname)) return serveFile(req, res, path.join(PUBLIC, "teenpatti/index.html"));
  // Seat photos: only for people who know the table and the photo's own random key.
  const seat = /^\/photo\/([a-z2-9]{8})\/([A-Za-z0-9_-]{22})$/.exec(pathname);
  if (seat) {
    const photo = [...(rooms.get(seat[1])?.photos.values() ?? [])].find((p) => p.key === seat[2]);
    if (!photo) return reply(req, res, 404, "Not found", { "Content-Type": TYPES[".txt"] });
    return reply(req, res, 200, photo.data, { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=300", "X-Robots-Tag": "noindex" });
  }
  return serveFile(req, res, publicFile(pathname));
}

/** Refills at rate per second up to burst. */
function bucket(rate, burst) {
  let left = burst;
  let at = performance.now();
  return () => {
    const now = performance.now();
    left = Math.min(burst, left + ((now - at) / 1000) * rate);
    at = now;
    if (left < 1) return false;
    left--;
    return true;
  };
}

function onSocket(ws, room) {
  const say = (msg) => member.send(JSON.stringify(msg));
  const member = {
    id: null,
    send(text) {
      if (ws.readyState !== ws.OPEN) return;
      if (ws.bufferedAmount > MAX_BUFFER) return ws.terminate(); // not reading; it can reconnect
      ws.send(text);
    },
  };
  ws.on("error", () => {}); // oversized or broken frames; ws closes the socket itself
  if (!room) { say({ t: "noroom" }); return ws.close(4004, "no room"); }
  const full = () => {
    say({ t: "error", message: "This table has too many people connected." });
    ws.close(4008, "room full");
  };
  // Room is kept for people with a seat: a crowd of onlookers makes way for them.
  if (room.sockets >= MAX_OPEN) {
    const onlooker = [...room.open].find((o) => !room.seat(o.member.id));
    if (!onlooker) return full();
    room.drop(onlooker);
  }
  const link = { member, ws };
  room.open.add(link);
  room.sockets++;
  const helloTimer = setTimeout(() => ws.terminate(), HELLO_WAIT);
  const mayTalk = bucket(10, 30);
  const mayChat = bucket(1, 5);
  const mayPhoto = bucket(0.2, 4);
  const mayReact = bucket(0.5, 3);
  const mayRename = bucket(0.2, 4);
  let strikes = 0;

  ws.alive = true;
  ws.on("pong", () => { ws.alive = true; });
  ws.on("close", () => {
    clearTimeout(helloTimer);
    room.open.delete(link);
    room.sockets = room.open.size;
    try { room.leave(member); } catch (err) { console.error("leave failed", err); }
  });
  ws.on("message", (data, isBinary) => {
    if (ws.readyState !== ws.OPEN) return;
    if (!mayTalk()) {
      if (strikes++ === 0) say({ t: "error", message: "Slow down a little." });
      if (strikes > 100) ws.close(1008, "too many messages");
      return;
    }
    strikes = 0;
    try {
      let msg = null;
      if (!isBinary) try { msg = JSON.parse(data.toString("utf8")); } catch { /* handled below */ }
      if (msg === null || typeof msg !== "object" || typeof msg.t !== "string") {
        return say({ t: "error", message: "That message is not valid." });
      }
      if (msg.t === "hello") {
        if (member.id) return say({ t: "error", message: "Already connected." });
        clearTimeout(helloTimer);
        const token = validToken(msg.token) ? msg.token : newToken();
        const id = room.idFor(token);
        if (!room.seat(id) && room.members.size >= MAX_SOCKETS) return full();
        const mine = [...room.open].filter((o) => o.member.id === id);
        if (mine.length >= MAX_TABS) room.drop(mine[0]);
        return room.join(member, token);
      }
      if (!member.id) return say({ t: "error", message: "Say hello first." });
      if (msg.t === "chat" && !mayChat()) return say({ t: "error", message: "Slow down a little." });
      if (msg.t === "react" && !mayReact()) return; // extra taps are dropped quietly
      if (msg.t === "photo" && !mayPhoto()) return say({ t: "error", message: "Slow down a little." });
      if (msg.t === "rename" && !mayRename()) return say({ t: "error", message: "Slow down a little." });
      const error = room.handle(member, msg);
      if (error) say({ t: "error", message: error });
    } catch (err) {
      console.error(`room ${room.id}: message failed`, err);
      say({ t: "error", message: "Something went wrong with that. Try again." });
    }
  });
}

/** speed is for tests: 50 makes every game clock run 50 times faster. */
export async function startServer({ port = 4900, dataDir = "./data", speed = 1 } = {}) {
  const rooms = new Rooms({ dataDir, clock: makeClock(speed), kinds: [Room, BlackjackRoom, PokerRoom, TeenpattiRoom, DiceRoom] });
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_BYTES, perMessageDeflate: false });

  const creators = new Map(); // address -> bucket for new tables
  const mayCreate = (ip) => {
    if (!ip) return true;
    if (!creators.has(ip)) {
      if (creators.size >= 10_000) creators.clear();
      creators.set(ip, bucket(1 / 20, 20));
    }
    return creators.get(ip)();
  };
  const perIp = new Map(); // address -> open sockets

  const server = http.createServer((req, res) => {
    onRequest(req, res, rooms, mayCreate).catch((err) => {
      if (!req.destroyed) console.error("request failed", err);
      if (res.headersSent || res.destroyed) return res.destroy();
      replyJson(req, res, 500, { error: "Something went wrong." });
    });
  });
  server.on("upgrade", (req, socket, head) => {
    socket.on("error", () => {});
    const refuse = (line) => socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    const [pathname, query = ""] = req.url.split("?");
    if (pathname !== "/ws") return refuse("404 Not Found");
    if (!originOk(req)) return refuse("403 Forbidden");
    const room = rooms.get(new URLSearchParams(query).get("room"));
    const ip = visitor(req);
    if (wss.clients.size >= MAX_CLIENTS || (ip && (perIp.get(ip) ?? 0) >= MAX_PER_IP)) return refuse("503 Service Unavailable");
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (ip) {
        perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
        ws.on("close", () => { const n = perIp.get(ip) - 1; if (n > 0) perIp.set(ip, n); else perIp.delete(ip); });
      }
      onSocket(ws, room);
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.alive === false) { ws.terminate(); continue; }
      ws.alive = false;
      ws.ping();
    }
  }, HEARTBEAT);
  heartbeat.unref();

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, () => { server.off("error", reject); resolve(); });
  });

  let closing = null;
  return {
    port: server.address().port,
    close() {
      closing ??= (async () => {
        clearInterval(heartbeat);
        const stopped = new Promise((resolve) => server.close(resolve));
        await rooms.close(); // save before the sockets drop
        for (const ws of wss.clients) ws.close(1001, "restarting");
        setTimeout(() => { for (const ws of wss.clients) ws.terminate(); }, 500).unref();
        server.closeIdleConnections();
        setTimeout(() => server.closeAllConnections(), 1000).unref();
        await stopped;
      })();
      return closing;
    },
  };
}

const isMain = process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const app = await startServer({ port: Number(process.env.PORT) || 4900, dataDir: process.env.DATA_DIR || "./data" });
  console.log(`Bluff is on http://localhost:${app.port}`);
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => app.close().then(() => process.exit(0)));
}
