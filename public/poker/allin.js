// What the table does when somebody puts in everything: the dealer tosses a red plaque that turns in the air, hangs there
// long enough to be read, and slams down beside the player. While the last cards come, the lamp closes in on the board.
// When the hand is over the plaque goes back, or, for somebody who lost their last chip, it is turned over: BUST.
// Whoever wins a tournament gets a green one: 1ST. It stays with them until the next one begins.
// All of it is for show. It covers no card once it lies, and the game never waits for it.
const clamp = (t) => Math.min(1, Math.max(0, t)), mix = (a, b, t) => a + (b - a) * t, soft = (t) => t * t * (3 - 2 * t);
const TOSS = 2100, UP = 0.34, HANG = 0.66; // up and turning, then nearly still in front of you, then down
const FLIP = 1000, HOME = 700, SHAKE = 320, DIM = 1300;
const THICK = 0.055;

export function createAllIn(T, { scene, kit, sheet, lamp, ambient, canvas, sound, onAir }) {
  const shape = new T.CylinderGeometry(0.2, 0.2, THICK, 64), RED = "#A8202B", INK = "#F7F2E7";
  const face = (lines, px, ground, ink) => kit.keep(sheet(512, 512, (c) => {
    c.fillStyle = ground; c.fillRect(0, 0, 512, 512);
    c.strokeStyle = ink; c.lineWidth = 12; c.beginPath(); c.arc(256, 256, 222, 0, 7); c.stroke();
    c.lineWidth = 4; c.beginPath(); c.arc(256, 256, 200, 0, 7); c.stroke();
    c.fillStyle = ink; c.font = kit.font(px, 900, "condensed"); c.textAlign = "center"; c.textBaseline = "middle";
    lines.forEach((t, i) => c.fillText(t, 256, 268 + (i - (lines.length - 1) / 2) * px * 0.88));
  }));
  const plastic = (o) => new T.MeshPhysicalMaterial({ roughness: 0.7, envMapIntensity: 0.15, specularIntensity: 0.12, ...o }) /* matt: a shine would turn the red pink */;
  const front = plastic({ map: face(["ALL", "IN"], 190, RED, INK) }), side = plastic({ color: RED }), lost = plastic({ map: face(["BUST"], 170, "#1B1918", INK) }), best = plastic({ map: face(["1ST"], 210, "#F4F3EF", "#17573F") }), rim = plastic({ color: "#17573F" }), white = new T.Color("#FFFFFF"), red = new T.Color(RED);
  const skins = [side, front, front], bust = [side, front, lost], first = [rim, best, best]; // the word for losing is only on it once somebody has
  const all = new Map(); // id -> plaque
  const blows = []; // when something heavy lands: {at, how}
  let force = 1, flying = false, shaken = -1e9, dim = 0, want = 0, seen = 0, angle = 0.6, power = 300;

  function make(kind) {
    const m = new T.Mesh(shape, kind === "first" ? first : skins);
    m.castShadow = m.receiveShadow = true; m.visible = false; m.rotation.order = "XYZ";
    scene.add(m);
    return m;
  }
  const lie = (p, over = 0, lift = 0) => { const { x, z, s } = p.spot; p.m.visible = true; p.m.scale.setScalar(s); p.m.position.set(x, 0.03 + THICK * s / 2 + p.on + lift, z); p.m.rotation.set(over * Math.PI, Math.PI / 2, 0); };

  /** list: everybody who is all in: { id, spot: {x, z, s, on}, from: {x, z}, at, bust, flipAt }. on: how high the thing under it is. */
  function sync(list, now, jump, tilt, air) { // air: where it hangs, and how large it is there
    const here = new Set(list.map((q) => q.id));
    for (const [id, p] of all) if (!here.has(id)) { if (jump || !p.m.visible || p.leg !== "lies") drop(id); else if (p.leg !== "home") Object.assign(p, { leg: "home", at: now }); }
    for (const q of list) {
      let p = all.get(q.id);
      if (p?.leg === "home") { drop(q.id); p = null; }
      if (!p) all.set(q.id, p = { m: make(q.kind), leg: jump ? "lies" : "toss", at: q.at, from: q.from, landed: jump, over: 0, tilt, air });
      p.spot = q.spot; p.on = q.spot.on ?? 0;
      if (q.bust && !p.bust) { p.bust = true; if (jump) { p.over = 1; p.m.material = bust; } else p.flipAt = q.flipAt; }
      if (p.leg === "lies") lie(p, p.over);
    }
  }
  function drop(id) { scene.remove(all.get(id).m); all.delete(id); }

  /** One picture later. Returns whether anything still moves. */
  function step(now) {
    let busy = false, high = 0, near = 1;
    for (const [id, p] of all) {
      if (p.leg === "toss") {
        const t = clamp((now - p.at) / TOSS), { x, z, s } = p.spot;
        if (t >= 1) { p.leg = "lies"; lie(p, p.over); land(p, now); continue; }
        busy = true;
        if (t <= 0) continue;
        const up = clamp(t / UP), down = clamp((t - HANG) / (1 - HANG)), hang = clamp((t - UP) / (HANG - UP));
        const air = p.air, rise = 1 - (1 - up) ** 2.4, fall = down ** 2.3;
        p.m.visible = true; p.m.castShadow = fall > 0.6; // high up its shadow would darken the cards
        p.m.position.set(mix(mix(p.from.x, air.x, rise), x, fall), mix(mix(0.2, air.y, rise) + Math.sin(Math.PI * hang) * 0.08, 0.03 + THICK * s / 2 + p.on, fall), mix(mix(p.from.z, air.z, rise), z, fall));
        p.m.rotation.set(mix(-Math.PI * 4 * (1 - rise) + p.tilt, 0, soft(down)), Math.PI / 2, (1 - rise) * 0.5);
        p.m.scale.setScalar(mix(mix(s, air.s, rise), s, fall));
        high = Math.max(high, rise * (1 - fall)); near = Math.min(near, (lamp.position.distanceTo(p.m.position) / lamp.position.y) ** 2);
      } else if (p.leg === "home") {
        const t = clamp((now - p.at) / HOME);
        if (t >= 1) { drop(id); continue; }
        busy = true;
        lie(p, p.over, soft(t) * 0.1);
        p.m.scale.setScalar(p.spot.s * (1 - soft(t) * 0.999));
      } else if (p.flipAt != null) {
        const t = clamp((now - p.flipAt) / FLIP);
        busy = true;
        if (t <= 0) continue;
        p.over = soft(t); p.m.material = bust;
        if (t >= 1) { p.flipAt = null; p.over = 1; if (now !== Infinity) sound("slam"); shaken = now; }
        lie(p, p.over, Math.sin(Math.PI * t) * 0.9);
        p.m.scale.setScalar(p.spot.s * (1 + Math.sin(Math.PI * t) * 2.4));
      }
    }
    // Close to the lamp it would wash out.
    front.color.copy(white).multiplyScalar(mix(1, near * 0.8, high)); best.color.copy(front.color); side.color.copy(red).multiplyScalar(mix(1, near, high));
    const up = high > 0.3;
    if (up !== flying) { flying = up; onAir(); }
    while (blows.length && blows[0].at <= now) { const b = blows.shift(); if (now !== Infinity) { shaken = now; force = b.how; sound(b.snd); } }
    if (blows.length) busy = true;
    // The table takes the blow: a few pixels, gone in a third of a second.
    const k = clamp((now - shaken) / SHAKE), push = k < 1 ? (1 - k) ** 2 * 5 * force : 0;
    canvas.style.transform = push > 0.1 ? `translate(${(Math.sin(k * 34) * push * 0.6).toFixed(2)}px, ${(Math.cos(k * 27) * push).toFixed(2)}px)` : "";
    if (push > 0.1) busy = true;
    // The lamp.
    if (now === Infinity) dim = want;
    else { const d = clamp((now - seen) / DIM) || 0; dim = Math.abs(want - dim) <= d ? want : dim + Math.sign(want - dim) * d; seen = now; if (dim !== want) busy = true; }
    const e = soft(dim);
    lamp.angle = angle * (1 - 0.3 * e); lamp.intensity = power * (1 + 0.12 * e); ambient.intensity = 0.5 * (1 - 0.45 * e); scene.environmentIntensity = 0.55 * (1 - 0.35 * e);
    return busy;
  }
  function land(p, now) { if (p.landed) return; p.landed = true; force = 1; if (now === Infinity) return; shaken = now; sound("slam"); }
  return {
    sync, step,
    /** A big bet stops, or the last card of a big hand comes up: the table feels it, less than an all in. */
    blow(at, how = 0.5, snd = "stack") { blows.push({ at, how, snd }); blows.sort((a, b) => a.at - b.at); },
    calm() { blows.length = 0; },
    lampAt(a, i) { angle = a; power = i; },
    /** It hangs in the middle, so nothing else may be written there. */
    flying: () => flying,
    /** 0: the whole table is lit. 1: only the middle. */
    light(to, now, jump) { if (want !== to && dim === want) seen = now; want = to; if (jump) dim = to; },
    busy: () => dim !== want || blows.length > 0 || [...all.values()].some((p) => p.leg !== "lies" || p.flipAt != null),
    dispose() { for (const id of [...all.keys()]) drop(id); shape.dispose(); for (const s of [front, side, lost, best, rim]) s.dispose(); canvas.style.transform = ""; },
  };
}
