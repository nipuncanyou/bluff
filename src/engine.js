// Pure rules engine for Bluff. No timers, I/O, clock or global randomness:
// `now` (ms) and `rng` (() => [0, 1)) are always passed in. See SPEC.md.
//
// A game is plain JSON. The only absolute times in it are game.windowEndsAt,
// game.deadline and game.reveal.endsAt (use shiftDeadlines to pause and resume).

export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
export const SUITS = ['S', 'H', 'D', 'C'];
export const REVEAL_MS = 5000;

const TIMERS = [0, 15, 30, 60];
const DEFAULTS = { mode: 'same', decks: 'auto', callers: 'anyone', window: 3, timer: 30, end: 'last' };

export const rankOf = (card) => card.slice(0, -2);
export const suitOf = (card) => card.slice(-2, -1);

export function normalizeSettings(raw) {
  const src = raw !== null && typeof raw === 'object' ? raw : {};
  const get = (key) => (Object.hasOwn(src, key) ? src[key] : undefined);
  const oneOf = (key, allowed) => (allowed.includes(get(key)) ? get(key) : DEFAULTS[key]);
  const num = (key) => {
    const v = get(key);
    if (typeof v !== 'number' && (typeof v !== 'string' || v.trim() === '')) return null;
    return Number.isNaN(Number(v)) ? null : Number(v);
  };
  const decks = num('decks');
  const window = num('window');
  const timer = num('timer');
  return {
    mode: oneOf('mode', ['same', 'ladder']),
    decks: decks === null ? 'auto' : clamp(Math.round(decks), 1, 3),
    callers: oneOf('callers', ['anyone', 'next']),
    window: window === null ? DEFAULTS.window : clamp(Math.round(window), 0, 10),
    timer: timer === null ? DEFAULTS.timer : nearest(TIMERS, clamp(timer, 0, 60)),
    end: oneOf('end', ['last', 'first']),
  };
}

/** deck(decks) may hand over a whole deck that is already shuffled, first card first. */
export function createGame({ players, settings, rng, now, leaderId = null, deck = null }) {
  if (!Array.isArray(players) || players.length < 2 || players.length > 10) {
    throw new Error('A game needs 2 to 10 players.');
  }
  if (new Set(players.map((p) => p.id)).size !== players.length) {
    throw new Error('Player ids must be unique.');
  }
  const s = normalizeSettings(settings);
  const n = players.length;
  const decks = s.decks === 'auto' ? (n <= 4 ? 1 : n <= 7 ? 2 : 3) : s.decks;

  let lead = players.findIndex((p) => p.id === leaderId);
  if (lead < 0) lead = randomIndex(rng, n);

  const game = {
    settings: s,
    decks,
    maxPlay: 4 * decks,
    phase: 'turn',
    players: players.map((p) => ({ id: p.id, name: p.name, hand: [], status: 'in', place: null })),
    turnId: null,
    leaderId: null,
    rank: s.mode === 'ladder' ? RANKS[0] : null, // the rank the next play must claim
    plays: [], // the pile, oldest first: {id, playerId, rank, cards}
    callable: false, // false once the maker of the latest play has left
    passedIds: [],
    aside: [],
    removed: [],
    leftIds: [], // in the order they left
    nextPlayId: 1,
    windowEndsAt: null,
    deadline: null,
    reveal: null,
    results: null,
  };
  // The leader is dealt first, so any extra card goes to the player with the lead.
  (deck ? deck(decks) : shuffledDeck(decks, rng)).forEach((card, i) => game.players[(lead + i) % n].hand.push(card));
  for (const p of game.players) p.hand.sort(compareCards);
  startLead(game, players[lead].id, now);
  return game;
}

export function act(game, playerId, action, { now }) {
  const fail = (error) => ({ ok: false, error });
  if (action === null || typeof action !== 'object') return fail('That is not a move.');
  if (game.phase === 'over') return fail('The game is over.');
  const player = findPlayer(game, playerId);
  if (!player) return fail('You are not in this game.');
  if (player.status === 'pending') return fail('You have no cards left. Wait to see if you are called.');
  if (player.status !== 'in') return fail('You are out of this game.');
  if (game.phase === 'reveal') return fail('Wait for the cards to be shown.');

  const events = [];
  const { type } = action;

  if (type === 'call') {
    const last = latestPlay(game);
    if (!last) return fail('There is nothing to call.');
    if (action.playId !== last.id) return fail('That play can no longer be called.');
    if (!game.callable) return fail('That player left, so the play cannot be called.');
    if (last.playerId === playerId) return fail('You cannot call your own play.');
    if (!callerIds(game).includes(playerId)) return fail('Only the next player can call.');
    doCall(game, player, now, events);
    return { ok: true, events };
  }

  if (type !== 'play' && type !== 'pass') return fail('That is not a move.');
  if (game.turnId !== playerId) return fail('It is not your turn.');
  if (game.windowEndsAt !== null && now < game.windowEndsAt) {
    return fail('Wait a moment so others can call.');
  }

  if (type === 'pass') {
    if (game.settings.mode === 'ladder') return fail('You cannot pass in this mode.');
    if (game.plays.length === 0) return fail('You are leading, so you have to play.');
    doPass(game, player, now, events);
    return { ok: true, events };
  }

  if (!Array.isArray(action.cards) || action.cards.length === 0) return fail('Pick at least one card.');
  if (action.cards.length > game.maxPlay) return fail(`You can play at most ${game.maxPlay} cards.`);
  const cards = [...action.cards];
  if (new Set(cards).size !== cards.length) return fail('You picked the same card twice.');
  if (!cards.every((c) => player.hand.includes(c))) return fail('You do not have those cards.');
  let rank = game.rank;
  if (rank === null) {
    if (!RANKS.includes(action.rank)) return fail('Choose a rank to claim.');
    rank = action.rank;
  }
  doPlay(game, player, cards, rank, now, events);
  return { ok: true, events };
}

export function nextDeadline(game) {
  if (game.phase === 'reveal') return game.reveal.endsAt;
  if (game.phase === 'turn') return game.windowEndsAt ?? game.deadline;
  return null;
}

export function tick(game, { now, rng }) {
  const events = [];
  for (let at = nextDeadline(game); at !== null && at <= now; at = nextDeadline(game)) {
    if (game.phase === 'reveal') {
      game.reveal = null;
      if (isDecided(game)) finish(game, events);
      else startLead(game, game.leaderId, now);
    } else if (game.windowEndsAt !== null) {
      game.windowEndsAt = null;
    } else {
      timeOut(game, now, rng, events);
    }
  }
  return events;
}

export function removePlayer(game, playerId, { now }) {
  const player = findPlayer(game, playerId);
  // Finished players keep their place when they leave.
  if (!player || game.phase === 'over' || (player.status !== 'in' && player.status !== 'pending')) return [];

  const events = [{ type: 'left', playerId }];
  game.removed.push(...player.hand);
  player.hand = [];
  player.status = 'left';
  game.leftIds.push(playerId);
  game.passedIds = game.passedIds.filter((id) => id !== playerId);

  if (game.phase === 'reveal') {
    // The reveal always runs its full time; tick then ends the game or starts the lead.
    if (game.leaderId === playerId) game.leaderId = nextIn(game, playerId)?.id ?? null;
    return events;
  }
  if (isDecided(game)) {
    finish(game, events);
    return events;
  }
  if (latestPlay(game)?.playerId === playerId) {
    game.callable = false;
    if (game.windowEndsAt !== null) {
      game.windowEndsAt = null;
      setDeadline(game, now);
    }
  }
  if (game.turnId === playerId) {
    if (game.plays.length === 0) startLead(game, playerId, now);
    else advanceTurn(game, playerId, now, events);
  }
  return events;
}

// Moves every pending time by `ms`. For pausing: call on resume with the time spent paused.
export function shiftDeadlines(game, ms) {
  if (game.windowEndsAt !== null) game.windowEndsAt += ms;
  if (game.deadline !== null) game.deadline += ms;
  if (game.reveal !== null) game.reveal.endsAt += ms;
}

export function viewFor(game, playerId) {
  const viewer = findPlayer(game, playerId);
  const inTurn = game.phase === 'turn';
  const publicPlay = (p) => ({ id: p.id, playerId: p.playerId, count: p.cards.length, rank: p.rank });
  const last = latestPlay(game);
  const canCallIds = callerIds(game);
  const isLead = inTurn && game.plays.length === 0;
  const canMove = inTurn && viewer !== null && game.turnId === viewer.id && game.windowEndsAt === null;
  return {
    phase: game.phase,
    mode: game.settings.mode,
    decks: game.decks,
    maxPlay: game.maxPlay,
    turnId: game.turnId,
    leaderId: game.leaderId,
    canCallIds,
    rank: game.rank,
    isLead,
    windowEndsAt: game.windowEndsAt,
    deadline: game.deadline,
    pileCount: pileCards(game).length,
    asideCount: game.aside.length,
    lastPlay: last ? publicPlay(last) : null,
    plays: game.plays.map(publicPlay),
    passedIds: [...game.passedIds],
    players: game.players.map((p) => ({
      id: p.id, name: p.name, count: p.hand.length, status: p.status, place: p.place,
    })),
    hand: viewer ? [...viewer.hand] : null,
    reveal: game.reveal ? { ...game.reveal, cards: [...game.reveal.cards] } : null,
    can: {
      play: canMove,
      pass: canMove && !isLead && game.settings.mode === 'same',
      call: viewer !== null && canCallIds.includes(viewer.id),
    },
    results: game.results ? game.results.map((r) => ({ ...r })) : null,
  };
}

// ---- Bot: sees only a GameView ----

export function botAction(view, rng) {
  const hand = view?.hand;
  if (!hand || view.phase !== 'turn') return null;
  if (view.can.call && rng() < callChance(view)) return { type: 'call', playId: view.lastPlay.id };
  if (!view.can.play) return null;

  const byRank = RANKS.map((r) => hand.filter((c) => rankOf(c) === r)).filter((g) => g.length > 0);
  // Cards to get rid of first. Same mode: ranks held in the smallest numbers.
  // Ladder: ranks this bot will not be asked for until the furthest from now.
  const active = view.players.filter((p) => p.status === 'in').length;
  const wait = (group) => {
    let turns = 1;
    while (turns < 13 && RANKS[(RANKS.indexOf(view.rank) + turns * active) % 13] !== rankOf(group[0])) turns++;
    return turns;
  };
  const spare = (rank) => byRank
    .filter((g) => rankOf(g[0]) !== rank)
    .sort(view.mode === 'ladder' ? (a, b) => wait(b) - wait(a) : (a, b) => a.length - b.length)
    .flat();

  if (view.rank === null) {
    const most = Math.max(...byRank.map((g) => g.length));
    const best = byRank.filter((g) => g.length === most);
    const cards = best[randomIndex(rng, best.length)].slice(0, view.maxPlay);
    const rank = rankOf(cards[0]);
    if (cards.length < 3 && rng() < 0.25) cards.push(...spare(rank).slice(0, 1));
    return { type: 'play', cards, rank };
  }

  const cards = hand.filter((c) => rankOf(c) === view.rank).slice(0, view.maxPlay);
  // Passing now and then with the rank in hand: otherwise a bot that passed
  // and later plays would always be lying.
  if (cards.length > 0 && view.can.pass && rng() < 0.18) return { type: 'pass' };
  if (cards.length > 0) {
    if (cards.length < 3 && rng() < 0.2) cards.push(...spare(view.rank).slice(0, 1));
    return { type: 'play', cards };
  }
  if (view.can.pass && rng() > (view.pileCount > 10 ? 0.2 : 0.4)) return { type: 'pass' };
  return { type: 'play', cards: spare(view.rank).slice(0, rng() < 0.3 ? 2 : 1) };
}

function callChance(view) {
  const { lastPlay, hand, players } = view;
  const total = 4 * view.decks;
  // Ladder piles only ever go back into hands, so bots that catch every lie
  // could play for ever. They lose interest in calling as a ladder game drags on.
  const drag = view.mode === 'ladder' ? clamp(lastPlay.id / (12 * players.length) - 1, 0, 1) : 0;
  const others = total - hand.filter((c) => rankOf(c) === lastPlay.rank).length;
  if (lastPlay.count > others) return 1 - 0.8 * drag; // cannot be true
  // Accepting the play would end the game with this bot last, so calling costs nothing.
  if (players.filter((p) => p.status === 'in').length === 1) return 1 - 0.5 * drag;

  const left = players.find((p) => p.id === lastPlay.playerId).count;
  const claimed = view.plays.reduce((sum, p) => sum + (p.rank === lastPlay.rank ? p.count : 0), 0);
  let chance = 0.05 + 0.4 * (lastPlay.count / others) ** 2;
  if (view.mode === 'same' && claimed > others) chance += 0.35;
  if (left === 0) chance += 0.5;
  else if (left <= 2) chance += 0.15;
  if (left > 0 && view.pileCount > 12) chance *= 0.6;
  // Several players may be weighing the same call, so each is a little shyer.
  return (Math.min(0.95, chance) * (1 - 0.8 * drag)) / view.canCallIds.length ** 0.7;
}

// ---- State changes: callers have already checked the move is legal ----

function doPlay(game, player, cards, rank, now, events) {
  const previous = latestPlay(game);
  player.hand = player.hand.filter((c) => !cards.includes(c));
  const play = { id: game.nextPlayId++, playerId: player.id, rank, cards };
  game.plays.push(play);
  events.push({ type: 'play', playerId: player.id, count: cards.length, rank, playId: play.id });

  if (previous) goOutIfPending(game, previous.playerId, events);
  if (player.hand.length === 0) player.status = 'pending';
  game.rank = game.settings.mode === 'ladder' ? RANKS[(RANKS.indexOf(rank) + 1) % RANKS.length] : rank;
  game.passedIds = [];
  game.callable = true;
  if (isDecided(game)) {
    finish(game, events);
    return;
  }
  const { window, callers } = game.settings;
  game.windowEndsAt = window > 0 && callers === 'anyone' ? now + window * 1000 : null;
  advanceTurn(game, player.id, now, events);
}

function doPass(game, player, now, events) {
  game.windowEndsAt = null;
  game.passedIds.push(player.id);
  events.push({ type: 'pass', playerId: player.id });
  advanceTurn(game, player.id, now, events);
}

function doCall(game, caller, now, events) {
  const last = latestPlay(game);
  const maker = findPlayer(game, last.playerId);
  const bluff = last.cards.some((c) => rankOf(c) !== last.rank);
  const taker = bluff ? maker : caller;
  const pile = pileCards(game);

  taker.hand = [...taker.hand, ...pile].sort(compareCards);
  if (bluff) maker.status = 'in';
  const call = {
    callerId: caller.id, playerId: maker.id, rank: last.rank, cards: [...last.cards],
    bluff, takerId: taker.id, taken: pile.length,
  };
  events.push({ type: 'call', ...call });
  if (!bluff) goOutIfPending(game, maker.id, events);

  clearPile(game);
  game.phase = 'reveal';
  game.reveal = { ...call, cards: [...last.cards], endsAt: now + REVEAL_MS };
  game.turnId = null;
  game.windowEndsAt = null;
  game.deadline = null;
  const leader = bluff ? caller : maker;
  game.leaderId = leader.status === 'in' ? leader.id : nextIn(game, leader.id).id;
}

function timeOut(game, now, rng, events) {
  const player = findPlayer(game, game.turnId);
  events.push({ type: 'timeout', playerId: player.id });
  if (game.settings.mode === 'same' && game.plays.length > 0) {
    doPass(game, player, now, events);
    return;
  }
  const honest = player.hand.filter((c) => rankOf(c) === game.rank);
  const from = honest.length > 0 ? honest : player.hand;
  const card = from[randomIndex(rng, from.length)];
  doPlay(game, player, [card], game.rank ?? rankOf(card), now, events);
}

// Gives the turn to the next player after `fromId` who has not answered the
// latest play. If nobody is left to answer, the pile is set aside.
function advanceTurn(game, fromId, now, events) {
  const makerId = latestPlay(game).playerId;
  const next = nextIn(game, fromId, (p) => p.id !== makerId && !game.passedIds.includes(p.id));
  if (next) {
    game.turnId = next.id;
    setDeadline(game, now);
    return;
  }
  const pile = pileCards(game);
  game.aside.push(...pile);
  clearPile(game);
  events.push({ type: 'aside', count: pile.length });
  goOutIfPending(game, makerId, events);
  if (isDecided(game)) finish(game, events);
  else startLead(game, makerId, now);
}

function startLead(game, wantedId, now) {
  const wanted = findPlayer(game, wantedId);
  const leader = wanted?.status === 'in' ? wanted : nextIn(game, wantedId);
  game.phase = 'turn';
  game.leaderId = leader.id;
  game.turnId = leader.id;
  game.windowEndsAt = null;
  setDeadline(game, now);
}

function clearPile(game) {
  game.plays = [];
  game.passedIds = [];
  game.callable = false;
  if (game.settings.mode === 'same') game.rank = null;
}

function setDeadline(game, now) {
  const { timer } = game.settings;
  game.deadline = timer > 0 ? (game.windowEndsAt ?? now) + timer * 1000 : null;
}

function goOutIfPending(game, playerId, events) {
  const player = findPlayer(game, playerId);
  if (player.status !== 'pending') return;
  player.status = 'out';
  player.place = countStatus(game, 'out');
  events.push({ type: 'out', playerId, place: player.place });
}

function isDecided(game) {
  if (game.settings.end === 'first' && countStatus(game, 'out') > 0) return true;
  return countStatus(game, 'in') + countStatus(game, 'pending') <= 1;
}

function finish(game, events) {
  const finished = countStatus(game, 'out');
  const active = game.players.filter((p) => p.status === 'in' || p.status === 'pending');
  for (const p of active) {
    // Equal card counts share a place.
    p.place = finished + 1 + active.filter((q) => q.hand.length < p.hand.length).length;
  }
  // First to leave is last of all.
  game.leftIds.forEach((id, i) => { findPlayer(game, id).place = game.players.length - i; });

  game.phase = 'over';
  game.turnId = null;
  game.windowEndsAt = null;
  game.deadline = null;
  game.callable = false;
  game.results = game.players
    .map((p) => ({ id: p.id, name: p.name, place: p.place, cards: p.hand.length }))
    .sort((a, b) => a.place - b.place);
  events.push({ type: 'over', results: game.results.map((r) => ({ ...r })) });
}

// ---- Helpers ----

const findPlayer = (game, id) => game.players.find((p) => p.id === id) ?? null;
const latestPlay = (game) => game.plays.at(-1) ?? null;
const pileCards = (game) => game.plays.flatMap((p) => p.cards);
const countStatus = (game, status) => game.players.filter((p) => p.status === status).length;

function callerIds(game) {
  if (game.phase !== 'turn' || !game.callable) return [];
  if (game.settings.callers === 'next') return [game.turnId];
  const makerId = latestPlay(game).playerId;
  return game.players.filter((p) => p.status === 'in' && p.id !== makerId).map((p) => p.id);
}

// Next player holding cards after `id` in seat order (never `id` itself), or null.
function nextIn(game, id, accept = () => true) {
  const from = game.players.findIndex((p) => p.id === id);
  for (let step = 1; step < game.players.length; step++) {
    const p = game.players[(from + step) % game.players.length];
    if (p.status === 'in' && accept(p)) return p;
  }
  return null;
}

function shuffledDeck(decks, rng) {
  const cards = [];
  for (let d = 0; d < decks; d++) for (const s of SUITS) for (const r of RANKS) cards.push(`${r}${s}${d}`);
  for (let i = cards.length - 1; i > 0; i--) {
    const j = randomIndex(rng, i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

function compareCards(a, b) {
  return RANKS.indexOf(rankOf(a)) - RANKS.indexOf(rankOf(b))
    || SUITS.indexOf(suitOf(a)) - SUITS.indexOf(suitOf(b))
    || a.localeCompare(b);
}

const randomIndex = (rng, n) => Math.min(n - 1, Math.floor(rng() * n));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const nearest = (list, v) => list.reduce((best, x) => (Math.abs(x - v) < Math.abs(best - v) ? x : best));
