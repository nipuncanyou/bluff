// Browser storage can be blocked, so every access is guarded.
export function load(key) {
  try { return localStorage.getItem("bluff." + key); } catch { return null; }
}
export function save(key, value) {
  try { localStorage.setItem("bluff." + key, value); } catch { /* storage is off */ }
}
