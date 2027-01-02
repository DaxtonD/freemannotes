import React from 'react';
import QRCode from 'qrcode';
import styles from './SendInviteModal.module.css';
import {
	copyTextToClipboard,
	ensureWorkspaceInviteLink,
	ensureWorkspaceShareLink,
	getShareLinkReadyEventName,
	normalizeWorkspaceInviteRole,
	normalizeWorkspaceShareRole,
	pruneWorkspaceShareLinks,
	readAllCachedWorkspaceShareLinks,
	readCachedWorkspaceInviteLink,
	readCachedWorkspaceShareLink,
	sendWorkspaceInviteEmail,
	type CachedWorkspaceShareLink,
	type ShareExpiryDays,
	type WorkspaceInviteLink,
	type WorkspaceInviteRole,
	type WorkspaceShareLink,
	type WorkspaceShareRole,
} from '../../core/shareLinks';
import {
	cancelWorkspaceInviteItem,
	getWorkspaceInviteStateEventName,
	hasWorkspaceInviteDuplicate,
	listWorkspaceInviteState,
	queueWorkspaceInviteEmail,
	removeWorkspaceMemberAccess,
	recordWorkspaceInviteSuccess,
	updateWorkspaceMemberAccess,
	type WorkspaceInviteState,
	type WorkspaceMemberRemoval,
	type WorkspaceMemberRoleChange,
} from '../../core/syncOutbox';
import { isEncryptedSharingTarget, sharingRefusalMessageKey } from '../../core/sharingRefusal';
import { describeKnownPersonHow, listPriorCollaborators, type PriorCollaboratorUser } from '../../core/priorCollaboratorsApi';
import { useBodyScrollLock } from '../../core/useBodyScrollLock';
import { getWorkspaceMetadataChangedEventName } from '../../core/workspaceMetadataStore';
import { canManageWorkspace, getWorkspaceRoleLabelKey } from '../../core/workspaceRoles';
import { PriorCollaboratorSuggestions, unknownNameLabel } from '../Share/PriorCollaboratorSuggestions';
import type { AwaitingPerson } from '../../core/e2ee/personCheckApi';
import { useWakeOnPeopleNews } from '../Encryption/peopleNews';
import { MemberCheckInStatus } from './MemberCheckInStatus';
import { EncryptionNameLine } from '../Workspaces/WorkspaceEncryptionIcon';

type Props = {
	isOpen: boolean;
	onClose: () => void;
	t: (key: string) => string;
	authUserId: string | null;
	authProfileImage?: string | null;
	workspaceId: string | null;
	workspaceName?: string | null;
	/** People you may check in, from usePersonChecks: a waiting member here gets Check in. */
	peopleWaiting?: readonly AwaitingPerson[];
	/** `${workspaceId}|${userId}` of the check screen loading, as the bell has it. */
	openingPersonFor?: string | null;
	/** A translation key: the check screen couldn't open. */
	peopleProblem?: string | null;
	onCheckPerson?: (person: AwaitingPerson) => void;
};

function formatExpiry(value: string | null): string {
	if (!value) return '';
	const ms = Date.parse(value);
	if (!Number.isFinite(ms)) return value;
	return new Date(ms).toLocaleString();
}

function isTransportLikeError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error ?? '');
	return /failed to fetch|networkerror|load failed/i.test(message);
}

function renderRole(role: string, t: Props['t']): string {
	return t(getWorkspaceRoleLabelKey(role));
}

/** What just happened, and who needs a new link because of it. Nobody should have to guess that. */
function describeRemoval(removal: WorkspaceMemberRemoval, name: string, t: Props['t']): string {
	// Functions, so a `$&` in somebody's name isn't read as an instruction.
	const fill = (key: string): string => t(key).replace('{name}', () => name).replace('{count}', String(removal.linksTurnedOff));
	if (removal.queued) return fill('invite.memberRemovalQueued');
	if (removal.linksTurnedOff === 0) return fill('invite.memberRemoved');
	const message = fill(removal.linksTurnedOff === 1 ? 'invite.memberRemovedLinkOff' : 'invite.memberRemovedLinksOff');
	if (removal.otherLinkMakers.length === 0) return message;
	return `${message} ${t('invite.memberRemovedOtherMakers').replace('{names}', () => removal.otherLinkMakers.join(', '))}`;
}

/** Only worth saying when somebody stops being able to share, because then their links stop too. */
function describeRoleChange(change: WorkspaceMemberRoleChange, name: string, losesSharing: boolean, t: Props['t']): string | null {
	const fill = (key: string): string => t(key).replace('{name}', () => name).replace('{count}', String(change.linksStopped));
	if (!losesSharing) return null;
	if (change.queued) return fill('invite.roleChangeQueued');
	if (change.linksStopped === 0) return null;
	return fill(change.linksStopped === 1 ? 'invite.roleChangedLinkStopped' : 'invite.roleChangedLinksStopped');
}

export function SendInviteModal(props: Props): React.JSX.Element | null {
	const [busy, setBusy] = React.useState(false);
	const [actionBusyKey, setActionBusyKey] = React.useState<string | null>(null);
	const [openPanel, setOpenPanel] = React.useState<'email' | 'qr-link' | 'members' | 'pending'>('email');
	const [shareQrModalOpen, setShareQrModalOpen] = React.useState(false);
	const [error, setError] = React.useState<string | null>(null);
	const [success, setSuccess] = React.useState<string | null>(null);
	const [identifier, setIdentifier] = React.useState('');
	const [inviteRole, setInviteRole] = React.useState<WorkspaceInviteRole>('VIEWER');
	const [linkRole, setLinkRole] = React.useState<WorkspaceShareRole | ''>('');
	const [expiryDays, setExpiryDays] = React.useState<ShareExpiryDays>(7);
	const [inviteLink, setInviteLink] = React.useState<WorkspaceInviteLink | null>(null);
	const [shareLink, setShareLink] = React.useState<WorkspaceShareLink | null>(null);
	const [inviteQrDataUrl, setInviteQrDataUrl] = React.useState<string | null>(null);
	const [shareQrDataUrl, setShareQrDataUrl] = React.useState<string | null>(null);
	// All non-expired workspace share links across every role/expiry combo.
	// Populated from localStorage on open so previously generated tokens are
	// visible without a server round-trip.
	const [cachedShareLinks, setCachedShareLinks] = React.useState<CachedWorkspaceShareLink[]>([]);
	const [inviteState, setInviteState] = React.useState<WorkspaceInviteState>({ members: [], invites: [] });
	const [priorCollaborators, setPriorCollaborators] = React.useState<PriorCollaboratorUser[]>([]);
	const [loadingPriorCollaborators, setLoadingPriorCollaborators] = React.useState(false);
	const [identifierFocused, setIdentifierFocused] = React.useState(false);
	const [dismissSuggestions, setDismissSuggestions] = React.useState(false);

	useBodyScrollLock(props.isOpen);

	React.useEffect(() => {
		if (props.isOpen) return;
		setBusy(false);
		setActionBusyKey(null);
		setOpenPanel('email');
		setShareQrModalOpen(false);
		setError(null);
		setSuccess(null);
		setIdentifier('');
		setInviteRole('VIEWER');
		setLinkRole('');
		setExpiryDays(7);
		setInviteLink(null);
		setShareLink(null);
		setInviteQrDataUrl(null);
		setShareQrDataUrl(null);
		setInviteState({ members: [], invites: [] });
		setCachedShareLinks([]);
		setIdentifierFocused(false);
		setDismissSuggestions(false);
	}, [props.isOpen]);

	React.useEffect(() => {
		if (!props.isOpen || !props.authUserId) return;
		let cancelled = false;
		setLoadingPriorCollaborators(true);
		listPriorCollaborators()
			.then((users) => {
				if (!cancelled) setPriorCollaborators(users);
			})
			.catch(() => {
				if (!cancelled) setPriorCollaborators([]);
			})
			.finally(() => {
				if (!cancelled) setLoadingPriorCollaborators(false);
			});
		return () => {
			cancelled = true;
		};
	}, [props.authUserId, props.isOpen]);

	// Reload cached workspace share links whenever the modal opens so previously
	// generated tokens are visible without generating a new one.
	React.useEffect(() => {
		if (!props.isOpen || !props.workspaceId) {
			setCachedShareLinks([]);
			return;
		}
		const workspaceId = props.workspaceId;
		setCachedShareLinks(readAllCachedWorkspaceShareLinks(workspaceId));
		// Then ask which of them still work: another admin removing somebody turns them off. The list
		// sits in a section that starts closed, so nothing moves under anybody's finger.
		let cancelled = false;
		void pruneWorkspaceShareLinks(workspaceId).then(() => {
			if (!cancelled) setCachedShareLinks(readAllCachedWorkspaceShareLinks(workspaceId));
		});
		return () => {
			cancelled = true;
		};
	}, [props.isOpen, props.workspaceId]);

	React.useEffect(() => {
		if (!inviteLink?.inviteUrl) {
			setInviteQrDataUrl(null);
			return;
		}
		let cancelled = false;
		QRCode.toDataURL(inviteLink.inviteUrl, { margin: 1, width: 280, errorCorrectionLevel: 'M' })
			.then((next) => {
				if (!cancelled) setInviteQrDataUrl(next);
			})
			.catch(() => {
				if (!cancelled) setInviteQrDataUrl(null);
			});
		return () => {
			cancelled = true;
		};
	}, [inviteLink]);

	React.useEffect(() => {
		if (!shareLink?.shareUrl) {
			setShareQrDataUrl(null);
			return;
		}
		let cancelled = false;
		QRCode.toDataURL(shareLink.shareUrl, { margin: 1, width: 280, errorCorrectionLevel: 'M' })
			.then((next) => {
				if (!cancelled) setShareQrDataUrl(next);
			})
			.catch(() => {
				if (!cancelled) setShareQrDataUrl(null);
			});
		return () => {
			cancelled = true;
		};
	}, [shareLink]);

	const loadInviteState = React.useCallback(async (preferCache: boolean) => {
		if (!props.workspaceId) {
			setInviteState({ members: [], invites: [] });
			return;
		}
		try {
			setInviteState(await listWorkspaceInviteState(props.workspaceId, { preferCache }));
		} catch {
			if (preferCache) setInviteState({ members: [], invites: [] });
		}
	}, [props.workspaceId]);

	React.useEffect(() => {
		if (!props.isOpen) return;
		void loadInviteState(typeof navigator !== 'undefined' && navigator.onLine === false);
	}, [loadInviteState, props.isOpen]);

	React.useEffect(() => {
		if (!props.isOpen || typeof window === 'undefined') return;
		const inviteEventName = getWorkspaceInviteStateEventName();
		const metadataEventName = getWorkspaceMetadataChangedEventName();
		const shareEventName = getShareLinkReadyEventName();
		const onInviteChanged = (event: Event) => {
			const detail = (event as CustomEvent<{ workspaceId?: string; source?: 'cache' | 'remote' }>).detail;
			const workspaceId = detail?.workspaceId;
			if (!workspaceId || workspaceId !== props.workspaceId) return;
			if (detail?.source === 'remote') {
				void loadInviteState(false);
				return;
			}
			// Cache refreshes re-emit this same event after the local snapshot is written,
			// so those must stay cache-only to avoid a fetch loop.
			void loadInviteState(true);
		};
		const onMetadataChanged = (event: Event) => {
			const detail = (event as CustomEvent<{ reason?: string }>).detail;
			if (detail?.reason !== 'user-profile-updated') return;
			void loadInviteState(false);
		};
		const onShareReady = (event: Event) => {
			const detail = (event as CustomEvent<{ entityType: string; entityId: string; permission: string; expiresInDays: ShareExpiryDays }>).detail;
			if (!detail || detail.entityType !== 'workspace' || detail.entityId !== props.workspaceId) return;
			const cached = readCachedWorkspaceShareLink({
				workspaceId: detail.entityId,
				permission: detail.permission as WorkspaceShareRole,
				expiresInDays: detail.expiresInDays,
			});
			if (cached) {
				setShareLink(cached);
				if (cached.shareUrl) setShareQrModalOpen(true);
			}
		};
		const onOnline = () => {
			void loadInviteState(false);
		};
		window.addEventListener(inviteEventName, onInviteChanged as EventListener);
		window.addEventListener(metadataEventName, onMetadataChanged as EventListener);
		window.addEventListener(shareEventName, onShareReady as EventListener);
		window.addEventListener('online', onOnline);
		return () => {
			window.removeEventListener(inviteEventName, onInviteChanged as EventListener);
			window.removeEventListener(metadataEventName, onMetadataChanged as EventListener);
			window.removeEventListener(shareEventName, onShareReady as EventListener);
			window.removeEventListener('online', onOnline);
		};
	}, [loadInviteState, props.isOpen, props.workspaceId]);

	// An encrypted workspace takes invitations by email or username: whoever accepts waits to be
	// checked in (plan decision 66), and the invite panel says so. Share links stay off: everything
	// in that panel stays where it always is, greyed, with the reason above the buttons. The server
	// refuses both the same way.
	const isEncrypted = isEncryptedSharingTarget('workspace', props.workspaceId);
	const sharingNotYet = isEncrypted;
	const canSendInvite = Boolean(props.workspaceId) && identifier.trim().length > 0;
	const canGenerateShareLink = Boolean(props.workspaceId && linkRole) && !sharingNotYet;
	const waitingHere = React.useMemo(
		() => new Map((props.peopleWaiting ?? []).filter((person) => person.workspaceId === props.workspaceId).map((person) => [person.userId, person])),
		[props.peopleWaiting, props.workspaceId],
	);
	// Someone let in or still waiting, here or on another device: the list says so without a reopen.
	useWakeOnPeopleNews(Boolean(props.isOpen && props.workspaceId && isEncrypted), () => void loadInviteState(false));
	const peopleProblem = isEncrypted && props.peopleProblem ? props.t(props.peopleProblem) : null;
	const statusMessage = error ?? peopleProblem ?? success;
	const statusClassName = error || peopleProblem ? styles.error : styles.success;

	const filteredPriorCollaborators = React.useMemo(() => {
		const query = identifier.trim().toLowerCase();
		const memberEmails = new Set(inviteState.members.map((member) => String(member.email || '').trim().toLowerCase()).filter(Boolean));
		const inviteEmails = new Set(inviteState.invites.map((invite) => String(invite.email || '').trim().toLowerCase()).filter(Boolean));
		return priorCollaborators.filter((user) => {
			const email = String(user.email || '').trim().toLowerCase();
			const name = String(user.name || '').trim().toLowerCase();
			if (!email) return false;
			if (memberEmails.has(email) || inviteEmails.has(email)) return false;
			if (!query) return true;
			return email.includes(query) || name.includes(query);
		});
	}, [identifier, inviteState.invites, inviteState.members, priorCollaborators]);

	// Match CollaboratorModal: show the full prior-collaborator list on focus, then filter by typed text.
	const showPriorCollaboratorSuggestions = identifierFocused && !dismissSuggestions && !busy && !actionBusyKey;

	const handleSelectPriorCollaborator = React.useCallback((user: PriorCollaboratorUser) => {
		if (!user.email) return;
		setIdentifier(user.email);
		setDismissSuggestions(true);
		setError(null);
	}, []);

	const generateInviteLink = React.useCallback(async (forceRefresh: boolean) => {
		if (busy) return;
		if (!props.workspaceId) {
			setError(props.t('invite.noWorkspace'));
			return;
		}
		setBusy(true);
		setError(null);
		setSuccess(null);
		try {
			const next = await ensureWorkspaceInviteLink({ workspaceId: props.workspaceId, identifier, role: inviteRole, forceRefresh });
			setInviteLink(next);
			const cached = readCachedWorkspaceInviteLink({ workspaceId: props.workspaceId, identifier, role: inviteRole });
			if (!forceRefresh && cached && cached.inviteUrl === next.inviteUrl && typeof navigator !== 'undefined' && navigator.onLine === false) {
				setSuccess(props.t('invite.offlineCached'));
			} else {
				setSuccess(props.t('invite.linkReady'));
			}
		} catch (err) {
			const refusal = sharingRefusalMessageKey(err);
			setError(refusal ? props.t(refusal) : err instanceof Error ? err.message : props.t('invite.linkFailed'));
		} finally {
			setBusy(false);
		}
	}, [busy, identifier, inviteRole, props]);

	const generateWorkspaceShare = React.useCallback(async () => {
		if (busy) return;
		if (!props.workspaceId) {
			setError(props.t('invite.noWorkspace'));
			return;
		}
		if (!linkRole) {
			setError(props.t('share.roleRequired'));
			return;
		}
		setBusy(true);
		setError(null);
		setSuccess(null);
		try {
			const next = await ensureWorkspaceShareLink({
				userId: props.authUserId,
				workspaceId: props.workspaceId,
				permission: linkRole,
				expiresInDays: expiryDays,
			});
			setShareLink(next);
			if (next.shareUrl) setShareQrModalOpen(true);
			setSuccess(next.unchecked ? props.t('share.linkUnchecked') : next.pending ? props.t('share.linkQueued') : props.t('share.linkReady'));
			// Refresh the active-links list so the newly generated token appears immediately.
			if (props.workspaceId) setCachedShareLinks(readAllCachedWorkspaceShareLinks(props.workspaceId));
		} catch (err) {
			const refusal = sharingRefusalMessageKey(err);
			setError(refusal ? props.t(refusal) : err instanceof Error ? err.message : props.t('share.createFailed'));
		} finally {
			setBusy(false);
		}
	}, [busy, expiryDays, linkRole, props]);

	const send = React.useCallback(async () => {
		if (busy) return;
		if (!props.workspaceId) {
			setError(props.t('invite.noWorkspace'));
			return;
		}
		setBusy(true);
		setError(null);
		setSuccess(null);
		try {
			const duplicate = await hasWorkspaceInviteDuplicate(props.workspaceId, identifier);
			if (duplicate === 'member') throw new Error(props.t('invite.duplicateMember'));
			if (duplicate === 'invite') throw new Error(props.t('invite.duplicateInvite'));
			if (typeof navigator !== 'undefined' && navigator.onLine === false) {
				// Offline sends queue the typed identifier so the pending invite appears
				// immediately and can replay once the connection returns.
				if (!props.authUserId) throw new Error(props.t('invite.sendFailed'));
				const queued = await queueWorkspaceInviteEmail({ userId: props.authUserId, workspaceId: props.workspaceId, identifier, role: inviteRole });
				setInviteLink(queued.inviteLink);
				setIdentifier('');
				setSuccess(props.t('invite.pendingQueued'));
				await loadInviteState(true);
				return;
			}
			const next = await sendWorkspaceInviteEmail({ workspaceId: props.workspaceId, identifier, role: inviteRole });
			setInviteLink(next);
			if (next.inviteId) {
				await recordWorkspaceInviteSuccess({
					workspaceId: props.workspaceId,
					identifier,
					email: next.email,
					inviteeName: next.inviteeName ?? null,
					inviteeProfileImage: next.inviteeProfileImage ?? null,
					role: inviteRole,
					inviteId: next.inviteId,
					inviteUrl: next.inviteUrl,
					expiresAt: next.expiresAt,
				});
			}
			setIdentifier('');
			await loadInviteState(false);
			setSuccess(next.sentEmail ? props.t('invite.sent') : props.t('invite.sentInApp'));
		} catch (err) {
			if (props.authUserId && props.workspaceId && isTransportLikeError(err)) {
				try {
					// Treat transport failures after the duplicate check like offline mode so
					// the admin keeps the action instead of re-entering the invite later.
					const queued = await queueWorkspaceInviteEmail({ userId: props.authUserId, workspaceId: props.workspaceId, identifier, role: inviteRole });
					setInviteLink(queued.inviteLink);
					setIdentifier('');
					setSuccess(props.t('invite.pendingQueued'));
					setError(null);
					await loadInviteState(true);
					return;
				} catch (queueErr) {
					setError(queueErr instanceof Error ? queueErr.message : props.t('invite.sendFailed'));
					return;
				}
			}
			const refusal = sharingRefusalMessageKey(err);
			setError(refusal ? props.t(refusal) : err instanceof Error ? err.message : props.t('invite.sendFailed'));
		} finally {
			setBusy(false);
		}
	}, [busy, identifier, inviteRole, loadInviteState, props]);

	const copyLink = React.useCallback(async (value: string | null, successKey: string, failureKey: string) => {
		if (!value) return;
		try {
			await copyTextToClipboard(value);
			setSuccess(props.t(successKey));
			setError(null);
		} catch (err) {
			setError(err instanceof Error ? err.message : props.t(failureKey));
		}
	}, [props]);

	const inviteStatusLabel = React.useCallback((status: WorkspaceInviteState['invites'][number]['status']) => {
		return status === 'failed' ? props.t('invite.stateFailed') : props.t('invite.statePending');
	}, [props]);

	const inviteStatusDetail = React.useCallback((invite: WorkspaceInviteState['invites'][number]) => {
		if (invite.detail === 'waiting') return props.t('invite.statePendingOffline');
		if (invite.detail === 'syncing') return props.t('invite.statePendingSyncing');
		if (invite.status === 'failed') return invite.error || props.t('invite.stateFailed');
		return invite.expiresAt ? `${props.t('invite.expiresAt')}: ${formatExpiry(invite.expiresAt)}` : null;
	}, [props]);

	const handleMemberRoleChange = React.useCallback(async (userId: string | null, nextRole: WorkspaceInviteRole) => {
		if (!props.workspaceId || !userId) return;
		const key = `member-role:${userId}`;
		setActionBusyKey(key);
		setError(null);
		setSuccess(null);
		try {
			const current = inviteState.members.find((member) => member.userId === userId);
			const change = await updateWorkspaceMemberAccess({ workspaceId: props.workspaceId, userId, role: nextRole, actorUserId: props.authUserId, expectedRole: current?.role });
			setSuccess(describeRoleChange(change, current?.name || current?.email || '', canManageWorkspace(current?.role) && !canManageWorkspace(nextRole), props.t));
			await loadInviteState(false);
		} catch (err) {
			setError(err instanceof Error ? err.message : props.t('invite.updateRoleFailed'));
		} finally {
			setActionBusyKey(null);
		}
	}, [loadInviteState, props]);

	const handleRemoveMember = React.useCallback(async (userId: string | null, name: string) => {
		if (!props.workspaceId || !userId) return;
		// In an encrypted workspace, also what removal can and can't do: it stops what's new, and
		// the workspace leaves their devices, but nothing takes back what they already have.
		const question = props.t('invite.removeMemberConfirm').replace('{name}', () => name);
		const encryptedPart = isEncryptedSharingTarget('workspace', props.workspaceId)
			? `\n\n${props.t('checkIn.removeEncrypted').replace(/\{name\}/g, () => name).replace(/\{workspace\}/g, () => props.workspaceName || props.t('checkIn.thisWorkspace'))}`
			: '';
		if (typeof window !== 'undefined' && !window.confirm(question + encryptedPart)) {
			return;
		}
		const key = `member-remove:${userId}`;
		setActionBusyKey(key);
		setError(null);
		setSuccess(null);
		try {
			const current = inviteState.members.find((member) => member.userId === userId);
			const removal = await removeWorkspaceMemberAccess({ workspaceId: props.workspaceId, userId, actorUserId: props.authUserId, expectedRole: current?.role });
			if (!removal.queued) setShareLink(null);
			setCachedShareLinks(readAllCachedWorkspaceShareLinks(props.workspaceId));
			setSuccess(describeRemoval(removal, name, props.t));
			await loadInviteState(removal.queued);
		} catch (err) {
			setError(err instanceof Error ? err.message : props.t('invite.removeMemberFailed'));
		} finally {
			setActionBusyKey(null);
		}
	}, [loadInviteState, props]);

	const handleCancelInvite = React.useCallback(async (invite: WorkspaceInviteState['invites'][number]) => {
		if (!props.workspaceId) return;
		const key = `invite-cancel:${invite.id}`;
		setActionBusyKey(key);
		setError(null);
		try {
			await cancelWorkspaceInviteItem({
				workspaceId: props.workspaceId,
				inviteId: invite.id,
				email: invite.email,
				isLocalOnly: invite.isLocalOnly,
				actorUserId: props.authUserId,
				expectedRole: invite.role,
			});
			await loadInviteState(invite.isLocalOnly);
		} catch (err) {
			setError(err instanceof Error ? err.message : props.t('invite.cancelInviteFailed'));
		} finally {
			setActionBusyKey(null);
		}
	}, [loadInviteState, props]);

	if (!props.isOpen) return null;

	return (
		<>
		<div className={styles.overlay} role="presentation" onClick={props.onClose}>
			<section className={styles.modal} role="dialog" aria-modal="true" aria-label={props.t('invite.title')} onClick={(e) => e.stopPropagation()}>
				<header className={styles.header}>
					<div className={styles.titleBlock}>
						<h2 className={styles.title}>{props.t('invite.title')}</h2>
						{/* The name, large, with the icon and the word under it (board 17). */}
						<EncryptionNameLine
							name={props.workspaceName || props.t('workspace.unnamed')}
							encrypted={isEncrypted}
							detail={props.t(isEncrypted ? 'workspace.encrypted' : 'workspace.notEncrypted')}
						/>
					</div>
					<button type="button" className={styles.iconButton} onClick={props.onClose} aria-label={props.t('common.close')}>
						✕
					</button>
				</header>

				<div className={styles.info}>{props.t('invite.identifierNotice')}</div>
				{statusMessage ? <div className={statusClassName}>{statusMessage}</div> : null}

				<div className={styles.modalBody}>
					<div className={`${styles.sectionDisclosure} ${openPanel === 'email' ? styles.sectionDisclosureExpanded : ''}`}>
						<button
							type="button"
							className={`${styles.sectionSummaryButton} ${openPanel === 'email' ? styles.sectionSummaryButtonExpanded : ''}`}
							onClick={() => setOpenPanel('email')}
							aria-expanded={openPanel === 'email'}
						>
							<span className={styles.sectionSummaryLabel}>{props.t('invite.emailSectionTitle')}</span>
							<span className={styles.disclosureArrow} aria-hidden="true" />
						</button>
						<div className={`${styles.sectionPanel} ${openPanel === 'email' ? styles.sectionPanelExpanded : ''}`} aria-hidden={openPanel !== 'email'}>
							<div className={styles.sectionPanelInner}>
								<div className={`${styles.sectionCard} ${styles.inviteSectionCard}`}>
									<label className={styles.field}>
										<span>{props.t('invite.identifier')}</span>
										<div className={styles.inputWithSuggestions}>
											<input className={styles.input} type="text" value={identifier} onChange={(e) => { setIdentifier(e.target.value); setDismissSuggestions(false); }} onFocus={() => { setIdentifierFocused(true); setDismissSuggestions(false); }} onBlur={() => setIdentifierFocused(false)} placeholder={props.t('share.identifierPlaceholder')} disabled={busy || Boolean(actionBusyKey)} />
											{showPriorCollaboratorSuggestions ? (
												<PriorCollaboratorSuggestions
													items={filteredPriorCollaborators}
													loading={loadingPriorCollaborators}
													emptyLabel={unknownNameLabel(identifier, props.t) ?? props.t('share.collaboratorSuggestionsEmpty')}
													loadingLabel={props.t('share.collaboratorSuggestionsLoading')}
													onSelect={handleSelectPriorCollaborator}
													describeHow={(user) => describeKnownPersonHow(user.how, props.t)}
												/>
											) : null}
										</div>
									</label>
									<label className={styles.field}>
										<span>{props.t('invite.role')}</span>
										<select className={styles.input} value={inviteRole} onChange={(e) => setInviteRole(normalizeWorkspaceInviteRole(e.target.value))} disabled={busy || Boolean(actionBusyKey)}>
											<option value="VIEWER">{props.t('share.roleViewer')}</option>
											<option value="EDITOR">{props.t('invite.roleEditor')}</option>
											<option value="ADMIN">{props.t('invite.roleAdmin')}</option>
										</select>
									</label>
									{isEncrypted ? (
										<p className={styles.meta}>
											{props.workspaceName
												? props.t('checkIn.inviteLine').replace(/\{workspace\}/g, () => props.workspaceName as string)
												: props.t('checkIn.inviteLineNoName')}
										</p>
									) : null}
									<div className={styles.inlineActions}>
										<button type="button" onClick={() => void send()} disabled={busy || Boolean(actionBusyKey) || !canSendInvite}>
											{busy ? props.t('common.loading') : props.t('invite.send')}
										</button>
									</div>
								</div>
							</div>
						</div>
					</div>

					<div className={`${styles.sectionDisclosure} ${openPanel === 'qr-link' ? styles.sectionDisclosureExpanded : ''}`}>
						<button
							type="button"
							className={`${styles.sectionSummaryButton} ${openPanel === 'qr-link' ? styles.sectionSummaryButtonExpanded : ''}`}
							onClick={() => setOpenPanel('qr-link')}
							aria-expanded={openPanel === 'qr-link'}
						>
							<span className={styles.sectionSummaryLabel}>{props.t('invite.qrSectionTitle')}</span>
							{cachedShareLinks.length > 0 ? <span className={styles.summaryCount}>{cachedShareLinks.length}</span> : null}
							<span className={styles.disclosureArrow} aria-hidden="true" />
						</button>
						<div className={`${styles.sectionPanel} ${openPanel === 'qr-link' ? styles.sectionPanelExpanded : ''}`} aria-hidden={openPanel !== 'qr-link'}>
							<div className={styles.sectionPanelInner}>
								{cachedShareLinks.length > 0 ? (
									<div className={styles.activeLinkList}>
										{cachedShareLinks.map((link) => (
											<div key={`${link.permission}::${link.expiresInDays}`} className={styles.activeLinkRow}>
												<div className={styles.activeLinkMeta}>
													<span className={styles.badge}>{renderRole(link.permission, props.t)}</span>
													{link.expiresAt ? <span className={styles.meta}>{props.t('share.expiresAt')}: {formatExpiry(link.expiresAt)}</span> : null}
												</div>
												<div className={styles.activeLinkActions}>
													<button type="button" className={styles.secondaryAction} onClick={() => void copyLink(link.shareUrl, 'share.copied', 'share.copyFailed')} disabled={!link.shareUrl || busy || Boolean(actionBusyKey)}>
														{props.t('share.copy')}
													</button>
													<button type="button" className={styles.secondaryAction} onClick={() => { setShareLink(link); setLinkRole(link.permission); setExpiryDays(link.expiresInDays); setShareQrModalOpen(true); }} disabled={!link.shareUrl || busy || Boolean(actionBusyKey)}>
														{props.t('share.viewQrCode')}
													</button>
												</div>
											</div>
										))}
									</div>
								) : null}
								<div className={`${styles.sectionCard} ${styles.inviteSectionCard}`}>
									<p className={styles.activeLinkSectionLabel}>{props.t('share.generateNew')}</p>
									<div className={styles.fieldGrid}>
										<label className={styles.field}>
											<span>{props.t('share.requiredRole')}</span>
											<select className={styles.input} value={linkRole} onChange={(e) => setLinkRole(e.target.value ? normalizeWorkspaceShareRole(e.target.value) : '')} disabled={busy || Boolean(actionBusyKey) || sharingNotYet}>
												<option value="">{props.t('share.selectRole')}</option>
												<option value="VIEWER">{props.t('share.roleViewer')}</option>
												<option value="EDITOR">{props.t('invite.roleEditor')}</option>
												<option value="ADMIN">{props.t('invite.roleAdmin')}</option>
											</select>
										</label>
										<label className={styles.field}>
											<span>{props.t('share.expiration')}</span>
											<select className={styles.input} value={expiryDays} onChange={(e) => setExpiryDays(Number(e.target.value) as ShareExpiryDays)} disabled={busy || Boolean(actionBusyKey) || sharingNotYet}>
												<option value={1}>{props.t('share.expiration1Day')}</option>
												<option value={7}>{props.t('share.expiration7Days')}</option>
												<option value={30}>{props.t('share.expiration30Days')}</option>
											</select>
										</label>
									</div>
									{sharingNotYet ? <p className={styles.meta}>{props.t('share.encryptedNotYet')}</p> : null}
									<div className={styles.inlineActions}>
										<button type="button" onClick={() => void generateWorkspaceShare()} disabled={busy || Boolean(actionBusyKey) || !canGenerateShareLink}>
											{busy ? props.t('common.loading') : props.t('share.generateLink')}
										</button>
									</div>
								</div>
							</div>
						</div>
					</div>

					<div className={`${styles.sectionDisclosure} ${openPanel === 'members' ? styles.sectionDisclosureExpanded : ''}`}>
						<button
							type="button"
							className={`${styles.sectionSummaryButton} ${openPanel === 'members' ? styles.sectionSummaryButtonExpanded : ''}`}
							onClick={() => setOpenPanel('members')}
							aria-expanded={openPanel === 'members'}
						>
							<span className={styles.sectionSummaryLabel}>{props.t('invite.membersTitle')}</span>
							<span className={styles.summaryCount}>{inviteState.members.length}</span>
							<span className={styles.disclosureArrow} aria-hidden="true" />
						</button>
						<div className={`${styles.sectionPanel} ${openPanel === 'members' ? styles.sectionPanelExpanded : ''}`} aria-hidden={openPanel !== 'members'}>
							<div className={styles.sectionPanelInner}>
								<div className={styles.listSection}>
									{inviteState.members.length === 0 ? <div className={styles.emptyState}>{props.t('invite.noneMembers')}</div> : null}
									{inviteState.members.map((member) => {
								const isOwner = member.role === 'OWNER';
								const canManage = Boolean(member.userId) && !isOwner;
								const resolvedProfileImage = member.profileImage || (member.userId && member.userId === props.authUserId ? props.authProfileImage || null : null);
								return (
									<div key={member.id} className={`${styles.listRow} ${styles.memberRow}`}>
										<div className={styles.memberIdentity}>
											<div className={styles.memberAvatarStack}>
												{resolvedProfileImage ? (
													<img className={styles.memberAvatar} src={resolvedProfileImage} alt="" />
												) : (
													<div className={styles.memberAvatarFallback} aria-hidden="true">
														{(member.name || member.email).slice(0, 1).toUpperCase()}
													</div>
												)}
												<span className={styles.badge}>{renderRole(member.role, props.t)}</span>
											</div>
											<div className={styles.rowCopy}>
												<div className={styles.rowPrimary}>{member.name || member.email}</div>
												<div className={styles.rowSecondary}>{member.email}</div>
												<MemberCheckInStatus
													t={props.t}
													checkIn={member.checkIn}
													authUserId={props.authUserId}
													waitingPerson={member.userId && props.onCheckPerson ? waitingHere.get(member.userId) ?? null : null}
													opening={Boolean(member.userId) && props.openingPersonFor === `${props.workspaceId}|${member.userId}`}
													disabled={Boolean(actionBusyKey) || busy}
													onCheck={(person) => props.onCheckPerson?.(person)}
												/>
											</div>
										</div>
										{canManage ? (
											<select
												className={`${styles.compactInput} ${styles.memberRoleSelect}`}
												value={member.role}
												onChange={(event) => void handleMemberRoleChange(member.userId, normalizeWorkspaceInviteRole(event.target.value))}
												disabled={Boolean(actionBusyKey) || busy}
											>
												<option value="VIEWER">{props.t('share.roleViewer')}</option>
												<option value="EDITOR">{props.t('invite.roleEditor')}</option>
												<option value="ADMIN">{props.t('invite.roleAdmin')}</option>
											</select>
										) : null}
										{canManage ? (
											<button type="button" className={`${styles.secondaryAction} ${styles.memberRemoveButton}`} onClick={() => void handleRemoveMember(member.userId, member.name || member.email)} disabled={Boolean(actionBusyKey) || busy}>
												{props.t('invite.removeMember')}
											</button>
										) : null}
									</div>
								);
										})}
									</div>
								</div>
							</div>
					</div>

					<div className={`${styles.sectionDisclosure} ${openPanel === 'pending' ? styles.sectionDisclosureExpanded : ''}`}>
						<button
							type="button"
							className={`${styles.sectionSummaryButton} ${openPanel === 'pending' ? styles.sectionSummaryButtonExpanded : ''}`}
							onClick={() => setOpenPanel('pending')}
							aria-expanded={openPanel === 'pending'}
						>
							<span className={styles.sectionSummaryLabel}>{props.t('invite.pendingTitle')}</span>
							<span className={styles.summaryCount}>{inviteState.invites.length}</span>
							<span className={styles.disclosureArrow} aria-hidden="true" />
						</button>
						<div className={`${styles.sectionPanel} ${openPanel === 'pending' ? styles.sectionPanelExpanded : ''}`} aria-hidden={openPanel !== 'pending'}>
							<div className={styles.sectionPanelInner}>
								<div className={styles.listSection}>
									{inviteState.invites.length === 0 ? <div className={styles.emptyState}>{props.t('invite.noneInvites')}</div> : null}
									{inviteState.invites.map((invite) => (
								<div key={invite.id} className={`${styles.listRow} ${styles.pendingInviteRow}`}>
									<div className={styles.memberIdentity}>
										<div className={styles.memberAvatarStack}>
											{invite.profileImage ? (
												<img className={styles.memberAvatar} src={invite.profileImage} alt="" />
											) : (
												<div className={styles.memberAvatarFallback} aria-hidden="true">
													{(invite.name || invite.email).slice(0, 1).toUpperCase()}
												</div>
											)}
										</div>
										<div className={styles.rowCopy}>
											<div className={styles.rowPrimary}>{invite.name || invite.email}</div>
											<div className={styles.rowSecondary}>{invite.email}</div>
											<div className={styles.rowMetaInline}>
												<span className={`${styles.badge} ${invite.status === 'failed' ? styles.badgeFailed : ''}`}>{inviteStatusLabel(invite.status)}</span>
												<span className={styles.rowTertiary}>
													{[renderRole(invite.role, props.t), inviteStatusDetail(invite)].filter(Boolean).join(' • ')}
												</span>
											</div>
										</div>
									</div>
									<div className={styles.rowMetaActions}>
										{invite.inviteUrl ? (
											<button type="button" className={`${styles.secondaryAction} ${styles.memberActionButton}`} onClick={() => void copyLink(invite.inviteUrl, 'invite.copied', 'invite.copyFailed')} disabled={Boolean(actionBusyKey) || busy}>
												{props.t('share.copy')}
											</button>
										) : null}
										<button type="button" className={`${styles.secondaryAction} ${styles.memberActionButton}`} onClick={() => void handleCancelInvite(invite)} disabled={Boolean(actionBusyKey) || busy}>
											{props.t('invite.cancelInvite')}
										</button>
									</div>
								</div>
									))}
								</div>
							</div>
						</div>
					</div>
				</div>

				<footer className={styles.footer}>
					<button type="button" onClick={props.onClose} disabled={busy || Boolean(actionBusyKey)}>
						{props.t('common.close')}
					</button>
				</footer>
			</section>
		</div>
		{shareQrModalOpen && shareLink ? (
			<div className={styles.qrModalOverlay} role="presentation" onClick={() => setShareQrModalOpen(false)}>
				<section className={styles.qrModal} role="dialog" aria-modal="true" aria-label={props.t('invite.qrSectionTitle')} onClick={(event) => event.stopPropagation()}>
					<header className={styles.qrModalHeader}>
						<div className={styles.titleBlock}>
							<h3 className={styles.title}>{props.t('invite.qrSectionTitle')}</h3>
							<p className={styles.subtitle}>{props.workspaceName || props.t('workspace.unnamed')}</p>
						</div>
						<button type="button" className={styles.iconButton} onClick={() => setShareQrModalOpen(false)} aria-label={props.t('common.close')}>
							✕
						</button>
					</header>
					<div className={styles.qrModalBody}>
						<div className={styles.metaRow}>
							<span className={styles.badge}>{renderRole(shareLink.permission, props.t)}</span>
							{shareLink.expiresAt ? <span className={styles.meta}>{props.t('share.expiresAt')}: {formatExpiry(shareLink.expiresAt)}</span> : null}
						</div>
						{shareLink.shareUrl ? <div className={styles.linkValue}>{shareLink.shareUrl}</div> : <div className={styles.info}>{props.t('share.linkQueued')}</div>}
						{shareLink.unchecked ? <div className={styles.info}>{props.t('share.linkUnchecked')}</div> : null}
						{shareQrDataUrl ? (
							<div className={styles.qrCard}>
								<img className={styles.qrImage} src={shareQrDataUrl} alt={props.t('share.qrAlt')} />
							</div>
						) : null}
						<div className={styles.qrModalActions}>
							<button type="button" onClick={() => void copyLink(shareLink.shareUrl, 'share.copied', 'share.copyFailed')} disabled={busy || Boolean(actionBusyKey) || !shareLink.shareUrl}>
								{props.t('share.copy')}
							</button>
							<button type="button" onClick={() => void generateWorkspaceShare()} disabled={busy || Boolean(actionBusyKey) || !canGenerateShareLink}>
								{busy ? props.t('common.loading') : props.t('share.refresh')}
							</button>
							<button type="button" className={styles.secondaryAction} onClick={() => setShareQrModalOpen(false)}>
								{props.t('common.close')}
							</button>
						</div>
					</div>
				</section>
			</div>
		) : null}
		</>
	);
}
