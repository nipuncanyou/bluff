# Blackjack 2 and the games home page

What the owner asked for: a home page holding all the games; Blackjack with better motion and card textures;
everyone told how many decks are in play; the option to be the dealer; very fair, provably; tables customisable
(how much buy-in a person can take, and so on); a cleaner interface. Never complicated: with no settings touched
it must still be "sit, bet, play". Play chips only, never money.

## House rules for every part
- Node 22 ESM, `ws` the only runtime dependency, no build step (except `npm run three`). Strict CSP: no inline script or style, no data: or blob: URLs, nothing from other sites.
- Page design bans (hard): gradients, drop shadows, glow, blur, glass, rounded corners on interface, emojis, icon packs, neon, purple, navy, orange, cream, pastel, hover animation, idle motion, cards-in-a-bento, dot grids, coloured left stripes, em dashes in copy, "not X, it's Y" copy, checkmark bullets, Inter/Geist/Space Grotesk. Font is Archivo Variable. Physical things inside the 3D scene (cards, chips, felt) may be realistic: lit, shaded, rounded.
- Nothing moves unless something happened. `prefers-reduced-motion` is respected. Render on demand only.
- Copy: plain words, short, no jargon. Touch targets 44px or more. Works at 320x568, 375x812, 812x375, 1440x900.
- No names, emails or home-folder paths in any file: the repo is public.

## Settings (host only, take effect at the next betting time)
`{ decks: 2|4|6|8 (4), minBuy: 100 (500), maxBuy: (5000), minBet: (10), maxBet: (1000), rebuy: true, turnTime: 15|25|40|0 (25; 0 = no limit), playerDealer: true }`
Whole numbers, multiples of 10; 100 <= minBuy <= maxBuy <= 100000; 10 <= minBet <= maxBet <= maxBuy. Bad patches are refused whole, with a plain sentence.

## Messages from the page
- `{t:"sit", name, buyIn?}` buyIn inside min..max; left out = 1000 clamped to the limits.
- `{t:"rebuy", amount}` between rounds, only if `rebuy`, and only when chips < minBet; amount inside min..max. (`refill` goes away.)
- `{t:"settings", patch}` host.
- `{t:"dealer", on:true|false}` a seated player takes or gives up the dealer's place, between rounds. One at a time, first come. Needs `playerDealer`.
- `{t:"deal"}` the player dealer moves the dealer's part along: start the deal, turn the hole card, draw the next card. It only sets the pace. The cards and the rules (draw to 16, stand on every 17) are fixed. If they do nothing, the timer does it.
- `bet`, `act`, `react`, `photo`, `kick`, `addBot`, `stand` as now.

## Player dealer
- They place no bet. Their chips are the bank: losing bets go to them, wins are paid by them. Chips are never made or lost in play.
- The bank must always cover the worst case of everything on the table (3:2 on every bet, plus doubles and splits when made). A bet, double or split the bank cannot cover is refused with a plain sentence; the view says how much can still be bet.
- They never see more than anybody else: the hole card stays hidden from them until it is turned.
- If they leave or drop mid-round, the round finishes by itself from their bank, then the house takes over. If the bank falls under minBet x 3, the house takes over at the next betting time.
- Bots never take the dealer's place.

## What the page is sent (additions to the game view)
`settings`, `decks`, `shoe: {left, total}` (counts only), `shuffled`, `dealerId: id|null`, `coverLeft: number|null` (most that can still be bet against a player bank; null for the house),
`can: {hit, stand, double, split, deal: null|"start"|"turn"|"draw", dealer: bool (may take the place now), rebuy: bool}`,
`players[].bought` (total bought in, for up/down), `fair: {seal, shoeNo, last: null|{shoeNo, seal, salt, cards:[...], used:number}}`.
Anything secret (unseen cards, the salt of the shoe in play) must never be in any message.

## Fairness
- Shuffle: unbiased Fisher-Yates from `node:crypto` randomInt, one integer per swap. Never `Math.random`, never a float.
- Every new shoe is sealed: `seal = sha256(salt + "|" + cards.join(","))`, salt 32 random bytes in hex. The seal is shown before the first bet of that shoe. When the shoe ends, salt and full card order are published, and the page can check the hash and the played cards itself.
- `src/fair.js`: `makeShoe(decks) -> cards[]`, `sealShoe(cards) -> {seal, salt}`, `checkShoe({seal, salt, cards}) -> bool`. Cards are listed in the order they are dealt. `public/blackjack/fair.js`: `check(last, seen) -> Promise<{ok, reason}>` with Web Crypto (and a small pure fallback where `crypto.subtle` is missing, as on plain http).
- Bots, timers, seat order and reconnects must never use or reveal hidden cards.

## Scene API (public/blackjack/scene.js)
`sync(view, you, draft)`, `resize`, `where(id, hand)`, `win(kind)` replacing `burst()`, `shake`, `landed`, `results`, `tall`, `idle`. New: the dealer's side of the table belongs to `dealerId` when set (chips lost go there, wins come from there); the shoe shows `shoe.left / shoe.total` by how full it is; felt prints "BLACKJACK PAYS 3 TO 2", "DEALER STANDS ON 17" and the deck count ("4 DECKS").

## Pages
`/` home page with every game. `/bluff` Bluff's own front page (what `/` was, joke included). `/r/ID` Bluff tables, `/blackjack`, `/b/ID` as now.

## Who owns what (edit nothing else; ask for a change in your report instead)
| Part | Files |
|---|---|
| rules | src/blackjack.js, src/blackjack-room.js, test/blackjack.test.js (src/rooms.js only if a hook is truly missing) |
| fair | src/fair.js, public/blackjack/fair.js, test/fair.test.js |
| cards | in scene.js: card textures, paper, makeCard/put/moveCard, spot, dealing, hole turn, sweep, shoe, discard pile, felt print, lights |
| chips | in scene.js: everything from "// ---- chips ----" to its end, setStack/clearStack/payOut/burst->win, tray, dealer bank; public/sound.js |
| interface | public/blackjack/app.js, style.css, index.html |
| home | public/home/*, src/server.js (routes only), public/app.js + public/index.html (only what moving to /bluff needs) |
| scout | docs/blackjack-research.md |
