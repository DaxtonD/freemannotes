import React from 'react';
import { useI18n } from '../../core/i18n';

/**
 * What a signed-in person sees after opening a workspace invite link
 * (`/invite/<token>`): "accepting...", or why it didn't work.
 *
 * The fifth carve, and markup only. The effect that actually accepts the invite
 * stays in App, because a successful accept switches the whole app into the new
 * workspace (activation, session confirm, sidebar reload), and none of that is
 * this screen's business. So App owns the state and hands it in. On success the
 * effect leaves the route itself, which is why there is no success state here.
 *
 * It borrows the sign-in screen's card styling (`auth-shell`/`auth-card`), which
 * is why it looks like the login page. It isn't one.
 */

export type InviteRouteState = {
	status: 'idle' | 'accepting' | 'error';
	message: string | null;
};

type InviteRouteScreenProps = {
	state: InviteRouteState;
	/** Clears the error and sends the same token again. Only offered after an error. */
	onRetry: () => void;
	/** Leaves the invite route for the normal app, without accepting. */
	onBack: () => void;
};

export function InviteRouteScreen(props: InviteRouteScreenProps) {
	const { t } = useI18n();
	const { state } = props;

	return (
		<div className="auth-shell">
			<div className="auth-card">
				<div className="auth-title">{t('invite.joinTitle')}</div>
				<div className="auth-subtitle">
					{state.status === 'accepting' ? t('invite.accepting') : t('invite.joinDescription')}
				</div>
				{state.message ? <div className="auth-error">{state.message}</div> : null}
				<div className="auth-mode-row">
					{state.status === 'error' ? (
						<button type="button" onClick={props.onRetry}>
							{t('share.refresh')}
						</button>
					) : null}
					<button type="button" onClick={props.onBack}>
						{t('share.backToApp')}
					</button>
				</div>
			</div>
		</div>
	);
}
