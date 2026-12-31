import type { EditorState, Transaction } from '@tiptap/pm/state';
import { liftListItem } from '@tiptap/pm/schema-list';

// The delete key at the very start of a checklist item, as a phone sends it.
//
// Android keyboards mostly send delete as a "delete backwards" input event (keydown arrives as key code
// 229, not Backspace), so the editor's Backspace handling never runs. ProseMirror works around that by
// checking 50 ms later whether anything changed, and beside a checkbox you can't type into that check
// fails: the item kept its checkbox however many times you pressed delete. So the event itself is
// handled (richText.ts wires this into the task item): at the start of an item's first line, delete
// takes the item out of its list. The checkbox goes and the text stays; a nested item moves out one
// level. That's what Backspace already did on a desktop, and a desktop never gets here: its real
// Backspace is handled first and cancels this event.

type DeleteBackwardView = { state: EditorState; dispatch: (tr: Transaction) => void };
type DeleteBackwardEvent = { inputType: string; preventDefault: () => void };

/** True when it handled the event (and cancelled it). */
export function liftTaskItemOnDeleteBackward(view: DeleteBackwardView, event: DeleteBackwardEvent): boolean {
	if (event.inputType !== 'deleteContentBackward') return false;
	const { selection } = view.state;
	if (!selection.empty) return false;
	const $from = selection.$from;
	if ($from.parentOffset !== 0 || $from.parent.type.name !== 'paragraph' || $from.depth < 2) return false;
	const item = $from.node(-1);
	if (item.type.name !== 'taskItem' || $from.index(-1) !== 0) return false;
	if (!liftListItem(item.type)(view.state, view.dispatch)) return false;
	event.preventDefault();
	return true;
}
