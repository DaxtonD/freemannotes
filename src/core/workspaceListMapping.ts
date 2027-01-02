import { type CachedWorkspaceListItem } from './workspaceMetadataStore';
import { normalizeWorkspaceRole } from './workspaceRoles';
import { encryptedPerDevice } from './e2ee/encryptedWorkspaceSet';

// Turning the server's workspace list into what the sidebar shows. Moved out of App.tsx unchanged.

export type SidebarWorkspaceListItem = CachedWorkspaceListItem;

export function mapWorkspaceList(value: unknown): SidebarWorkspaceListItem[] {
	if (!Array.isArray(value)) return [];
	return value
		.map<SidebarWorkspaceListItem | null>((entry) => {
			if (!entry || typeof entry !== 'object') return null;
			const workspace = entry as Record<string, unknown>;
			const id = typeof workspace.id === 'string' ? workspace.id : '';
			if (!id) return null;
			return {
				id,
				name: typeof workspace.name === 'string' ? workspace.name : '',
				role: normalizeWorkspaceRole(workspace.role),
				ownerUserId: typeof workspace.ownerUserId === 'string' ? workspace.ownerUserId : null,
				ownerName: typeof workspace.ownerName === 'string' ? workspace.ownerName : null,
				ownerEmail: typeof workspace.ownerEmail === 'string' ? workspace.ownerEmail : null,
				ownerProfileImage: typeof workspace.ownerProfileImage === 'string' ? workspace.ownerProfileImage : null,
				systemKind: typeof workspace.systemKind === 'string' ? workspace.systemKind.toUpperCase() : null,
				// The server's "yes" is believed; its "no" isn't, for a workspace this device knows is
				// encrypted (e2ee/encryptedWorkspaceSet.ts).
				encrypted: encryptedPerDevice(id, workspace.encrypted === true),
				waitingForCheck: workspace.waitingForCheck === true,
				createdAt: typeof workspace.createdAt === 'string' ? workspace.createdAt : new Date(0).toISOString(),
				updatedAt: typeof workspace.updatedAt === 'string' ? workspace.updatedAt : typeof workspace.createdAt === 'string' ? workspace.createdAt : new Date(0).toISOString(),
			};
		})
		.filter((workspace): workspace is SidebarWorkspaceListItem => Boolean(workspace));
}

export function isLocalWorkspaceSelectionNewer(localUpdatedAt: string | null, remoteUpdatedAt: string | null): boolean {
	const localMs = localUpdatedAt ? Date.parse(localUpdatedAt) : Number.NaN;
	const remoteMs = remoteUpdatedAt ? Date.parse(remoteUpdatedAt) : Number.NaN;
	if (!Number.isFinite(localMs)) return false;
	if (!Number.isFinite(remoteMs)) return true;
	return localMs > remoteMs;
}
