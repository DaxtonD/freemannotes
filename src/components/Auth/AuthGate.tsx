import React from 'react';
import { useI18n } from '../../core/i18n';
import { BUG_REPORT_URL } from '../../core/projectLinks';
import { ForgotPasswordModal } from './ForgotPasswordModal';
import { RegisterAvatarPicker, type RegisterAvatar } from './RegisterAvatarPicker';
import { ResetPasswordModal } from './ResetPasswordModal';

/**
 * The sign-in / sign-up screen: what App renders while nobody is signed in.
 *
 * The fourth carve, and it finishes the set — the three dialogs and the avatar
 * picker it hosts were already out. This one is markup only, and on purpose: every
 * value it shows still lives in App, because App's sign-in submit (two hundred
 * lines wired into workspace bootstrap and the sync manager) reads all of them.
 * Moving that state would have meant rewriting the submit, which is not a move.
 *
 * Hence the long prop list. It is the honest shape of the thing: the form and the
 * code that submits it share about two dozen values, and spelling them out here
 * at least makes that visible, where before it was implied by two blocks of code
 * nine hundred lines apart.
 *
 * The literal English strings ("Email", "Sign in", "Passwords do not match") are
 * carried over verbatim, same as the other carves. They want their own commit.
 */

export type AuthMode = 'login' | 'register';

type AuthGateProps = {
	/** Set when the visitor arrived through an invite or share link. */
	externalRouteKind: 'invite' | 'share' | null;
	/** True while the initial session check is still running. */
	loading: boolean;
	/** An admin's registration invite from the URL, which locks the email field. */
	registrationInviteToken: string | null;
	registrationInviteEmail: string;

	mode: AuthMode;
	/** Switches between sign-in and sign-up, clearing the confirm box and any error. */
	onSwitchMode: (next: AuthMode) => void;
	email: string;
	onEmailChange: (value: string) => void;
	name: string;
	onNameChange: (value: string) => void;
	password: string;
	onPasswordChange: (value: string) => void;
	passwordConfirm: string;
	onPasswordConfirmChange: (value: string) => void;
	passwordStrengthScore: number;
	passwordStrengthLabel: string;
	registerAvatar: RegisterAvatar;

	busy: boolean;
	/** "Still working..." after a sign-in has taken unusually long. */
	slowHint: boolean;
	error: string | null;
	onSubmit: () => void;

	forgotPasswordOpen: boolean;
	onForgotPasswordOpenChange: (open: boolean) => void;
	passwordResetToken: string | null;
	onClosePasswordReset: () => void;
	onPasswordUpdated: () => void;
};

export function AuthGate(props: AuthGateProps) {
	const { t, locale, locales, setLocale } = useI18n();
	const disabled = props.busy || props.loading;
	const inviteEmailLocked = Boolean(props.registrationInviteToken && props.registrationInviteEmail);

	const subtitle = props.externalRouteKind === 'invite'
		? t('invite.authPrompt')
		: props.externalRouteKind === 'share'
			? 'Sign in to open this shared item.'
			: props.loading
				? 'Checking session…'
				: null;

	return (
		<div className="auth-shell">
			<div className="auth-card">
				<div className="auth-title">
					Freeman Notes <span className="beta-pill">{t('auth.betaPill')}</span>
				</div>
				{subtitle ? <div className="auth-subtitle">{subtitle}</div> : null}
				{/* Said once, before anyone has anything to lose. Goes when the app stops being beta. */}
				<div className="auth-beta-notice">
					{t('auth.betaNotice')}{' '}
					<a href={BUG_REPORT_URL} target="_blank" rel="noopener noreferrer">{t('auth.reportBug')}</a>
				</div>
				{props.externalRouteKind === 'invite' ? <div className="auth-hint">{t('invite.emailMatchNotice')}</div> : null}
				{props.externalRouteKind === 'share' ? <div className="auth-hint">Share links require an authenticated account before access is applied.</div> : null}
				{props.registrationInviteToken ? <div className="auth-hint">{t('adminInvite.authHint')}</div> : null}
				<form
					className="auth-form"
					onSubmit={(e) => {
						e.preventDefault();
						props.onSubmit();
					}}
				>
					<label className="auth-label">
						Email
						<input
							type="email"
							autoComplete="email"
							value={props.email}
							onChange={(e) => props.onEmailChange(e.target.value)}
							disabled={disabled}
							readOnly={inviteEmailLocked}
							required
						/>
					</label>
					{inviteEmailLocked ? <div className="auth-hint">{t('adminInvite.emailLockedNotice')}</div> : null}
					{props.mode === 'register' ? (
						<label className="auth-label">
							Name
							<input
								type="text"
								autoComplete="name"
								value={props.name}
								onChange={(e) => props.onNameChange(e.target.value)}
								disabled={disabled}
								required
							/>
						</label>
					) : null}
					{props.mode === 'register' ? (
						<label className="auth-label">
							{t('auth.language')}
							<select
								value={locale}
								onChange={(e) => setLocale(e.target.value as typeof locale)}
								disabled={disabled}
							>
								{locales.map((opt) => (
									<option key={opt.code} value={opt.code}>{opt.label}</option>
								))}
							</select>
							<span className="auth-field-hint">{t('auth.languageHint')}</span>
						</label>
					) : null}
					{props.mode === 'register' ? (
						<RegisterAvatarPicker avatar={props.registerAvatar} disabled={disabled} />
					) : null}
					<label className="auth-label">
						Password
						<input
							type="password"
							autoComplete={props.mode === 'register' ? 'new-password' : 'current-password'}
							value={props.password}
							onChange={(e) => props.onPasswordChange(e.target.value)}
							disabled={disabled}
							required
						/>
					</label>
					{props.mode === 'login' ? (
						<button
							type="button"
							className="auth-link"
							// Opening the dialog is all this does. It mounts fresh every time,
							// which seeds the email and clears any old message for free.
							onClick={() => props.onForgotPasswordOpenChange(true)}
							disabled={disabled}
						>
							Forgot password?
						</button>
					) : null}
					{props.mode === 'register' ? (
						<>
							<div className="auth-password-strength" aria-live="polite">
								<div className="auth-password-strength-bar" aria-hidden="true">
									<span
										className={`auth-password-strength-fill auth-password-strength-${props.passwordStrengthLabel.toLowerCase()}`}
										style={{ width: `${Math.max(8, props.passwordStrengthScore * 25)}%` }}
									/>
								</div>
								<div className="auth-password-strength-copy">Password strength: {props.passwordStrengthLabel}</div>
							</div>
							<label className="auth-label">
								Confirm password
								<input
									type="password"
									autoComplete="new-password"
									value={props.passwordConfirm}
									onChange={(e) => props.onPasswordConfirmChange(e.target.value)}
									disabled={disabled}
									required
								/>
							</label>
							{props.passwordConfirm && props.password !== props.passwordConfirm ? <div className="auth-error">Passwords do not match</div> : null}
						</>
					) : null}
					{props.error ? <div className="auth-error">{props.error}</div> : null}
					<button type="submit" disabled={disabled}>
						{props.busy ? t('auth.pleaseWait') : props.mode === 'register' ? 'Create account' : 'Sign in'}
					</button>
					{props.busy && props.slowHint ? (
						<div className="auth-slow-hint" role="status" aria-live="polite">
							{t('auth.signInStillWorking')}
						</div>
					) : null}
					{props.mode === 'login' ? (
						<button
							type="button"
							className="auth-secondary-button auth-form-secondary-button"
							onClick={() => props.onSwitchMode('register')}
							disabled={disabled}
						>
							Register
						</button>
					) : (
						<button
							type="button"
							className="auth-secondary-button auth-form-secondary-button"
							onClick={() => props.onSwitchMode('login')}
							disabled={disabled}
						>
							Back to sign in
						</button>
					)}
				</form>
				{props.forgotPasswordOpen ? (
					<ForgotPasswordModal
						initialEmail={props.email}
						onClose={() => props.onForgotPasswordOpenChange(false)}
					/>
				) : null}
				{props.passwordResetToken ? (
					<ResetPasswordModal
						token={props.passwordResetToken}
						onClose={props.onClosePasswordReset}
						onPasswordUpdated={props.onPasswordUpdated}
					/>
				) : null}
			</div>
		</div>
	);
}
