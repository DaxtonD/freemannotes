import * as Y from 'yjs';

// Typing "Milk" into a list that already has a ticked-off "Milk" (or two dozen of them, on a
// grocery list with a long memory) clears those completed copies out. The row you just typed stays
// exactly where you typed it. Only the old completed ones go.
//
// This is NOT the auto-merge removed on 2026-11-27, and it must not turn back into it. That one
// REVIVED the completed row and deleted the row you were typing in, so last week's "milk" jumped
// back into the active list carrying its old children and count, on a shared list somebody else's
// row moving on its own. Here nothing moves: the active list stays as you made it, and the only
// change anybody sees is a shorter completed section.
//
// What is left alone, on purpose:
// - Completed rows with children. Deleting one would take, or orphan, rows nobody typed.
// - Completed rows under a different parent. "Milk" under Costco and "Milk" under the corner shop
//   can be two different things.
// - The row being typed itself, and any ACTIVE row. Two unticked "Milk"s are something the user
//   can see and sort out; we only clear history.
//
// Called only when somebody is done with a row (Enter, picking a suggestion, leaving the row,
// closing the note), never per keystroke, so typing "Egg" on the way to "Eggs" can't eat a
// completed "Egg".

/** The same comparison the autocomplete uses: case, outer spaces and runs of spaces don't count. */
export function normalizeChecklistText(value: unknown): string {
	return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

const idOf = (row: Y.Map<unknown>): string => String(row.get('id') ?? '');
const parentOf = (row: Y.Map<unknown>): string => String(row.get('parentId') ?? '');

/**
 * Deletes the completed rows that say the same as `rowId` does now. Returns how many went.
 * Safe to call twice, or from two devices at once: deleting something already deleted does nothing.
 */
export function removeCompletedDuplicates(checklist: Y.Array<Y.Map<unknown>>, rowId: string): number {
	const rows = checklist.toArray();
	const typed = rows.find((row) => idOf(row) === rowId);
	if (!typed || typed.get('completed') === true) return 0;
	const text = normalizeChecklistText(typed.get('text'));
	if (!text) return 0;
	const parent = parentOf(typed);
	const parents = new Set(rows.map(parentOf).filter(Boolean));

	const doomed: number[] = [];
	rows.forEach((row, index) => {
		if (idOf(row) === rowId || row.get('completed') !== true) return;
		if (parentOf(row) !== parent || parents.has(idOf(row))) return;
		if (normalizeChecklistText(row.get('text')) === text) doomed.push(index);
	});
	if (doomed.length === 0) return 0;

	const remove = (): void => {
		// Back to front, so each index still points at the row it was found at.
		for (const index of doomed.reverse()) checklist.delete(index, 1);
	};
	if (checklist.doc) checklist.doc.transact(remove);
	else remove();
	return doomed.length;
}
