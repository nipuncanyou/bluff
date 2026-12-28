# Blackjack interface research

How I know things: I could not open any of these games (no sign-up, no play), so nothing below was seen running. **Read** = taken from a public page today, linked. **Remembered** = general knowledge of the product, not checked today; treat as a lead.

## What others do well

**Live dealer (Evolution)**
- Read: seated players can pick Hit, Stand, Double or Split early while others still bet; a "Deal now" button skips the wait; seven seats per table. [Evolution](https://games.evolution.com/live-casino/live-blackjack/)
- Read: only moves the cards allow are offered; limits are stated as one plain pair (min 10, max 5,000); a hand on 21 stands by itself. [Operator help page](https://thescorebethelp.zendesk.com/hc/en-us/articles/13873609347085-Blackjack-Classic)
- Remembered: chip row with Undo, Repeat and Double beside it; limits and rules in one thin strip at a screen edge; a draining timer over the buttons.

**Interface write-up (general, digital blackjack)**
- Read: dealer card above, your hand below, total beside the cards, actions under them. A bare "14" hides soft or hard, so say both. Mark the active split hand by position or outline, never colour alone. A pressed button reacts before the card arrives. Once the dealer plays, no button may look usable. On small screens decoration shrinks first; reading order stays the same in both orientations. [GameGPU](https://en.gamegpu.com/news/soft/how-digital-blackjack-interfaces-turn-card-rules-into-clear-decisions)

**Casual apps (BLKJCK, Minimal Blackjack)**
- Read: praised for fast dealing, small animations and no casino dressing; the complaints are slow bet changing (an edit step) and too few rule settings. [App Store listing](https://apps.apple.com/us/app/blkjck/id1448593170)

**Private tables (Poker Now, Pokerrrr, PokerStars Home Games)**
- Read: Poker Now gives every setting a default, shares one link, shows a count of people waiting, and has "Quick accept" at the default stack or "Manage" for a custom one. [Poker Now](https://www.pokernow.com/blog/private-poker-multi-table-tournament)
- Read: Pokerrrr hosting is three choices (buy-in, stakes, seats) then a code to share. [Pokerrrr FAQ](https://www.pokerrrrapp.com/faq)
- Read: PokerStars Home Games needs a club, an invitation code and a manage screen before a table exists; a forum thread shows people failing to find the table settings. A warning for us. [PokerNews](https://www.pokernews.com/news/2020/03/pokerstars-home-games-36819.htm)
- Remembered: Poker Now keeps a ledger (bought in, stack, net) one tap away.

**Console (Red Dead Redemption 2, GTA Online)**
- Read: GTA has two tables that differ only by a stated maximum (5,000 and 50,000); dealer stands on 17. [PC Gamer](https://www.pcgamer.com/gta-casino-cars-missions-penthouses-guide)
- Remembered: both show the table and almost nothing else. One total by your cards, one row of prompts in a fixed corner. I found no page describing the RDR2 screen, so this is unverified.

## Recommendations for our page, ranked

1. **Fixed decision row.** Always four slots in the same order: Hit, Stand, Double, Split. A move that is not allowed stays in place, disabled. Today Double and Split vanish and Hit and Stand change width under the thumb. At 320 wide use two rows: Hit and Stand on top (60px), Double and Split under (48px).
2. **Rules strip in the top bar.** Next to the mark, one line: "4 decks. Bets 10 to 1,000." On 320 wide drop to "4 decks, 10 to 1,000". It changes only when settings do. Remove the hard-coded 5,000 cap on chip buttons; use maxBet, chips and coverLeft.
3. **Total beside the cards, always both values.** Keep the pill at the right edge of each hand, level with the cards, never over a rank corner. Keep "7 or 17". The active hand gets a 2px white outline as well as the white fill, and after a split the pill says "Hand 1" or "Hand 2".
4. **Betting in one row.** Chips add; under them three buttons: Undo (takes the last chip off), Clear, and the wide "Bet 120". Before any chip is tapped the wide button is "Same bet, 120" with "Double it, 240" beside it. Delete the disabled "Tap chips to bet" button; the head already says "Place your bet".
5. **Sitting down in one press.** Name field, then three square choices for buy-in (min, the default, max) with the default already picked, and a small "Other amount" number field. Button reads "Sit down with 1,000". Nobody has to choose anything.
6. **No setup screen.** A new table starts on defaults at once. Host settings live in the Table menu as plain rows: Decks 2 4 6 8 and Turn time 15 25 40 None as square pick-one buttons, number fields for buy-in and bet limits, one "Save" button, and the sentence "Changes start at the next bet." Refusals show as a sentence under the row.
7. **Player dealer shown by name.** The dealer pill reads "Dealer, Asha 17" and a tag under the dealer cards shows their photo and "Bank 4,200". Chips visibly go to and come from that tag.
8. **The dealer's own dock.** No chips. One 60px button whose label is the next step: "Deal", "Turn the card", "Draw a card", with the same clock bar. Head: "You are the dealer. Bank 4,200." "Be the dealer" and "Stop dealing" sit in the Table menu and as a text button in the dock between rounds only.
9. **Say the cover limit.** When coverLeft is below maxBet the head reads "Most you can bet now: 300", and chips past it are disabled.
10. **Ledger in the menu.** One row per player: name, bought in, chips, up or down. When chips fall under the minimum bet the dock offers "Buy in again" with the same three choices as sitting down.
11. **Shoe and fairness, quietly.** Menu line: "Cards left: 143 of 208." On a new shoe, a note bar for one round: "New shoe, 4 decks, sealed." After a shoe ends: "Last shoe checked: fair" with "Show the check".
12. **Remove.** The result word shown twice (pill and band): keep the band for your own hand only, cut it to about 1.2s and keep it off the dealer's cards. Any button that looks live while the dealer plays. At 812x375 move the dock to a right-hand column so it never covers the felt.
