// Fixed poker scenes on real screen sizes: node test/poker-look.mjs [filter] [--flat]
// Takes a picture of each, checks overlaps, cut text, touch sizes and the design rules in code, and lays them out on sheets.
import { readFileSync } from "node:fs";
import { audit, setup, watch } from "./ui-kit.mjs";

const args = process.argv.slice(2), only = args.find((a) => !a.startsWith("--")) ?? "", FLAT = args.includes("--flat"), OTHER = args.find((a) => a.startsWith("--scene="))?.slice(8), // another folder with scene.js and kit.js, to try a table that is still being made
  tag = FLAT ? "flat" : "3d";
const NAMES = ["Nia", "Riya", "Dev", "Ananya", "Kabir", "Maximilian Obri", "Zoya", "Arjun"];
const HOLE = ["KS KH", "AH 10H", "9S 9C", "QD JD", "7S 6S", "AC 5C", "4D 4H", "JC 10C"].map((x) => x.split(" "));
const BOARD = ["KD", "8C", "3S", "QH", "2D"];
const SET = { smallBlind: 5, bigBlind: 10, minBuy: 200, maxBuy: 2000, rebuy: true, turnTime: 30, autoStart: true };
// A real sealed deck when that part is here, so the page's own check is part of the picture.
const deck = await import("../src/poker-fair.js").then((m) => m.newDeck(), () => null);
const SEEN = deck ? [0, 1, 2, 3, 4].map((i) => ({ place: i, card: deck.cards[i], salt: deck.proof.salts[i] })) : [];
const seal = (i) => (i * 7919 + 13).toString(16).padStart(8, "0").repeat(8);
/** A table of n in the middle of a hand; `g` changes the game, `each` every player. */
function room(n, g = {}, each = () => ({}), extra = {}) {
  const t = Date.now(), players = NAMES.slice(0, n).map((name, i) => ({ id: "p" + i, name, spot: i, chips: 1240 - i * 135, bet: 0, total: 60, state: "in", sittingOut: false, bought: 1000, cards: i ? [null, null] : HOLE[0], shown: false, handName: i ? null : "Three of a kind, Kings", last: null, ...each(i) }));
  return { id: "fixture1", hostId: "p0", youId: "p0", chat: [], log: [], seats: NAMES.slice(0, n).map((name, i) => ({ id: "p" + i, name, bot: false, online: true, photo: null })),
    ...extra, game: { hand: 12, phase: "bet", street: "flop", actionSeq: 40, settings: SET, button: "p1", blinds: { small: "p2", big: "p3" }, board: BOARD.slice(0, 3), pots: [{ amount: 60 * n, ids: players.map((p) => p.id) }], toCall: 0, minTo: 10,
      turn: { id: "p0", deadline: t + 21000 }, lastAct: null, can: null, canShow: false, canRebuy: false, results: null, returned: null, proof: deck ? { root: deck.proof.root, seals: deck.proof.seals, seen: SEEN } : { root: seal(1), seen: [] }, deadline: t + 21000, players, ...g } };
}
const yours = (c = {}) => ({ can: { check: false, call: true, callAmount: 40, min: 80, max: 1240, canRaise: true, ...c } });
const facing = (n) => room(n, { toCall: 40, minTo: 80, ...yours() }, (i) => (i === 0 ? {} : i === 1 && n > 2 ? { state: "folded", cards: null, last: "fold" } : i === (n > 2 ? 2 : 1) ? { bet: 40, last: "raise" } : i < 6 ? { bet: 40, last: "call" } : {}));
const waiting = (n) => room(n, { turn: { id: "p1", deadline: Date.now() + 14000 }, toCall: 40 }, (i) => (i === n - 1 && i ? { bet: 40, last: "bet" } : {}));
const free = (n) => room(n, { ...yours({ check: true, call: false, callAmount: 0, min: 10 }) }, (i) => (i > 1 ? { last: "check" } : {}));
const pre = (n) => room(n, { street: "preflop", board: [], pots: [], toCall: 10, minTo: 20, ...yours({ callAmount: 10, min: 20 }) }, (i) => ({ handName: i ? null : "Pair of Kings", total: 0, ...(i === 2 % n ? { bet: 5, last: null } : i === 3 % n ? { bet: 10 } : {}) }));
const side = (n) => room(n, { street: "turn", board: BOARD.slice(0, 4), toCall: 200, pots: [{ amount: 720, ids: ["p0", "p1", "p2", "p3"].slice(0, n) }, { amount: 400, ids: ["p0", "p2", "p3"].slice(0, n - 1) }], ...yours({ callAmount: 200, min: 400 }) }, (i) => (i === 1 ? { state: "allin", chips: 0, last: "call" } : i === 2 ? { bet: 200, last: "bet" } : i > 3 ? { state: "folded", cards: null, last: "fold" } : {}));
const down = (n) => ({ phase: "showdown", street: "river", board: BOARD, turn: null, deadline: null });
const NAMED = ["Three of a kind, Kings", "Flush, Ace high", "Pair of 9s", "Two pair, Kings and Queens", "King high", "Ace high", "Pair of 4s", "Full house, 10s full of 4s"];
const shown = (n, live) => (i) => (live.includes(i) ? { cards: HOLE[i], shown: true, handName: NAMED[i] } : { state: "folded", cards: null, last: "fold", handName: null });
const BEST = ["KS", "KH", "KD", "QH", "8C"];
const pay = (n, winner, live, more = {}) => room(n, { ...down(n), phase: "pay", pots: [], results: [{ pot: 0, amount: 1860, winners: [{ id: winner, amount: 1860, name: NAMED[Number(winner[1])], best: winner === "p0" ? BEST : ["9S", "9C", "KD", "QH", "8C"] }] }], ...more }, shown(n, live));
/** Everybody all in with one card to come. `low`: who is far behind, so that they win and the other has a bad beat. */
const ALLIN = (ahead = "p0") => room(3, { phase: "street", street: "turn", board: ahead === "p0" ? BOARD.slice(0, 4) : ["2H", "8H", "3H", "QH"], turn: null, deadline: null, pots: [{ amount: 1840, ids: ["p0", "p1"] }] }, (i) => (i < 2 ? { cards: HOLE[i], shown: true, handName: NAMED[i], state: "allin", chips: 0 } : { state: "folded", cards: null, last: "fold" }));
/** Omaha Hi-Lo at the end: who gets which half. */
const HALF = (rows) => room(3, { settings: { ...SET, game: "hilo" }, phase: "pay", street: "river", board: ["KD", "8C", "3S", "4H", "QD"], turn: null, deadline: null, pots: [], results: rows.map(([id, amount, half, pot]) => ({ pot, run: null, half, amount, winners: [{ id, amount, name: half === "low" ? "8-4-3-2-A low" : "Three of a kind, Kings", best: half === "low" ? ["8C", "4H", "3S", id === "p0" ? "2C" : "2D", id === "p0" ? "AC" : "AS"] : ["KS", "KH", "KD", "QD", "8C"] }] })) }, (i) => (i < 2 ? { cards: i ? ["AS", "2D", "9H", "JC"] : ["KS", "KH", "2C", "AC"], shown: true, handName: i ? "Ace high" : "Three of a kind, Kings", handName2: "8-4-3-2-A low", bet: 0 } : { cards: null, state: "folded", bet: 0 }));
const TWICE = (g) => room(3, { settings: { ...SET, twice: true }, twice: 3, board: BOARD.slice(0, 4), board2: [...BOARD.slice(0, 3), "4C"], turn: null, deadline: null, pots: [{ amount: 1840, ids: ["p0", "p1"] }], ...g }, (i) => (i < 2 ? { cards: HOLE[i], shown: true, handName: NAMED[i], handName2: NAMED[i], state: "allin", chips: 0 } : { state: "folded", cards: null, last: "fold" }));
const side72 = (n, kind, id, more = {}) => { const others = NAMES.slice(0, n).map((_, i) => "p" + i).filter((x) => x !== id); return pay(n, kind === "seven" ? id : "p1", [0, 1], { deadline: Date.now() + 5300, bonus: [{ kind, id, pays: others.map((o) => (kind === "seven" ? { from: o, to: id, amount: 20 } : { from: id, to: o, amount: 50 })) }], ...more }); };
const slide = async (page) => { if (await page.locator("#other").count()) await page.click("#other"); await page.waitForTimeout(100); };
/** The same table a moment later: somebody has just moved. */
const later = (r, id, move) => { const g = r.game, p = g.players.find((x) => x.id === id); g.actionSeq++; g.lastAct = { id, move, amount: 0, allIn: false }; p.last = move; return r; };
const LONG = ["Nia", "Maximilian Obrie", "Wilhelmina Marsh", "Mohammed Wasim J", "Christopher Webb", "Bartholomew Finn", "Guillermo Gomez", "Annabel Mommsen"];
/** Everything at its longest: names of 16 letters, stacks and bets in the hundred thousands, five pots, two bets still in front. */
const huge = () => { const r = room(8, { street: "turn", board: BOARD.slice(0, 4), toCall: 240000, minTo: 480000, settings: { ...SET, smallBlind: 500, bigBlind: 1000 }, hand: 1284, button: "p1", ...yours({ callAmount: 240000, min: 480000, max: 988000 }) }, (i) => ({ name: LONG[i], chips: 988000 - i * 1005, ...(i === 2 || i === 5 ? { state: "allin", chips: 0 } : i === 3 ? { bet: 240000, last: "bet" } : i === 4 ? { bet: 240000, last: "call" } : i === 6 ? { state: "folded", cards: null, last: "fold" } : {}) })), ids = r.game.players.map((p) => p.id); r.seats.forEach((s, i) => { s.name = LONG[i]; }); r.game.pots = [560000, 150000, 340000, 90000, 198000].map((amount, i) => ({ amount, ids: ids.slice(0, 7 - i) })); return r; };
/** Your chips cover one raise only: all in. */
const short = () => room(4, { toCall: 200, minTo: 400, ...yours({ callAmount: 200, min: 260, max: 260 }) }, (i) => (i ? i === 1 ? { bet: 200, last: "bet" } : {} : { chips: 260 }));
const fresh = (r) => { r.seats = r.seats.slice(1); r.game.players = r.game.players.slice(1); r.hostId = "p1"; return r; };
const waitRoom = () => room(1, { phase: "wait", hand: 0, board: [], pots: [], turn: null, deadline: null, button: null, blinds: {}, street: null }, () => ({ state: "out", cards: null, handName: null, total: 0 }));

const ready = (n, g = {}, each = () => ({})) => room(n, { phase: "wait", hand: 12, board: [], pots: [], turn: null, deadline: null, blinds: {}, street: null, canStart: true, settings: { ...SET, autoStart: false }, ...g }, (i) => ({ state: "out", cards: null, handName: null, total: 0, ...each(i) }));

const SIXES = [["KS", "KH", "QC", "JC", "9D", "8D"], ["AH", "AC", "10H", "7H", "5S", "4S"], ["6C", "6D", "5C", "4C", "2S", "3H"]];
/** A table with a tournament: `more` changes what the server says about it. */
const tourRoom = (n, more, g, each = () => ({})) => { const ids = NAMES.slice(0, n).map((_, i) => "p" + i), left = more?.on ? ids.slice(0, Math.max(2, n - 2)) : [];
  return room(n, { settings: { ...SET, smallBlind: more?.on ? 20 : 5, bigBlind: more?.on ? 40 : 10, tour: true, stack: 1500, levelTime: 5, rebuys: 1, late: 2, bounty: 50, paid: 2 }, tour: { on: false, level: 3, blinds: { smallBlind: 20, bigBlind: 40 }, next: { smallBlind: 30, bigBlind: 60 }, nextAt: Date.now() + 194000, left: left.length, entries: n, points: n * 100, prizes: [195, 105], in: left, kos: { p1: 2 }, out: more?.on ? ids.slice(left.length).map((id, i, l) => ({ id, by: "p1", place: left.length + l.length - i })).reverse() : [], over: null, ending: false, open: false, rebuy: false, scores: more?.on ? { p0: { wins: 1, played: 2, points: 350 }, p1: { wins: 1, played: 2, points: 420 } } : {}, names: Object.fromEntries(NAMES.map((x, i) => ["p" + i, x])), ...more }, ...g }, (i) => ({ ...(more?.on && i >= left.length || g.phase === "wait" ? { chips: g.phase === "wait" ? 1500 : 0, cards: null, state: "out", handName: null, total: 0 } : {}), ...each(i) })); };
/** Two or three boards from the start. */
const boardsRoom = (n, kind, g, each = () => ({})) => { const st = g.street ?? "river", k = { flop: 3, turn: 4, river: 5 }[st], all = [["KD", "8C", "3S", "QH", "2D"], ["AD", "JH", "10S", "4H", "7C"], ["9C", "5H", "QS", "6H", "JD"]].map((b) => b.slice(0, k)), three = !/two|double/.test(kind) ? 3 : 2, own = { triple: 6, twoboards: 4, doubleholdem: 2, tripleholdem: 2 }[kind];
  return room(n, { settings: { ...SET, game: kind }, boards: three, twice: 0, board: all[0], board2: all[1], board3: three > 2 ? all[2] : null, ...g, street: st }, (i) => ({ cards: i ? Array(own).fill(null) : SIXES[0].slice(0, own), handName: own === 2 && !i ? "Pair of Kings" : null, handName2: null, ...each(i) })); };

/** name: [states to go through, what to do on the page then] */
const BOTS = [{ id: "p1", style: "Hot head", line: "Loses it after a bad loss.", mood: "Angry with you", read: "You fold to most big bets." }, { id: "p2", style: "Patient", line: "Waits for good cards.", mood: "Calm", read: null }, { id: "p3", style: "Trapper", line: "Acts weak with strong hands.", mood: "Careful", read: "You bet nearly every time you can." }];
export const SCENES = {
  home: [[]],
  sit: [[fresh(waiting(5))]],
  wait: [[waitRoom()]],
  deal3: [[ready(3)]], dealwait: [[{ ...ready(4), hostId: "p5", seats: ready(6).seats }]], dealbroke: [[ready(3, { canRebuy: true }, (i) => (i ? {} : { chips: 0 }))], async (p) => { if (!/Buy in for 1,000/.test(await p.textContent(".dock"))) throw new Error("the buy-in button offers a wrong amount"); }],
  chance3: [[room(3, { phase: "street", street: "turn", board: BOARD.slice(0, 4), turn: null, deadline: null, pots: [{ amount: 1840, ids: ["p0", "p1"] }] }, (i) => (i < 2 ? { cards: HOLE[i], shown: true, handName: NAMED[i], state: "allin", chips: 0 } : { state: "folded", cards: null, last: "fold" }))]],
  chance8: [[room(8, { phase: "street", street: "preflop", board: [], turn: null, deadline: null, pots: [{ amount: 8000, ids: NAMES.map((_, i) => "p" + i) }] }, (i) => ({ cards: HOLE[i], shown: true, handName: i ? "Ace high" : "Pair of Kings", state: "allin", chips: 0 }))]],
  chancesplit: [[room(4, { phase: "street", street: "preflop", board: [], turn: null, deadline: null, pots: [{ amount: 4000, ids: ["p0", "p1"] }] }, (i) => (i < 2 ? { cards: [["AS", "KD"], ["AH", "KC"]][i], shown: true, handName: "Ace high", state: "allin", chips: 0 } : { state: "folded", cards: null, last: "fold" }))]],
  xbeat3: [[ALLIN(), pay(3, "p1", [0, 1])]], xbeatwin: [[ALLIN("p1"), pay(3, "p0", [0, 1])]],
  xseven6: [[side72(6, "seven", "p1", { nit: { need: 3, each: 50, wins: { p0: 1, p1: 3, p2: 0, p3: 2, p4: 0, p5: 1 } } })]], xnit6: [[side72(6, "nit", "p2")]], xnitme: [[side72(3, "nit", "p0")]],
  xpips8: [[(() => { const r = facing(8); r.game.nit = { need: 3, each: 50, wins: Object.fromEntries(r.game.players.map((p, i) => [p.id, i % 4])) }; return r; })()]],
  xbomb6: [[room(6, { phase: "deal", street: "preflop", bomb: true, blinds: {}, board: [], pots: [], turn: null, toCall: 20 }, () => ({ bet: 20, total: 20, handName: null }))]],
  pine6: [[room(6, { mode: "mix", settings: { ...SET, game: "pineapple" }, toCall: 40, minTo: 80, ...yours() }, (i) => (i ? { cards: [null, null, null], ...(i === 2 ? { bet: 40, last: "bet" } : {}) } : { cards: ["KS", "KH", "9D"] }))]],
  pineall3: [[room(3, { settings: { ...SET, game: "pineapple" }, phase: "street", street: "turn", board: BOARD.slice(0, 4), turn: null, deadline: null, pots: [{ amount: 1840, ids: ["p0", "p1"] }] }, (i) => (i < 2 ? { cards: i ? ["9H", "4H", "JC"] : ["KS", "KH", "9D"], shown: true, handName: NAMED[i], state: "allin", chips: 0 } : { state: "folded", cards: null, last: "fold" }))]],
  minds: [[room(4, { bots: BOTS, ...yours() })], async (p) => { await p.click("#menu"); await p.click("text=The bots"); }],
  setmix: [[room(4, { mode: "mix", ...yours() })], async (p) => { await p.click("#menu"); await p.click("text=Table settings"); }],
  rankshort: [[room(4, { settings: { ...SET, game: "short" }, ...yours() })], (p) => p.click("button.handname")],
  pickmore: [[room(4, { phase: "wait", mode: "choice", choosing: { id: "p0", game: null, deadline: Date.now() + 9000 }, settings: { ...SET, game: "choice" }, turn: null, deadline: null, pots: [], board: [], street: null, toCall: 0 }, () => ({ cards: null, state: "out", bet: 0, total: 0, last: null }))], (p) => p.click(".tab >> nth=1")],
  pickseven: [[room(7, { phase: "wait", mode: "choice", choosing: { id: "p0", game: null, players: 7, deadline: Date.now() + 9000 }, settings: { ...SET, game: "choice" }, turn: null, deadline: null, pots: [], board: [], street: null, toCall: 0 }, () => ({ cards: null, state: "out", bet: 0, total: 0, last: null }))], (p) => p.click(".tab >> nth=1")],
  six7: [[room(7, { settings: { ...SET, game: "omaha6" }, toCall: 40, minTo: 80, ...yours() }, (i) => (i ? { cards: Array(6).fill(null), ...(i === 2 ? { bet: 40, last: "bet" } : {}) } : { cards: ["KS", "KH", "9D", "8D", "3C", "AC"] }))]],
  five4: [[room(4, { mode: "choice", settings: { ...SET, game: "bigo" }, toCall: 40, minTo: 80, ...yours() }, (i) => (i ? { cards: Array(5).fill(null), ...(i === 2 ? { bet: 40, last: "bet" } : {}) } : { cards: ["KS", "KH", "9D", "2D", "AC"] }))]],
  sixall3: [[room(3, { settings: { ...SET, game: "omaha6" }, phase: "street", street: "turn", board: BOARD.slice(0, 4), turn: null, deadline: null, pots: [{ amount: 1840, ids: ["p0", "p1"] }] }, (i) => (i < 2 ? { cards: i ? ["9H", "4H", "JC", "2H", "6S", "10C"] : ["KS", "KH", "9D", "7D", "3C", "AC"], shown: true, handName: NAMED[i], state: "allin", chips: 0, bet: 0 } : { cards: null, state: "folded", bet: 0 }))]],
  half3: [[HALF([["p0", 460, "high", 0], ["p1", 460, "low", 0]])]], halfside: [[HALF([["p0", 460, "high", 0], ["p1", 460, "low", 0], ["p0", 200, "high", 1], ["p1", 200, "low", 1]])]], halfboth: [[HALF([["p0", 460, "high", 0], ["p0", 460, "low", 0]])]],
  told3: [[room(3, { mode: "mix", settings: { ...SET, game: "short" }, street: "preflop", board: [], pots: [], toCall: 10, minTo: 20, ...yours({ callAmount: 10, min: 20 }) }, (i) => ({ handName: i ? null : "Pair of Kings", ...(i === 2 ? { bet: 5 } : i === 1 ? { bet: 10 } : {}) }))]],
  told7: [[room(7, { mode: "choice", settings: { ...SET, game: "hilo" }, street: "preflop", board: [], pots: [], toCall: 10, minTo: 20, ...yours({ callAmount: 10, min: 20 }) }, (i) => ({ cards: i ? Array(4).fill(null) : ["KS", "KH", "2C", "AC"], handName: i ? null : "Pair of Kings", ...(i === 2 ? { bet: 5 } : i === 3 ? { bet: 10 } : {}) }))]],
  setmore: [[room(4, { ...yours() })], async (p) => { await p.click("#menu"); await p.click("text=Table settings"); await p.click(".tab >> nth=2"); }],
  rankwild: [[room(4, { settings: { ...SET, game: "wild" }, ...yours() })], (p) => p.click("button.handname")],
  ranklow: [[room(4, { settings: { ...SET, game: "lowball" }, ...yours() })], (p) => p.click("button.handname")],
  tourset: [[tourRoom(4, null, { phase: "wait", hand: 0, board: [], turn: null, pots: [], canStart: true, street: null })], async (p) => { await p.click("#settings"); }],
  tourwait: [[tourRoom(4, null, { phase: "wait", hand: 0, board: [], turn: null, pots: [], canStart: true, street: null })]],
  tourplay: [[tourRoom(6, { on: true }, { ...yours() })]],
  tournews: [[tourRoom(6, { on: true, level: 1, out: [] }, { ...yours() }), (() => { const r = tourRoom(6, { on: true }, { hand: 13, street: "preflop", board: [], ...yours() }); return r; })()]],
  tourplaces: [[tourRoom(6, { on: true }, { ...yours() })], async (p) => { await p.click("#menu"); }],
  tourout: [[(() => { const r = tourRoom(6, { on: true, in: ["p1", "p2", "p3", "p4"], out: [{ id: "p5", by: "p1", place: 6 }, { id: "p0", by: "p1", place: 5 }] }, {}); Object.assign(r.game.players[0], { chips: 0, cards: null, state: "out", handName: null, total: 0 }); return r; })()]],
  tourbuy: [[(() => { const r = tourRoom(4, { on: true, rebuy: true }, { ...down(4), phase: "pay", pots: [], results: [] }); Object.assign(r.game.players[0], { chips: 0, state: "folded" }); return r; })()]],
  tourover: [[tourRoom(6, { on: false, in: ["p0"], over: ["p0", "p3", "p1", "p5", "p2", "p4"].map((id, i) => ({ id, place: i + 1, kos: [3, 1, 1, 0, 0, 0][i], points: [345, 155, 50, 50, 0, 0][i] })) }, { phase: "wait", board: [], turn: null, pots: [], canStart: true, street: null })]],
  set3: [[boardsRoom(4, "triple", { phase: "set", turn: null, setting: { deadline: Date.now() + 40000, names: Object.fromEntries([0, 1, 2, 3, 4].flatMap((a) => [1, 2, 3, 4, 5].filter((b) => b > a).map((b) => [`${a}-${b}`, ["Pair of Kings", "Two pair, Kings and 8s", "Ace high"]]))) } }, (i) => ({ ready: i === 1 }))], async (p) => { await p.click(".laycard >> nth=1"); }],
  set2: [[boardsRoom(4, "twoboards", { phase: "set", turn: null, setting: { deadline: Date.now() + 40000, names: { "0-1": ["Pair of Kings", "Ace high"], "2-3": ["Pair of Kings", "Ace high"] } } }, (i) => ({ ready: i === 1 }))]],
  bet3: [[boardsRoom(6, "triple", { street: "turn", ...yours(), toCall: 40 }, (i) => (i === 2 ? { bet: 40, last: "bet" } : {}))]], bet2: [[boardsRoom(6, "doubleholdem", { street: "turn", ...yours(), toCall: 40 }, (i) => (i === 2 ? { bet: 40, last: "bet" } : {}))]],
  bet38: [[boardsRoom(6, "tripleholdem", { street: "river", ...yours(), toCall: 40 }, (i) => (i === 2 ? { bet: 40, last: "bet" } : {}))]],
  bwon3: [[boardsRoom(3, "triple", { phase: "pay", street: "river", turn: null, deadline: null, pots: [], results: [{ pot: 0, run: 0, takes: true, step: 0, amount: 0, winners: [{ id: "p0", amount: 0, name: "Pair of Kings", best: [] }] }, { pot: 0, run: 1, takes: true, step: 1, amount: 0, winners: [{ id: "p1", amount: 0, name: "Pair of Aces", best: [] }] }, { pot: 0, run: 2, takes: true, step: 2, amount: 0, winners: [{ id: "p0", amount: 0, name: "Flush", best: [] }] }, { pot: 0, run: null, takes: false, step: 3, amount: 720, winners: [{ id: "p0", amount: 720, name: "two of the three boards", best: [] }] }] }, (i) => ({ shown: true, cards: SIXES[i], order: [0, 1, 2, 3, 4, 5] }))]],
  pirate6: [[room(6, { settings: { ...SET, game: "pirate" }, toCall: 40, minTo: 80, ...yours() }, (i) => (i ? { cards: [null, HOLE[i][1]], ...(i === 2 ? { bet: 40, last: "bet" } : {}) } : {}))]],
  mans6: [[room(6, { settings: { ...SET, game: "blindman" }, toCall: 40, minTo: 80, ...yours() }, (i) => (i ? { cards: HOLE[i], ...(i === 2 ? { bet: 40, last: "bet" } : {}) } : { cards: [null, null], handName: null }))]],
  mans3: [[room(3, { settings: { ...SET, game: "blindman" }, toCall: 40, minTo: 80, ...yours() }, (i) => (i ? { cards: HOLE[i], ...(i === 2 ? { bet: 40, last: "bet" } : {}) } : { cards: [null, null], handName: null }))]],
  half6: [[room(6, { settings: { ...SET, game: "halfblind" }, toCall: 40, minTo: 80, ...yours() }, (i) => (i ? { cards: [null, HOLE[i][1]], ...(i === 2 ? { bet: 40, last: "bet" } : {}) } : { cards: [HOLE[0][0], null], handName: null }))]],
  pick4: [[room(4, { phase: "wait", mode: "choice", choosing: { id: "p0", game: null, deadline: Date.now() + 9000 }, settings: { ...SET, game: "choice" }, turn: null, deadline: null, pots: [], board: [], street: null, toCall: 0 }, () => ({ cards: null, state: "out", bet: 0, total: 0, last: null }))]],
  picked4: [[room(4, { phase: "wait", mode: "choice", choosing: { id: "p2", game: "short", deadline: Date.now() + 9000 }, settings: { ...SET, game: "choice" }, turn: null, deadline: null, pots: [], board: [], street: null, toCall: 0 }, () => ({ cards: null, state: "out", bet: 0, total: 0, last: null }))]],
  xomaha6: [[room(6, { settings: { ...SET, game: "omaha" }, toCall: 40, minTo: 80, ...yours() }, (i) => (i ? { cards: [null, null, null, null], ...(i === 2 ? { bet: 40, last: "bet" } : {}) } : { cards: ["KS", "KH", "9D", "8S"] }))]],
  xtwice: [[TWICE({ phase: "street", street: "turn" })]], xtwicewon: [[TWICE({ phase: "pay", street: "river", board: BOARD, board2: [...BOARD.slice(0, 3), "4C", "JD"], pots: [], results: [{ pot: 0, run: 0, amount: 920, winners: [{ id: "p0", amount: 920, name: NAMED[0], best: BEST }] }, { pot: 0, run: 1, amount: 920, winners: [{ id: "p1", amount: 920, name: "Pair of Aces", best: [] }] }] })]],
  xsetup: [[facing(6)], async (p) => { await p.click("#menu"); await p.click("text=Table settings"); await p.evaluate(() => { const m = document.querySelector(".menu"); m.scrollTop = m.scrollHeight; }); }],
  runout: [[room(3, { phase: "showdown", street: "turn", board: BOARD.slice(0, 4), turn: null, deadline: null, pots: [{ amount: 1840, ids: ["p0", "p1"] }], returned: { id: "p2", amount: 320 } }, (i) => (i < 2 ? { cards: HOLE[i], shown: true, handName: NAMED[i], state: i ? "allin" : "in" } : { state: "folded", cards: null, last: "fold" }))]],
  back6: [[pay(6, "p1", [0, 1], { returned: { id: "p5", amount: 320 } })]],
  pre2: [[pre(2)]], pre8: [[pre(8)]],
  turn2: [[facing(2)]], turn6: [[facing(6)]], turn8: [[facing(8)]],
  free6: [[free(6)]],
  lostwhy6: [[pay(6, "p1", [0, 1])]],
  first6: [[facing(6)], null, "new"], firstfree: [[free(6)], null, "new"],
  huge8: [[huge()]], short4: [[short()]], shortyes: [[short()], (p) => p.click("#ask-all")], callall: [[room(3, { toCall: 1400, ...yours({ callAmount: 1240, min: null, max: null, canRaise: false }) }, (i) => (i === 1 ? { state: "allin", chips: 0, bet: 1400, last: "raise" } : {}))]],
  moved6: [[room(6, { turn: { id: "p3", deadline: Date.now() + 14000 }, toCall: 40 }, (i) => (i === 1 ? { bet: 40, last: "bet" } : {})), later(room(6, { turn: { id: "p3", deadline: Date.now() + 14000 }, toCall: 40 }, (i) => (i === 1 || i === 2 ? { bet: 40, last: "bet" } : {})), "p2", "call")]],
  fold2: [[room(6, { turn: { id: "p3", deadline: Date.now() + 14000 }, toCall: 40 }, (i) => (i === 1 || i === 4 ? { state: "folded", cards: null, last: "fold" } : i === 2 ? { bet: 40, last: "bet" } : {}))]],
  allseat6: [[room(6, { turn: { id: "p0", deadline: Date.now() + 24000 }, toCall: 700, ...yours({ callAmount: 700, min: 1240, max: 1240 }) }, (i) => (i === 4 ? { state: "allin", chips: 0, bet: 700, last: "raise" } : i === 1 || i === 2 ? { state: "folded", cards: null, last: "fold" } : {}))]],
  early8: [[waiting(8)], async (p) => { await p.click("#early-fold"); }],
  raise6: [[facing(6)], async (p) => { await p.click(".size >> nth=1"); }], slide6: [[facing(6)], async (p) => { await p.click(".size >> nth=1"); await slide(p); }],
  allin2: [[facing(2)], (p) => p.click("#ask-all")], allin6: [[facing(6)], (p) => p.click("#ask-all")],
  side4: [[side(4)]], side8: [[side(8)]],
  pots5: [[(() => { const r = side(8), ids = r.game.players.map((p) => p.id); r.game.pots = [5600, 150, 40, 90, 1980].map((amount, i) => ({ amount, ids: ids.slice(0, 7 - i) })); return r; })()]],
  won3: [[pay(6, "p1", [0, 1, 2, 3], { canShow: true, results: [["p2", 1205, 2], ["p1", 12600, 1], ["p3", 1480, 3]].map(([id, amount, k], pot) => ({ pot, amount, winners: [{ id, amount, name: NAMED[k], best: ["9S", "9C", "KD", "QH", "8C"] }] })) })]],
  notice: [[side(4), { t: "error", message: "That hand hit a problem and was called off. Every bet went back." }]],
  pots: [[side(4)], async (p) => { await p.click(".btn.pot >> nth=0"); }],
  show8: [[room(8, down(8), shown(8, [0, 2, 4, 6, 7]))]],
  won6: [[pay(6, "p0", [0, 2, 4])]], won2: [[pay(2, "p1", [0, 1])]],
  last6: [[pay(6, "p1", [0, 1]), { ...pre(6), game: { ...pre(6).game, hand: 13 } }]], last3: [[pay(3, "p0", [0, 2]), { ...pre(3), game: { ...pre(3).game, hand: 13 } }]],
  lastmenu: [[pay(6, "p1", [0, 1, 2, 3], { results: [["p2", 1205, 2], ["p1", 12600, 1], ["p3", 1480, 3]].map(([id, amount, k], pot) => ({ pot, amount, winners: [{ id, amount, name: NAMED[k], best: [] }] })) }), { ...pre(6), game: { ...pre(6).game, hand: 13 } }], (p) => p.click("#menu")],
  hidden6: [[pay(6, "p0", [0], { canShow: true, results: [{ pot: 0, amount: 95, winners: [{ id: "p0", amount: 95, name: null, best: [] }] }] })]],
  split8: [[pay(8, "p0", [0, 2, 3, 5], { results: [{ pot: 0, amount: 720, winners: [{ id: "p3", amount: 720, name: "Flush, Ace high", best: BEST }] }, { pot: 1, amount: 400, winners: [{ id: "p0", amount: 200, name: "Three of a kind, Kings", best: BEST }, { id: "p2", amount: 200, name: "Three of a kind, Kings", best: [] }] }] })]],
  splitlong: [[pay(6, "p5", [2, 5], { results: [{ pot: 0, amount: 1860, winners: [{ id: "p5", amount: 930, name: "Two pair, Kings and Queens", best: [] }, { id: "p2", amount: 930, name: "Two pair, Kings and Queens", best: [] }] }] })]], wonlong: [[pay(6, "p5", [2, 5])]],
  folded6: [[room(6, { turn: { id: "p3", deadline: Date.now() + 9000 }, toCall: 40 }, (i) => (i ? {} : { state: "folded", last: "fold" }))]],
  broke: [[room(3, { ...down(3), board: [], pots: [], phase: "deal", canRebuy: true }, (i) => (i ? {} : { chips: 0, state: "out", cards: null, handName: null }))]],
  out: [[room(3, { turn: { id: "p2", deadline: Date.now() + 9000 } }, (i) => (i ? {} : { sittingOut: true, state: "out", cards: null, handName: null }))]],
  menu: [[facing(6)], (p) => p.click("#menu")],
  blind6: [[room(6, { turn: { id: "p3", deadline: Date.now() + 9000 }, toCall: 40 }, (i) => (i ? {} : { state: "waiting", waiting: "bigBlind", cards: null, handName: null, total: 0 }))]],
  leaving6: [[room(6, { ...yours() }, (i) => (i === 1 || i === 5 ? { removing: true } : {}))], (p) => p.click("#menu")],
  setup: [[facing(6)], async (p) => { await p.click("#menu"); await p.click("text=Table settings"); }],
  ranks: [[facing(6)], (p) => p.click("button.handname")],
  fair: [[facing(6), pay(6, "p0", [0, 2, 4])], async (p) => { await p.click("#menu"); await p.click("text=Check the shuffle"); }],
};
export const SIZES = [[375, 812], [320, 568], [812, 375], [768, 1024], [1440, 900]];

if (process.argv[1]?.endsWith("poker-look.mjs")) {
  const k = await setup(), file = readFileSync("public/poker/index.html"), csp = (await fetch(k.base + "/blackjack")).headers.get("content-security-policy");
  const jobs = Object.entries(SCENES).flatMap(([name, x]) => SIZES.map((s) => [name, x, s])).filter(([n, , s]) => (only.includes(",") ? only.split(",").some((o) => o === n || o === `${n}-${s[0]}`) : `${n}-${s[0]}`.includes(only)));
  let faults = 0; const made = [];
  async function one([name, [states, then, isNew], [width, height]]) {
    const ctx = await k.browser.newContext({ viewport: { width, height }, isMobile: width < 1000, hasTouch: width < 1000, deviceScaleFactor: width < 1000 ? 2 : 1 }), page = await ctx.newPage(), bad = watch(page);
    try {
    let sock; page.on("response", (r) => { if (r.status() >= 400) bad.push(r.status() + " " + new URL(r.url()).pathname); });
    await page.addInitScript(([flat, fresh]) => { localStorage.setItem("bluff.poker.flat", flat ? "1" : "0"); if (!fresh) localStorage.setItem("bluff.poker.learned", "check,call"); }, [FLAT, !!isNew]);
    await page.route(/\/(p\/fixture1|poker)$/, (r) => r.fulfill({ body: file, contentType: "text/html; charset=utf-8", headers: csp ? { "content-security-policy": csp } : {} }));
    if (OTHER) await page.route(/poker\/(scene|kit)\.js$/, (r) => r.fulfill({ body: readFileSync(`${OTHER}/${r.request().url().split("/").at(-1)}`), contentType: "text/javascript" }));
    await page.routeWebSocket(/\/ws/, (ws) => { sock = ws; ws.onMessage((m) => { if (JSON.parse(m).t !== "hello") return; ws.send(JSON.stringify({ t: "welcome", id: "p0", token: "tok", now: Date.now() })); if (states[0]) ws.send(JSON.stringify({ t: "state", now: Date.now(), room: states[0] })); }); });
    await page.goto(k.base + (states.length ? "/p/fixture1" : "/poker"));
    await page.waitForFunction(() => window.__scene, null, { timeout: 120000 });
    const rest = () => page.waitForFunction(() => { const s = window.__scene; return s && (typeof s.idle === "function" ? s.idle() : s.idle !== false); }, null, { timeout: 90000 });
    await page.waitForTimeout(500); await rest();
    for (const r of states.slice(1)) { sock.send(JSON.stringify(r.t ? r : { t: "state", now: Date.now(), room: r })); await page.waitForTimeout(300); await rest(); }
    await then?.(page); await page.waitForTimeout(name.startsWith("xbeat") || name === "tourover" ? 4600 : /^(chance|xtwice)/.test(name) ? 1500 : 350);
    const path = `test/shots/poker-${tag}-${name}-${width}.png`;
    const plain = await page.evaluate(() => !!window.__scene.flat);
    await page.screenshot({ path, timeout: 120000 }); made.push([name, width, height, path]);
    const out = await page.evaluate(() => {
      const out = [], hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1, open = document.querySelector(".menu");
      const boxes = [...document.querySelectorAll(".labels > *")].filter((e) => getComputedStyle(e).visibility !== "hidden").map((e) => [e.textContent, e.getBoundingClientRect(), e]);
      const dock = document.querySelector(".dock")?.getBoundingClientRect(), bar = document.querySelector(".bar")?.getBoundingClientRect(), b = window.__scene.whereBoard?.();
      const board = b?.w && document.querySelector(".labels") ? { left: b.x - b.w / 2, right: b.x + b.w / 2, top: b.y - b.h / 2, bottom: b.y + b.h / 2 } : null;
      if (!open) boxes.forEach(([n, a, e], i) => { boxes.slice(i + 1).forEach(([m, c]) => { if (hit(a, c)) out.push(`${n} x ${m}`); }); if (dock && hit(a, dock)) out.push(n + " x dock"); if (bar && hit(a, bar)) out.push(n + " x bar"); if (board && hit(a, board) && !e.matches(".lasthand") /* only while there are no shared cards: poker-play checks that */) out.push(n + " x board"); if (a.left < -1 || a.right > innerWidth + 1) out.push(n + " off"); });
      if (!open) for (const p of window.__scene ? document.querySelectorAll(".tag, .handname") : []) for (const id of [...document.querySelectorAll(".tag")].map((e) => e.dataset.at)) { const c = window.__scene.whereCards?.(id), r = p.getBoundingClientRect(); if (c && p.dataset.at !== id && hit(r, { left: c.x - c.w / 2 + 3, right: c.x + c.w / 2 - 3, top: c.y - c.h / 2 + 3, bottom: c.y + c.h / 2 - 3 }) && document.querySelector(`.tag[data-at="${id}"]:not(.off)`)) out.push(`plate of ${p.dataset.at} on the cards of ${id}`); }
      for (const e of document.querySelectorAll(".btn, .early, .pick, .head strong, .result strong, .result span, .result small, .result b, .lasthand span, .lasthand small, .tell, .size, .opt > span, .opt b, .stake, .pot, .handname, .row1, .fit, .rules, .rules b, .moves .btn")) if (e.clientWidth && (e.scrollWidth > e.clientWidth + 1 || (!e.matches(".pot, .handname") && e.scrollHeight > e.clientHeight + 2))) out.push("cut " + e.className + ": " + e.textContent);
      if (open) for (const e of open.querySelectorAll(".opt")) for (const kid of e.children) { const r = kid.getBoundingClientRect(), o = e.getBoundingClientRect(); if (r.top < o.top - 1 || r.bottom > o.bottom + 1) out.push("spills out of its row: " + kid.textContent); }
      if (open) for (const e of open.querySelectorAll("*")) { const r = e.getBoundingClientRect(); if (r.width && (r.right > innerWidth + 1 || r.left < -1)) out.push("menu off " + e.className); }
      return [...new Set(out)];
    });
    const rules = (await page.evaluate(() => { document.querySelectorAll("#flat, #table").forEach((e) => e.remove()); document.querySelectorAll(".mini, .fc").forEach((e) => e.remove()); }), await audit(page)).filter((x) => !/handname.* height|laycard|span.mark small|pot height|chip radius|input. height|type=range/.test(x));
    if (!FLAT && plain) out.push("the 3D table did not start");
    const all = [...out, ...rules, ...new Set(bad)];
    faults += all.length;
    console.log(name.padEnd(8), String(width).padEnd(5), all.join(" | ") || "clean");
    } finally { await ctx.close(); } // one page at a time, closed whatever happens
  }
  const lanes = Array.from({ length: 1 }, async () => { while (jobs.length) { const j = jobs.shift(); await one(j).catch((e) => { faults++; console.log("FAILED", j[0], j[2][0], e.message.split("\n").slice(0, 3).join(" ")); }); } });
  await Promise.all(lanes);
  // Sheets: every scene at one size, side by side.
  for (const [w, hh] of SIZES) {
    const list = made.filter((m) => m[1] === w).sort((a, b) => Object.keys(SCENES).indexOf(a[0]) - Object.keys(SCENES).indexOf(b[0]));
    if (!list.length) continue;
    const show = w > 1000 ? 720 : w > 800 ? 609 : w > 700 ? 384 : w, cols = Math.min(list.length, w > 800 ? 3 : 6), page = await k.browser.newPage({ viewport: { width: cols * (show + 12) + 12, height: 400 } });
    await page.setContent(`<body style="margin:0;background:#777;display:grid;grid-template-columns:repeat(${cols},${show}px);gap:12px;padding:12px">${list.map((m) => `<img style="width:${show}px;display:block" src="data:image/png;base64,${readFileSync(m[3]).toString("base64")}">`).join("")}</body>`);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `test/shots/sheet-poker-${tag}${only ? "-" + only.replace(/\W/g, "_").slice(0, 24) : ""}-${w}.png`, fullPage: true }); await page.close();
  }
  console.log(faults ? `${faults} faults` : "Everything clean"); await k.done(); process.exit(faults ? 1 : 0);
}
