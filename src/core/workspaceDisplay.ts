type WorkspaceDisplayInput = {
	name?: string | null;
	ownerUserId?: string | null;
	systemKind?: string | null;
};

const LEGACY_PERSONAL_NAME_RE = /^Personal \([0-9a-f-]{36}\)$/i;
const LEGACY_SHARED_WITH_ME_NAME_RE = /^Shared With Me \([0-9a-f-]{36}\)$/i;

/**
 * Returns true when the workspace is the user's automatically-created personal
 * workspace (name stored as "Personal (<userId>)" in the DB).
 * Used by sort logic to pin Personal before Shared With Me and user workspaces.
 */
export function isPersonalWorkspace(workspace: WorkspaceDisplayInput | null | undefined): boolean {
	if (!workspace) return false;
	// Prefer the canonical system kind marker set by the schema migration.
	// IMPORTANT: Always check systemKind first.  The name-pattern fallback below
	// exists only for workspaces that predate the PERSONAL enum value.  Do not
	// remove either branch — old production databases may still have unbackfilled rows.
	if (workspace.systemKind === 'PERSONAL') return true;
	// Legacy fallback: workspaces that match the old name pattern but predate the
	// PERSONAL enum value (created before migration or backfill missed a rename).
	const rawName = typeof workspace.name === 'string' ? workspace.name.trim() : '';
	return Boolean(workspace.ownerUserId && LEGACY_PERSONAL_NAME_RE.test(rawName));
}

export type WorkspaceChoiceInput = WorkspaceDisplayInput & {
	id: string;
	/** You own it. */
	mine: boolean;
	ownerName?: string | null;
};

/**
 * Names for a list somebody picks a workspace from. Names are unique per owner, so a person can
 * have their own "Family" and be a member of someone else's "Family". Where two in one list read
 * the same, the ones that aren't theirs say whose they are, "Family (Kathy)", and yours keeps its
 * plain name. Anything without a twin reads as it always did. Returns id -> label.
 */
export function labelWorkspaceChoices(
	workspaces: readonly WorkspaceChoiceInput[],
	t: (key: string) => string
): Map<string, string> {
	const names = new Map<string, string>();
	const counts = new Map<string, number>();
	for (const workspace of workspaces) {
		const name = getWorkspaceDisplayName(workspace, t);
		names.set(workspace.id, name);
		const key = name.trim().toLocaleLowerCase();
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	const labels = new Map<string, string>();
	for (const workspace of workspaces) {
		const name = names.get(workspace.id) ?? '';
		if (workspace.mine || (counts.get(name.trim().toLocaleLowerCase()) ?? 0) < 2) {
			labels.set(workspace.id, name);
			continue;
		}
		const owner = workspace.ownerName?.trim();
		labels.set(
			workspace.id,
			owner
				? t('workspace.nameWithOwner').replace('{name}', name).replace('{owner}', owner)
				: t('workspace.nameSomeoneElses').replace('{name}', name)
		);
	}
	return labels;
}

/**
 * The name of the workspace a note's room belongs to (`<workspaceId>:<noteId>`), as the sidebar
 * shows it, or null when it isn't one of the person's own (a note shared with them from elsewhere).
 * The note's Share window says "In Work · Not encrypted" with it.
 */
export function workspaceNameForDoc(
	docId: string | null | undefined,
	workspaces: readonly (WorkspaceDisplayInput & { id: string })[],
	t: (key: string) => string
): string | null {
	const workspaceId = typeof docId === 'string' ? docId.split(':', 1)[0].trim().toLowerCase() : '';
	if (!workspaceId) return null;
	const found = workspaces.find((workspace) => workspace.id.toLowerCase() === workspaceId);
	return found ? getWorkspaceDisplayName(found, t) : null;
}

export function getWorkspaceDisplayName(
	workspace: WorkspaceDisplayInput | null | undefined,
	t: (key: string) => string
): string {
	// Display normalization keeps the database/storage layer stable while the UI
	// hides legacy UUID-suffixed workspace names from users.
	if (!workspace) return t('workspace.unnamed');
	if (workspace.systemKind === 'PERSONAL') return t('workspace.personal');
	if (workspace.systemKind === 'SHARED_WITH_ME') return t('workspace.sharedWithMe');

	const rawName = typeof workspace.name === 'string' ? workspace.name.trim() : '';
	if (!rawName) return t('workspace.unnamed');
	if (workspace.ownerUserId && LEGACY_PERSONAL_NAME_RE.test(rawName)) return t('workspace.personal');
	if (LEGACY_SHARED_WITH_ME_NAME_RE.test(rawName)) return t('workspace.sharedWithMe');
	return rawName;
}