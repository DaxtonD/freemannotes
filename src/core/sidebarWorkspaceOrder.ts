// The sidebar's workspace order (his ask 2027-01-02: "I don't want the workspace names (in the
// sidebar only) to rearrange themselves... the user should be able to easily find them without them
// jumping around").
//
// Before this, the workspace you opened floated to the top, so every switch reshuffled the list,
// and the rest came in the server's order, which is by id: random to a person. Now: Personal, then
// Shared With Me, then the rest by name, the way a person looks for one. A name only moves when it's
// renamed; opening one moves nothing. The + button's row keeps its own most-recently-used order
// (core/workspaceRecency.ts); this is the sidebar's (and Bubble view's legend).

export type SidebarOrderInput = {
	id: string;
	systemKind?: string | null;
};

type Options<T> = {
	isPersonal: (workspace: T) => boolean;
	/** The name as the sidebar shows it, so "Personal" and renamed ones sort by what you see. */
	displayName: (workspace: T) => string;
	/** Yours first when two share a name (your "Family" and someone else's). */
	isMine: (workspace: T) => boolean;
};

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

export function orderSidebarWorkspaces<T extends SidebarOrderInput>(workspaces: readonly T[], options: Options<T>): T[] {
	const personal = workspaces.find(options.isPersonal) || null;
	const sharedWithMe = workspaces.find((workspace) => (workspace.systemKind || '').toUpperCase() === 'SHARED_WITH_ME') || null;
	const rest = workspaces
		.filter((workspace) => workspace !== personal && workspace !== sharedWithMe)
		.map((workspace) => ({ workspace, name: options.displayName(workspace).trim(), mine: options.isMine(workspace) }))
		.sort((a, b) => collator.compare(a.name, b.name) || Number(b.mine) - Number(a.mine) || (a.workspace.id < b.workspace.id ? -1 : a.workspace.id > b.workspace.id ? 1 : 0))
		.map((entry) => entry.workspace);
	return [...(personal ? [personal] : []), ...(sharedWithMe ? [sharedWithMe] : []), ...rest];
}
