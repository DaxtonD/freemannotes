import type { ReferenceGroup, ReferenceProvider, ReferenceResult, ReferenceSearchContext } from '../ReferenceProvider';
import { getMentionPeople, type MentionPerson } from '../../mentionPeople';
import { translate } from '../../translate';
import { setLiveUserAvatar } from '../../liveUserAvatarCache';
import { updateKnownUserCache } from '../../userIdentityCache';
import { updateAvatarCache } from '../../userAvatarCache';
import { readWorkspaceListLocalCache } from '../../workspaceListLocalCache';

const LS_KEY_PREFIX = 'freemannotes.workspaceMembersCache.v1:';

/**
 * Record a members list everywhere identity is looked up, not just in the @-mention dropdown.
 *
 * This used to feed `setLiveUserAvatar` alone, which meant `/api/workspace/members` - the one
 * request that reliably knows every co-member's name and picture - left no trace in the shared
 * identity cache. Anything resolving a bare userId therefore came up empty for a workspace
 * co-member who was never a note collaborator and never sent an invite, and the changed-card chips
 * showed "Someone" for a person whose name was sitting in another cache the whole time.
 */
function recordMemberIdentities(members: readonly ReferenceResult[]): void {
	for (const member of members) {
		if (member.id) setLiveUserAvatar(member.id, member.avatarUrl ?? null);
	}
	const users = members
		.filter((member) => Boolean(member.id))
		.map((member) => ({
			id: member.id,
			name: member.label ?? null,
			email: member.sublabel ?? null,
			profileImage: member.avatarUrl ?? null,
		}));
	if (users.length === 0) return;
	updateKnownUserCache(users);
	updateAvatarCache(users);
}

let _workspaceMembersCache: ReferenceResult[] | null = null;
let _loading = false;
let _lsKey: string | null = null;

export function initWorkspaceMembersCacheForUser(userId: string): void {
	const newKey = `${LS_KEY_PREFIX}${userId}`;
	if (newKey !== _lsKey) {
		// User changed — discard in-memory cache to prevent cross-user leakage
		_workspaceMembersCache = null;
	}
	_lsKey = newKey;
	if (_workspaceMembersCache) return;

	// Primary: try the dedicated workspace members LS cache (written after every
	// successful /api/workspace/members fetch).
	try {
		const raw = localStorage.getItem(_lsKey);
		if (raw) {
			const parsed = JSON.parse(raw) as ReferenceResult[];
			if (Array.isArray(parsed) && parsed.length > 0) {
				_workspaceMembersCache = parsed;
				recordMemberIdentities(parsed);
				return;
			}
		}
	} catch {
		// ignore
	}

	// Fallback: extract collaborator identities from the workspace list cache
	// (freemannotes.workspaceListCache.v1.<userId>).  This cache is always
	// populated by the sidebar's startup hydration, so workspace owners are
	// available even on a cold start with the device offline.  The full members
	// list (fetched in the background on login) overwrites this once online.
	try {
		const workspaces = readWorkspaceListLocalCache(userId);
		const seen = new Set<string>();
		const members: ReferenceResult[] = [];
		for (const ws of workspaces) {
			if (ws.ownerUserId && !seen.has(ws.ownerUserId) && ws.ownerName) {
				seen.add(ws.ownerUserId);
				members.push({
					id: ws.ownerUserId,
					type: 'user' as const,
					label: ws.ownerName,
					sublabel: ws.ownerEmail ?? undefined,
					avatarUrl: ws.ownerProfileImage ?? null,
				});
			}
		}
		if (members.length > 0) {
			_workspaceMembersCache = members;
			recordMemberIdentities(members);
		}
	} catch {
		// ignore
	}
}

function saveWorkspaceMembersCacheToStorage(members: ReferenceResult[]): void {
	if (!_lsKey) return;
	try {
		localStorage.setItem(_lsKey, JSON.stringify(members));
	} catch {
		// ignore quota errors
	}
}

async function fetchWorkspaceMembers(): Promise<ReferenceResult[]> {
	if (_workspaceMembersCache) return _workspaceMembersCache;
	if (_loading) {
		// Wait briefly for the in-flight request rather than returning empty
		await new Promise<void>((resolve) => setTimeout(resolve, 50));
		if (_workspaceMembersCache) return _workspaceMembersCache;
		return [];
	}
	_loading = true;
	try {
		const res = await fetch('/api/workspace/members', { credentials: 'include' });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const body = await res.json();
		const members: ReferenceResult[] = (body.members ?? [])
			.filter((m: { id?: string; name?: string }) => m.id && m.name)
			.map((m: { id: string; name: string; email?: string; avatarUrl?: string | null }) => ({
				id: m.id,
				type: 'user' as const,
				label: m.name,
				sublabel: m.email ?? undefined,
				avatarUrl: m.avatarUrl ?? null,
			}));
		_workspaceMembersCache = members;
		saveWorkspaceMembersCacheToStorage(members);
		recordMemberIdentities(members);
		return members;
	} catch {
		// Offline or error: return the in-memory cache if it was populated by localStorage on init
		return _workspaceMembersCache ?? [];
	} finally {
		_loading = false;
	}
}

export function invalidateWorkspaceMembersCache(): void {
	_workspaceMembersCache = null;
}

/** Refresh workspace members from the server without clearing the existing cache first.
 *  Safe to call proactively — existing cached results remain available during the fetch. */
export async function refreshUserAvatarsCache(): Promise<void> {
	if (_loading) return;
	_loading = true;
	try {
		const res = await fetch('/api/workspace/members', { credentials: 'include' });
		if (!res.ok) return;
		const body = await res.json();
		const members: ReferenceResult[] = (body.members ?? [])
			.filter((m: { id?: string; name?: string }) => m.id && m.name)
			.map((m: { id: string; name: string; email?: string; avatarUrl?: string | null }) => ({
				id: m.id,
				type: 'user' as const,
				label: m.name,
				sublabel: m.email ?? undefined,
				avatarUrl: m.avatarUrl ?? null,
			}));
		_workspaceMembersCache = members;
		saveWorkspaceMembersCacheToStorage(members);
		recordMemberIdentities(members);
	} catch {
		// Offline or error — keep existing cache
	} finally {
		_loading = false;
	}
}

function toResult(person: MentionPerson, willInvite: boolean): ReferenceResult {
	return {
		id: person.id,
		type: 'user',
		label: person.name ?? person.email ?? person.id,
		sublabel: person.email ?? undefined,
		avatarUrl: person.profileImage ?? null,
		willInvite,
	};
}

function matchesQuery(result: ReferenceResult, q: string): boolean {
	return !q || result.label.toLowerCase().includes(q) || (result.sublabel ?? '').toLowerCase().includes(q);
}

export const UserReferenceProvider: ReferenceProvider = {
	type: 'user',
	groupLabel: 'People',

	async search(query: string, context: ReferenceSearchContext): Promise<ReferenceResult[]> {
		const groups = await UserReferenceProvider.searchGroups!(query, context);
		return groups.flatMap((group) => group.results);
	},

	/**
	 * People who can already see the note come first; mentioning them just tells them. Only someone
	 * who may share the note also gets the people they know who can't see it yet, in a second group
	 * underneath: mentioning one of them invites them. The groups are always in that order, so
	 * nothing moves when the list fills in.
	 */
	async searchGroups(query: string, context: ReferenceSearchContext): Promise<ReferenceGroup[]> {
		const q = query.toLowerCase().trim();
		const people = await getMentionPeople(context.docId);

		if (!people) {
			// Offline, and this device has never seen who's on this note. The workspace's members are
			// the best guess there is, so they're offered, under the plain "People" label: claiming
			// they can see this note would be a guess dressed up as a fact.
			const members = (await fetchWorkspaceMembers()).filter((result) => matchesQuery(result, q)).slice(0, 8);
			return members.length > 0 ? [{ key: 'user-fallback', type: 'user', groupLabel: translate('references.people'), results: members }] : [];
		}

		const canSee = people.canSee.map((person) => toResult(person, false)).filter((result) => matchesQuery(result, q)).slice(0, 8);
		const invite = people.canManage
			? people.invite.map((person) => toResult(person, true)).filter((result) => matchesQuery(result, q)).slice(0, 6)
			: [];
		const groups: ReferenceGroup[] = [];
		if (canSee.length > 0) groups.push({ key: 'user-can-see', type: 'user', groupLabel: translate('references.canSeeNote'), results: canSee });
		if (invite.length > 0) groups.push({ key: 'user-invite', type: 'user', groupLabel: translate('references.willBeInvited'), results: invite });
		if (groups.length === 0 && q) {
			// Say why there's nobody, and what to do, instead of a bare "No results".
			const message = people.canManage
				? translate('references.nobodyYouKnow').replace('{query}', () => query.trim())
				: translate('references.nobodyCanSee').replace('{query}', () => query.trim());
			groups.push({ key: 'user-empty', type: 'user', groupLabel: translate('references.people'), results: [], message });
		}
		return groups;
	},
};
