// Changing your password while signed in (server/authRouter.js, POST /api/auth/change-password).
// The answer is turned into the words the account window shows: what went wrong, or nothing.

import { describeAuthRefusal } from './authRefusal';
import { fetchWithTimeout } from './network';

export type ChangePasswordOutcome = { ok: true } | { ok: false; message: string };

export async function changePassword(
	currentPassword: string,
	newPassword: string,
	t: (key: string) => string,
	locale: string,
): Promise<ChangePasswordOutcome> {
	let response: Response;
	try {
		response = await fetchWithTimeout('/api/auth/change-password', {
			method: 'POST',
			credentials: 'include',
			cache: 'no-store',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ currentPassword, newPassword }),
			timeoutMs: 30000,
			requestName: 'change-password',
		});
	} catch {
		return { ok: false, message: t('prefs.passwordChangeFailed') };
	}
	if (response.ok) return { ok: true };
	if (response.status === 502 || response.status === 503 || response.status === 504) return { ok: false, message: t('prefs.passwordChangeFailed') };
	const body = (await response.json().catch(() => null)) as { code?: unknown; error?: unknown } | null;
	if (body?.code === 'CURRENT_PASSWORD_WRONG') return { ok: false, message: t('prefs.currentPasswordWrong') };
	if (body?.code === 'PASSWORD_UNCHANGED') return { ok: false, message: t('prefs.passwordUnchanged') };
	// Too many tries, a common password, the account turned off: the sign-in screen's words.
	const known = describeAuthRefusal(body, t, locale);
	if (known) return { ok: false, message: known };
	return { ok: false, message: typeof body?.error === 'string' && body.error ? body.error : t('prefs.passwordChangeFailed') };
}
