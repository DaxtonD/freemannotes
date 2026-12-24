import React from 'react';
import { describeAuthRefusal } from '../../core/authRefusal';
import { useI18n } from '../../core/i18n';
import { getPasswordStrengthLabel, getPasswordStrengthScore } from '../../core/passwordStrength';

/**
 * The "choose a new password" dialog that a reset email links to
 * (`?resetPassword=<token>`). The second thing carved out of App.tsx, after
 * ForgotPasswordModal, and built the same way.
 *
 * **App still owns the token, and that is deliberate.** It comes from the URL, and
 * closing this dialog has to strip it from the address bar as well as from App's
 * state, or a reload reopens a dialog the person already dismissed. One owner for
 * that is better than two copies that can disagree, so App reads it, decides
 * whether to mount this, and hands in `onClose` to clear both.
 *
 * **Mounted only while a token exists**, so everything typed here starts fresh on
 * every open with no reset logic at all. That is not a behaviour change from the
 * inline version, even though that one kept its state in App: nothing can set the
 * token again after it is cleared short of loading the page, so "reopen and find
 * your old typing still there" was never reachable.
 *
 * Most of the copy is hardcoded English rather than going through `t()`, carried over
 * verbatim, same as ForgotPasswordModal. A refactor that also changes wording is
 * a diff nobody can check. It wants fixing on its own.
 */

type ResetPasswordModalProps = {
	/** From the reset link. The caller only mounts this when there is one. */
	token: string;
	/** Clears the token from both the URL and the caller's state. */
	onClose: () => void;
	/** Runs once the server accepts the new password, before the dialog closes itself. */
	onPasswordUpdated: () => void;
};

export function ResetPasswordModal({ token, onClose, onPasswordUpdated }: ResetPasswordModalProps) {
	const { t, locale } = useI18n();
	const [password, setPassword] = React.useState('');
	const [confirmPassword, setConfirmPassword] = React.useState('');
	const [busy, setBusy] = React.useState(false);
	const [message, setMessage] = React.useState<string | null>(null);
	const [error, setError] = React.useState<string | null>(null);

	const submit = React.useCallback(async () => {
		if (busy || !token) return;
		if (password !== confirmPassword) {
			setError('Passwords do not match');
			return;
		}
		if (getPasswordStrengthScore(password) < 2) {
			setError('Password is too weak');
			return;
		}
		setBusy(true);
		setError(null);
		setMessage(null);
		try {
			const res = await fetch('/api/auth/reset-password', {
				method: 'POST',
				credentials: 'include',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ token, password }),
			});
			const body = await res.json().catch(() => null);
			if (!res.ok) {
				setError(describeAuthRefusal(body, t, locale) ?? (typeof body?.error === 'string' ? body.error : 'Unable to reset password'));
				return;
			}
			setMessage(typeof body?.message === 'string' ? body.message : 'Password updated successfully');
			onPasswordUpdated();
			// Long enough to read "Password updated" before it disappears. A human
			// reading time, not a guess about the network: the request has already
			// finished by the time this starts counting.
			window.setTimeout(() => {
				onClose();
			}, 1200);
		} catch {
			setError('Unable to reset password');
		} finally {
			setBusy(false);
		}
	}, [busy, confirmPassword, locale, onClose, onPasswordUpdated, password, t, token]);

	return (
		<div className="auth-modal-backdrop" role="presentation" onClick={onClose}>
			<div
				className="auth-modal"
				role="dialog"
				aria-modal="true"
				aria-label="Choose a new password"
				onClick={(event) => event.stopPropagation()}
			>
				<form onSubmit={(e) => e.preventDefault()}>
					<div className="auth-modal-title">Choose a new password</div>
					<div className="auth-modal-copy">
						This secure link lets you set a new password for your FreemanNotes account.
					</div>
					<label className="auth-label">
						New password
						<input
							type="password"
							autoComplete="new-password"
							value={password}
							onChange={(e) => setPassword(e.target.value)}
							disabled={busy}
							required
						/>
					</label>
					<div className="auth-password-strength" aria-live="polite">
						<div className="auth-password-strength-bar" aria-hidden="true">
							<span
								className={`auth-password-strength-fill auth-password-strength-${getPasswordStrengthLabel(password).toLowerCase()}`}
								style={{ width: `${Math.max(8, getPasswordStrengthScore(password) * 25)}%` }}
							/>
						</div>
						<div className="auth-password-strength-copy">Password strength: {getPasswordStrengthLabel(password)}</div>
					</div>
					<label className="auth-label">
						Confirm password
						<input
							type="password"
							autoComplete="new-password"
							value={confirmPassword}
							onChange={(e) => setConfirmPassword(e.target.value)}
							disabled={busy}
							required
						/>
					</label>
					{error ? <div className="auth-error">{error}</div> : null}
					{message ? <div className="auth-success">{message}</div> : null}
					<div className="auth-modal-actions">
						<button type="button" className="auth-secondary-button" onClick={onClose} disabled={busy}>
							Cancel
						</button>
						<button type="button" onClick={() => void submit()} disabled={busy || !password || !confirmPassword}>
							{busy ? 'Updating…' : 'Update password'}
						</button>
					</div>
				</form>
			</div>
		</div>
	);
}
