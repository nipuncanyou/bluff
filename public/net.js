import { load, save } from "./store.js";

// One socket per room. Reconnects by itself and restores the seat by token.
export function connect(room, on) {
  let ws = null;
  let tries = 0;
  let timer = 0;
  let stopped = false;

  function open() {
    clearTimeout(timer);
    if (stopped) return;
    const mine = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?room=${encodeURIComponent(room)}`);
    ws = mine;
    mine.onopen = () => {
      const token = load("token." + room);
      mine.send(JSON.stringify(token ? { t: "hello", token } : { t: "hello" }));
    };
    mine.onmessage = (e) => {
      if (ws !== mine) return;
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === "welcome") {
        tries = 0;
        save("token." + room, m.token);
      }
      on.message(m);
    };
    mine.onclose = () => {
      if (ws !== mine || stopped) return;
      ws = null;
      on.lost();
      timer = setTimeout(open, Math.min(8000, 400 * 2 ** tries++) + Math.random() * 300);
    };
  }

  const wake = () => {
    if (!stopped && !ws && document.visibilityState === "visible") open();
  };
  addEventListener("online", wake);
  document.addEventListener("visibilitychange", wake);
  open();

  return {
    send(m) {
      if (ws?.readyState !== 1) return false;
      ws.send(JSON.stringify(m));
      return true;
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      ws?.close();
    },
  };
}
