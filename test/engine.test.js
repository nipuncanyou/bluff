import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RANKS, SUITS, rankOf, suitOf, normalizeSettings, createGame, act, tick, nextDeadline,
  removePlayer, viewFor, botAction, shiftDeadlines,
} from '../src/engine.js';

const T0 = 1_000_000;

function makeRng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A game with chosen hands: rig({a: ['AS0'], b: [...]}, settings). First key leads.
// Undealt cards go to `removed` so that conservation still holds.
function rig(hands, settings = {}) {
  const ids = Object.keys(hands);
  const game = createGame({
    players: ids.map((id) => ({ id, name: id.toUpperCase() })),
    settings: { window: 0, timer: 0, decks: 1, ...settings },
    rng: makeRng(1), now: T0, leaderId: ids[0],
  });
  const all = game.players.flatMap((p) => p.hand);
  for (const p of game.players) p.hand = [...hands[p.id]];
  const used = Object.values(hands).flat();
  assert.ok(used.every((c) => all.includes(c)) && new Set(used).size === used.length, 'bad rig');
  game.removed = all.filter((c) => !used.includes(c));
  checkInvariants(game);
  return game;
}

const ctx = (now = T0) => ({ now, rng: makeRng(7) });
function ok(game, id, action, now) {
  const r = act(game, id, action, ctx(now));
  assert.equal(r.ok, true, r.error);
  checkInvariants(game);
  return r.events;
}
function bad(game, id, action, pattern, now) {
  const before = structuredClone(game);
  const r = act(game, id, action, ctx(now));
  assert.equal(r.ok, false, `should be illegal: ${JSON.stringify(action)}`);
  assert.equal(typeof r.error, 'string');
  if (pattern) assert.match(r.error, pattern);
  assert.deepStrictEqual(game, before);
}
const play = (cards, rank) => ({ type: 'play', cards, ...(rank ? { rank } : {}) });
const pass = { type: 'pass' };
const call = (game) => ({ type: 'call', playId: game.plays.at(-1)?.id });
const types = (events) => events.map((e) => e.type);
const P = (game, id) => game.players.find((p) => p.id === id);
const endReveal = (game) => {
  const events = tick(game, ctx(nextDeadline(game)));
  checkInvariants(game);
  return events;
};
const places = (game) => Object.fromEntries(game.results.map((r) => [r.id, r.place]));

const CARD = /"((?:[2-9AJQK]|10)[SHDC][0-2])"/g;
const cardsIn = (value) => [...(JSON.stringify(value) ?? '').matchAll(CARD)].map((m) => m[1]);

function checkInvariants(g) {
  const cards = [
    ...g.players.flatMap((p) => p.hand), ...g.plays.flatMap((p) => p.cards), ...g.aside, ...g.removed,
  ];
  assert.equal(cards.length, 52 * g.decks);
  assert.equal(new Set(cards).size, cards.length);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(g)), g);

  const status = (s) => g.players.filter((p) => p.status === s);
  for (const p of status('in')) assert.ok(p.hand.length > 0 || g.phase === 'over', 'in without cards');
  for (const s of ['pending', 'out', 'left']) for (const p of status(s)) assert.equal(p.hand.length, 0);
  assert.ok(status('pending').length <= 1);
  if (status('pending').length && g.phase !== 'over') {
    assert.equal(g.phase, 'turn');
    assert.equal(g.plays.at(-1).playerId, status('pending')[0].id);
  }

  if (g.phase === 'turn') {
    assert.equal(P(g, g.turnId).status, 'in');
    const movers = g.players.filter((p) => viewFor(g, p.id).can.play);
    if (g.windowEndsAt === null) assert.deepEqual(movers.map((p) => p.id), [g.turnId]);
    else {
      assert.equal(movers.length, 0);
      assert.equal(nextDeadline(g), g.windowEndsAt);
    }
    assert.equal(g.deadline === null, g.settings.timer === 0);
    assert.notEqual(g.plays.at(-1)?.playerId, g.turnId, 'answering own play');
    if (g.settings.mode === 'ladder') assert.ok(g.rank);
    else assert.equal(g.rank === null, g.plays.length === 0);
  } else if (g.phase === 'reveal') {
    assert.equal(nextDeadline(g), g.reveal.endsAt);
    assert.equal(g.turnId, null);
  } else {
    assert.equal(g.phase, 'over');
    assert.equal(nextDeadline(g), null);
    assert.equal(g.results.length, g.players.length);
    assert.equal(g.results.filter((r) => r.place === 1).length >= 1, true);
  }

  for (const id of [null, ...g.players.map((p) => p.id)]) {
    const v = viewFor(g, id);
    const { hand, reveal, ...rest } = v;
    assert.deepEqual(cardsIn(rest), [], 'card leaked in view');
    assert.deepEqual(hand, id === null ? null : P(g, id).hand);
    if (reveal) {
      const { cards: shown, ...others } = reveal;
      assert.deepEqual(cardsIn(others), []);
      assert.deepEqual(shown, g.reveal.cards);
    }
    assert.equal(v.can.call, id !== null && v.canCallIds.includes(id));
    if (v.can.pass) assert.ok(v.can.play);
  }
}

// ---- Settings and setup ----

test('card helpers', () => {
  assert.equal(RANKS.length, 13);
  assert.equal(SUITS.length, 4);
  assert.equal(rankOf('10H0'), '10');
  assert.equal(suitOf('10H0'), 'H');
  assert.equal(rankOf('AS2'), 'A');
  assert.equal(suitOf('AS2'), 'S');
});

test('normalizeSettings gives full valid settings for anything', () => {
  const defaults = { mode: 'same', decks: 'auto', callers: 'anyone', window: 3, timer: 30, end: 'last' };
  const junk = [undefined, null, 5, 'x', [], {}, { mode: 'zz', decks: {}, callers: 1, window: null, timer: [], end: NaN },
    JSON.parse('{"__proto__":{"mode":"ladder"},"constructor":1}'), { window: '', timer: NaN, decks: 'auto' }];
  for (const j of junk) assert.deepEqual(normalizeSettings(j), defaults);
  assert.equal(Object.getPrototypeOf(normalizeSettings(junk[7])), Object.prototype);
  assert.deepEqual(
    normalizeSettings({ mode: 'ladder', decks: '2', callers: 'next', window: 99, timer: 1e9, end: 'first', x: 1 }),
    { mode: 'ladder', decks: 2, callers: 'next', window: 10, timer: 60, end: 'first' });
  assert.equal(normalizeSettings({ window: -4 }).window, 0);
  assert.equal(normalizeSettings({ window: Infinity }).window, 10);
  assert.equal(normalizeSettings({ timer: 0 }).timer, 0);
  assert.equal(normalizeSettings({ timer: 16 }).timer, 15);
  assert.equal(normalizeSettings({ decks: 9 }).decks, 3);
  assert.equal(normalizeSettings({ decks: 0 }).decks, 1);
});

test('deals evenly with the right number of decks and a valid leader', () => {
  for (let n = 2; n <= 10; n++) {
    for (const decks of ['auto', 1, 2, 3]) {
      const players = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `N${i}` }));
      const g = createGame({ players, settings: { decks }, rng: makeRng(n), now: T0 });
      checkInvariants(g);
      assert.equal(g.decks, decks === 'auto' ? (n <= 4 ? 1 : n <= 7 ? 2 : 3) : decks);
      assert.equal(viewFor(g, null).maxPlay, 4 * g.decks);
      const sizes = g.players.map((p) => p.hand.length);
      assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1);
      assert.equal(g.leaderId, g.turnId);
    }
  }
});

test('leaderId is honoured, otherwise the first leader is random', () => {
  const players = ['a', 'b', 'c'].map((id) => ({ id, name: id }));
  const start = (seed, leaderId) => createGame({ players, settings: {}, rng: makeRng(seed), now: T0, leaderId }).turnId;
  assert.equal(start(1, 'c'), 'c');
  const seen = new Set();
  for (let s = 0; s < 40; s++) seen.add(start(s, 'gone'));
  assert.equal(seen.size, 3);
});

test('createGame rejects bad player lists', () => {
  const make = (ids) => () => createGame({ players: ids.map((id) => ({ id, name: id })), settings: {}, rng: makeRng(1), now: T0 });
  assert.throws(make(['a']));
  assert.throws(make(['a', 'a']));
  assert.throws(make(Array.from({ length: 11 }, (_, i) => `p${i}`)));
});

test('view hand is sorted by rank then suit, even after taking a pile', () => {
  const g = rig({ a: ['KS0', '2C0', '5S0'], b: ['AH0', '10D0', '2S0'] });
  ok(g, 'a', play(['KS0', '2C0'], '7'));
  ok(g, 'b', pass);
  ok(g, 'a', play(['5S0'], '5'));
  const h = rig({ a: ['KS0', '2C0', '5S0'], b: ['AH0', '2S0', '10D0'] });
  ok(h, 'a', play(['KS0'], 'K'));
  ok(h, 'b', call(h));
  assert.deepEqual(viewFor(h, 'b').hand, ['AH0', '2S0', '10D0', 'KS0']);
});

// ---- Same mode ----

test('same mode: leader must name a rank, followers inherit it', () => {
  const g = rig({ a: ['AS0', '2S0'], b: ['3S0', '4S0'], c: ['5S0', '6S0'] });
  let v = viewFor(g, 'a');
  assert.deepEqual([v.rank, v.isLead, v.can], [null, true, { play: true, pass: false, call: false }]);
  bad(g, 'a', play(['AS0']), /rank/);
  for (const r of ['1', 'a', 11, null, ['A'], '__proto__', 'length']) bad(g, 'a', { type: 'play', cards: ['AS0'], rank: r }, /rank/);
  bad(g, 'a', pass, /leading/);
  bad(g, 'a', call(g), /nothing/);
  bad(g, 'b', play(['3S0'], '3'), /turn/);
  assert.deepEqual(ok(g, 'a', play(['AS0'], '9')), [{ type: 'play', playerId: 'a', count: 1, rank: '9', playId: 1 }]);
  assert.equal(g.turnId, 'b');
  ok(g, 'b', play(['3S0'], 'Q')); // extra rank is ignored
  v = viewFor(g, 'c');
  assert.equal(v.rank, '9');
  assert.equal(v.isLead, false);
  assert.deepEqual(v.plays.map((p) => p.rank), ['9', '9']);
  assert.deepEqual(v.lastPlay, { id: 2, playerId: 'b', count: 1, rank: '9' });
  assert.equal(v.pileCount, 2);
  assert.deepEqual(v.can, { play: true, pass: true, call: true });
});

test('same mode: a pass does not lock you out, and a new play clears passes', () => {
  const g = rig({ a: ['AS0', '2S0'], b: ['3S0', '4S0'], c: ['5S0', '6S0'] });
  ok(g, 'a', play(['AS0'], 'A'));
  ok(g, 'b', pass);
  assert.deepEqual(viewFor(g, null).passedIds, ['b']);
  ok(g, 'c', play(['5S0']));
  assert.deepEqual(g.passedIds, []);
  assert.equal(g.turnId, 'a');
  ok(g, 'a', pass);
  assert.equal(g.turnId, 'b');
  ok(g, 'b', play(['3S0']));
  assert.equal(g.turnId, 'c');
});

test('same mode: all others pass, pile is set aside, maker leads', () => {
  const g = rig({ a: ['AS0', '2S0'], b: ['3S0', '4S0'], c: ['5S0', '6S0'] });
  ok(g, 'a', play(['AS0'], 'A'));
  ok(g, 'b', play(['3S0']));
  ok(g, 'c', pass);
  assert.deepEqual(ok(g, 'a', pass), [{ type: 'pass', playerId: 'a' }, { type: 'aside', count: 2 }]);
  const v = viewFor(g, 'b');
  assert.deepEqual([v.turnId, v.leaderId, v.rank, v.isLead, v.pileCount, v.asideCount, v.lastPlay], ['b', 'b', null, true, 0, 2, null]);
  bad(g, 'a', { type: 'call', playId: 2 }, /nothing/);
});

test('the latest play is still callable after passes, by anyone who passed too', () => {
  const g = rig({ a: ['AS0', '2S0'], b: ['3S0', '4S0'], c: ['5S0', '6S0'], d: ['7S0'] });
  ok(g, 'a', play(['2S0'], 'A'));
  ok(g, 'b', pass);
  ok(g, 'c', pass);
  assert.deepEqual(viewFor(g, null).canCallIds, ['b', 'c', 'd']);
  ok(g, 'b', call(g));
  assert.equal(g.reveal.takerId, 'a');
  assert.equal(g.leaderId, 'b');
});

// ---- Calls ----

test('bluff caught: maker takes the whole pile, caller leads after the reveal', () => {
  const g = rig({ a: ['AS0', '2S0'], b: ['3S0', '4S0'], c: ['5S0', '6S0'] });
  ok(g, 'a', play(['AS0'], 'A'));
  ok(g, 'b', play(['3S0']));
  const events = ok(g, 'a', call(g)); // out of turn
  const expected = { callerId: 'a', playerId: 'b', rank: 'A', cards: ['3S0'], bluff: true, takerId: 'b', taken: 2 };
  assert.deepEqual(events, [{ type: 'call', ...expected }]);
  const v = viewFor(g, 'c');
  assert.equal(v.phase, 'reveal');
  assert.deepEqual(v.reveal, { ...expected, endsAt: T0 + 5000 });
  assert.deepEqual([v.pileCount, v.turnId, v.rank, v.can], [0, null, null, { play: false, pass: false, call: false }]);
  for (const id of ['a', 'b', 'c']) {
    bad(g, id, play(['5S0'], '5'), /shown/);
    bad(g, id, { type: 'call', playId: 2 }, /shown/);
  }
  assert.deepEqual(tick(g, ctx(T0 + 4999)), []);
  assert.equal(g.phase, 'reveal');
  tick(g, ctx(T0 + 5000));
  assert.deepEqual([g.phase, g.turnId, g.leaderId, viewFor(g, null).reveal], ['turn', 'a', 'a', null]);
  assert.equal(P(g, 'b').hand.length, 3);
});

test('honest play called: caller takes the pile, maker leads', () => {
  const g = rig({ a: ['AS0', 'AH0', '2S0'], b: ['3S0', '4S0'], c: ['5S0'] });
  ok(g, 'a', play(['AS0', 'AH0'], 'A'));
  const [e] = ok(g, 'c', call(g));
  assert.deepEqual([e.bluff, e.takerId, e.taken], [false, 'c', 2]);
  endReveal(g);
  assert.equal(g.turnId, 'a');
});

test('one wrong card among right ones is a bluff', () => {
  const g = rig({ a: ['AS0', 'AH0', '2S0', '9S0'], b: ['3S0'] });
  ok(g, 'a', play(['AS0', 'AH0', '2S0'], 'A'));
  assert.equal(ok(g, 'b', call(g))[0].bluff, true);
});

test('who may call', () => {
  const hands = { a: ['AS0', '2S0'], b: ['3S0', '4S0'], c: ['5S0', '6S0'] };
  const any = rig(hands);
  ok(any, 'a', play(['AS0'], 'A'));
  bad(any, 'a', call(any), /own/);
  assert.deepEqual(viewFor(any, null).canCallIds, ['b', 'c']);
  const next = rig(hands, { callers: 'next', window: 5 });
  ok(next, 'a', play(['AS0'], 'A'));
  assert.equal(next.windowEndsAt, null); // window ignored
  bad(next, 'c', call(next), /next/);
  bad(next, 'a', call(next), /own/);
  assert.deepEqual(viewFor(next, null).canCallIds, ['b']);
  ok(next, 'b', pass);
  bad(next, 'b', call(next), /next/);
  ok(next, 'c', call(next));
});

test('stale, missing and junk playId', () => {
  const g = rig({ a: ['AS0', '2S0'], b: ['3S0', '4S0'], c: ['5S0', '6S0'] });
  ok(g, 'a', play(['AS0'], 'A'));
  ok(g, 'b', play(['3S0']));
  for (const playId of [1, 3, '2', null, undefined, [2], {}, NaN]) bad(g, 'c', { type: 'call', playId }, /no longer/);
});

test('play ids never repeat within a game', () => {
  const g = rig({ a: ['AS0', '2S0'], b: ['3S0', '4S0'] });
  ok(g, 'a', play(['AS0'], 'A'));
  ok(g, 'b', call(g));
  endReveal(g);
  assert.equal(ok(g, 'a', play(['2S0'], '2'))[0].playId, 2);
});

// ---- Bad input ----

test('illegal and hostile actions are refused and change nothing', () => {
  const g = rig({ a: ['AS0', '2S0', '3S0', '4S0', '5S0', '6S0'], b: ['7S0'] });
  const cardLists = [
    undefined, null, 'AS0', {}, { length: 1, 0: 'AS0' }, [], ['AS0', 'AS0'], ['7S0'], ['AS1'], [null], [['AS0']],
    ['__proto__'], ['constructor'], ['length'], [0], [{ toString: 'AS0' }],
    ['AS0', '2S0', '3S0', '4S0', '5S0'], Array(1e6).fill('AS0'), new Array(3), new Array(1),
  ];
  for (const cards of cardLists) bad(g, 'a', { type: 'play', cards, rank: 'A' });
  for (const action of [undefined, null, 1, 'play', [], {}, { type: '__proto__' }, { type: 'toString' }, { type: ['play'] },
    JSON.parse('{"__proto__":{"type":"play"},"cards":["AS0"],"rank":"A"}'), () => {}]) bad(g, 'a', action, /not a move/);
  for (const id of ['zz', null, undefined, '__proto__', 'constructor', 0, {}]) bad(g, id, play(['AS0'], 'A'), /not in/);
  assert.equal({}.type, undefined);
});

test('players with odd ids still work', () => {
  const players = ['__proto__', 'constructor', 'toString'].map((id) => ({ id, name: id }));
  const g = createGame({ players, settings: { window: 0 }, rng: makeRng(3), now: T0, leaderId: '__proto__' });
  ok(g, '__proto__', play([P(g, '__proto__').hand[0]], 'A'));
  ok(g, 'toString', call(g));
  removePlayer(g, 'constructor', ctx());
  checkInvariants(g);
});

test('maxPlay is 4 per deck', () => {
  const hand = ['AS0', 'AH0', 'AD0', 'AC0', 'AS1', 'AH1', 'AD1', 'AC1', '2S0'];
  const g = rig({ a: hand, b: ['3S0'] }, { decks: 2 });
  bad(g, 'a', play(hand, 'A'), /at most 8/);
  ok(g, 'a', play(hand.slice(0, 8), 'A'));
});

// ---- Window and timers ----

test('window blocks play and pass, not calls, and the timer starts after it', () => {
  const g = rig({ a: ['AS0', '2S0'], b: ['3S0', '4S0'], c: ['5S0', '6S0'] }, { window: 3, timer: 15 });
  assert.equal(nextDeadline(g), T0 + 15000);
  ok(g, 'a', play(['AS0'], 'A'));
  assert.equal(nextDeadline(g), T0 + 3000);
  assert.equal(g.deadline, T0 + 18000);
  bad(g, 'b', pass, /Wait/);
  bad(g, 'b', play(['3S0']), /Wait/, T0 + 2999);
  assert.deepEqual(viewFor(g, 'b').can, { play: false, pass: false, call: true });
  const copy = structuredClone(g);
  ok(copy, 'b', call(copy)); // the turn player may call at once
  const late = structuredClone(g);
  ok(late, 'b', pass, T0 + 3000); // no need to wait for tick
  assert.equal(late.windowEndsAt, null);
  assert.equal(late.deadline, T0 + 18000);
  assert.deepEqual(tick(g, ctx(T0 + 3000)), []);
  assert.deepEqual(viewFor(g, 'b').can, { play: true, pass: true, call: true });
  assert.equal(nextDeadline(g), T0 + 18000);
});

test('timeout passes when following, and can set the pile aside', () => {
  const g = rig({ a: ['AS0', '2S0'], b: ['3S0', '4S0'] }, { timer: 15 });
  ok(g, 'a', play(['AS0'], 'A'));
  assert.deepEqual(tick(g, ctx(T0 + 14999)), []);
  assert.deepEqual(types(tick(g, ctx(T0 + 15000))), ['timeout', 'pass', 'aside']);
  checkInvariants(g);
  assert.equal(g.turnId, 'a');
  assert.equal(g.deadline, T0 + 30000);
});

test('timeout when leading plays one random own card, claimed truthfully', () => {
  const seen = new Set();
  for (let seed = 0; seed < 60; seed++) {
    const g = rig({ a: ['AS0', '2S0', 'KS0'], b: ['3S0'] }, { timer: 15 });
    const events = tick(g, { now: T0 + 15000, rng: makeRng(seed) });
    assert.deepEqual(types(events), ['timeout', 'play']);
    const [p] = g.plays;
    assert.equal(p.cards.length, 1);
    assert.equal(rankOf(p.cards[0]), p.rank);
    seen.add(p.rank);
  }
  assert.equal(seen.size, 3);
});

test('timeout in ladder plays a card of the rank if held, else any one card', () => {
  const g = rig({ a: ['KS0', 'AS0', 'QS0'], b: ['3S0', '4S0'] }, { mode: 'ladder', timer: 15 });
  tick(g, ctx(T0 + 15000));
  assert.deepEqual(g.plays[0].cards, ['AS0']);
  tick(g, ctx(T0 + 30000));
  assert.equal(g.plays[1].rank, '2');
  assert.equal(g.plays[1].cards.length, 1);
  checkInvariants(g);
});

test('a very late tick runs the window and one timeout, and terminates', () => {
  const g = rig({ a: ['AS0', '2S0'], b: ['3S0', '4S0'], c: ['5S0'] }, { window: 3, timer: 15 });
  ok(g, 'a', play(['AS0'], 'A'));
  assert.deepEqual(types(tick(g, ctx(T0 + 1e9))), ['timeout', 'pass']);
  assert.equal(g.deadline, T0 + 1e9 + 15000);
});

test('timer off: no deadline once the window closes', () => {
  const g = rig({ a: ['AS0', '2S0'], b: ['3S0'] }, { window: 1 });
  assert.equal(nextDeadline(g), null);
  ok(g, 'a', play(['AS0'], 'A'));
  assert.equal(nextDeadline(g), T0 + 1000);
  tick(g, ctx(T0 + 1000));
  assert.equal(nextDeadline(g), null);
  assert.deepEqual(tick(g, ctx(T0 + 1e9)), []);
});

test('shiftDeadlines moves window, turn and reveal times', () => {
  const g = rig({ a: ['AS0', '2S0'], b: ['3S0'] }, { window: 3, timer: 15 });
  ok(g, 'a', play(['AS0'], 'A'));
  shiftDeadlines(g, 500);
  assert.deepEqual([g.windowEndsAt, g.deadline], [T0 + 3500, T0 + 18500]);
  ok(g, 'b', call(g));
  shiftDeadlines(g, 500);
  assert.equal(nextDeadline(g), T0 + 5500);
  assert.equal(g.deadline, null);
});

// ---- Ladder ----

test('ladder: forced ranks, no passing, keeps stepping after a call, wraps K to A', () => {
  const g = rig({ a: ['AS0', '2S0', '3S0'], b: ['4S0', '5S0', '6S0'] }, { mode: 'ladder' });
  let v = viewFor(g, 'a');
  assert.deepEqual([v.rank, v.isLead, v.can.pass], ['A', true, false]);
  ok(g, 'a', { type: 'play', cards: ['2S0'], rank: '9' }); // rank ignored, forced to A
  assert.equal(g.plays[0].rank, 'A');
  assert.equal(viewFor(g, 'b').rank, '2');
  bad(g, 'b', pass, /cannot pass/);
  ok(g, 'b', call(g));
  assert.equal(g.reveal.bluff, true);
  endReveal(g);
  v = viewFor(g, 'b');
  assert.deepEqual([v.turnId, v.rank, v.isLead], ['b', '2', true]);
  bad(g, 'b', pass);
  g.rank = 'K';
  ok(g, 'b', play(['4S0']));
  assert.equal(g.plays.at(-1).rank, 'K');
  assert.equal(viewFor(g, null).rank, 'A');
  ok(g, 'a', play(['AS0']));
  assert.equal(g.plays.at(-1).rank, 'A');
  assert.equal(viewFor(g, null).rank, '2');
});

test('ladder: nobody can pass, and two players finish by accepting', () => {
  const g = rig({ a: ['2S0'], b: ['4S0', '5S0'] }, { mode: 'ladder' });
  ok(g, 'a', play(['2S0']));
  assert.equal(P(g, 'a').status, 'pending');
  assert.deepEqual(types(ok(g, 'b', play(['4S0']))), ['play', 'out', 'over']);
  assert.deepEqual(places(g), { a: 1, b: 2 });
});

// ---- Going out ----

test('pending player: cannot act or call; next play on top confirms the place', () => {
  const g = rig({ a: ['AS0'], b: ['3S0', '4S0'], c: ['5S0', '6S0'] });
  ok(g, 'a', play(['AS0'], 'A'));
  assert.equal(viewFor(g, null).players[0].status, 'pending');
  assert.equal(viewFor(g, null).players[0].place, null);
  for (const action of [pass, play(['AS0'], 'A'), call(g)]) bad(g, 'a', action, /no cards left/);
  const events = ok(g, 'b', play(['3S0']));
  assert.deepEqual(events[1], { type: 'out', playerId: 'a', place: 1 });
  assert.equal(g.turnId, 'c');
  bad(g, 'a', call(g), /out/);
  assert.ok(!viewFor(g, null).canCallIds.includes('a'));
  ok(g, 'c', pass);
  assert.equal(g.turnId, 'b'); // a is skipped, b was the maker
  assert.equal(g.plays.length, 0);
});

test('pending and called on a bluff: takes the pile and is back in', () => {
  const g = rig({ a: ['2S0'], b: ['3S0', '4S0'], c: ['5S0', '6S0'] });
  ok(g, 'a', play(['2S0'], 'A'));
  assert.deepEqual(types(ok(g, 'c', call(g))), ['call']);
  assert.equal(P(g, 'a').status, 'in');
  assert.deepEqual(P(g, 'a').hand, ['2S0']);
  endReveal(g);
  assert.equal(g.turnId, 'c');
});

test('pending and called on the truth: out, and the next active player after the maker leads', () => {
  const g = rig({ a: ['AS0'], b: ['3S0', '4S0'], c: ['5S0', '6S0'] });
  ok(g, 'a', play(['AS0'], 'A'));
  assert.deepEqual(types(ok(g, 'c', call(g))), ['call', 'out']);
  assert.equal(P(g, 'c').hand.length, 3);
  endReveal(g);
  assert.equal(g.turnId, 'b');
});

test('everyone passes on a pending play: aside, out, next player leads', () => {
  const g = rig({ a: ['AS0'], b: ['3S0', '4S0'], c: ['5S0', '6S0'] });
  ok(g, 'a', play(['AS0'], 'A'));
  ok(g, 'b', pass);
  assert.deepEqual(types(ok(g, 'c', pass)), ['pass', 'aside', 'out']);
  assert.equal(g.turnId, 'b');
  assert.equal(viewFor(g, 'b').isLead, true);
});

test('two players left: accept by pass, by play, or call', () => {
  const start = (first) => {
    const g = rig({ a: [first], b: ['3S0', '4S0'] });
    ok(g, 'a', play([first], 'A'));
    assert.deepEqual(viewFor(g, 'b').can, { play: true, pass: true, call: true });
    return g;
  };
  let g = start('2S0');
  assert.deepEqual(types(ok(g, 'b', pass)), ['pass', 'aside', 'out', 'over']);
  assert.deepEqual(g.results, [{ id: 'a', name: 'A', place: 1, cards: 0 }, { id: 'b', name: 'B', place: 2, cards: 2 }]);
  for (const id of ['a', 'b']) bad(g, id, pass, /over/);

  g = start('2S0');
  assert.deepEqual(types(ok(g, 'b', play(['3S0', '4S0']))), ['play', 'out', 'over']);
  assert.deepEqual(places(g), { a: 1, b: 2 }); // b emptied the hand too, but second

  g = start('AS0'); // honest: the cards are shown before the game ends
  assert.deepEqual(types(ok(g, 'b', call(g))), ['call', 'out']);
  assert.equal(g.phase, 'reveal');
  assert.deepEqual(types(endReveal(g)), ['over']);
  assert.deepEqual(places(g), { a: 1, b: 2 });
  assert.equal(viewFor(g, null).reveal, null);

  g = start('2S0'); // bluff: play on
  ok(g, 'b', call(g));
  assert.deepEqual(types(endReveal(g)), []);
  assert.deepEqual([g.phase, g.turnId], ['turn', 'b']);
});

test('chain of players going out one on top of another', () => {
  const g = rig({ a: ['AS0'], b: ['AH0'], c: ['3S0', '4S0'], d: ['AD0'] });
  ok(g, 'a', play(['AS0'], 'A'));
  assert.equal(ok(g, 'b', play(['AH0']))[1].place, 1);
  assert.equal(ok(g, 'c', play(['3S0']))[1].place, 2);
  ok(g, 'd', play(['AD0']));
  assert.equal(g.turnId, 'c');
  assert.deepEqual(types(ok(g, 'c', pass)), ['pass', 'aside', 'out', 'over']);
  assert.deepEqual(places(g), { a: 1, b: 2, d: 3, c: 4 });
});

test('end "first": stops at the first finisher, the rest by fewest cards, ties share', () => {
  const g = rig({ a: ['AS0'], b: ['3S0', '4S0', '5S0'], c: ['6S0', '7S0'], d: ['8S0', '9S0'], e: ['10S0'] }, { end: 'first' });
  ok(g, 'a', play(['AS0'], 'A'));
  assert.equal(g.phase, 'turn'); // still pending
  assert.deepEqual(types(ok(g, 'b', play(['3S0']))), ['play', 'out', 'over']);
  assert.deepEqual(places(g), { a: 1, e: 2, b: 3, c: 3, d: 3 });
  const h = rig({ a: ['AS0'], b: ['3S0', '4S0', '5S0'], c: ['6S0', '7S0'] }, { end: 'first' });
  ok(h, 'a', play(['AS0'], 'A'));
  ok(h, 'c', call(h));
  assert.equal(h.phase, 'reveal');
  assert.deepEqual(types(endReveal(h)), ['over']);
  assert.deepEqual(places(h), { a: 1, b: 2, c: 2 });
});

// ---- Leaving ----

test('turn player leaves: turn moves on, cards leave the game', () => {
  const g = rig({ a: ['AS0', '2S0'], b: ['3S0', '4S0'], c: ['5S0', '6S0'] }, { timer: 15 });
  assert.deepEqual(removePlayer(g, 'a', ctx(T0 + 100)), [{ type: 'left', playerId: 'a' }]);
  checkInvariants(g);
  assert.deepEqual([g.turnId, g.leaderId, g.deadline], ['b', 'b', T0 + 15100]);
  assert.equal(viewFor(g, null).isLead, true);
  assert.deepEqual(removePlayer(g, 'a', ctx()), []);
  assert.deepEqual(removePlayer(g, 'nobody', ctx()), []);
  bad(g, 'a', pass, /out of this game/);
});

test('turn player leaves during the window: the window stays for the next player', () => {
  const g = rig({ a: ['AS0', '2S0'], b: ['3S0', '4S0'], c: ['5S0', '6S0'] }, { window: 3, timer: 15 });
  ok(g, 'a', play(['AS0'], 'A'));
  removePlayer(g, 'b', ctx(T0 + 1000));
  checkInvariants(g);
  assert.deepEqual([g.turnId, g.windowEndsAt, g.deadline], ['c', T0 + 3000, T0 + 18000]);
  ok(g, 'c', call(g), T0 + 1500);
});

test('maker leaves right after playing: not callable, window closes, play goes on', () => {
  const g = rig({ a: ['2S0', '9S0'], b: ['3S0', '4S0'], c: ['5S0', '6S0'], d: ['7S0'] }, { window: 3, timer: 15 });
  ok(g, 'a', play(['2S0'], 'A'));
  removePlayer(g, 'a', ctx(T0 + 1000));
  checkInvariants(g);
  assert.deepEqual([g.turnId, g.windowEndsAt, g.deadline], ['b', null, T0 + 16000]);
  assert.deepEqual(viewFor(g, 'b').can, { play: true, pass: true, call: false });
  assert.deepEqual(viewFor(g, 'b').canCallIds, []);
  for (const id of ['b', 'c']) bad(g, id, call(g), /left/);
  const played = structuredClone(g);
  ok(played, 'b', play(['3S0']), T0 + 1000);
  ok(played, 'c', call(played), T0 + 1000); // the new play can be called; pile includes the old one
  assert.equal(played.reveal.taken, 2);
  ok(g, 'b', pass);
  ok(g, 'c', pass);
  assert.deepEqual(types(ok(g, 'd', pass)), ['pass', 'aside']);
  assert.equal(g.turnId, 'b'); // next after the maker's seat
});

test('last player to answer leaves: pile is set aside and the maker leads', () => {
  const g = rig({ a: ['AS0', '2S0'], b: ['3S0', '4S0'], c: ['5S0', '6S0'] });
  ok(g, 'a', play(['AS0'], 'A'));
  ok(g, 'b', pass);
  assert.deepEqual(types(removePlayer(g, 'c', ctx())), ['left', 'aside']);
  checkInvariants(g);
  assert.equal(g.turnId, 'a');
});

test('the same, with a pending maker and one other player: game over', () => {
  const g = rig({ a: ['AS0'], b: ['3S0', '4S0'], c: ['5S0', '6S0'] });
  ok(g, 'a', play(['AS0'], 'A'));
  ok(g, 'b', pass);
  assert.deepEqual(types(removePlayer(g, 'c', ctx())), ['left', 'aside', 'out', 'over']);
  assert.deepEqual(places(g), { a: 1, b: 2, c: 3 });
});

test('a pending player who leaves gives up the place', () => {
  const g = rig({ a: ['AS0'], b: ['3S0', '4S0'], c: ['5S0'] });
  ok(g, 'a', play(['AS0'], 'A'));
  removePlayer(g, 'a', ctx());
  checkInvariants(g);
  ok(g, 'b', pass);
  ok(g, 'c', play(['5S0']));
  ok(g, 'b', pass);
  assert.deepEqual(places(g), { c: 1, b: 2, a: 3 });
});

test('a finished player who leaves keeps the place', () => {
  const g = rig({ a: ['AS0'], b: ['3S0', '4S0'], c: ['5S0', '6S0'] });
  ok(g, 'a', play(['AS0'], 'A'));
  ok(g, 'b', play(['3S0']));
  const before = structuredClone(g);
  assert.deepEqual(removePlayer(g, 'a', ctx()), []);
  assert.deepStrictEqual(g, before);
});

test('leaving until one player remains ends the game; later leavers rank higher', () => {
  const g = rig({ a: ['AS0', '2S0'], b: ['3S0'], c: ['5S0'], d: ['7S0'] });
  removePlayer(g, 'c', ctx());
  removePlayer(g, 'a', ctx());
  checkInvariants(g);
  assert.deepEqual(types(removePlayer(g, 'd', ctx())), ['left', 'over']);
  checkInvariants(g);
  assert.deepEqual(places(g), { b: 1, d: 2, a: 3, c: 4 });
  assert.deepEqual(removePlayer(g, 'b', ctx()), []);
});

test('leaving during the reveal', () => {
  const start = () => {
    const g = rig({ a: ['2S0', '9S0'], b: ['3S0', '4S0'], c: ['5S0', '6S0'] });
    ok(g, 'a', play(['2S0'], 'A'));
    ok(g, 'b', call(g)); // b is right and will lead
    return g;
  };
  let g = start();
  removePlayer(g, 'b', ctx());
  checkInvariants(g);
  assert.equal(g.leaderId, 'c');
  endReveal(g);
  assert.equal(g.turnId, 'c');

  g = start();
  removePlayer(g, 'a', ctx()); // the taker
  checkInvariants(g);
  endReveal(g);
  assert.equal(g.turnId, 'b');

  g = start();
  removePlayer(g, 'b', ctx());
  removePlayer(g, 'c', ctx());
  assert.deepEqual(types(endReveal(g)), ['over']);
  assert.deepEqual(places(g), { a: 1, c: 2, b: 3 });

  g = start();
  for (const id of ['a', 'b', 'c']) removePlayer(g, id, ctx());
  checkInvariants(g);
  assert.deepEqual(types(endReveal(g)), ['over']);
});

// ---- Bot ----

test('bot always calls an impossible claim, and a last stand', () => {
  for (let seed = 0; seed < 200; seed++) {
    const g = rig({ a: ['2S0', '3S0', '9S0'], b: ['AS0', 'AH0', 'AD0', '4S0'], c: ['5S0', '6S0'] });
    ok(g, 'a', play(['2S0', '3S0'], 'A'));
    assert.deepEqual(botAction(viewFor(g, 'b'), makeRng(seed)), { type: 'call', playId: 1 });
    const h = rig({ a: ['2S0'], b: ['4S0', '5S0'] });
    ok(h, 'a', play(['2S0'], 'A'));
    assert.equal(botAction(viewFor(h, 'b'), makeRng(seed)).type, 'call');
  }
});

test('bot has nothing to do when it cannot act', () => {
  const g = rig({ a: ['AS0', '2S0'], b: ['3S0', '4S0'], c: ['5S0'] });
  assert.equal(botAction(viewFor(g, 'b'), makeRng(1)), null);
  assert.equal(botAction(viewFor(g, null), makeRng(1)), null);
  ok(g, 'a', play(['AS0'], 'A'));
  ok(g, 'b', call(g));
  assert.equal(botAction(viewFor(g, 'a'), makeRng(1)), null);
});

test('bot bluffs sometimes, passes sometimes and calls sometimes', () => {
  const seen = new Set();
  for (let seed = 0; seed < 300; seed++) {
    const g = rig({ a: ['AS0', '2S0', '7S0'], b: ['3S0', '4S0', '8S0'], c: ['5S0', '6S0'] });
    ok(g, 'a', play(['AS0'], 'A'));
    seen.add(botAction(viewFor(g, 'b'), makeRng(seed)).type);
  }
  assert.deepEqual([...seen].sort(), ['call', 'pass', 'play']);
});

// ---- Simulation ----

const allSettings = [];
for (const mode of ['same', 'ladder']) for (const decks of ['auto', 1, 2, 3]) for (const callers of ['anyone', 'next']) {
  for (const window of [0, 3]) for (const timer of [0, 30]) for (const end of ['last', 'first']) {
    allSettings.push({ mode, decks, callers, window, timer, end });
  }
}
const pick = (rng, list) => list[Math.floor(rng() * list.length)];

function newGame(settings, n, rng) {
  return createGame({
    players: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Name ${i}` })), settings, rng, now: T0,
  });
}

function randomAction(g, rng) {
  const hand = P(g, g.turnId).hand;
  const callers = viewFor(g, null).canCallIds;
  if (callers.length && rng() < 0.12) return [pick(rng, callers), call(g)];
  if (g.windowEndsAt !== null) return null;
  if (viewFor(g, g.turnId).can.pass && rng() < 0.4) return [g.turnId, pass];
  const cards = [...hand].sort(() => rng() - 0.5).slice(0, 1 + Math.floor(rng() * Math.min(g.maxPlay, hand.length)));
  return [g.turnId, { type: 'play', cards, rank: rng() < 0.5 ? rankOf(cards[0]) : pick(rng, RANKS) }];
}

test('simulation: random legal play, junk, leaving and timeouts keep every invariant', () => {
  let games = 0;
  let finished = 0;
  for (const settings of allSettings) for (let n = 2; n <= 10; n++) {
    const rng = makeRng(games * 7919 + 13);
    const g = newGame(settings, n, rng);
    let now = T0;
    const leavers = games % 2 === 0;
    for (let step = 0; step < 400 && g.phase !== 'over'; step++) {
      checkInvariants(g);
      if (rng() < 0.1) {
        const id = `p${Math.floor(rng() * n)}`;
        const junk = { type: pick(rng, ['play', 'pass', 'call', 'x']), cards: pick(rng, [null, ['AS9'], []]), playId: -1 };
        if (junk.type !== 'pass' || id !== g.turnId || g.windowEndsAt !== null) bad(g, id, junk, null, now);
      }
      let events;
      const roll = rng();
      const move = g.phase === 'turn' ? randomAction(g, rng) : null;
      if (leavers && roll < 0.01) events = removePlayer(g, `p${Math.floor(rng() * n)}`, { now, rng });
      else if (!move || (roll > 0.95 && nextDeadline(g) !== null)) {
        now = nextDeadline(g);
        assert.notEqual(now, null, 'stuck');
        events = tick(g, { now, rng });
      } else {
        now += 10;
        const r = act(g, move[0], move[1], { now, rng });
        assert.ok(r.ok, r.error);
        events = r.events;
      }
      for (const e of events) {
        const { cards: shown, ...rest } = e;
        assert.deepEqual(cardsIn(rest), [], 'card leaked in event');
        assert.equal(shown !== undefined, e.type === 'call');
      }
    }
    checkInvariants(g);
    if (g.phase === 'over') finished++;
    games++;
  }
  assert.equal(games, allSettings.length * 9);
  assert.ok(finished > games * 0.3, `only ${finished} of ${games} finished`);
});

// Bots as the server runs them: everyone gets a look at each new play, then the turn player moves.
function botGame(settings, n, seed, check) {
  const rng = makeRng(seed);
  const g = newGame(settings, n, rng);
  let now = T0;
  let turns = 0;
  while (g.phase !== 'over') {
    if (check) checkInvariants(g);
    if (g.phase === 'reveal') {
      now = nextDeadline(g);
      tick(g, { now, rng });
      continue;
    }
    let done = false;
    const v = viewFor(g, null);
    for (const id of v.passedIds.length ? [] : v.canCallIds) {
      if (id === g.turnId) continue;
      const a = botAction(viewFor(g, id), rng);
      if (a) {
        assert.equal(a.type, 'call');
        assert.ok(act(g, id, a, { now, rng }).ok);
        done = true;
        break;
      }
    }
    if (!done) {
      if (g.windowEndsAt !== null) {
        now = g.windowEndsAt;
        tick(g, { now, rng });
      }
      const a = botAction(viewFor(g, g.turnId), rng);
      assert.ok(a, 'bot is stuck on its turn');
      const r = act(g, g.turnId, a, { now, rng });
      assert.ok(r.ok, r.error);
    }
    assert.ok(++turns < 20000, `bot game does not end: ${JSON.stringify(settings)} n=${n} seed=${seed}`);
  }
  if (check) checkInvariants(g);
  return turns;
}

test('simulation: bot games always end in a sensible number of turns', (t) => {
  const stats = {};
  let games = 0;
  for (const settings of allSettings) for (let n = 2; n <= 10; n++) for (let k = 0; k < 4; k++) {
    const turns = botGame(settings, n, games * 31 + 5, k === 0);
    const s = (stats[`${settings.mode}/${settings.end}`] ??= { games: 0, turns: 0, max: 0 });
    s.games++;
    s.turns += turns;
    s.max = Math.max(s.max, turns);
    games++;
  }
  for (const [key, s] of Object.entries(stats)) {
    t.diagnostic(`${key}: ${s.games} games, average ${(s.turns / s.games).toFixed(0)} turns, longest ${s.max}`);
    assert.ok(s.max < 1000, `${key} took ${s.max} turns`);
  }
  assert.ok(games >= 4000);
});
