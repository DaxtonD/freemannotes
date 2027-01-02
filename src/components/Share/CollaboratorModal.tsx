import React from 'react';
import QRCode from 'qrcode';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faHeart } from '@fortawesome/free-solid-svg-icons';
import {
	cancelNoteShareInvitation,
	createNoteShareInvitation,
	flushPendingCollaboratorActions,
	isNetworkUnavailableError,
	queueNoteShareCollaboratorInviteAction,
	queueNoteShareCollaboratorRevokeAction,
	queueNoteShareCollaboratorRoleAction,
	readCachedNoteShareCollaborators,
	revokeNoteShareCollaborator,
	syncNoteShareCollaborators,
	updateNoteShareCollaboratorRole,
	type NoteShareCollaboratorSnapshot,
	type NoteShareRole,
} from '../../core/noteShareApi';
import { useConnectionStatus } from '../../core/useConnectionStatus';
import {
	copyTextToClipboard,
	ensureNoteShareLink,
	flushPendingShareLinkRequests,
	getShareLinkReadyEventName,
	listNoteShareLinks,
	readPendingNoteShareLinkRequests,
	readAllCachedNoteShareLinks,
	revokeShareLink,
	type PendingNoteShareLinkRequest,
	type ServerShareLink,
	readCachedNoteShareLink,
	type CachedNoteShareLink,
	type NoteShareLink,
	type ShareExpiryDays,
} from '../../core/shareLinks';
import { isEncryptedSharingTarget, isSharingRefusal, onDroppedSharingChange, sharingRefusalMessageKey } from '../../core/sharingRefusal';
import { useI18n } from '../../core/i18n';
import { describeKnownPersonHow, listPriorCollaborators, type PriorCollaboratorUser } from '../../core/priorCollaboratorsApi';
import { getMentionPeople } from '../../core/mentionPeople';
import { unknownNameLabel } from './PriorCollaboratorSuggestions';
import { useBodyScrollLock } from '../../core/useBodyScrollLock';
import { getWorkspaceMetadataChangedEventName } from '../../core/workspaceMetadataStore';
import { getCachedAvatarUrl } from '../../core/userAvatarCache';
import { PriorCollaboratorSuggestions } from './PriorCollaboratorSuggestions';
import styles from './CollaboratorModal.module.css';
import { EncryptionNameLine } from '../Workspaces/WorkspaceEncryptionIcon';

type Props = {
	isOpen: boolean;
	onClose: () => void;
	authUserId: string | null;
	docId: string | null;
	/** The note's workspace as the sidebar names it, or null when it isn't one of yours. */
	workspaceName?: string | null;
	offlineCanManageHint?: boolean;
	noteTitle: string;
	onChanged?: () => void;
	onAccessRemoved?: () => void;
	onSelfRemoved?: () => void;
	// True while the note is a not-yet-saved draft. Invites are queued locally
	// instead of sent, so a collaborator is never notified about a note the
	// user might still cancel before saving.
	isPendingNew?: boolean;
};

const EMPTY_SNAPSHOT: NoteShareCollaboratorSnapshot = {
	roomId: '',
	sourceWorkspaceId: '',
	sourceNoteId: '',
	noteTitle: '',
	accessRole: 'EDITOR',
	canManage: false,
	currentUserId: null,
	currentUser: null,
	selfCollaboratorId: null,
	sharedBy: null,
	collaborators: [],
	pendingInvitations: [],
};

function buildOfflineManagerSnapshot(authUserId: string, docId: string, base?: NoteShareCollaboratorSnapshot | null): NoteShareCollaboratorSnapshot {
	return {
		roomId: base?.roomId || docId,
		sourceWorkspaceId: base?.sourceWorkspaceId || docId.split(':', 1)[0] || '',
		sourceNoteId: base?.sourceNoteId || (docId.includes(':') ? docId.slice(docId.indexOf(':') + 1) : docId),
		noteTitle: base?.noteTitle || '',
		accessRole: base?.accessRole || 'EDITOR',
		canManage: true,
		currentUserId: base?.currentUserId ?? authUserId,
		currentUser: base?.currentUser ?? null,
		selfCollaboratorId: base?.selfCollaboratorId ?? null,
		sharedBy: base?.sharedBy ?? null,
		collaborators: base?.collaborators ?? [],
		pendingInvitations: base?.pendingInvitations ?? [],
	};
}

function formatExpiry(value: string | null): string {
	if (!value) return '';
	const ms = Date.parse(value);
	if (!Number.isFinite(ms)) return value;
	return new Date(ms).toLocaleString();
}

function renderNoteRole(role: NoteShareRole, t: (key: string) => string): string {
	return role === 'VIEWER' ? t('share.roleViewer') : t('share.roleEditor');
}

function isWorkspaceInheritedCollaborator(collaborator: NoteShareCollaboratorSnapshot['collaborators'][number]): boolean {
	return collaborator.accessSource === 'workspace';
}

function getDisplayLabel(user: { name?: string | null; email?: string | null; id?: string | null } | null | undefined): string {
	if (!user) return '';
	return user.name || user.email || user.id || '';
}

function normalizeCollaboratorIdentifier(value: unknown): string {
	return String(value ?? '').trim().toLowerCase();
}

function isDuplicateCollaboratorIdentifier(snapshot: NoteShareCollaboratorSnapshot, rawIdentifier: string): boolean {
	const normalizedIdentifier = normalizeCollaboratorIdentifier(rawIdentifier);
	if (!normalizedIdentifier) return false;
	const matches = (...values: Array<unknown>): boolean => values.some((value) => normalizeCollaboratorIdentifier(value) === normalizedIdentifier);
	if (matches(snapshot.currentUser?.id, snapshot.currentUser?.email, snapshot.currentUser?.name, snapshot.currentUserId)) {
		return true;
	}
	if (matches(snapshot.sharedBy?.id, snapshot.sharedBy?.email, snapshot.sharedBy?.name)) {
		return true;
	}
	for (const collaborator of snapshot.collaborators) {
		if (matches(collaborator.id, collaborator.userId, collaborator.user?.id, collaborator.user?.email, collaborator.user?.name)) {
			return true;
		}
	}
	for (const invitation of snapshot.pendingInvitations) {
		if (matches(invitation.inviteeId, invitation.inviteeEmail, invitation.inviteeName)) {
			return true;
		}
	}
	return false;
}

/** Avatar image with automatic fallback to initial letter when the image fails to load (e.g. offline SW cache miss). */
function MemberAvatar({ src, initial, className, fallbackClassName }: { src: string | null | undefined; initial: string; className: string; fallbackClassName: string }): React.JSX.Element {
	const [broken, setBroken] = React.useState(false);
	React.useEffect(() => { setBroken(false); }, [src]);
	if (!src || broken) {
		return <div className={fallbackClassName} aria-hidden="true">{initial}</div>;
	}
	return <img className={className} src={src} alt="" onError={() => setBroken(true)} />;
}

export function CollaboratorModal(props: Props): React.JSX.Element | null {
	const { t } = useI18n();
	const [busy, setBusy] = React.useState(false);
	const [loading, setLoading] = React.useState(false);
	const [accessResolved, setAccessResolved] = React.useState(false);
	const [openPanel, setOpenPanel] = React.useState<'invite' | 'link' | 'pending' | 'collaborators'>('invite');
	const [shareQrModalOpen, setShareQrModalOpen] = React.useState(false);
	const [error, setError] = React.useState<string | null>(null);
	const [success, setSuccess] = React.useState<string | null>(null);
	const [identifier, setIdentifier] = React.useState('');
	const [role, setRole] = React.useState<NoteShareRole>('EDITOR');
	const [shareRole, setShareRole] = React.useState<NoteShareRole | ''>('');
	const [expiryDays, setExpiryDays] = React.useState<ShareExpiryDays>(7);
	const [shareLink, setShareLink] = React.useState<NoteShareLink | null>(null);
	const [shareQrDataUrl, setShareQrDataUrl] = React.useState<string | null>(null);
	// All non-expired share links for this note across every role/expiry combo.
	// Populated from localStorage on open so previously generated links are
	// immediately visible without a server round-trip.
	const [serverLinks, setServerLinks] = React.useState<ServerShareLink[]>([]);
	const [linkRefreshToken, setLinkRefreshToken] = React.useState(0);
	const [pendingLinkRequests, setPendingLinkRequests] = React.useState<PendingNoteShareLinkRequest[]>([]);
	// navigator.onLine lies. Or rather, it tells the truth about the wrong question —
	// "is a network interface up" isn't "can I actually talk to our server right now,"
	// and a degraded connection sits in exactly that gap for a while. The Yjs WS
	// status doesn't have that blind spot; it has an actual 'connecting' state for
	// "technically online, actively useless." Treat anything but a confirmed
	// 'connected' as a reason to skip the network attempt and queue instead.
	const connectionStatus = useConnectionStatus();
	const networkUnavailable = connectionStatus.state !== 'connected';
	const [snapshot, setSnapshot] = React.useState<NoteShareCollaboratorSnapshot>(EMPTY_SNAPSHOT);
	const [priorCollaborators, setPriorCollaborators] = React.useState<PriorCollaboratorUser[]>([]);
	// Everyone who can already see this note. Suggesting them would only offer what they have.
	const [canSeeIds, setCanSeeIds] = React.useState<ReadonlySet<string>>(() => new Set());
	const [loadingPriorCollaborators, setLoadingPriorCollaborators] = React.useState(false);
	const [identifierFocused, setIdentifierFocused] = React.useState(false);
	const [dismissSuggestions, setDismissSuggestions] = React.useState(false);
	const loadRequestIdRef = React.useRef(0);
	const statusMessage = error ?? success;
	const statusClassName = error ? styles.error : styles.success;
	const sourceWorkspaceId = React.useMemo(() => {
		if (!props.docId) return null;
		const separator = props.docId.indexOf(':');
		return separator > 0 ? props.docId.slice(0, separator) : props.docId;
	}, [props.docId]);

	useBodyScrollLock(props.isOpen);

	React.useEffect(() => {
		if (!shareLink?.shareUrl) {
			setShareQrDataUrl(null);
			return;
		}
		let cancelled = false;
		QRCode.toDataURL(shareLink.shareUrl, { margin: 1, width: 280, errorCorrectionLevel: 'M' })
			.then((next: string) => {
				if (!cancelled) setShareQrDataUrl(next);
			})
			.catch(() => {
				if (!cancelled) setShareQrDataUrl(null);
			});
		return () => {
			cancelled = true;
		};
	}, [shareLink]);

	// Seed from this device's cache before paint so the section doesn't grow in after open, then
	// replace it with the server's answer — which is the actual record of what exists. The cache
	// alone is per-device, so a link made on your phone was invisible on your laptop, and a link
	// you'd forgotten couldn't be found or revoked from anywhere.
	React.useLayoutEffect(() => {
		if (!props.isOpen || !props.docId) {
			setServerLinks([]);
			return;
		}
		setServerLinks(readAllCachedNoteShareLinks(props.docId)
			.filter((link): link is CachedNoteShareLink & { shareUrl: string } => typeof link.shareUrl === 'string' && link.shareUrl.length > 0)
			.map((link) => ({
				id: null,
				entityType: 'note' as const,
				permission: link.permission,
				shareUrl: link.shareUrl,
				expiresAt: link.expiresAt,
				createdAt: null,
				fromCache: true,
			})));
	}, [props.isOpen, props.docId]);

	React.useEffect(() => {
		if (!props.isOpen || !props.docId) return undefined;
		let cancelled = false;
		void listNoteShareLinks(props.docId)
			.then((links) => {
				if (!cancelled) setServerLinks(links);
			})
			.catch(() => {
				// listNoteShareLinks already falls back to the cache; nothing further to do.
			});
		return () => { cancelled = true; };
	}, [props.isOpen, props.docId, linkRefreshToken]);

	// A link generated while offline is queued in localStorage, not created, and until now nothing
	// ever said so — the section just read as "no links", which is the same confident lie about
	// state this device is actually holding that listNoteShareLinks refuses to tell. Opening the
	// modal is also the right moment to try the queue again: the reconnect that was meant to drain
	// it fires when the network interface comes up, which is reliably earlier than the network
	// being usable, and before this the only thing that ever retried was an app restart.
	React.useEffect(() => {
		if (!props.isOpen || !props.docId) {
			setPendingLinkRequests([]);
			return undefined;
		}
		let cancelled = false;
		const docId = props.docId;
		const queued = readPendingNoteShareLinkRequests(docId);
		setPendingLinkRequests(queued);
		const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
		if (queued.length > 0 && !offline && props.authUserId) {
			void flushPendingShareLinkRequests(props.authUserId)
				.then(() => {
					if (cancelled) return;
					const remaining = readPendingNoteShareLinkRequests(docId);
					setPendingLinkRequests(remaining);
					// Only refetch if the flush actually settled something, so this can't loop.
					if (remaining.length !== queued.length) setLinkRefreshToken((value) => value + 1);
				})
				.catch(() => undefined);
		}
		return () => { cancelled = true; };
	}, [props.isOpen, props.docId, props.authUserId]);

	const handleRevokeLink = React.useCallback(async (linkId: string): Promise<void> => {
		try {
			await revokeShareLink(linkId);
			setServerLinks((current) => current.filter((link) => link.id !== linkId));
			setSuccess(t('share.linkRevoked'));
		} catch (err) {
			setError(err instanceof Error ? err.message : t('share.copyFailed'));
		}
	}, [t]);

	// Seed an optimistic manager snapshot before paint for owned notes so accordion
	// sections and controls are stable on the first frame (IDB hydrate follows).
	React.useLayoutEffect(() => {
		if (!props.isOpen || !props.authUserId || !props.docId || !props.offlineCanManageHint) return;
		setSnapshot((current) => (
			current.canManage ? current : buildOfflineManagerSnapshot(props.authUserId!, props.docId!, current.sourceNoteId ? current : null)
		));
	}, [props.authUserId, props.docId, props.isOpen, props.offlineCanManageHint]);

	const loadCachedState = React.useCallback(async (): Promise<boolean> => {
		if (!props.authUserId || !props.docId) return false;
		const cached = await readCachedNoteShareCollaborators(props.authUserId, props.docId);
		if (cached) {
			// A real cached snapshot already reflects a server-confirmed answer for THIS
			// note — trust it outright. offlineCanManageHint is only a heuristic (derived
			// from workspace/placement role, which doesn't know about notes that were
			// shared TO this user and now live as ordinary first-class notes rather than
			// SHARED_WITH_ME alias placements), and forcing it to override real cached
			// data used to mean: any non-owner who had ever correctly seen canManage:false
			// would get flipped back to a fake canManage:true on every reopen — and with
			// no network round trip happening on a degraded connection to correct it, that
			// wrong state could stick around indefinitely.
			setSnapshot(cached);
			return true;
		}
		if (props.offlineCanManageHint) {
			setSnapshot(buildOfflineManagerSnapshot(props.authUserId, props.docId, null));
			return true;
		}
		return false;
	}, [props.authUserId, props.docId, props.offlineCanManageHint]);

	const load = React.useCallback(async () => {
		if (!props.docId || !props.authUserId) return;
		const requestId = loadRequestIdRef.current + 1;
		loadRequestIdRef.current = requestId;
		setAccessResolved(false);
		setLoading(true);
		setError(null);
		const hadCache = await loadCachedState();
		if (loadRequestIdRef.current !== requestId) return;
		if (networkUnavailable) {
			setAccessResolved(true);
			setLoading(false);
			return;
		}
		try {
			await flushPendingCollaboratorActions(props.authUserId);
			const fresh = await syncNoteShareCollaborators(props.authUserId, props.docId, { suppressError: true });
			if (loadRequestIdRef.current !== requestId) return;
			if (!fresh) {
				setSnapshot(EMPTY_SNAPSHOT);
				props.onAccessRemoved?.();
				return;
			}
			setSnapshot(fresh);
		} catch {
			if (loadRequestIdRef.current !== requestId) return;
			if (!hadCache) {
				setSnapshot(props.offlineCanManageHint && props.authUserId ? buildOfflineManagerSnapshot(props.authUserId, props.docId, null) : EMPTY_SNAPSHOT);
			}
		} finally {
			if (loadRequestIdRef.current !== requestId) return;
			setAccessResolved(true);
			setLoading(false);
		}
	}, [loadCachedState, props.authUserId, props.docId, props.offlineCanManageHint, props.onAccessRemoved]);

	const showFailure = React.useCallback((err: unknown, fallbackKey: string): void => {
		// They could change this when it was drawn and can't now, so get the answer that puts the
		// controls away. First, because loading clears the message.
		if (isSharingRefusal(err)) void load();
		const refusal = sharingRefusalMessageKey(err);
		setError(refusal ? t(refusal) : err instanceof Error ? err.message : t(fallbackKey));
	}, [load, t]);

	const loadRef = React.useRef(load);

	React.useEffect(() => {
		loadRef.current = load;
	}, [load]);

	React.useEffect(() => {
		if (!props.isOpen || !props.docId || !props.authUserId) return;
		void loadRef.current();
	}, [props.authUserId, props.docId, props.isOpen]);

	React.useEffect(() => {
		if (!props.isOpen || !props.docId) return;
		let cancelled = false;
		void getMentionPeople(props.docId).then((people) => {
			if (!cancelled && people) setCanSeeIds(new Set(people.canSee.map((person) => person.id)));
		});
		return () => {
			cancelled = true;
		};
	}, [props.docId, props.isOpen]);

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

	React.useEffect(() => {
		if (!props.isOpen) return;
		if (typeof window === 'undefined') return;
		const eventName = getShareLinkReadyEventName();
		const metadataEventName = getWorkspaceMetadataChangedEventName();
		const onShareReady = (event: Event) => {
			const detail = (event as CustomEvent<{ entityType: string; entityId: string; permission: string; expiresInDays: ShareExpiryDays }>).detail;
			if (!detail || detail.entityType !== 'note' || detail.entityId !== props.docId) return;
			const cached = readCachedNoteShareLink({ docId: detail.entityId, permission: detail.permission as NoteShareRole, expiresInDays: detail.expiresInDays });
			if (cached) {
				setShareLink(cached);
				if (cached.shareUrl) setShareQrModalOpen(true);
			}
			// It exists on the server now, so it stops being a queued request and starts being a link.
			setPendingLinkRequests(readPendingNoteShareLinkRequests(detail.entityId));
			setLinkRefreshToken((value) => value + 1);
		};
		const onMetadataChanged = (event: Event) => {
			const detail = (event as CustomEvent<{ reason?: string; workspaceId?: string | null; docId?: string | null }>).detail;
			const matchesCurrentDoc = typeof detail?.docId === 'string' && detail.docId === props.docId;
			const matchesSourceWorkspace = typeof detail?.workspaceId === 'string' && detail.workspaceId === sourceWorkspaceId;
			if (detail?.reason !== 'user-profile-updated' && !matchesCurrentDoc && !matchesSourceWorkspace) return;
			void loadRef.current();
		};
		window.addEventListener(eventName, onShareReady as EventListener);
		window.addEventListener(metadataEventName, onMetadataChanged as EventListener);
		// App says why. Here it only has to stop saying "waiting for a connection".
		const stopListening = onDroppedSharingChange(() => {
			setPendingLinkRequests(props.docId ? readPendingNoteShareLinkRequests(props.docId) : []);
		});
		return () => {
			stopListening();
			window.removeEventListener(eventName, onShareReady as EventListener);
			window.removeEventListener(metadataEventName, onMetadataChanged as EventListener);
		};
	}, [props.docId, props.isOpen, sourceWorkspaceId]);

	React.useEffect(() => {
		if (props.isOpen) return;
		loadRequestIdRef.current += 1;
		setAccessResolved(false);
		setIdentifier('');
		setIdentifierFocused(false);
		setDismissSuggestions(false);
		setRole('EDITOR');
		setShareRole('');
		setExpiryDays(7);
		setOpenPanel('invite');
		setShareQrModalOpen(false);
		setShareLink(null);
		setShareQrDataUrl(null);
		setError(null);
		setSuccess(null);
		setSnapshot(EMPTY_SNAPSHOT);
	}, [props.isOpen]);

	React.useEffect(() => {
		if (!props.isOpen) return;
		if (accessResolved && !snapshot.canManage && openPanel !== 'collaborators') {
			setOpenPanel('collaborators');
		}
	}, [accessResolved, openPanel, props.isOpen, snapshot.canManage]);

	const filteredPriorCollaborators = React.useMemo(() => {
		const query = identifier.trim().toLowerCase();
		return priorCollaborators.filter((user) => {
			if (!user.email) return false;
			if (user.id && canSeeIds.has(user.id)) return false;
			if (isDuplicateCollaboratorIdentifier(snapshot, user.email)) return false;
			if (!query) return true;
			const name = (user.name || '').toLowerCase();
			const email = user.email.toLowerCase();
			return name.includes(query) || email.includes(query);
		});
	}, [canSeeIds, identifier, priorCollaborators, snapshot]);

	const showPriorCollaboratorSuggestions = identifierFocused && !dismissSuggestions && !busy;

	const handleSelectPriorCollaborator = React.useCallback((user: PriorCollaboratorUser) => {
		if (!user.email) return;
		setIdentifier(user.email);
		setDismissSuggestions(true);
		setError(null);
	}, []);

	const handleInvite = React.useCallback(async () => {
		if (!props.docId || !props.authUserId || !identifier.trim()) return;
		setBusy(true);
		setError(null);
		setSuccess(null);
		try {
			const normalizedIdentifier = identifier.trim();
			if (isDuplicateCollaboratorIdentifier(snapshot, normalizedIdentifier)) {
				setError(t('share.duplicateCollaborator'));
				return;
			}
			if (props.isPendingNew) {
				await queueNoteShareCollaboratorInviteAction({ userId: props.authUserId, docId: props.docId, identifier: normalizedIdentifier, role });
				setIdentifier('');
				setSuccess(t('invite.pendingUntilSave'));
				await loadCachedState();
				props.onChanged?.();
				return;
			}
			if (networkUnavailable) {
				await queueNoteShareCollaboratorInviteAction({ userId: props.authUserId, docId: props.docId, identifier: normalizedIdentifier, role });
				setIdentifier('');
				setSuccess(t('invite.pendingQueued'));
				await loadCachedState();
				props.onChanged?.();
				return;
			}
			try {
				await createNoteShareInvitation({ docId: props.docId, identifier: normalizedIdentifier, role });
				setIdentifier('');
				setSuccess(t('invite.sent'));
				await load();
				props.onChanged?.();
			} catch (err) {
				if (!isNetworkUnavailableError(err)) throw err;
				// Server unreachable (502/503/504) — queue the invite for replay once online.
				await queueNoteShareCollaboratorInviteAction({ userId: props.authUserId, docId: props.docId, identifier: normalizedIdentifier, role });
				setIdentifier('');
				setSuccess(t('invite.pendingQueued'));
				await loadCachedState();
				props.onChanged?.();
			}
		} catch (err) {
			showFailure(err, 'share.inviteFailed');
		} finally {
			setBusy(false);
		}
	}, [identifier, load, loadCachedState, props, role, showFailure, snapshot, t]);

	const handleGenerateShareLink = React.useCallback(async () => {
		if (!props.docId) return;
		if (!shareRole) {
			setError(t('share.roleRequired'));
			return;
		}
		setBusy(true);
		setError(null);
		setSuccess(null);
		try {
			const next = await ensureNoteShareLink({
				userId: props.authUserId,
				docId: props.docId,
				permission: shareRole,
				expiresInDays: expiryDays,
			});
			setShareLink(next);
			if (next.shareUrl) setShareQrModalOpen(true);
			setSuccess(next.unchecked ? t('share.linkUnchecked') : next.pending ? t('share.linkQueued') : t('share.linkReady'));
			// Refresh the active-links list so the new token appears immediately.
			if (props.docId) setLinkRefreshToken((value) => value + 1);
			// A queued request belongs in the list too, otherwise the only trace of it is a toast
			// that vanishes, and the section goes back to claiming there are no links at all.
			if (next.pending && props.docId) setPendingLinkRequests(readPendingNoteShareLinkRequests(props.docId));
		} catch (err) {
			showFailure(err, 'share.createFailed');
		} finally {
			setBusy(false);
		}
	}, [expiryDays, props.authUserId, props.docId, shareRole, showFailure, t]);

	const handleCopyShareLink = React.useCallback(async () => {
		if (!shareLink?.shareUrl) return;
		try {
			await copyTextToClipboard(shareLink.shareUrl);
			setSuccess(t('share.copied'));
			setError(null);
		} catch (err) {
			setError(err instanceof Error ? err.message : t('share.copyFailed'));
		}
	}, [shareLink, t]);

	const handleRevoke = React.useCallback(async (collaboratorId: string) => {
		if (!props.authUserId || !props.docId) return;
		setBusy(true);
		setError(null);
		try {
			const collaborator = snapshot.collaborators.find((item) => item.id === collaboratorId);
			if (networkUnavailable) {
				await queueNoteShareCollaboratorRevokeAction({
					userId: props.authUserId,
					docId: props.docId,
					collaboratorId,
					collaboratorUserId: collaborator?.userId ?? null,
				});
				await loadCachedState();
				props.onChanged?.();
				return;
			}
			try {
				await revokeNoteShareCollaborator(collaboratorId);
				await load();
				props.onChanged?.();
			} catch (err) {
				if (!isNetworkUnavailableError(err)) throw err;
				// Server unreachable — queue revoke for replay once online.
				await queueNoteShareCollaboratorRevokeAction({
					userId: props.authUserId,
					docId: props.docId,
					collaboratorId,
					collaboratorUserId: collaborator?.userId ?? null,
				});
				await loadCachedState();
				props.onChanged?.();
			}
		} catch (err) {
			showFailure(err, 'share.revokeFailed');
		} finally {
			setBusy(false);
		}
	}, [load, loadCachedState, props, showFailure, snapshot.collaborators]);

	const handleRemove = React.useCallback(async () => {
		if (!snapshot.selfCollaboratorId || !props.authUserId || !props.docId) return;
		// Same one-way act as the grid/editor menu entry, so it asks the same question.
		if (typeof window !== 'undefined' && !window.confirm(t('share.leaveNoteConfirm'))) return;
		setBusy(true);
		setError(null);
		try {
			if (networkUnavailable) {
				await queueNoteShareCollaboratorRevokeAction({
					userId: props.authUserId,
					docId: props.docId,
					collaboratorId: snapshot.selfCollaboratorId,
					collaboratorUserId: snapshot.currentUserId,
				});
				await loadCachedState();
				// Queued-for-replay is still a confirmed "you're leaving this note" from
				// the user's own perspective — the note should disappear from their grid
				// immediately, same as the online-success path, not only once the queue
				// eventually flushes.
				props.onSelfRemoved?.();
				props.onChanged?.();
				return;
			}
			try {
				await revokeNoteShareCollaborator(snapshot.selfCollaboratorId);
				props.onSelfRemoved?.();
				props.onChanged?.();
			} catch (err) {
				if (!isNetworkUnavailableError(err)) throw err;
				// Server unreachable — queue self-removal for replay once online.
				await queueNoteShareCollaboratorRevokeAction({
					userId: props.authUserId,
					docId: props.docId,
					collaboratorId: snapshot.selfCollaboratorId,
					collaboratorUserId: snapshot.currentUserId,
				});
				await loadCachedState();
				props.onSelfRemoved?.();
				props.onChanged?.();
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : t('share.removeFailed'));
		} finally {
			setBusy(false);
		}
	}, [loadCachedState, props, snapshot.currentUserId, snapshot.selfCollaboratorId, t]);

	const handleCancelPendingInvitation = React.useCallback(async (invitationId: string) => {
		if (!props.docId) return;
		setBusy(true);
		setError(null);
		try {
			const result = await cancelNoteShareInvitation({
				userId: props.authUserId,
				docId: props.docId,
				invitationId,
			});
			if (result.localOnly) {
				// Queued offline invites only exist in local pending state, so a cache
				// reload is enough until the server has seen the invitation.
				await loadCachedState();
			} else {
				await load();
			}
			props.onChanged?.();
		} catch (err) {
			showFailure(err, 'invite.cancelInviteFailed');
		} finally {
			setBusy(false);
		}
	}, [load, loadCachedState, props, showFailure]);

	const handleRoleChange = React.useCallback(async (collaboratorId: string, collaboratorUserId: string, nextRole: NoteShareRole) => {
		if (!props.authUserId || !props.docId) return;
		setBusy(true);
		setError(null);
		try {
			if (networkUnavailable) {
				await queueNoteShareCollaboratorRoleAction({
					userId: props.authUserId,
					docId: props.docId,
					collaboratorId,
					collaboratorUserId,
					role: nextRole,
				});
				await loadCachedState();
				props.onChanged?.();
				return;
			}
			try {
				await updateNoteShareCollaboratorRole(collaboratorId, nextRole);
				await load();
				props.onChanged?.();
			} catch (err) {
				if (!isNetworkUnavailableError(err)) throw err;
				// Server unreachable — queue role change for replay once online.
				await queueNoteShareCollaboratorRoleAction({
					userId: props.authUserId,
					docId: props.docId,
					collaboratorId,
					collaboratorUserId,
					role: nextRole,
				});
				await loadCachedState();
				props.onChanged?.();
			}
		} catch (err) {
			showFailure(err, 'share.roleUpdateFailed');
		} finally {
			setBusy(false);
		}
	}, [load, loadCachedState, props, showFailure]);

	const currentUserCollaborator = snapshot.currentUser && (snapshot.selfCollaboratorId || snapshot.sharedBy) ? snapshot.currentUser : null;
	const visibleCollaboratorCount = snapshot.collaborators.length + (snapshot.sharedBy ? 1 : 0);
	const resolvedNoteTitle = (props.noteTitle || snapshot.noteTitle || '').trim() || t('note.untitled');
	// snapshot.canManage starts false until IDB/server hydrate, and this modal is opened for
	// both owners/editors AND plain viewers of a shared note — so "unresolved" can't default
	// to "show owner controls" anymore. offlineCanManageHint carries the caller's best guess
	// at open time (right most of the time — wrong mainly for a first-class shared note this
	// device has never synced before); it's a reasonable optimistic default for the likely-owner
	// case, and if it turns out wrong the sections just fade out a moment later. Defaulting to
	// unresolved=true unconditionally used to flash the full owner accordion at every viewer who
	// opened a shared note, every single time.
	const showManageSections = snapshot.canManage || (!accessResolved && Boolean(props.offlineCanManageHint));
	// A note in an encrypted workspace can't be shared yet (no links, no invitations): everything stays
	// where it always is, greyed, with the reason above the buttons, so the window looks the same in
	// every workspace and nobody has to tap to find out. The server refuses it as well.
	const sharingNotYet = isEncryptedSharingTarget('note', props.docId);

	if (!props.isOpen) return null;

	return (
		<>
			<div className={styles.overlay} role="presentation" onClick={props.onClose}>
				<section className={styles.collabModal} role="dialog" aria-modal="true" aria-label={t('share.collaborators')} onClick={(event) => event.stopPropagation()}>
					<header className={styles.collabHeader}>
						<div className={styles.titleBlock}>
							<h2 className={styles.title}>{t('share.collaborators')}</h2>
							{/* The note's title, with its workspace's icon and which workspace it is (board 17). */}
							<EncryptionNameLine
								name={resolvedNoteTitle}
								encrypted={sharingNotYet}
								detail={
									props.workspaceName
										? `${t('share.inWorkspace').replace(/\{workspace\}/g, () => props.workspaceName as string)} · ${t(sharingNotYet ? 'workspace.encrypted' : 'workspace.notEncrypted')}`
										: t(sharingNotYet ? 'workspace.encrypted' : 'workspace.notEncrypted')
								}
							/>
						</div>
						<button type="button" className={styles.iconButton} onClick={props.onClose} aria-label={t('common.close')}>
							✕
						</button>
					</header>

					{statusMessage ? <div className={statusClassName}>{statusMessage}</div> : null}
					{accessResolved && !snapshot.canManage ? <div className={styles.info}>{t('share.viewOnlyAccess')}</div> : null}

					<div className={styles.collabModalBody}>
						{showManageSections ? (
							<>
								<div className={`${styles.sectionDisclosure} ${openPanel === 'invite' ? styles.sectionDisclosureExpanded : ''}`}>
									<button type="button" className={`${styles.sectionSummaryButton} ${openPanel === 'invite' ? styles.sectionSummaryButtonExpanded : ''}`} onClick={() => setOpenPanel('invite')} aria-expanded={openPanel === 'invite'}>
										<span className={styles.sectionSummaryLabel}>{t('share.sendInvite')}</span>
										<span className={styles.disclosureArrow} aria-hidden="true" />
									</button>
									<div className={`${styles.sectionPanel} ${openPanel === 'invite' ? styles.sectionPanelExpanded : ''}`} aria-hidden={openPanel !== 'invite'}>
										<div className={styles.sectionPanelInner}>
											<div className={`${styles.sectionCard} ${styles.inviteSectionCard}`}>
												<label className={styles.field}>
													<span>{t('share.identifierPlaceholder')}</span>
													<div className={styles.inputWithSuggestions}>
														<input id="collaborator-identifier" name="collaborator-identifier" type="text" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} data-bwignore="true" className={styles.input} value={identifier} onChange={(event) => { setIdentifier(event.target.value); setDismissSuggestions(false); }} onFocus={() => { setIdentifierFocused(true); setDismissSuggestions(false); }} onBlur={() => setIdentifierFocused(false)} placeholder={t('share.identifierPlaceholder')} disabled={busy || sharingNotYet} />
														{showPriorCollaboratorSuggestions ? (
															<PriorCollaboratorSuggestions
																items={filteredPriorCollaborators}
																loading={loadingPriorCollaborators}
																emptyLabel={unknownNameLabel(identifier, t) ?? t('share.collaboratorSuggestionsEmpty')}
																describeHow={(user) => describeKnownPersonHow(user.how, t)}
																loadingLabel={t('share.collaboratorSuggestionsLoading')}
																onSelect={handleSelectPriorCollaborator}
															/>
														) : null}
													</div>
												</label>
												<label className={styles.field}>
													<span>{t('share.requiredRole')}</span>
													<select className={styles.select} value={role} onChange={(event) => setRole(event.target.value === 'VIEWER' ? 'VIEWER' : 'EDITOR')} disabled={busy || sharingNotYet}>
														<option value="EDITOR">{t('share.roleEditor')}</option>
														<option value="VIEWER">{t('share.roleViewer')}</option>
													</select>
												</label>
												{sharingNotYet ? <p className={styles.rowMeta}>{t('share.encryptedNotYet')}</p> : null}
												<div className={styles.inlineActions}>
													<button type="button" className={styles.primaryButton} onClick={() => void handleInvite()} disabled={busy || sharingNotYet || !identifier.trim()}>
														{busy ? t('common.loading') : t('share.sendInvite')}
													</button>
												</div>
											</div>
										</div>
									</div>
								</div>

								<div className={`${styles.sectionDisclosure} ${openPanel === 'link' ? styles.sectionDisclosureExpanded : ''}`}>
									<button type="button" className={`${styles.sectionSummaryButton} ${openPanel === 'link' ? styles.sectionSummaryButtonExpanded : ''}`} onClick={() => setOpenPanel('link')} aria-expanded={openPanel === 'link'}>
										<span className={styles.sectionSummaryLabel}>{t('share.linkSectionTitle')}</span>
										{serverLinks.length + pendingLinkRequests.length > 0 ? <span className={styles.summaryCount}>{serverLinks.length + pendingLinkRequests.length}</span> : null}
										<span className={styles.disclosureArrow} aria-hidden="true" />
									</button>
									<div className={`${styles.sectionPanel} ${openPanel === 'link' ? styles.sectionPanelExpanded : ''}`} aria-hidden={openPanel !== 'link'}>
										<div className={styles.sectionPanelInner}>
											{serverLinks.length + pendingLinkRequests.length > 0 ? (
												<div className={styles.activeLinkList}>
													{serverLinks.map((link) => (
														<div key={link.id ?? `cached::${link.permission}::${link.shareUrl}`} className={styles.activeLinkRow}>
															<div className={styles.activeLinkMeta}>
																<span className={styles.badge}>{renderNoteRole(link.permission as NoteShareRole, t)}</span>
																{link.expiresAt ? <span className={styles.rowMeta}>{t('share.expiresAt')}: {formatExpiry(link.expiresAt)}</span> : null}
																{/* A cached entry has no server id, so there is nothing to revoke — say so rather
																    than offering a button that can't work. */}
																{link.fromCache ? <span className={styles.rowMeta}>{t('share.linkFromThisDeviceOnly')}</span> : null}
															</div>
															<div className={styles.activeLinkActions}>
																<button type="button" className={styles.secondaryButton} onClick={() => void copyTextToClipboard(link.shareUrl).then(() => setSuccess(t('share.copied'))).catch(() => setError(t('share.copyFailed')))} disabled={!link.shareUrl || busy}>
																	{t('share.copy')}
																</button>
																<button type="button" className={styles.secondaryButton} onClick={() => { setShareLink({ entityType: 'note', permission: link.permission as NoteShareRole, shareUrl: link.shareUrl, expiresAt: link.expiresAt }); setShareRole(link.permission as NoteShareRole); setShareQrModalOpen(true); }} disabled={!link.shareUrl || busy}>
																	{t('share.viewQrCode')}
																</button>
																{link.id ? (
																	<button type="button" className={styles.secondaryButton} onClick={() => void handleRevokeLink(link.id as string)} disabled={busy}>
																		{t('share.revokeLink')}
																	</button>
																) : null}
															</div>
														</div>
													))}
													{/* No URL exists yet, so there is nothing to copy, show as a QR code, or
													    revoke — only something to tell the user about. */}
													{pendingLinkRequests.map((request) => (
														<div key={`pending::${request.id}`} className={styles.activeLinkRow}>
															<div className={styles.activeLinkMeta}>
																<span className={styles.badge}>{renderNoteRole(request.permission, t)}</span>
																<span className={styles.rowMeta}>{t('share.linkWaitingForConnection')}</span>
															</div>
														</div>
													))}
												</div>
											) : null}
											<div className={`${styles.sectionCard} ${styles.inviteSectionCard}`}>
												<p className={styles.activeLinkSectionLabel}>{t('share.generateNew')}</p>
												<div className={styles.fieldGrid}>
													<label className={styles.field}>
														<span>{t('share.requiredRole')}</span>
														<select className={styles.select} value={shareRole} onChange={(event) => setShareRole((event.target.value as NoteShareRole) || '')} disabled={busy || sharingNotYet}>
															<option value="">{t('share.selectRole')}</option>
															<option value="VIEWER">{t('share.roleViewer')}</option>
															<option value="EDITOR">{t('share.roleEditor')}</option>
														</select>
													</label>
													<label className={styles.field}>
														<span>{t('share.expiration')}</span>
														<select className={styles.select} value={expiryDays} onChange={(event) => setExpiryDays(Number(event.target.value) as ShareExpiryDays)} disabled={busy || sharingNotYet}>
															<option value={1}>{t('share.expiration1Day')}</option>
															<option value={7}>{t('share.expiration7Days')}</option>
															<option value={30}>{t('share.expiration30Days')}</option>
														</select>
													</label>
												</div>
												{sharingNotYet ? <p className={styles.rowMeta}>{t('share.encryptedNotYet')}</p> : null}
												<div className={styles.inlineActions}>
													<button type="button" className={styles.primaryButton} onClick={() => void handleGenerateShareLink()} disabled={busy || sharingNotYet || !shareRole}>
														{busy ? t('common.loading') : t('share.generateLink')}
													</button>
												</div>
											</div>
										</div>
									</div>
								</div>

								<div className={`${styles.sectionDisclosure} ${openPanel === 'pending' ? styles.sectionDisclosureExpanded : ''}`}>
									<button type="button" className={`${styles.sectionSummaryButton} ${openPanel === 'pending' ? styles.sectionSummaryButtonExpanded : ''}`} onClick={() => setOpenPanel('pending')} aria-expanded={openPanel === 'pending'}>
										<span className={styles.sectionSummaryLabel}>{t('share.pendingInvitations')}</span>
										<span className={styles.summaryCount}>{snapshot.pendingInvitations.length}</span>
										<span className={styles.disclosureArrow} aria-hidden="true" />
									</button>
									<div className={`${styles.sectionPanel} ${openPanel === 'pending' ? styles.sectionPanelExpanded : ''}`} aria-hidden={openPanel !== 'pending'}>
										<div className={styles.sectionPanelInner}>
											<div className={styles.listSection}>
												{snapshot.pendingInvitations.length === 0 ? <div className={styles.emptyState}>{t('share.nonePending')}</div> : null}
												{snapshot.pendingInvitations.map((invitation) => (
													<div key={invitation.id} className={`${styles.listRow} ${styles.pendingInviteRow}`}>
														<div className={styles.memberIdentity}>
															<div className={styles.memberAvatarStack}>
																<MemberAvatar
																	src={invitation.inviteeProfileImage ?? getCachedAvatarUrl(invitation.inviteeId ?? null)}
																	initial={(invitation.inviteeName || invitation.inviteeEmail).slice(0, 1).toUpperCase()}
																	className={styles.memberAvatar}
																	fallbackClassName={styles.memberAvatarFallback}
																/>
															</div>
															<div className={styles.rowCopy}>
																<div className={styles.rowPrimary}>{invitation.inviteeName || invitation.inviteeEmail}</div>
																<div className={styles.rowSecondary}>{invitation.inviteeEmail}</div>
																<div className={styles.rowMetaInline}>
																	<span className={`${styles.badge} ${styles.badgePending}`}>{t('share.statusPending')}</span>
																	<span className={styles.rowTertiary}>{renderNoteRole(invitation.role, t)}</span>
																</div>
															</div>
														</div>
														<div className={styles.memberActions}>
															<button
																type="button"
																className={`${styles.secondaryButton} ${styles.memberActionButton}`}
																onClick={() => void handleCancelPendingInvitation(invitation.id)}
																disabled={busy || loading || (networkUnavailable && !invitation.id.startsWith('queued:'))}
															>
																{t('invite.cancelInvite')}
															</button>
														</div>
													</div>
												))}
											</div>
										</div>
									</div>
								</div>
							</>
						) : null}

						<div className={`${styles.sectionDisclosure} ${openPanel === 'collaborators' ? styles.sectionDisclosureExpanded : ''}`}>
							<button type="button" className={`${styles.sectionSummaryButton} ${openPanel === 'collaborators' ? styles.sectionSummaryButtonExpanded : ''}`} onClick={() => setOpenPanel('collaborators')} aria-expanded={openPanel === 'collaborators'}>
								<span className={styles.sectionSummaryLabel}>{t('share.activeCollaborators')}</span>
								<span className={styles.summaryCount}>{visibleCollaboratorCount}</span>
								<span className={styles.disclosureArrow} aria-hidden="true" />
							</button>
							<div className={`${styles.sectionPanel} ${openPanel === 'collaborators' ? styles.sectionPanelExpanded : ''}`} aria-hidden={openPanel !== 'collaborators'}>
								<div className={styles.sectionPanelInner}>
									<div className={styles.listSection}>
										{visibleCollaboratorCount === 0 ? <div className={styles.emptyState}>{t('share.noneCollaborators')}</div> : null}
										{currentUserCollaborator ? (
											<div className={`${styles.listRow} ${styles.memberRow}`}>
												<div className={styles.memberIdentity}>
													<div className={styles.memberAvatarStack}>
														<MemberAvatar
															src={currentUserCollaborator.profileImage}
															initial={getDisplayLabel(currentUserCollaborator).slice(0, 1).toUpperCase()}
															className={styles.memberAvatar}
															fallbackClassName={styles.memberAvatarFallback}
														/>
														<span className={`${styles.badge} ${styles.badgeAccepted}`}>{t('share.statusAccepted')}</span>
													</div>
													<div className={styles.rowCopy}>
														<div className={styles.rowPrimary}>{getDisplayLabel(currentUserCollaborator)}</div>
														<div className={styles.rowSecondary}>{currentUserCollaborator.email}</div>
														<div className={styles.rowTertiary}>{renderNoteRole(snapshot.accessRole, t)}</div>
													</div>
												</div>
												{snapshot.selfCollaboratorId ? (
													<div className={styles.memberActions}>
														<button type="button" className={`${styles.secondaryButton} ${styles.memberActionButton}`} onClick={() => void handleRemove()} disabled={busy || !snapshot.selfCollaboratorId}>
															{busy ? t('common.loading') : t('share.leaveNote')}
														</button>
													</div>
												) : null}
											</div>
										) : null}
										{snapshot.sharedBy ? (
											<div className={styles.listRow}>
												<div className={styles.memberIdentity}>
													<div className={styles.memberAvatarStack}>
														<MemberAvatar
															src={snapshot.sharedBy.profileImage}
															initial={getDisplayLabel(snapshot.sharedBy).slice(0, 1).toUpperCase()}
															className={styles.memberAvatar}
															fallbackClassName={styles.memberAvatarFallback}
														/>
														<span className={`${styles.badge} ${styles.badgeAccepted}`}>{t('invite.roleOwner')}</span>
													</div>
													<div className={styles.rowCopy}>
														<div className={styles.rowPrimary}>{getDisplayLabel(snapshot.sharedBy)}</div>
														<div className={styles.rowSecondary}>{snapshot.sharedBy.email}</div>
													</div>
												</div>
											</div>
										) : null}
										{snapshot.collaborators.map((collaborator) => (
											<div key={collaborator.id} className={`${styles.listRow} ${styles.memberRow}`}>
												<div className={styles.memberIdentity}>
													<div className={styles.memberAvatarStack}>
														<MemberAvatar
															src={collaborator.user?.profileImage}
															initial={getDisplayLabel(collaborator.user || { id: collaborator.userId }).slice(0, 1).toUpperCase()}
															className={styles.memberAvatar}
															fallbackClassName={styles.memberAvatarFallback}
														/>
														<span className={`${styles.badge} ${styles.badgeAccepted}`}>{t('share.statusAccepted')}</span>
													</div>
													<div className={styles.rowCopy}>
														<div className={styles.rowPrimary}>
															{getDisplayLabel(collaborator.user || { id: collaborator.userId })}
															{collaborator.user?.isSupporter ? (
																<FontAwesomeIcon icon={faHeart} className={styles.supporterHeart} title="Supporter" />
															) : null}
														</div>
														<div className={styles.rowSecondary}>{collaborator.user?.email || renderNoteRole(collaborator.role, t)}</div>
														{isWorkspaceInheritedCollaborator(collaborator) ? <div className={styles.rowTertiary}>{t('share.inheritedWorkspaceAccess')}</div> : null}
													</div>
												</div>
												{snapshot.canManage && !isWorkspaceInheritedCollaborator(collaborator) ? (
													<div className={styles.memberActions}>
														<select className={`${styles.compactSelect} ${styles.memberRoleSelect}`} value={collaborator.role} onChange={(event) => void handleRoleChange(collaborator.id, collaborator.userId, event.target.value === 'VIEWER' ? 'VIEWER' : 'EDITOR')} disabled={busy || loading}>
															<option value="EDITOR">{t('share.roleEditor')}</option>
															<option value="VIEWER">{t('share.roleViewer')}</option>
														</select>
														<button type="button" className={`${styles.secondaryButton} ${styles.memberRemoveButton}`} onClick={() => void handleRevoke(collaborator.id)} disabled={busy || loading}>
															{busy ? t('common.loading') : t('share.revoke')}
														</button>
													</div>
												) : null}
											</div>
										))}
									</div>
								</div>
							</div>
						</div>
					</div>
				</section>
			</div>
			{shareQrModalOpen && shareLink ? (
				<div className={styles.qrModalOverlay} role="presentation" onClick={() => setShareQrModalOpen(false)}>
					<section className={styles.qrModal} role="dialog" aria-modal="true" aria-label={t('share.linkSectionTitle')} onClick={(event) => event.stopPropagation()}>
						<header className={styles.qrModalHeader}>
							<div className={styles.titleBlock}>
								<h3 className={styles.title}>{t('share.linkSectionTitle')}</h3>
								<p className={styles.subtitle}>{resolvedNoteTitle}</p>
							</div>
							<button type="button" className={styles.iconButton} onClick={() => setShareQrModalOpen(false)} aria-label={t('common.close')}>
								✕
							</button>
						</header>
						<div className={styles.qrModalBody}>
							<div className={styles.metaRow}>
								<span className={styles.badge}>{renderNoteRole(shareLink.permission, t)}</span>
								{shareLink.expiresAt ? <span className={styles.rowMeta}>{t('share.expiresAt')}: {formatExpiry(shareLink.expiresAt)}</span> : null}
							</div>
							{shareLink.shareUrl ? <div className={styles.linkValue}>{shareLink.shareUrl}</div> : <div className={styles.info}>{t('share.linkQueued')}</div>}
							{shareLink.unchecked ? <div className={styles.info}>{t('share.linkUnchecked')}</div> : null}
							{shareQrDataUrl ? (
								<div className={styles.qrCard}>
									<img className={styles.qrImage} src={shareQrDataUrl} alt={t('share.qrAlt')} />
								</div>
							) : null}
							<div className={styles.qrModalActions}>
								<button type="button" className={styles.primaryButton} onClick={() => void handleCopyShareLink()} disabled={!shareLink.shareUrl || busy}>
									{t('share.copy')}
								</button>
								<button type="button" className={styles.primaryButton} onClick={() => void handleGenerateShareLink()} disabled={busy || sharingNotYet || !shareRole}>
									{busy ? t('common.loading') : t('share.refresh')}
								</button>
								<button type="button" className={styles.secondaryButton} onClick={() => setShareQrModalOpen(false)}>
									{t('common.close')}
								</button>
							</div>
						</div>
					</section>
				</div>
			) : null}
		</>
	);
}
