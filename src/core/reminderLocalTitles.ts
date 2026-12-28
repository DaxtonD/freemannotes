// The grid's saved snapshot of a workspace (workspaceRenderSnapshot.ts, KEY_PREFIX + workspaceId).
// Read here directly rather than through that module, which brings the editor and its components
// along: this is imported by pushApi, which the startup path uses. The test in
// tests/encrypted-reminder-titles.test.js writes through the real module, so the two can't drift.
const SNAPSHOT_KEY_PREFIX = 'freemannotes.workspaceRenderSnapshot.v1.';

function titlesIn(workspaceId: string): Map<string, string> {
	const titles = new Map<string, string>();
	try {
		const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(`${SNAPSHOT_KEY_PREFIX}${workspaceId}`);
		const parsed: unknown = raw ? JSON.parse(raw) : null;
		const notes = parsed && typeof parsed === 'object' ? (parsed as { notes?: unknown }).notes : null;
		if (Array.isArray(notes)) {
			for (const note of notes) {
				if (note && typeof note.id === 'string' && typeof note.title === 'string') titles.set(note.id, note.title);
			}
		}
	} catch {
		// No snapshot, or storage blocked: no title, as before.
	}
	return titles;
}

/**
 * Reminders the server lists without a title get the one this device last drew the note with.
 * An encrypted workspace's notes are the main case: the server is never told their titles (the
 * reminder says when, not what), so without this the bell and the Inbox would call every one of
 * them "Untitled note". From this device's own copy; nothing is sent anywhere.
 */
export function withLocalReminderTitles<T extends { noteId: string; workspaceId: string; noteTitle: string | null }>(reminders: readonly T[]): T[] {
	const titlesByWorkspace = new Map<string, Map<string, string>>();
	return reminders.map((reminder) => {
		if (reminder.noteTitle && reminder.noteTitle.trim()) return reminder;
		let titles = titlesByWorkspace.get(reminder.workspaceId);
		if (!titles) {
			titles = titlesIn(reminder.workspaceId);
			titlesByWorkspace.set(reminder.workspaceId, titles);
		}
		const title = titles.get(reminder.noteId)?.trim();
		return title ? { ...reminder, noteTitle: title } : reminder;
	});
}
