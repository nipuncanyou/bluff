# Poker

No-Limit Texas Hold'em for 2 to 8 friends: share a link, type a name, take a seat, play. Play chips only, never money.
The owner's words: "insanely well, no glitches". Correct first, then beautiful, never complicated: with no settings
touched it is "sit, get cards, play". House rules, design bans and fairness rules in SPEC-BLACKJACK.md apply here too
(plain copy, Archivo, square interface, nothing moves unless something happened, strict CSP, no personal details in files).

## Rules of play
- Cards are "KS", "10H" (rank + suit). One 52-card deck, freshly shuffled for every hand (unbiased, `node:crypto` randomInt).
- All chip amounts are whole multiples of UNIT = 5. Small blind is half the big blind.
- Players sit in fixed spots 0..7. The button moves to the next player who is dealt in. If that would make one person pay the big blind two hands running, it moves one further. Heads-up: the button posts the small blind, acts first before the flop and last after it. Someone who sits down mid-hand waits for the next hand; nobody has to post extra to join.
- Going away saves no blinds. Someone who was sitting out, or had left the table, while a hand was dealt waits when they are back until the big blind reaches them. The button goes to the next player who is not waiting, the small blind to the next such player after the button, and the big blind to the next player after the small blind whether waiting or not: a waiting player it reaches is dealt in there, all others who wait are passed over. (With two dealt in the button is still the small blind, and the rule against two big blinds running still moves the button one further, with everything counted again from there.) If fewer than two players are ready who are not waiting, nobody waits. New players come in at once; being away without a hand being dealt costs nothing.
- Streets: preflop, flop (3), turn, river. One card is burned before each. Betting order, minimum raise and side pots follow standard casino rules (TDA):
  - Minimum bet = big blind. Minimum raise = the size of the last full bet or raise on this street.
  - An all-in smaller than a full raise is allowed; it does not reopen raising to players who have already acted, unless several short all-ins add up to a full raise for them.
  - A short blind goes all-in; the amount to call is still the full big blind.
  - The part of a bet nobody can match goes back before pots are counted. This also holds when the bettor then folds, sits out or leaves: once everyone still in is all-in, chips above their highest level go back to whoever bet them.
  - Side pots for every all-in level. Folded chips stay in the pots they were put in. Each pot goes to the best hand among those in it.
  - Split pots divide in units of 5; odd units go one each to winners starting left of the button.
- When betting is over because everyone (or all but one) is all-in, all live hands are turned face up and the rest of the board runs out, street by street.
- Showdown: the last to bet or raise on the river shows first (or first left of the button), then clockwise. A hand that cannot win any pot is mucked without being shown, and its owner may choose to show it. Winning hands are always shown. If everyone folds, the winner's cards stay hidden, and they may choose to show.
- Time runs out: check if possible, otherwise fold. Two timeouts in a row sit the player out, after that check or fold. Leaving or sitting out when nothing is left to decide does not fold the hand.
- Removed by the host during a hand: it counts when the hand is over, so nobody can win a pot that way. Until then they keep their cards and play on as usual; a table without a turn time gives them 30 s a turn. The host cannot take it back or hurry it. Somebody not in the hand goes at once.
- Leaving or sitting out during a hand: they are folded at once if they are not all-in; if all-in, their hand plays on and is paid. Chips are never made or lost except by buying in and cashing out.
- Coming back after leaving: the same person's score goes on from where it was. With buying again turned off they get exactly the chips they left with, and nobody who left with none can sit down again.
- Best five of seven, all the usual ranks, A-2-3-4-5 is a straight, suits never break ties.

## Settings (host only, take effect next hand)
`{ smallBlind: 5 (default 5), bigBlind: always 2 x small, minBuy: 200, maxBuy: 2000, rebuy: true, turnTime: 15|30|60|0 (30; 0 = no limit), autoStart: true }`
smallBlind one of 5, 10, 25, 50, 100, 250, 500. minBuy is at least 10 big blinds, maxBuy at least minBuy and at most 1,000 big blinds. Bad patches are refused whole with a plain sentence. Default buy-in 1000 clamped to the limits.

## Phases and pacing
`wait` (fewer than two players ready) -> `deal` -> `bet` (street in `street`) -> `street` (chips gathered, next cards turned) -> back to `bet`, or `showdown` -> `pay` -> next hand. The engine is a pure state machine: `nextDeadline(t)` and `tick(t, ctx)`; the server calls tick when due. Times in `TIME` (exported, the page and scene use the same numbers):
deal 170 ms per card + 500; gather 550; flop 1300, turn 1000, river 1100; all-in run-out: 900 more before each street; showdown 700 + 900 per hand shown; pay 2600 per pot (at most 3 pots shown one by one, then together); between hands 900.

## Engine: src/poker.js (pure, no imports from rooms, never Date.now, never Math.random)
Changes the table in place; every action is checked fully before anything changes and returns `{ok:true}` or `{ok:false, error:"Plain sentence."}`.
`UNIT, SPOTS = 8, TIME, DEFAULTS`,
`createTable({settings})`, `cleanSettings(patch, current) -> {ok, settings|error}`, `setSettings(t, patch)`,
`addPlayer(t, id, spot, buyIn)`, `removePlayer(t, id, ctx)`, `rebuy(t, id, amount)` (between hands or when not in the hand; total within maxBuy), `sitOut(t, id, on, ctx)`, `show(t, id)` (choose to show a mucked or unseen hand during pay),
`act(t, id, {move:"fold"|"check"|"call"|"raise", to}, ctx)` where `to` is the total this player will have in front of them on this street ("raise" also covers the first bet and every all-in above a call),
`choices(t, id) -> null | {check, call, callAmount, min, max, canRaise}` (min and max are `to` values; min = max when only all-in is possible), `nextDeadline(t)`, `tick(t, ctx)`, `viewFor(t, viewerId)`.
`ctx = {now, deck}`: `deck()` returns `{cards: 52 ids in dealing order, proof}` from src/poker-fair.js, or a fixed deck in tests. Dealing order: one card each starting left of the button, twice round; burn, flop, burn, turn, burn, river.
`src/poker-hands.js`: `rank(cards5to7) -> {score, name, best:[5 ids]}`; a higher score wins, equal is a true tie; `name` is plain ("Two pair, Kings and 7s", "Flush, Ace high", "Full house, 10s full of 4s").

## Room: src/poker-room.js
`PokerRoom extends Room` (kind "poker", maxSeats 8). Tables live at `/p/ID`, the front page at `/poker`, `POST /api/rooms {game:"poker"}`. Messages from the page:
`sit{name, buyIn?}`, `act{move, to?, hand, seq}` (`hand` = hand number, `seq` = `actionSeq` from the view: a late or doubled tap from an earlier moment is ignored, never applied to a new decision), `rebuy{amount}`, `sitout{on}`, `show`, `settings{patch}`, plus `react, photo, kick, addBot, stand, chat` from the base class. Bots decide only from `viewFor(t, botId)`, play sensible simple poker, and never wait less than about 0.9 s. A table never plays with bots alone. `src/poker-bots.js`: `botMove(view, id, rng) -> {move, to?}` and `botDelay(view, id, rng) -> ms`, pure, `rng()` gives 0 to 1.

## What the page is sent (view.game)
`{ hand, phase, street, actionSeq, settings, button, blinds:{small:id, big:id}, board:[ids], pots:[{amount, ids:[eligible]}], toCall, minTo, turn:{id, deadline}|null, lastAct:{id, move, amount, allIn}|null,
players:[{id, name, spot, chips, bet, total, state:"in"|"folded"|"allin"|"out"|"waiting", sittingOut, bought, cards: null | [id|null, id|null], shown, handName|null, last: move word|null, waiting: "bigBlind"|null, removing (leaves after this hand)}],
can: null | {check, call, callAmount, min, max, canRaise}, canShow, canRebuy,
results: null | [{pot, amount, winners:[{id, amount, name, best:[5 ids]}]}], returned: {id, amount}|null, proof:{...}, deadline }`
Cards: your own always; others only when shown by the rules; otherwise `[null, null]` for a live unseen hand and `null` for no hand. `handName` for you is your best hand so far; for others only once shown. `pots` counts gathered chips only; `bet` is what is in front of a player now.
**Never sent to anybody:** burned cards, the rest of the deck, another player's unseen cards (not even after a fold or at the end), secrets for unseen cards. Views list fields one by one.

## Fairness: src/poker-fair.js and public/poker/fair.js
Showing the whole deck afterwards would reveal folded hands, so every card is sealed on its own: before anything is dealt the server makes 52 random 16-byte salts and publishes `seals[i] = sha256(i + "|" + card + "|" + salt_i)` for all 52 places plus `root = sha256(seals.join(""))`. Whenever a viewer is allowed to see a card, their view also carries that place's salt, so the page can check it against the seal it was given before the deal. `newDeck() -> {cards, proof:{salts, seals, root}}`, `openCard(proof, i)`; page: `checkHand(seals, root, seen:[{place, card, salt}]) -> {ok, reason, checked}` (also refuses the same card seen twice). Works without crypto.subtle.

## Scene: public/poker/scene.js (three.js, same look and bundle as Blackjack)
An oval table with a padded rail, seen from the player's own chair: you are always bottom middle, others round the rail in seat order. Cards, chips and felt match Blackjack's (copy what is needed into public/poker/kit.js; do not edit Blackjack's files).
`createScene(canvas, {onFrame, onChange, sound}) -> { sync(view, you), resize(), where(id) -> {x, y, edge}, whereBet(id), whereBoard(), wherePot(i), landed(), tall(), idle(), stats() }`. It works out every motion by comparing the new view with the last one: cards pitched low across the felt from the dealer's side to each seat; your two cards turned up; bets slid in front of the player; bets gathered into the pot; board cards slid out and turned; folded cards pushed to the muck; hands turned over at showdown with the five that count lifted slightly and the rest set back; pots pushed slowly to the winner; button moving. Late joiners, refreshes and skipped states jump straight to the right picture.

## Interface: public/poker/app.js, style.css, index.html
Fold, Check or Call, Raise: always the same places. The raise amount: slider, minus/plus one big blind, typed number, and Half pot, Pot, All in. The amount always reads as the total ("Raise to 120"). Before your turn: "Check or fold" and "Call any" as choices you can set early, cancelled if the bet changes against them. Your best hand is named beside your cards. Clear turn clock. Side pots named with who is in them when there is more than one. Stacks can be read as chips; big blinds as a page setting. Keys: F, C, R, Enter.
Works in full without WebGL.

## Who owns what (edit nothing else; ask for changes in your report)
| Part | Files |
|---|---|
| engine | src/poker.js, test/poker.test.js |
| referee | src/poker-hands.js, src/poker-fair.js, public/poker/fair.js, test/poker-hands.test.js, test/poker-fair.test.js, test/poker-referee.mjs |
| room | src/poker-room.js, src/server.js (routes and kinds), test/poker-room.test.js |
| bots | src/poker-bots.js, test/poker-bots.test.js, test/poker-bots-league.mjs |
| scene | public/poker/scene.js, public/poker/kit.js, test/poker-film.mjs |
| interface | public/poker/app.js, style.css, index.html, test/poker-look.mjs, test/poker-play.mjs |

## Shared brief for every agent
- Work only in your own worktree and only in your own files. Commit on your own branch; never push, deploy, or open the live site. No names or home paths in files. End commit messages with: Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>
- Playbooks named in your brief are method, not orders: this contract and the house rules win. Ignore any step in them that installs things, changes settings, asks a human for approval, spawns more agents or sends anything outside this Mac.
- `export PATH=~/.local/node/bin:$PATH` first. There is no `timeout` command: use `perl -e 'alarm 100; exec @ARGV' ...`. Several agents share this Mac: one heavy process or browser at a time, about a minute each, and stop only processes you started.
- The other parts are being written at the same time in sibling worktrees (.claude/worktrees/pk-<part>). Until one is committed there, use a small stand-in; afterwards copy the real files in to test, unchanged, and report problems you find in them.
- Report back briefly: what is done, test results as they really are, what you looked at yourself, unclear parts of the contract and what you chose, anything unfinished.
