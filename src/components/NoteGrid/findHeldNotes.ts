// Which notes the grid leaves out because they're still on their way.
//
// It used to draw them: a grey card at a made-up height, filed as an ordinary note because nothing
// had said otherwise. After importing 1,343 notes, 1,057 of them archived, that was a grid full of
// cards that were the wrong size and mostly shouldn't have been there, and for seven minutes they
// resized or vanished one at a time under whoever was trying to scroll.
//
// So a note appears once we know what it is, and the grid grows from the top down: a new arrival is
// never drawn above one that's still missing, because that one would push it down again a moment later.

export type ArrivalInput = {
	orderedIds: readonly string[];
	/** Notes already let through. They stay, whatever happens above them. */
	settled: ReadonlySet<string>;
	/** Do we have anything true to draw this one from? */
	isKnown: (noteId: string) => boolean;
	/** This device has drawn it before. It goes straight back where it was. */
	wasHereBefore: (noteId: string) => boolean;
	/** Is it on its way by a route that's working? If not, waiting is pointless. */
	isArriving: (noteId: string) => boolean;
	/** The grid is in its own order. Sorted by anything else, "above" doesn't mean "earlier in the list". */
	topDown: boolean;
	/** Notes an import is still bringing in. They appear together, when it's done. */
	importing: ReadonlySet<string>;
};

export function findHeldNotes(input: ArrivalInput): Set<string> {
	const held = new Set<string>();
	let missingAbove = false;
	for (const id of input.orderedIds) {
		if (input.settled.has(id)) continue;
		if (input.importing.has(id)) {
			held.add(id);
			continue;
		}
		if (input.wasHereBefore(id)) continue;
		const missing = !input.isKnown(id) && input.isArriving(id);
		if (missing) missingAbove = true;
		if (missing || (missingAbove && input.topDown)) held.add(id);
	}
	return held;
}
