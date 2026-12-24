import React from 'react';
import { useI18n } from '../../core/i18n';

/**
 * What a signed-in person sees after opening a share link (`/share/<token>`):
 * checking the link, asking where a shared note should go, the result, or why it
 * didn't work.
 *
 * Markup only, like its sibling `InviteRouteScreen`. The effect that reads the
 * link and the accept/open handlers stay in App: accepting reloads the sidebar
 * and the share state, and "Open" can switch workspaces, all of which is App's.
 *
 * The two "where should it go" buttons are the part to be careful with. Swap them
 * and both still work, the note just quietly lands in the other workspace, so
 * `e2e/external-route.spec.ts` checks what each one sends.
 *
 * The literal English ("Shared item", "Verifying share link…", "Note sharing",
 * "Open note") is carried over verbatim from App. It wants its own i18n commit,
 * like the Auth screens' strings.
 */

export type ShareRouteState = {
	// 'choose' is where a note share waits for you to say where it should go. Accepting used to
	// happen the instant the link opened, which is why a link accept never asked and an
	// invitation accept always did.
	status: 'idle' | 'loading' | 'choose' | 'accepting' | 'ready' | 'error';
	message: string | null;
	/** Our own copy instead of `message`, translated here (core/shareLinkFailure.ts). */
	messageKey?: string | null;
	/** False when the link is gone for good, so there's no point offering to try it again. */
	canRetry?: boolean;
	label: string | null;
	entityType: 'note' | 'workspace' | null;
	openWorkspaceId: string | null;
	openNoteId: string | null;
};

export type ShareAcceptTarget = 'personal' | 'shared';

type ShareRouteScreenProps = {
	state: ShareRouteState;
	/** Clears the error and reads the link again. Only offered after an error. */
	onRetry: () => void;
	/** Accepts a note share into Personal or Shared With Me. Only offered while choosing. */
	onAccept: (target: ShareAcceptTarget) => void;
	/** Goes to what was just accepted. Only offered once it is ready. */
	onOpen: () => void;
	/** Leaves the share route for the normal app. */
	onBack: () => void;
};

export function ShareRouteScreen(props: ShareRouteScreenProps) {
	const { t } = useI18n();
	const { state } = props;
	const message = state.messageKey ? t(state.messageKey) : state.message;

	return (
		<div className="auth-shell">
			<div className="auth-card">
				<div className="auth-title">{state.label || 'Shared item'}</div>
				<div className="auth-subtitle">
					{state.status === 'loading'
						? 'Verifying share link…'
						: state.status === 'choose'
							? t('share.whereShouldItGo')
						: state.status === 'accepting'
							? t('share.accepting')
						: state.entityType === 'workspace'
							? 'Workspace sharing'
							: 'Note sharing'}
				</div>
				{message ? <div className={state.status === 'error' ? 'auth-error' : 'auth-hint'}>{message}</div> : null}
				<div className="auth-mode-row">
					{state.status === 'error' && state.canRetry !== false ? (
						<button type="button" onClick={props.onRetry}>
							{t('share.refresh')}
						</button>
					) : null}
					{state.status === 'choose' ? (
						<>
							<button type="button" onClick={() => props.onAccept('personal')}>
								{t('share.placeInPersonal')}
							</button>
							<button type="button" onClick={() => props.onAccept('shared')}>
								{t('share.placeInSharedWithMe')}
							</button>
						</>
					) : null}
					{state.status === 'ready' ? (
						<button type="button" onClick={props.onOpen}>
							Open {state.entityType === 'workspace' ? 'workspace' : 'note'}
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
