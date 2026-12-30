# Is Blackjack fair?

The measurements below are from the first version (6 decks, dealer stands on every 17), before several hands and side bets. Run them again with `node --test test/fair.test.js` and `node test/fair-edge.mjs`. Problems 1 to 6 describe that first version.

## Short answer

The cards are fair, nobody at the table is favoured, and nothing a player is sent holds a hidden card. Every shoe is sealed before its first bet and checked by the page when it ends (`src/fair.js`, `public/blackjack/fair.js`).

## What was measured

- **Shuffle.** 20,000 shuffles of 4 decks. Every card is equally likely in every position (score 43,249; honest range 41,258 to 44,479). First card, last card and neighbours (same rank, same suit, ten then ace) are all within 1.2 standard errors of exact. A sloppy shuffle scores 98,025 and fails. An honest one fails less than once in a million runs.
- **Seal.** 20,000 forged shoes (cards swapped, added, removed, changed, undealt part reshuffled, other salt or seal): all caught, by the server check and by the page check.
- **Hidden cards.** 6 local tables over real sockets, 1,441 messages: none of the 1,056 undealt cards appeared, and the hole card was hidden all 915 times it should be. Errors, log lines and timers give nothing away.
- **House edge.** 9,000,000 hands, flat bet, the bots' plain good play: **0.63% of the bet, give or take 0.07%** (95%).
- **Seats.** 6 seats, 2,000,000 rounds: 0.60% to 0.76% per seat, margin 0.16%. No seat is better.
- **Payouts.** Bets are multiples of 10, so 3 to 2 never needs rounding. Every payout in 21 million hands was a multiple of 10.

Bots decide from the same view people get. The host sees nothing extra. The dealer checks for blackjack before anyone acts, so nobody doubles or splits into one.

## Problems, worst first

1. **No seal yet, and the shuffle uses a fraction.** `src/blackjack.js:25-33`, `src/blackjack-room.js:9`. The bias is about 1 in a trillion per swap, too small to measure. Use `makeShoe` and `sealShoe` anyway. The shoe is dealt from the end with `pop()`; the published order must be the dealt order, so deal from the front with a counter.
2. **The shoe can run dry with 2 decks.** `src/blackjack.js:8` reshuffles under 110 cards; 2 decks are 104. An empty shoe deals `undefined` and the step throws half way, bets already taken (`src/blackjack-room.js:57, 115, 124` change the table in place). Scale the cut to the deck count, run each step on a copy, and return all bets if a shoe ever runs out.
3. **Kicking or leaving in the middle of a hand wipes the hand.** `src/rooms.js:649-660`, `src/blackjack.js:183-188`. With a player dealer, a host holding the bank could remove someone about to win. Hold every removal until the round is paid.
4. **Player objects are sent whole.** `src/blackjack.js:196`. Safe today; any private field added later leaks. List the fields.
5. **Sitting down again gives fresh chips.** `src/blackjack.js:38`. Keep `bought` per person.
6. **Running out of time means stand**, even on 8 (`src/blackjack.js:135`). A slow connection suffers most. Say so on the page.

## Player dealer

Whoever holds the bank takes the house's place and its 0.63%. The players' odds do not change. Against 6 players betting 100 the bank gains about 4 chips a round and swings 460 either way, so an evening is mostly luck. One change to the plan: "first come" cover lets the fastest connection take all the room. Give each seat an equal share of what the bank can cover.

## Limits that remain

- Whoever runs the server can read the cards in memory and in the saved table file (private to the server, never served). The seal only proves the order did not change after it was shown.
- The server could shuffle many times and seal the shoe it likes best. A random number from the players would stop this, but not the point above, and it adds a step that stalls when someone drops. Skip it for play chips among friends. Add it only if strangers ever play for something that matters.
- The page must save the seal before the first bet, and show a failed check loudly.
- A card counter can gain a little on the house, never on other players.

## Several hands, side bets and insurance (31 December 2026)

Checked by `node --test test/blackjack.test.js test/blackjack-extras.test.js`.

- **Several hands.** Up to three hands a round, the same bet on each. Each can be split once. The shoe always holds enough cards for everybody's hands before the deal starts.
- **Side bets.** What they pay depends on the number of decks, so that the house share stays under 4 percent everywhere. It is counted over every possible deal, not simulated.

| Decks | Pairs, house share | 21+3, house share |
|---|---|---|
| 2 | 2.91% | 2.50% |
| 4 | 2.90% | 3.27% |
| 6 | 2.89% | 2.55% |
| 8 | 2.41% | 3.70% |

- **Who pays.** Side bets are always between the player and the house, also when a player deals. Insurance is paid by whoever holds the bank and is always covered before it is offered.
- **Insurance.** Offered to everybody at once when the dealer shows an ace, half the bet on every hand, pays 2 to 1. No answer counts as no. Over time it costs the player, as in any casino, so bots never take it. Nothing sent to the page before everybody has answered says what the hidden card is.
- **Best move.** The page marks the move that wins the most on average (`public/blackjack/best.js`, checked by `test/blackjack-best.test.js`). It uses only the open cards, counts every rank as equally likely, and matches the published chart for many decks. Everybody gets it, and anybody can hide it from the menu. It does not promise a win: the house still keeps about half a percent.
