/**
 * Signing in, or resetting a password, was turned down for a reason that has nothing to do with what
 * was just typed. Says why, and what to do about it.
 *
 * The server sends a code and how long to wait (`tooMany` in server/authRouter.js). Null for anything
 * else, a wrong password included: those have their own message.
 */
const MESSAGE_KEYS = new Map([
	['WRONG_PASSWORDS', 'auth.wrongPasswords'],
	['WRONG_PASSWORDS_HERE', 'auth.wrongPasswordsHere'],
	['TOO_MANY_ATTEMPTS', 'auth.tooManyAttempts'],
	['RESET_EMAILS_SENT', 'auth.resetEmailsSent'],
	['EMAIL_NOT_SET_UP', 'auth.emailNotSetUp'],
	// A new password that won't do (server/passwordPolicy.js). Length and "too weak" stay in English:
	// the meter under the field already says those before anyone presses the button.
	['PASSWORD_TOO_COMMON', 'auth.passwordTooCommon'],
	['PASSWORD_IS_YOUR_NAME', 'auth.passwordIsYourName'],
	// Signed out from somewhere else; /api/auth/me says which (server/sessionState.js).
	['SIGNED_OUT_PASSWORD_RESET', 'auth.signedOutPasswordReset'],
	['SIGNED_OUT_PASSWORD_CHANGED', 'auth.signedOutPasswordChanged'],
	['SIGNED_OUT_ADMIN_RESET', 'auth.signedOutAdminReset'],
	['SIGNED_OUT_ELSEWHERE', 'auth.signedOutElsewhere'],
	// Removed in Preferences > Encryption on another of your devices (encrypted-workspaces-plan.md, 49a).
	['SIGNED_OUT_DEVICE_REMOVED', 'auth.signedOutDeviceRemoved'],
	['ACCOUNT_DISABLED', 'auth.accountDisabled'],
	['ACCOUNT_GONE', 'auth.accountGone'],
	// Signing up on a server that doesn't take strangers (AUTH_ALLOW_REGISTER).
	['REGISTRATION_CLOSED', 'auth.registrationClosed'],
]);

/** "in 12 minutes", "in 3 hours". Rounded up, so waiting that long is always long enough. */
export function describeWait(seconds: number, locale: string): string {
	const minutes = Math.max(1, Math.ceil(seconds / 60));
	const format = new Intl.RelativeTimeFormat(locale);
	return minutes > 90 ? format.format(Math.ceil(minutes / 60), 'hour') : format.format(minutes, 'minute');
}

export function describeAuthRefusal(body: unknown, t: (key: string) => string, locale: string): string | null {
	const { code, retryAfterSeconds } = (body ?? {}) as { code?: unknown; retryAfterSeconds?: unknown };
	const key = MESSAGE_KEYS.get(String(code));
	if (!key) return null;
	return t(key).replace('{when}', () => describeWait(Number(retryAfterSeconds) || 60, locale));
}
