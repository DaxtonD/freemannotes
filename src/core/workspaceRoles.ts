export type WorkspaceRole = 'OWNER' | 'ADMIN' | 'EDITOR' | 'VIEWER';

export function normalizeWorkspaceRole(value: unknown, fallback: WorkspaceRole = 'VIEWER'): WorkspaceRole {
	const normalized = typeof value === 'string' ? value.trim().toUpperCase() : String(value ?? '').trim().toUpperCase();
	if (normalized === 'OWNER') return 'OWNER';
	if (normalized === 'ADMIN') return 'ADMIN';
	if (normalized === 'EDITOR') return 'EDITOR';
	if (normalized === 'VIEWER') return 'VIEWER';
	if (normalized === 'MEMBER') return 'VIEWER';
	return fallback;
}

export function isWorkspaceOwner(role: unknown): boolean {
	return normalizeWorkspaceRole(role, 'VIEWER') === 'OWNER';
}

export function canManageWorkspace(role: unknown): boolean {
	const normalized = normalizeWorkspaceRole(role, 'VIEWER');
	return normalized === 'OWNER' || normalized === 'ADMIN';
}

/**
 * Whether you'd be able to change who's on this note, going by the workspaces this device knows
 * about. Only a guess to draw with until the server has answered, and "no" when we can't tell: a
 * control that turns up a moment later is better than one that's taken away under a finger.
 */
export function canProbablyManageSharing(roomId: string | null | undefined, workspaces: ReadonlyArray<{ id: string; role?: unknown }>): boolean {
	const workspaceId = String(roomId ?? '').split(':')[0];
	const workspace = workspaceId ? workspaces.find((item) => item.id === workspaceId) : undefined;
	return Boolean(workspace) && canManageWorkspace(workspace?.role);
}

export function canEditWorkspaceContent(role: unknown): boolean {
	const normalized = normalizeWorkspaceRole(role, 'VIEWER');
	return normalized === 'OWNER' || normalized === 'ADMIN' || normalized === 'EDITOR';
}

export function canViewWorkspace(role: unknown): boolean {
	const normalized = normalizeWorkspaceRole(role, 'VIEWER');
	return normalized === 'OWNER' || normalized === 'ADMIN' || normalized === 'EDITOR' || normalized === 'VIEWER';
}

export function getWorkspaceRoleLabelKey(role: unknown): 'invite.roleOwner' | 'invite.roleAdmin' | 'share.roleEditor' | 'share.roleViewer' {
	const normalized = normalizeWorkspaceRole(role, 'VIEWER');
	if (normalized === 'OWNER') return 'invite.roleOwner';
	if (normalized === 'ADMIN') return 'invite.roleAdmin';
	if (normalized === 'EDITOR') return 'share.roleEditor';
	return 'share.roleViewer';
}