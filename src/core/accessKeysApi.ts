// ─────────────────────────────────────────────────────────────────────────────
// Your own access keys, from Preferences (server/accessKeyRouter.js has the other side).
//
// Nothing here is cached or queued. A key is made with your password and shown once, so making one
// offline and sending it later isn't a thing that can happen; and a list of keys from yesterday
// could say "Working" about one that has since been switched off. Offline, the screen says it
// needs a connection.
// ─────────────────────────────────────────────────────────────────────────────

export type AccessKeyWorkspace = {
	name: string;
	ownerUserId: string | null;
	systemKind: string | null;
};

export type AccessKeyStatus = 'active' | 'revoked' | 'no-access';

export type AccessKeyInfo = {
	id: string;
	name: string;
	prefix: string;
	workspaceId: string;
	/** Null once the workspace is deleted. */
	workspace: AccessKeyWorkspace | null;
	createdAt: string;
	lastUsedAt: string | null;
	revokedAt: string | null;
	/** REVOKED (by hand), or why every sign-in ended: SIGNED_OUT_ELSEWHERE, SIGNED_OUT_PASSWORD_RESET, SIGNED_OUT_ADMIN_RESET. */
	revokedReason: string | null;
	status: AccessKeyStatus;
};

export type KeyableWorkspace = AccessKeyWorkspace & {
	id: string;
	ownedByYou?: boolean;
	/** Only for a workspace someone else owns, to tell it apart from yours of the same name. */
	ownerName?: string | null;
};

/** A refusal from the server, with its code for the screen to pick words by. */
export class AccessKeyRequestError extends Error {
	readonly status: number;
	readonly code: string;

	constructor(status: number, code: string, message: string) {
		super(message);
		this.status = status;
		this.code = code;
	}
}

async function send<T>(path: string, init?: RequestInit): Promise<T> {
	let response: Response;
	try {
		response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init });
	} catch {
		throw new AccessKeyRequestError(0, 'OFFLINE', 'Could not reach the server');
	}
	const body = await response.json().catch(() => null) as (T & { error?: string; code?: string }) | null;
	if (!response.ok || !body) {
		throw new AccessKeyRequestError(response.status, String(body?.code || (response.status === 429 ? 'TOO_MANY_REQUESTS' : 'FAILED')), String(body?.error || response.statusText));
	}
	return body;
}

export function listAccessKeys(): Promise<{ keys: AccessKeyInfo[]; workspaces: KeyableWorkspace[] }> {
	return send('/api/access-keys');
}

/** The returned `key` is the only time the key itself is ever seen. */
export function createAccessKey(input: { name: string; workspaceId: string; password: string }): Promise<{ key: string; accessKey: AccessKeyInfo }> {
	return send('/api/access-keys', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(input),
	});
}

export function revokeAccessKey(id: string): Promise<{ accessKey: AccessKeyInfo }> {
	return send(`/api/access-keys/${encodeURIComponent(id)}/revoke`, { method: 'POST' });
}
