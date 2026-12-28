# Bluff: online table, no signup

Private rooms by link, like Poker Now, for the card game Bluff (Cheat / BS). Open link, type name, sit, play.
Stack: Node 22 ESM, `ws` only runtime dependency, vanilla JS/CSS client, no build step. Server is the only authority; hands never leave the server except to their owner.

## Rules
- 2 to 10 seats. Decks: auto = 1 deck for 2-4 players, 2 for 5-7, 3 for 8-10; or fixed 1/2/3. No jokers. All cards dealt as evenly as possible. Random first leader; in later games the previous last-place player leads (if seated).
- mode "same" (default, Indian style): the leader puts 1..maxPlay cards face down and names a rank. Then in turn each player either PLAYS 1..maxPlay cards claiming that SAME rank, PASSES, or CALLS bluff on the latest play. Passing does not lock you out later in the round. When the turn would return to whoever made the latest play (all others passed), the pile is set aside out of the game and that player leads a new rank.
- mode "ladder": claimed rank is forced and steps A,2,3..K,A on every play. No passing. Rank keeps stepping after a call. Pile only leaves by a call.
- maxPlay = 4 * decks (also limited by hand).
- CALL: allowed on the latest play only, by any active player other than its maker (settings.callers "anyone") or only by the player whose turn it is ("next"). Can be made until next play or the pile is set aside; passes do not close it. All cards of that play are revealed. Any card not of the claimed rank = bluff: maker takes the whole pile and the caller leads. Otherwise caller takes the whole pile and maker leads (if maker is out, next active player after maker leads).
- settings.window seconds (default 3, 0 to 10): after each play, the turn player may not play or pass until the window ends, so everybody gets a chance to call. Turn player may call at once. Ignored when callers is "next".
- Going out: hand empty = "pending" until the last play can no longer be called (someone plays on top, the pile is set aside, or a call proves it true). Then you finish in the next place. Caught = you take the pile and you are not out. Pending and finished players get no turns; pending players cannot call.
- End "last" (default): play until one has cards, who is last. End "first": stops at first finisher; the rest rank by fewest cards.
- If only one non-pending active player remains, they still get their turn to call, or pass/play (accept) in "same"; in ladder play (accept). Accepting ends the game.
- Turn timer settings.timer: 0(off)/15/30/60 s, default 30, starts once the window closes. Timeout: pass if allowed, else play one card (in same-mode lead: a random own card claimed truthfully; ladder: a held card of the rank if any, else random).
- After a call there is a "reveal" phase of 5 s (cards shown to all), then the next lead.
- Leaving/kicked mid-game: their cards go out of the game, they rank below everyone remaining; turn moves on; if they made the latest play it can no longer be called; if one player remains, game over.

## Engine: src/engine.js (pure: no timers, no I/O, no Date/Math.random; rng and now are injected)
Card: string id `${rank}${suit}${deck}` e.g. "10H0", rank in A,2..10,J,Q,K; suit S H D C; deck 0..2. Export RANKS, SUITS, rankOf(card), suitOf(card).
- createGame({players:[{id,name}], settings, rng, now, leaderId?}) -> game (plain JSON-serialisable object)
- act(game, playerId, action, {now, rng}) -> {ok:true, events} | {ok:false, error:"plain sentence"}; action = {type:"play", cards:[ids], rank?} | {type:"pass"} | {type:"call", playId}. `playId` must equal latest play id (guards against stale clicks). rank required only when leading in same mode. Illegal actions never change state.
- tick(game, {now, rng}) -> events (window end, timeouts, reveal end)
- nextDeadline(game) -> ms timestamp or null
- removePlayer(game, playerId, {now, rng}) -> events
- viewFor(game, playerId|null) -> GameView
- botAction(view, rng) -> action|null (uses only a GameView: no cheating; decent play: tracks own cards of the rank, calls when claim + own holding exceeds 4*decks always, likelier near an opponent's out, bluffs sometimes)
Settings: {mode, decks:"auto"|1|2|3, callers, window, timer, end}. normalizeSettings(raw) clamps anything and returns full valid settings.

GameView = {
 phase:"turn"|"reveal"|"over", mode, decks, maxPlay, turnId, leaderId, canCallIds:[...],
 rank: claimed rank now in force or null when a leader must choose, isLead:bool,
 windowEndsAt|null, deadline|null,
 pileCount, asideCount,
 lastPlay:{id, playerId, count, rank}|null,
 plays:[{id,playerId,count,rank}] current pile, oldest first,
 passedIds:[passed since the latest play],
 players:[{id,name,count,status:"in"|"pending"|"out"|"left",place|null}] in seat order,
 hand:[own cards sorted by rank then suit]|null,
 reveal:{callerId,playerId,rank,cards,bluff,takerId,taken,endsAt}|null,
 can:{play,pass,call} for this viewer,
 results:[{id,name,place,cards}]|null
}
Events (public, safe for all): {type:"play",playerId,count,rank,playId} {type:"pass",playerId} {type:"timeout",playerId} {type:"aside",count} {type:"call",callerId,playerId,rank,cards,bluff,takerId,taken} {type:"out",playerId,place} {type:"left",playerId} {type:"over",results}

## Server: src/server.js, src/rooms.js
Export `startServer({port,dataDir})` -> {port, close()}; run directly it uses PORT||4900, DATA_DIR||./data. HTTP: static /public (safe paths, correct types), `/` and `/r/:id` -> index.html, `/healthz`, POST /api/rooms {settings?} -> {id}. Room ids: 8 unambiguous lowercase letters/digits from crypto.
WS `/ws?room=ID`. JSON, max payload 8 KB, per-socket rate limit, ping heartbeat, origin must match host. Client to server:
 {t:"hello",token?} first. token = secret kept in browser; reconnect with it restores the seat. Several tabs with one token all work.
 {t:"sit",name} {t:"stand"} {t:"start"} {t:"act",action} {t:"chat",text} {t:"rename",name}
 Host only: {t:"settings",settings} (between games) {t:"addBot"} {t:"kick",id} {t:"pause",on} {t:"endGame"} {t:"makeHost",id}
Server to client:
 {t:"welcome",id,token,now} ; {t:"state",now,room:RoomView} full snapshot after every change ; {t:"event",event} engine events, sent before the state ; {t:"chat",...entry} ; {t:"error",message} ; {t:"kicked"} ; {t:"noroom"}
RoomView = {id, settings, hostId, youId, paused, gameNo, seats:[{id,name,bot,online,stats:{games,wins,calls,goodCalls,bluffs,caught}}], watchers:number, chat:[last 60 {id,name,text,at}], log:[last 80 {at,text}], game:GameView|null}
`id` is public, `token` is secret and never sent to others. Names: trimmed, 1-16 chars, control characters stripped, unique in the room (add 2,3..). First to sit is host; host passes on when host leaves or is offline 60 s. Sitting during a game = seat for the next game. Offline player with the timer off: act for them after 45 s. Start needs 2+ seats. Bots act after 1.2 to 3 s delay, and may call out of turn. Pause freezes all deadlines (shift them on resume). bluffs stat updates only when a play has been revealed (never leak that an uncalled play was a lie, including via stats or log).
Persist rooms (debounced, atomic write) to dataDir and restore on start; delete rooms idle 24 h; cap 2000 rooms, 60 sockets a room. Never crash on bad input.

## Client: public/index.html, app.js, style.css
Screens: home (create a table button; nothing else competes), room = lobby + table in one. The hand is the main thing on phones (375x812) and the table must work from 320 to 1920 wide without page scroll during play.
- No room: big word BLUFF, one line on what it is, "Create a table", short rules.
- Room: name prompt to sit (remembers name), copy link button, seats, host controls (settings, add bot, start, pause, kick), watchers count.
- Play: opponents around a table with card counts, turn marker, timer, passed marks; centre pile with claim in words ("Riya says 3 Kings"); own hand fanned/overlapping, all legible at up to 52+ cards (scroll the hand sideways or wrap in rows, never tiny); tap to select; leader picks rank from 13 buttons; action bar Play / Pass / Call bluff. Call button is the most prominent thing whenever it is legal, and shows the window countdown. Reveal: the cards face up with a clear verdict line and who takes how many. End: places and Play again. Scoreboard, log and chat in a side panel (drawer on phones, unread count).
- Selection survives state updates. Server clock offset from `now`. Auto-reconnect with visible status. Sounds via WebAudio with mute; tab title says when it is your turn. Keyboard: Enter play, P pass, B call, not while typing. aria-live announcements, focus visible, buttons 44px+, prefers-reduced-motion.
- Text from users only through textContent.

## Look
Subject: a real card table. Flat colour only. Table bottle green #0E3B2C, page darker green #0A2A20, cards #FFFFFF with #14110F ink, suit red and card back #C4161C, lines rgba white. Secondary text must reach 4.5:1. Font Archivo Variable only (public/fonts), heavy + expanded width for BLUFF and claims, tabular numbers. Square corners.
BANNED: gradients, drop shadows, glow, blur, rounded corners, emojis, icon packs, neon, purple, navy, amber/orange, cream, pastel, hover movement, skeleton loaders, bento/feature cards, em dashes in copy, "not X, it's Y" copy, checkmark bullets. Motion is short (under 250 ms) and only on real events. Suits drawn as own inline SVG paths, not emoji glyphs.
Copy: plain, short, no jokes the user did not write.
