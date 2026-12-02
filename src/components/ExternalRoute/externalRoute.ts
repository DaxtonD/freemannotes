// Links that open the app in a special mode: a public share, a workspace invite, or a sign-up
// invite. Read once from the URL before anything renders. Moved out of App.tsx unchanged.

export type ExternalRoute = {
	kind: 'share' | 'invite';
	token: string;
};

export function readExternalRoute(): ExternalRoute | null {
	// Public share pages and workspace invite acceptance reuse the main SPA shell.
	// We parse those URLs up front so App can branch into the dedicated read-only
	// or invite-accept views before the normal authenticated workspace UI renders.
	if (typeof window === 'undefined') return null;
	const pathname = window.location.pathname;
	const shareMatch = pathname.match(/^\/share\/([^/]+)$/);
	if (shareMatch) {
		return { kind: 'share', token: decodeURIComponent(shareMatch[1]) };
	}
	const inviteMatch = pathname.match(/^\/invite\/([^/]+)$/);
	if (inviteMatch) {
		return { kind: 'invite', token: decodeURIComponent(inviteMatch[1]) };
	}
	return null;
}

export function clearExternalRoute(): void {
	// Once the user leaves a share/invite route we replace the history entry back
	// to `/` so refreshes reopen the normal app instead of replaying the token flow.
	if (typeof window === 'undefined') return;
	try {
		window.history.replaceState(window.history.state, '', '/');
	} catch {
		// ignore
	}
}

export function readRegistrationInviteFromUrl(): { token: string | null; email: string | null } {
	if (typeof window === 'undefined') return { token: null, email: null };
	const url = new URL(window.location.href);
	const token = String(url.searchParams.get('registerInvite') || '').trim();
	const email = String(url.searchParams.get('inviteEmail') || '').trim();
	return {
		token: token || null,
		email: email || null,
	};
}
