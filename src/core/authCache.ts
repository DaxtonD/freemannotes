// What this device remembers about who is signed in, so a reload can draw the app before the
// server answers. Moved out of App.tsx unchanged.

export type GlobalUserRole = 'USER' | 'ADMIN';

export function normalizeGlobalUserRole(value: unknown): GlobalUserRole {
	return String(value || '').trim().toUpperCase() === 'ADMIN' ? 'ADMIN' : 'USER';
}

export type AuthCacheV1 = {
	v: 1;
	userId: string;
	workspaceId: string | null;
	profileImage: string | null;
	role?: GlobalUserRole | null;
};

export const AUTH_CACHE_KEY = 'freemannotes.auth.cache.v1';

export function readAuthCache(): AuthCacheV1 | null {
	if (typeof window === 'undefined') return null;
	try {
		const raw = window.localStorage.getItem(AUTH_CACHE_KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as Partial<AuthCacheV1>;
		if (parsed?.v !== 1) return null;
		const userId = typeof parsed.userId === 'string' ? parsed.userId : '';
		const workspaceId = typeof parsed.workspaceId === 'string' ? parsed.workspaceId : null;
		const profileImage = typeof parsed.profileImage === 'string' ? parsed.profileImage : null;
		const role = typeof parsed.role === 'string' ? normalizeGlobalUserRole(parsed.role) : null;
		if (!userId) return null;
		return { v: 1, userId, workspaceId, profileImage, role };
	} catch {
		return null;
	}
}

export function writeAuthCache(next: AuthCacheV1): void {
	if (typeof window === 'undefined') return;
	try {
		window.localStorage.setItem(AUTH_CACHE_KEY, JSON.stringify(next));
	} catch {
		// ignore
	}
}

export function clearAuthCache(): void {
	if (typeof window === 'undefined') return;
	try {
		window.localStorage.removeItem(AUTH_CACHE_KEY);
	} catch {
		// ignore
	}
}

/**
 * Whether GET /api/auth/me's answer is this app's server saying nobody is signed in on this device:
 * a JSON 401 or 403, or a JSON answer with no user (signed out elsewhere: a password change, Sign out
 * other devices, removed in Preferences > Encryption). Then the cache above goes, so an offline start
 * afterwards asks to sign in instead of opening everything from it (attack review H3, 2026-12-28; he
 * chose this). Not for a page from something in between: a Cloudflare challenge is a 403 in HTML, and
 * a proxy's error page isn't the server's word on anything. Nothing on the device is deleted by this.
 */
export function saysSignedOut(answer: { status: number; contentType: string; userId: string | null }): boolean {
	if (!answer.contentType.toLowerCase().includes('application/json')) return false;
	if (answer.status === 401 || answer.status === 403) return true;
	return answer.status >= 200 && answer.status < 300 && !answer.userId;
}

export const AUTH_TIMEOUT_RECOVERY_KEY = 'freemannotes.authTimeoutRecovery.v1';

/**
 * Has this tab already tried reloading to recover a timed-out sign-in?
 *
 * sessionStorage rather than localStorage on purpose: the guard should last exactly one tab
 * lifetime. A session that reads valid but cannot finish booting would otherwise reload forever.
 */
export function readAuthTimeoutRecoveryAttempted(): boolean {
	if (typeof window === 'undefined') return false;
	try {
		return window.sessionStorage.getItem(AUTH_TIMEOUT_RECOVERY_KEY) === '1';
	} catch {
		// No sessionStorage (private mode, blocked storage) means no guard, so decline to reload
		// rather than risk a loop we cannot detect.
		return true;
	}
}

export function markAuthTimeoutRecoveryAttempted(): void {
	if (typeof window === 'undefined') return;
	try {
		window.sessionStorage.setItem(AUTH_TIMEOUT_RECOVERY_KEY, '1');
	} catch {
		// ignore
	}
}

/**
 * Did WE give up, or is the server actually unreachable?
 *
 * `isNetworkUnavailableError` deliberately lumps these together, which is right for a background
 * fetch that only needs to decide "retry or queue". It is wrong on the sign-in path: our own
 * AbortError means the server was reachable and merely slower than our budget, and telling
 * someone to "check your connection" when their connection is fine, just slow, sends them off to
 * fix something that is not broken.
 */
export function isOwnRequestTimeout(error: unknown): boolean {
	if (error instanceof DOMException && error.name === 'AbortError') return true;
	if (error instanceof Error && error.name === 'AbortError') return true;
	return false;
}
