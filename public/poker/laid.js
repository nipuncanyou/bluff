// Where every card of a hand has to lie in the deck, worked out by this page itself and not by the table: who was dealt
// in and where the button lay, from the first moment of the deal, and every card that was opened since.
//
//   follow(book) -> { note(hand, view), plan(hand) }
//
// book   { load(key), save(key, text) }, so a page that is opened again in the middle of a hand still knows.
// view   { dealing, button, holes, players: [{ id, spot, cards }], board, board2, twice, extra, boards }
//        boards is a list of all of them where more than one is dealt from the start: nothing is burned then.
//        extra is one card dealt straight after the hands (the joker in Teen Patti).
// plan   [{ cards, at }]: these cards must come from these places, one for one. null when the page came after the deal.
export function follow(book) {
  let hand = null, seats = null, opened = {}, view = null;
  return {
    note(number, v) {
      if (number !== hand) {
        hand = number; opened = {}; seats = null;
        try { const was = JSON.parse(book.load("seats") || "null"); if (was?.hand === hand && Array.isArray(was.seats)) seats = was.seats; } catch { /* start again */ }
      }
      if (!seats && v.dealing) {
        const round = (p) => (p.spot > v.button ? 0 : 1); // the first card goes to the left of the button, which comes last
        seats = v.players.filter((p) => p.cards).sort((a, b) => round(a) - round(b) || a.spot - b.spot).map((p) => p.id);
        book.save("seats", JSON.stringify({ hand, seats }));
      }
      for (const p of v.players) if (p.cards?.some(Boolean)) opened[p.id] = [...p.cards]; // kept, also when somebody leaves
      view = v;
    },
    plan(number) {
      if (number !== hand || !seats || !view) return null;
      const n = seats.length, first = n * view.holes, list = [];
      for (const [id, cards] of Object.entries(opened)) { const i = seats.indexOf(id); const k = cards.flatMap((c, k) => (c ? [k] : [])); list.push({ cards: k.map((x) => cards[x]), at: k.map((x) => (i < 0 ? -1 : i + x * n)) }); }
      if (view.extra) list.push({ cards: [view.extra], at: [first] });
      if (view.boards) { const b = view.boards.length; view.boards.forEach((cards, i) => list.push({ cards, at: [first + 3 * i, first + 3 * i + 1, first + 3 * i + 2, first + 3 * b + i, first + 4 * b + i].slice(0, cards.length) })); return list; }
      const street = [1, 2, 3, 5, 7].map((k) => first + k); // one card is burned before the flop, the turn and the river
      list.push({ cards: view.board ?? [], at: street });
      // A second board begins with what lay there already. The rest comes from below the first one.
      if (view.board2) { const from = view.twice ?? 0; list.push({ cards: view.board2.slice(from), at: street.slice(from).map((x) => x + 8) }); }
      return list;
    },
  };
}
