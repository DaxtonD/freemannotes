import React from 'react';
import { describeAuthRefusal } from '../../core/authRefusal';
import { useI18n } from '../../core/i18n';

/**
 * The "email me a reset link" dialog from the sign-in screen.
 *
 * This used to live inline in App.tsx — five `useState` calls near the top of a
 * 15,000-line component, a `useCallback` nine thousand lines further down, and the
 * markup a few hundred lines after that. Nothing about it needed to be there. It
 * reads no other app state and nothing else reads its state, which made it the
 * obvious first thing to lift out.
 *
 * **Mounted only while open, deliberately.** The caller renders this conditionally
 * rather than passing an `isOpen` prop, so every open gets a fresh component with
 * fresh state. That is what makes `useState(initialEmail)` the whole of the
 * seeding logic — no effect watching an open/closed transition, no reset handler,
 * no stale error message from last time hanging around. If you ever change this to
 * stay mounted, you have to write all three of those by hand and one of them will
 * get forgotten.
 *
 * Most of the copy here is hardcoded English rather than going through `t()`, which is a
 * pre-existing i18n violation carried over verbatim. It was left alone on purpose:
 * this commit moves code and changes no behaviour, and mixing a translation fix
 * into a refactor makes the diff impossible to check. Worth fixing on its own.
 */

type ForgotPasswordModalProps = {
	/** Prefills the field — normally whatever is already typed on the sign-in form. */
	initialEmail: string;
	onClose: () => void;
};

export function ForgotPasswordModal({ initialEmail, onClose }: ForgotPasswordModalProps) {
	const { t, locale } = useI18n();
	const [email, setEmail] = React.useState(initialEmail);
	const [busy, setBusy] = React.useState(false);
	const [message, setMessage] = React.useState<string | null>(null);
	const [error, setError] = React.useState<string | null>(null);

	const submit = React.useCallback(async () => {
		if (busy) return;
		setBusy(true);
		setError(null);
		setMessage(null);
		try {
			const res = await fetch('/api/auth/forgot-password', {
				method: 'POST',
				credentials: 'include',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ email }),
			});
			const body = await res.json().catch(() => null);
			if (!res.ok) {
				setError(describeAuthRefusal(body, t, locale) ?? (typeof body?.error === 'string' ? body.error : 'Unable to send reset link'));
				return;
			}
			setMessage(
				typeof body?.message === 'string'
					? body.message
					: 'If the email exists, a reset link has been sent.',
			);
		} catch {
			setError('Unable to send reset link');
		} finally {
			setBusy(false);
		}
	}, [busy, email, locale, t]);

	return (
		<div className="auth-modal-backdrop" role="presentation" onClick={onClose}>
			<div
				className="auth-modal"
				role="dialog"
				aria-modal="true"
				aria-label="Reset password"
				onClick={(event) => event.stopPropagation()}
			>
				<div className="auth-modal-title">Reset password</div>
				<div className="auth-modal-copy">
					Enter the email address for your account and we will send you a password reset link.
				</div>
				<label className="auth-label">
					Email
					<input
						type="email"
						autoComplete="email"
						value={email}
						onChange={(e) => setEmail(e.target.value)}
						disabled={busy}
						required
					/>
				</label>
				{error ? <div className="auth-error">{error}</div> : null}
				{message ? <div className="auth-success">{message}</div> : null}
				<div className="auth-modal-actions">
					<button type="button" className="auth-secondary-button" onClick={onClose} disabled={busy}>
						Close
					</button>
					<button type="button" onClick={() => void submit()} disabled={busy || !email.trim()}>
						{busy ? 'Sending…' : 'Send reset link'}
					</button>
				</div>
			</div>
		</div>
	);
}
