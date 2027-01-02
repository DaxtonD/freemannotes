import React from 'react';
import { useBodyScrollLock } from '../../core/useBodyScrollLock';
import { BackButtonTargetProvider, useBackButtonLayer, useBackButtonTarget } from '../../core/backButtonLayer';
import { WORKSPACE_CREATE_HISTORY_KEY } from '../../core/overlayHistory';
import { getDeviceId } from '../../core/deviceId';
import { readCachedAppLock } from '../../core/appLock';
import { canManageWorkspace, getWorkspaceRoleLabelKey, normalizeWorkspaceRole, type WorkspaceRole } from '../../core/workspaceRoles';
import {
	cacheActiveWorkspaceSelection,
	cacheWorkspaceDetails,
	cacheWorkspaceSnapshot,
	queueOfflineWorkspaceCreate,
	queueOfflineWorkspaceDelete,
	queueOfflineWorkspaceRename,
	removeCachedWorkspace,
	readCachedWorkspaceSnapshot,
} from '../../core/workspaceMetadataStore';
import { getWorkspaceDisplayName, isPersonalWorkspace } from '../../core/workspaceDisplay';
import { fetchWithTimeout } from '../../core/network';
import { deleteWorkspaceOnServer } from '../../core/workspaceDelete';
import { checkCryptoSupport } from '../../core/crypto/primitives';
import { deviceKeyStore } from '../../core/e2ee/keyStore';
import { hasEncryptionKeysHere } from '../../core/e2ee/workspaceKeys';
import { fetchOwnEncryptionStatus, sendEncryptedCreate } from '../../core/e2ee/encryptedWorkspaceApi';
import { rememberEncryptedWorkspaces } from '../../core/e2ee/encryptedWorkspaceSet';
import { getEncryptedWorkspacesEnabled } from '../../core/instanceConfig';
import { announceKeysChanged } from '../../core/e2ee/keysHere';
import { EncryptedWorkspaceSteps, type FirstTimeState } from '../Encryption/EncryptedWorkspaceSteps';
import { EncryptedWorkspaceReady } from '../Encryption/EncryptedWorkspaceReady';
import { markEncryptionAskedAboutPush, shouldAskAboutPushInFlow } from '../../core/pushHere';
import { WorkspaceRow } from './WorkspaceRow';
import styles from './WorkspaceSwitcherModal.module.css';

// The Workspaces window. One card per workspace: tap it to open it, and everything else (rename,
// export, delete) is under its own More. One "New workspace" button at the bottom opens a screen of
// its own, where encrypted workspaces will add their switch. Full-screen on a phone, so nothing
// resizes under the keyboard; a centred dialog on a computer. (Refreshed 2026-12-26 from a row of
// four buttons on every workspace, which "doesn't read well".)

export type WorkspaceListItem = {
	id: string;
	name: string;
	role: WorkspaceRole;
	ownerUserId?: string | null;
	ownerName?: string | null;
	ownerEmail?: string | null;
	ownerProfileImage?: string | null;
	systemKind?: string | null;
	encrypted?: boolean;
	createdAt: string;
	updatedAt?: string;
	pendingSync?: boolean;
	pendingSyncKind?: 'create' | 'delete' | null;
};

type ListResponse = {
	activeWorkspaceId: string | null;
	workspaces: WorkspaceListItem[];
};

type Props = {
	isOpen: boolean;
	onClose: () => void;
	t: (key: string) => string;
	authUserId: string | null;
	onWorkspaceActivated: (workspaceId: string) => void;
	/**
	 * Called immediately before the DELETE request is sent so the parent can
	 * suppress the metadata-WebSocket echo that will arrive on the same connection
	 * shortly after the response — before the fetch Promise resolves.
	 */
	onBeforeWorkspaceDelete?: (workspaceId: string) => void;
	onWorkspaceDeleted?: (deletedWorkspaceId: string, nextActiveWorkspaceId: string | null) => void;
	onActiveWorkspaceRenamed?: () => void;
	/**
	 * Called just before the optimistic workspace switch so the parent can
	 * disable WebSocket sync while the server session hasn't been updated yet.
	 */
	onBeforeWorkspaceActivated?: (workspaceId: string) => void;
	/**
	 * Called once the background server-activation POST succeeds, so the parent
	 * can re-enable WebSocket sync once the session cookie is up-to-date.
	 */
	onWorkspaceActivationComplete?: (workspaceId: string) => void;
	/** An encrypted workspace was just made here (or queued): its rooms must use the relay from now on. */
	onEncryptedWorkspaceCreated?: (workspaceId: string) => void;
};

function mapWorkspaces(value: unknown): WorkspaceListItem[] {
	if (!Array.isArray(value)) return [];
	return value
		.map<WorkspaceListItem | null>((entry) => {
			if (!entry || typeof entry !== 'object') return null;
			const workspace = entry as Record<string, unknown>;
			const id = typeof workspace.id === 'string' ? workspace.id : '';
			if (!id) return null;
			return {
				id,
				name: typeof workspace.name === 'string' ? workspace.name : '',
				role: normalizeWorkspaceRole(workspace.role),
				ownerUserId: typeof workspace.ownerUserId === 'string' ? workspace.ownerUserId : null,
				ownerName: typeof workspace.ownerName === 'string' ? workspace.ownerName : null,
				ownerEmail: typeof workspace.ownerEmail === 'string' ? workspace.ownerEmail : null,
				ownerProfileImage: typeof workspace.ownerProfileImage === 'string' ? workspace.ownerProfileImage : null,
				systemKind: typeof workspace.systemKind === 'string' ? workspace.systemKind.toUpperCase() : null,
				encrypted: workspace.encrypted === true,
				createdAt: typeof workspace.createdAt === 'string' ? workspace.createdAt : new Date(0).toISOString(),
				updatedAt: typeof workspace.updatedAt === 'string' ? workspace.updatedAt : typeof workspace.createdAt === 'string' ? workspace.createdAt : new Date(0).toISOString(),
			};
		})
		.filter((workspace): workspace is WorkspaceListItem => Boolean(workspace));
}

function getWorkspaceRole(workspaces: readonly WorkspaceListItem[], workspaceId: string): WorkspaceRole | null {
	const match = workspaces.find((workspace) => workspace.id === workspaceId);
	return match ? match.role : null;
}

function getWorkspaceRoleLabel(role: WorkspaceListItem['role'], t: Props['t']): string {
	return t(getWorkspaceRoleLabelKey(role));
}

/** The line under a workspace's name: "Open now · Owner", "Editor, owned by Kathy", and so on. */
function describeWorkspace(workspace: WorkspaceListItem, isActive: boolean, authUserId: string | null, t: Props['t']): string {
	const parts: string[] = [];
	if (isActive) parts.push(t('workspace.openNow'));
	if (workspace.systemKind === 'SHARED_WITH_ME') {
		parts.push(t('workspace.sharedWithMeHint'));
	} else if (!isPersonalWorkspace(workspace)) {
		// Personal is always yours, so its role says nothing.
		const role = getWorkspaceRoleLabel(workspace.role, t);
		const someoneElses = Boolean(workspace.ownerUserId) && workspace.ownerUserId !== authUserId;
		const owner = (workspace.ownerName || '').trim() || (workspace.ownerEmail || '').trim();
		parts.push(
			!someoneElses
				? role
				: owner
					? t('workspace.roleOwnedBy').replace('{role}', role).replace('{name}', owner)
					: t('workspace.roleOwnedByUnknown').replace('{role}', role),
		);
	}
	if (workspace.encrypted) parts.push(t('workspace.encrypted'));
	if (workspace.pendingSync) parts.push(t('workspace.pendingSync'));
	return parts.join(' · ');
}

function isProtectedWorkspace(workspace: WorkspaceListItem, t: Props['t']): boolean {
	if (workspace.systemKind === 'SHARED_WITH_ME') return true;
	return getWorkspaceDisplayName(workspace, t) === t('workspace.personal');
}

function createWorkspaceId(): string {
	// Offline-create branch needs a stable client-generated ID so the optimistic row,
	// the queued mutation, and the eventual server replay all refer to the same workspace.
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return crypto.randomUUID();
	}
	return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
		const random = Math.random() * 16 | 0;
		const value = ch === 'x' ? random : (random & 0x3) | 0x8;
		return value.toString(16);
	});
}

function normalizeWorkspaceNameKey(name: string): string {
	return name.trim().toLocaleLowerCase();
}

function isReservedWorkspaceName(name: string, t: Props['t']): boolean {
	// Match against the user-facing labels as well as the legacy stored forms so
	// built-in workspaces cannot be recreated under a cosmetic alias.
	const normalized = normalizeWorkspaceNameKey(name);
	if (!normalized) return false;
	if (normalized === normalizeWorkspaceNameKey(t('workspace.personal'))) return true;
	if (normalized === normalizeWorkspaceNameKey(t('workspace.sharedWithMe'))) return true;
	if (/^personal \([0-9a-f-]{36}\)$/i.test(name.trim())) return true;
	if (/^shared with me \([0-9a-f-]{36}\)$/i.test(name.trim())) return true;
	return false;
}

function hasDuplicateWorkspaceName(
	workspaces: readonly WorkspaceListItem[],
	name: string,
	t: Props['t'],
	excludeWorkspaceId?: string | null
): boolean {
	const normalized = normalizeWorkspaceNameKey(name);
	if (!normalized) return false;
	if (isReservedWorkspaceName(name, t)) return true;
	return workspaces.some((workspace) => {
		if (excludeWorkspaceId && workspace.id === excludeWorkspaceId) return false;
		// Compare both raw stored names and normalized display labels so legacy system
		// workspace names still block duplicates in the modal.
		if (normalizeWorkspaceNameKey(workspace.name) === normalized) return true;
		return normalizeWorkspaceNameKey(getWorkspaceDisplayName(workspace, t)) === normalized;
	});
}

async function fetchJson<T>(input: RequestInfo | URL, init: RequestInit = {}): Promise<T> {
	// Switching workspaces is the whole point of this modal — it should not be able to
	// hang forever because bare fetch() doesn't know how to give up on a dead connection.
	const res = await fetchWithTimeout(input, { credentials: 'include', ...init, timeoutMs: 8000 });
	const contentType = String(res.headers.get('content-type') || '').toLowerCase();
	const body = contentType.includes('application/json') ? await res.json().catch(() => null) : null;
	if (!res.ok) {
		const message = body && typeof body.error === 'string' ? body.error : `Request failed (${res.status})`;
		const error = new Error(message) as Error & { status?: number };
		error.status = res.status;
		throw error;
	}
	return body as T;
}

// "Couldn't reach the server", as opposed to "the server said no". The browser's online flag can't
// tell: wifi with no internet, a server that's down or a phone between towers all read as online.
// So a request that fails at the network (TypeError, the "Failed to fetch" people were shown),
// runs out of time (fetchWithTimeout throws an AbortError) or meets a gateway error is treated as
// offline, and the change is queued exactly as when the browser admits it's offline. Every queued
// change is safe to send twice: a create carries its id, a rename repeats, and a delete that already
// happened comes back 404, which the replay counts as done.
function isServerUnreachable(error: unknown): boolean {
	if (error instanceof TypeError) return true;
	if ((error as { name?: unknown } | null)?.name === 'AbortError') return true;
	const status = (error as { status?: number } | null)?.status;
	return status === 502 || status === 503 || status === 504;
}

export function WorkspaceSwitcherModal(props: Props): React.JSX.Element | null {
	useBodyScrollLock(props.isOpen, { disableTouchAction: false });
	const deviceId = React.useMemo(() => getDeviceId(), []);
	// A change being sent (create, rename, delete).
	const [busy, setBusy] = React.useState(false);
	// The list being refreshed from the server. Changes wait for it (a late answer could land on top
	// of them), but opening a workspace doesn't: on a slow connection that wait was up to 8 seconds
	// of a list you could see and not use.
	const [refreshing, setRefreshing] = React.useState(false);
	const [error, setError] = React.useState<string | null>(null);
	const [activeWorkspaceId, setActiveWorkspaceId] = React.useState<string | null>(null);
	const [workspaces, setWorkspaces] = React.useState<readonly WorkspaceListItem[]>([]);
	const [createName, setCreateName] = React.useState('');
	const [renameId, setRenameId] = React.useState<string | null>(null);
	const [renameValue, setRenameValue] = React.useState('');
	// Whose More strip is open; one at a time.
	const [menuOpenId, setMenuOpenId] = React.useState<string | null>(null);
	// The New workspace screen, in place of the list.
	const [creating, setCreating] = React.useState(false);
	// "Encrypt it", off by default (decided 2026-12-26): an ordinary workspace stays one quick step.
	const [encryptOn, setEncryptOn] = React.useState(false);
	// Whether this server makes encrypted workspaces at all (ENCRYPTED_WORKSPACES; encryption isn't
	// finished, so it's off on production). Read when the window opens and again when New workspace
	// does, and held for that screen, so the switch can't turn up under a name being typed. Opening the
	// window starts the config load, so it's there by the time New workspace is tapped.
	const encryptionOffered = React.useMemo(() => getEncryptedWorkspacesEnabled(), [props.isOpen, creating]);
	// Read again each time Encrypt is switched, so a lock switched on meanwhile in Preferences counts.
	const lockOn = React.useMemo(() => (props.authUserId ? readCachedAppLock(props.authUserId).enabled : false), [props.authUserId, encryptOn]);
	// Whether this browser can make the keys at all; null until checked.
	const [cryptoSupported, setCryptoSupported] = React.useState<boolean | null>(null);
	// Whether this device already holds this person's keys (their phrase covers a new one).
	const [keysHere, setKeysHere] = React.useState(false);
	// Past the name: the encrypted workspace's own screens (EncryptedWorkspaceSteps).
	const [encryptedStep, setEncryptedStep] = React.useState<null | { hasKeysHere: boolean; firstTime: FirstTimeState }>(null);
	const [checkingEncryption, setCheckingEncryption] = React.useState(false);
	const [making, setMaking] = React.useState<null | 'keys' | 'workspace'>(null);
	// "Family is ready", with the ask to turn on notifications: only when this device would be asked
	// (plan decision 65). Otherwise making one ends on the list as before.
	const [readyName, setReadyName] = React.useState<string | null>(null);
	// Why Make didn't go through for the account's first encrypted workspace, said on the check screen
	// (plan decision 63): no connection (it's never queued), or the password's pass ran out.
	const [makeProblem, setMakeProblem] = React.useState<null | 'connection' | 'password'>(null);

	const load = React.useCallback(async () => {
		setRefreshing(true);
		setError(null);
		let hasCachedWorkspaces = false;
		if (props.authUserId) {
			// Cache-first paint: show the last known workspace list immediately, then refresh
			// from the server when online so the modal stays responsive during startup.
			const cached = await readCachedWorkspaceSnapshot(props.authUserId, deviceId);
			if (cached.workspaces.length > 0) {
				hasCachedWorkspaces = true;
				setActiveWorkspaceId(cached.activeWorkspaceId);
				setWorkspaces(cached.workspaces);
			}
		}
		if (typeof navigator !== 'undefined' && navigator.onLine === false) {
			setRefreshing(false);
			return;
		}
		try {
			const data = await fetchJson<ListResponse>(
				`/api/workspaces?deviceId=${encodeURIComponent(deviceId)}`
			);
			const nextWorkspaces = mapWorkspaces(data.workspaces);
			const nextActiveWorkspaceId = typeof data.activeWorkspaceId === 'string' ? data.activeWorkspaceId : null;
			if (props.authUserId) {
				await cacheWorkspaceSnapshot({
					userId: props.authUserId,
					deviceId,
					activeWorkspaceId: nextActiveWorkspaceId,
					workspaces: nextWorkspaces.map((workspace) => ({
						id: workspace.id,
						name: workspace.name,
						role: workspace.role,
						ownerUserId: workspace.ownerUserId ?? null,
						ownerName: workspace.ownerName ?? null,
						ownerEmail: workspace.ownerEmail ?? null,
						ownerProfileImage: workspace.ownerProfileImage ?? null,
						systemKind: workspace.systemKind ?? null,
						encrypted: workspace.encrypted === true,
						createdAt: workspace.createdAt,
						updatedAt: workspace.updatedAt ?? workspace.createdAt,
					})),
				});
				const merged = await readCachedWorkspaceSnapshot(props.authUserId, deviceId);
				setActiveWorkspaceId(merged.activeWorkspaceId);
				setWorkspaces(merged.workspaces);
			} else {
				setActiveWorkspaceId(nextActiveWorkspaceId);
				setWorkspaces(nextWorkspaces);
			}
		} catch (err) {
			if (!hasCachedWorkspaces) {
				setError(err instanceof Error ? err.message : props.t('workspace.loadFailed'));
			}
		} finally {
			setRefreshing(false);
		}
	}, [deviceId, props.authUserId, props.t]);

	React.useEffect(() => {
		if (!props.isOpen) return;
		void load();
	}, [props.isOpen, load]);

	React.useEffect(() => {
		if (props.isOpen) return;
		setError(null);
		setCreateName('');
		setRenameId(null);
		setRenameValue('');
		setMenuOpenId(null);
		setCreating(false);
		setEncryptOn(false);
		setEncryptedStep(null);
		setMaking(null);
		// Closed from the ready screen: that was its answer too.
		setReadyName((current) => {
			if (current !== null) markEncryptionAskedAboutPush(deviceId);
			return null;
		});
	}, [props.isOpen, deviceId]);

	// Asked once, when New workspace first opens: older browsers lack X25519 or Ed25519 in WebCrypto,
	// and the switch then stays in place, greyed, saying so.
	React.useEffect(() => {
		if (!creating || cryptoSupported !== null) return;
		let cancelled = false;
		void checkCryptoSupport()
			.then((result) => {
				if (!cancelled) setCryptoSupported(result.ok);
			})
			.catch(() => {
				if (!cancelled) setCryptoSupported(false);
			});
		return () => {
			cancelled = true;
		};
	}, [creating, cryptoSupported]);

	// Read each time New workspace opens: it decides the line under the switch.
	React.useEffect(() => {
		if (!creating || !props.authUserId) return;
		let cancelled = false;
		void hasEncryptionKeysHere(deviceKeyStore(), props.authUserId)
			.then((yes) => {
				if (!cancelled) setKeysHere(yes);
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, [creating, props.authUserId]);

	const leaveCreate = React.useCallback(() => {
		setCreating(false);
		setCreateName('');
		setError(null);
		setEncryptOn(false);
		setEncryptedStep(null);
		setMaking(null);
		setMakeProblem(null);
	}, []);

	// The phone's Back button on New workspace goes back a screen instead of closing the whole window
	// (core/backButtonLayer.ts): from the name to the list, as Cancel does, and through the encrypted
	// workspace's screens one at a time, as their own Back buttons do (they say so themselves).
	// Ignored while something is being sent or checked.
	const createBack = useBackButtonLayer(WORKSPACE_CREATE_HISTORY_KEY, props.isOpen && creating, leaveCreate);
	useBackButtonTarget(creating && !encryptedStep ? leaveCreate : null, busy || checkingEncryption, createBack.targetRef);

	// Before anyone's first encrypted workspace, ask the server whether they already have keys made
	// elsewhere (decision 41). The answer decides screen 2's state; nothing is made yet.
	const checkFirstTime = React.useCallback(async (): Promise<FirstTimeState> => {
		if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
		try {
			const status = await fetchOwnEncryptionStatus();
			return status.hasIdentity ? 'elsewhere' : 'ready';
		} catch {
			return typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'check-failed';
		}
	}, []);

	const continueEncrypted = React.useCallback(async () => {
		if (busy || refreshing || checkingEncryption || !props.authUserId) return;
		const nextName = createName.trim();
		if (hasDuplicateWorkspaceName(workspaces, nextName, props.t)) {
			setError(props.t('workspace.duplicateName'));
			return;
		}
		setError(null);
		setCheckingEncryption(true);
		try {
			const hasKeysHere = await hasEncryptionKeysHere(deviceKeyStore(), props.authUserId);
			const firstTime: FirstTimeState = hasKeysHere ? 'ready' : await checkFirstTime();
			setEncryptedStep({ hasKeysHere, firstTime });
		} catch {
			setError(props.t('encrypt.keysUnavailable'));
		} finally {
			setCheckingEncryption(false);
		}
	}, [busy, checkFirstTime, checkingEncryption, createName, props.authUserId, props.t, refreshing, workspaces]);

	const retryFirstTimeCheck = React.useCallback(async () => {
		if (!encryptedStep || encryptedStep.hasKeysHere) return;
		const firstTime = await checkFirstTime();
		setEncryptedStep((current) => (current ? { ...current, firstTime } : current));
	}, [checkFirstTime, encryptedStep]);

	// Offline on screen 2 the first time: coming back online makes Continue work, where they're looking.
	React.useEffect(() => {
		if (!encryptedStep || encryptedStep.hasKeysHere || encryptedStep.firstTime !== 'offline') return;
		const onOnline = () => void retryFirstTimeCheck();
		window.addEventListener('online', onOnline);
		return () => window.removeEventListener('online', onOnline);
	}, [encryptedStep, retryFirstTimeCheck]);

	// The first one's Make couldn't get through: it works again when the connection comes back.
	React.useEffect(() => {
		if (makeProblem !== 'connection') return;
		const onOnline = () => setMakeProblem(null);
		window.addEventListener('online', onOnline);
		return () => window.removeEventListener('online', onOnline);
	}, [makeProblem]);

	// One of their encrypted workspaces, for screen 2b's "the phrase you saved for Work". One phrase
	// covers every encrypted workspace a person is in (decision 21), so any of them will do.
	const coveredBy = React.useMemo(() => {
		const encrypted = workspaces.find((workspace) => workspace.encrypted);
		return encrypted ? getWorkspaceDisplayName(encrypted, props.t) : null;
	}, [props.t, workspaces]);

	const makeEncryptedWorkspace = React.useCallback(
		async (phraseWords: string[] | null, setupGrant: string | null) => {
			if (busy || !props.authUserId) return;
			const userId = props.authUserId;
			const name = createName.trim();
			// The id is chosen here, not by the server: every key is bound to it before anything is sent.
			const workspaceId = createWorkspaceId();
			// On the device's list before anything else, so none of its rooms could ever open over /yjs.
			// A create that's refused leaves an id nothing uses, which is harmless.
			rememberEncryptedWorkspaces([workspaceId], userId);
			setBusy(true);
			setError(null);
			setMakeProblem(null);
			setMaking(phraseWords ? 'keys' : 'workspace');
			try {
				const outcome = await sendEncryptedCreate({
					store: deviceKeyStore(),
					userId,
					workspaceId,
					name,
					appDeviceId: deviceId,
					phraseWords,
					setupGrant,
				});
				// Keys were made here (or, refused, taken away again): every screen that depends on
				// them asks afresh. Without this a device's first encrypted workspace showed as locked,
				// "this device doesn't have its keys", until the page was reloaded (browser run 2026-12-27).
				announceKeysChanged();
				if (outcome.kind === 'created' || outcome.kind === 'unreachable') {
					props.onEncryptedWorkspaceCreated?.(workspaceId);
					if (shouldAskAboutPushInFlow(deviceId)) setReadyName(name);
				}
				if (outcome.kind === 'created') {
					const [created] = mapWorkspaces([outcome.workspace]);
					if (created) await cacheWorkspaceDetails({ workspace: { ...created, encrypted: true }, userId, role: 'OWNER' });
					leaveCreate();
					await load();
					return;
				}
				if (outcome.kind === 'unreachable') {
					// The keys are on this device already; the request waits in the queue and the
					// workspace is usable now (screen 4: "it works offline too").
					const now = new Date().toISOString();
					await queueOfflineWorkspaceCreate({
						userId,
						deviceId,
						workspace: { id: workspaceId, name, ownerUserId: userId, encrypted: true, createdAt: now, updatedAt: now },
						role: 'OWNER',
					});
					leaveCreate();
					const merged = await readCachedWorkspaceSnapshot(userId, deviceId);
					setActiveWorkspaceId(merged.activeWorkspaceId);
					setWorkspaces(merged.workspaces);
					return;
				}
				// The first one: nothing was made, and the check screen says why, with the words still on it.
				if (outcome.kind === 'needs-connection' || outcome.kind === 'password-needed') {
					setMakeProblem(outcome.kind === 'needs-connection' ? 'connection' : 'password');
					return;
				}
				if (outcome.kind === 'identity-exists') {
					// Made on another device since the check: nothing was made. The keys made here are gone,
					// unless a workspace made offline still uses them (kept: setting the device up carries it
					// over, so that's where this points). Back to the name, saying why.
					setEncryptedStep(null);
					setError(props.t(outcome.kept ? 'encrypt.identityExistsKept' : 'encrypt.identityExists'));
					return;
				}
				if (outcome.kind === 'refused' && outcome.code === 'ENCRYPTION_OFF') {
					// The server stopped making encrypted workspaces since this device last asked. Nothing
					// was made; back to the name, where an ordinary one is one tap away.
					setEncryptedStep(null);
					setEncryptOn(false);
					setError(props.t('encrypt.switchedOff'));
					return;
				}
				setError(
					outcome.kind === 'refused'
						? outcome.message
						: outcome.kind === 'recovery-changed'
							? props.t('encrypt.recoveryChanged')
							: props.t('encrypt.keysUnavailable'),
				);
			} catch {
				setError(props.t('encrypt.keysUnavailable'));
			} finally {
				setMaking(null);
				setBusy(false);
			}
		},
		[busy, createName, deviceId, leaveCreate, load, props.authUserId, props.t]
	);


	const activateWorkspace = React.useCallback(
		async (workspaceId: string) => {
			if (busy) return;
			// Tapping the one that's already open: there's nothing to switch, so just go back to it.
			if (activeWorkspaceId && workspaceId === activeWorkspaceId) {
				props.onClose();
				return;
			}

			// ── Offline-first: switch immediately, confirm with server in background ──
			//
			// We always switch the UI straight away using the locally-cached workspace
			// data so the user sees their notes within milliseconds (IDB hydration),
			// regardless of network quality. The server /activate call is sent in the
			// background and is only used to update the session cookie so that WebSocket
			// connections to the new workspace are authorised. WS sync is disabled until
			// that call succeeds to prevent "forbidden namespace" errors.

			// Step 1: Disable WS before switching room namespaces.
			props.onBeforeWorkspaceActivated?.(workspaceId);

			// Step 2: Update local cache and switch the view immediately.
			if (props.authUserId) {
				await cacheActiveWorkspaceSelection({
					userId: props.authUserId,
					deviceId,
					activeWorkspaceId: workspaceId,
				});
			}
			setActiveWorkspaceId(workspaceId);
			props.onWorkspaceActivated(workspaceId);
			props.onClose();

			// Step 3: Offline — no WS needed, nothing else to do.
			if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

			// Step 4: Background server activation with retries.
			// The modal is already closed here; callbacks land in App.tsx safely.
			void (async () => {
				for (let attempt = 0; attempt < 3; attempt++) {
					try {
						await fetchJson<{ activeWorkspaceId: string }>(
							`/api/workspaces/${encodeURIComponent(workspaceId)}/activate`,
							{
								method: 'POST',
								headers: { 'Content-Type': 'application/json' },
								body: JSON.stringify({ deviceId }),
							}
						);
						// Session cookie updated — safe to re-enable WS.
						props.onWorkspaceActivationComplete?.(workspaceId);
						return;
					} catch {
						if (attempt < 2) {
							// Back off before retrying (2 s, then 4 s).
							await new Promise<void>((resolve) => {
								window.setTimeout(resolve, 2000 * (attempt + 1));
							});
						}
					}
				}
				// All retries exhausted — WS unavailable until the app
				// is reloaded or the user re-switches to this workspace.
			})();
		},
		[activeWorkspaceId, busy, deviceId, props]
	);

	const createWorkspace = React.useCallback(async () => {
		if (busy || refreshing) return;
		const nextName = createName.trim();
		if (hasDuplicateWorkspaceName(workspaces, nextName, props.t)) {
			setError(props.t('workspace.duplicateName'));
			return;
		}
		// One id for this create's whole life: sent with the request, and kept by the queue if the
		// server can't be reached. A request that got through but whose answer was lost then replays
		// as this same workspace (the server hands back the one it already has), not a second one.
		const workspaceId = createWorkspaceId();
		const queueCreate = async (userId: string): Promise<void> => {
			// Materialize the row locally and queue the create for replay on the next online
			// transition instead of blocking on the server.
			const now = new Date().toISOString();
			const workspace: WorkspaceListItem = {
				id: workspaceId,
				name: nextName || props.t('workspace.unnamed'),
				role: 'OWNER',
				ownerUserId: userId,
				createdAt: now,
				updatedAt: now,
				pendingSync: true,
				pendingSyncKind: 'create',
			};
			await queueOfflineWorkspaceCreate({
				userId,
				deviceId,
				workspace,
				role: 'OWNER',
			});
			setCreateName('');
			setCreating(false);
			const merged = await readCachedWorkspaceSnapshot(userId, deviceId);
			setActiveWorkspaceId(merged.activeWorkspaceId);
			setWorkspaces(merged.workspaces);
		};
		if (typeof navigator !== 'undefined' && navigator.onLine === false) {
			if (!props.authUserId) {
				setError(props.t('workspace.createFailed'));
				return;
			}
			await queueCreate(props.authUserId);
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const data = await fetchJson<{ workspace: WorkspaceListItem }>(`/api/workspaces`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ id: workspaceId, name: nextName }),
			});
			if (data.workspace) {
				await cacheWorkspaceDetails({ workspace: data.workspace, userId: props.authUserId, role: 'OWNER' });
			}
			setCreateName('');
			setCreating(false);
			await load();
		} catch (err) {
			if (isServerUnreachable(err) && props.authUserId) {
				await queueCreate(props.authUserId);
			} else {
				setError(err instanceof Error ? err.message : props.t('workspace.createFailed'));
			}
		} finally {
			setBusy(false);
		}
	}, [busy, createName, load, props, refreshing, workspaces]);

	const renameWorkspace = React.useCallback(
		async (workspaceId: string) => {
			if (busy || refreshing) return;
			const nextName = renameValue.trim();
			if (!nextName) {
				setError(props.t('workspace.renameInvalid'));
				return;
			}
			if (hasDuplicateWorkspaceName(workspaces, nextName, props.t, workspaceId)) {
				setError(props.t('workspace.duplicateName'));
				return;
			}

			// Queue the rename and update the cached workspace records now, so the new name shows
			// straight away without waiting for the next successful server round-trip.
			const queueRename = async (userId: string): Promise<void> => {
				await queueOfflineWorkspaceRename({
					userId,
					deviceId: getDeviceId(),
					workspaceId,
					nextName,
					ownerUserId: userId,
					role: getWorkspaceRole(workspaces, workspaceId),
				});
				setRenameId(null);
				setRenameValue('');
				await load();
			};
			const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
			if (isOffline) {
				if (!props.authUserId) {
					setError(props.t('workspace.renameFailed'));
					return;
				}
				await queueRename(props.authUserId);
				return;
			}

			setBusy(true);
			setError(null);
			try {
				const data = await fetchJson<{ workspace: WorkspaceListItem }>(`/api/workspaces/${encodeURIComponent(workspaceId)}`,
					{
						method: 'PATCH',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ name: nextName }),
					}
				);
				if (data.workspace) {
					await cacheWorkspaceDetails({
						workspace: data.workspace,
						userId: props.authUserId,
						role: getWorkspaceRole(workspaces, workspaceId),
					});
				}
				setRenameId(null);
				setRenameValue('');
				await load();
				if (activeWorkspaceId && workspaceId === activeWorkspaceId) {
					props.onActiveWorkspaceRenamed?.();
				}
			} catch (err) {
				if (isServerUnreachable(err) && props.authUserId) {
					await queueRename(props.authUserId);
				} else {
					setError(err instanceof Error ? err.message : props.t('workspace.renameFailed'));
				}
			} finally {
				setBusy(false);
			}
		},
		[activeWorkspaceId, busy, load, props, refreshing, renameValue, workspaces]
	);

	const deleteWorkspace = React.useCallback(
		async (workspace: WorkspaceListItem) => {
			if (busy || refreshing) return;
			if (isProtectedWorkspace(workspace, props.t)) return;
			if (typeof navigator !== 'undefined' && navigator.onLine === false) {
				if (!props.authUserId) {
					setError(props.t('workspace.deleteFailed'));
					return;
				}
			}
			const confirmed = typeof window === 'undefined'
				? true
				: window.confirm(`${props.t('workspace.deleteConfirm')} "${getWorkspaceDisplayName(workspace, props.t)}"?`);
			if (!confirmed) return;

			// Hide the workspace immediately, persist the next active selection locally, and let
			// App replay the delete request once the server can be reached.
			const queueDelete = async (userId: string): Promise<void> => {
				const remaining = workspaces.filter((entry) => entry.id !== workspace.id);
				const nextActiveWorkspaceId = activeWorkspaceId === workspace.id ? (remaining[0]?.id ?? null) : activeWorkspaceId;
				await queueOfflineWorkspaceDelete({
					userId,
					deviceId,
					workspaceId: workspace.id,
					workspaceName: workspace.name,
					ownerUserId: workspace.ownerUserId ?? userId,
					role: workspace.role,
				});
				await removeCachedWorkspace({
					workspaceId: workspace.id,
					userId,
					deviceId,
				});
				await cacheActiveWorkspaceSelection({
					userId,
					deviceId,
					activeWorkspaceId: nextActiveWorkspaceId,
				});
				setWorkspaces(remaining);
				setActiveWorkspaceId(nextActiveWorkspaceId);
				props.onWorkspaceDeleted?.(workspace.id, nextActiveWorkspaceId);
				props.onClose();
			};
			if (typeof navigator !== 'undefined' && navigator.onLine === false) {
				await queueDelete(props.authUserId!);
				return;
			}

			setBusy(true);
			setError(null);
			try {
				// Online-delete branch: ask the server to tombstone the workspace first, then
				// mirror that authoritative result into the local cache.
				//
				// Notify the parent BEFORE sending the request so it can register a
				// suppression guard for the metadata-WebSocket echo.  The server publishes
				// the echo right after issuing the HTTP response; on fast/local connections
				// the WebSocket message can arrive and be processed by the browser BEFORE
				// the fetch Promise resolves, creating a race where clearActiveWorkspaceState
				// disables WebSocket sync before the workspace switch completes.
				props.onBeforeWorkspaceDelete?.(workspace.id);
				const data = await deleteWorkspaceOnServer({ workspaceId: workspace.id, userId: props.authUserId ?? null, deviceId });
				setWorkspaces((prev) => prev.filter((entry) => entry.id !== workspace.id));
				setActiveWorkspaceId(data.activeWorkspaceId ?? null);
				setRenameId((current) => (current === workspace.id ? null : current));
				setRenameValue('');
				props.onWorkspaceDeleted?.(workspace.id, data.activeWorkspaceId ?? null);
				props.onClose();
			} catch (err) {
				if (isServerUnreachable(err) && props.authUserId) {
					await queueDelete(props.authUserId);
				} else {
					setError(err instanceof Error ? err.message : props.t('workspace.deleteFailed'));
				}
			} finally {
				setBusy(false);
			}
		},
		// activeWorkspaceId and workspaces were missing here, so the offline branch could pick the next
		// workspace from a stale list.
		[activeWorkspaceId, busy, deviceId, props, refreshing, workspaces]
	);

	// Sort order: Personal workspace first, then Shared-With-Me, then user-created
	// workspaces. Within the user-created group, the currently active workspace is
	// floated to the top so it's always visible without scrolling.
	// Personal is identified by its name pattern ("Personal (<userId>)"), NOT by
	// systemKind — it has systemKind: null in the database.
	const sortedWorkspaces = React.useMemo(() => {
		const personalWorkspace = workspaces.find(isPersonalWorkspace) || null;
		const sharedWorkspace = workspaces.find((workspace) => (workspace.systemKind || '').toUpperCase() === 'SHARED_WITH_ME') || null;
		const pinnedWorkspaceIds = new Set<string>();
		if (personalWorkspace) pinnedWorkspaceIds.add(personalWorkspace.id);
		if (sharedWorkspace) pinnedWorkspaceIds.add(sharedWorkspace.id);

		const remaining = workspaces.filter((workspace) => !pinnedWorkspaceIds.has(workspace.id));
		if (activeWorkspaceId) {
			const activeRemainingIndex = remaining.findIndex((workspace) => workspace.id === activeWorkspaceId);
			if (activeRemainingIndex > 0) {
				const [activeRemainingWorkspace] = remaining.splice(activeRemainingIndex, 1);
				remaining.unshift(activeRemainingWorkspace);
			}
		}

		return [
			...(personalWorkspace ? [personalWorkspace] : []),
			...(sharedWorkspace ? [sharedWorkspace] : []),
			...remaining,
		];
	}, [activeWorkspaceId, workspaces]);

	if (!props.isOpen) return null;

	const nameTyped = createName.trim().length > 0;

	return (
		<div className={styles.overlay} role="presentation" onClick={() => createBack.leaveThen(props.onClose)}>
			<section
				className={styles.modal}
				role="dialog"
				aria-modal="true"
				aria-label={creating ? props.t('workspace.newWorkspace') : props.t('workspace.title')}
				onClick={(e) => e.stopPropagation()}
			>
				{/* The header's button stays where it is on both screens: Close on the list, Cancel on New
				    workspace (back to the list). */}
				<header className={styles.header}>
					<h2 className={styles.title}>{creating ? props.t('workspace.newWorkspace') : props.t('workspace.title')}</h2>
					{creating ? (
						<button
							type="button"
							className={styles.headerButton}
							onClick={leaveCreate}
							disabled={busy}
						>
							{props.t('common.cancel')}
						</button>
					) : (
						<button type="button" className={styles.headerButton} onClick={props.onClose}>
							{props.t('common.close')}
						</button>
					)}
				</header>

				{error ? <div className={styles.error}>{error}</div> : null}

				{readyName !== null ? (
					<div className={styles.body}>
						<EncryptedWorkspaceReady
							t={props.t}
							name={readyName}
							onDone={() => {
								markEncryptionAskedAboutPush(deviceId);
								setReadyName(null);
							}}
						/>
					</div>
				) : creating && encryptedStep ? (
					<div className={styles.body}>
						<BackButtonTargetProvider value={createBack.targetRef}>
							<EncryptedWorkspaceSteps
								t={props.t}
								name={createName}
								hasKeysHere={encryptedStep.hasKeysHere}
								coveredBy={coveredBy}
								firstTime={encryptedStep.firstTime}
								making={making}
								makeProblem={makeProblem}
								onCancel={() => {
									setEncryptedStep(null);
									setError(null);
								}}
								onRetryCheck={() => void retryFirstTimeCheck()}
								onMake={(words, grant) => void makeEncryptedWorkspace(words, grant)}
							/>
						</BackButtonTargetProvider>
					</div>
				) : creating ? (
					<div className={styles.body}>
						<form
							className={styles.createForm}
							onSubmit={(event) => {
								event.preventDefault();
								if (!nameTyped) return;
								if (encryptOn && encryptionOffered) void continueEncrypted();
								else void createWorkspace();
							}}
						>
							<label htmlFor="new-workspace-name" className={styles.fieldLabel}>
								{props.t('workspace.nameLabel')}
							</label>
							<input
								id="new-workspace-name"
								className={styles.nameInput}
								value={createName}
								onChange={(e) => setCreateName(e.target.value)}
								placeholder={props.t('workspace.namePlaceholder')}
								disabled={busy || checkingEncryption}
								autoFocus
							/>
							{/* Switching it changes only the line under it and the button's words; nothing moves
							    (canvas screens 1b and 1c). Not there at all on a server that doesn't make encrypted
							    workspaces: the same on every visit, so nothing moves either. */}
							{encryptionOffered ? (
							<>
							<button
								type="button"
								role="switch"
								aria-checked={encryptOn}
								className={styles.encryptRow}
								onClick={() => setEncryptOn((on) => !on)}
								disabled={busy || checkingEncryption || cryptoSupported === false}
							>
								<span className={styles.encryptLabel}>{props.t('encrypt.switchLabel')}</span>
								<span className={styles.encryptState}>
									<span className={`${styles.encryptWord} ${encryptOn ? styles.encryptWordOn : ''}`}>
										{encryptOn ? props.t('encrypt.switchOn') : props.t('encrypt.switchOff')}
									</span>
									<span className={`${styles.toggle} ${encryptOn ? styles.toggleOn : ''}`} aria-hidden="true">
										<span className={styles.toggleThumb} />
									</span>
								</span>
							</button>
							<p className={`${styles.encryptLine} ${encryptOn ? styles.encryptLineOn : ''}`}>
								{cryptoSupported === false
									? props.t('encrypt.unsupported')
									: encryptOn
										? keysHere
											? props.t('encrypt.onLineCovered')
											: props.t('encrypt.onLine')
										: props.t('encrypt.offLine')}
								{/* Encrypting doesn't need the lock; it only makes getting back in quicker. Said in the
								    same line, so switching Encrypt still changes nothing but this line and the button. */}
								{encryptOn && cryptoSupported !== false && !lockOn ? ` ${props.t('encrypt.lockTip')}` : null}
							</p>
							</>
							) : null}
							{/* Right under the name, not at the bottom of the screen: on a phone the keyboard
							    covers the bottom. */}
							<button type="submit" className={styles.primaryButton} disabled={busy || refreshing || checkingEncryption || !nameTyped}>
								{busy
									? props.t('common.loading')
									: checkingEncryption
										? props.t('encrypt.checking')
										: encryptOn && encryptionOffered
											? props.t('encrypt.continue')
											: props.t('workspace.create')}
							</button>
						</form>
					</div>
				) : (
					<>
						<div className={styles.body}>
							{workspaces.length === 0 ? (
								<p className={styles.empty}>{props.t('workspace.none')}</p>
							) : (
								<ul className={styles.list} aria-label={props.t('workspace.listAria')}>
									{sortedWorkspaces.map((ws) => {
										const isActive = Boolean(activeWorkspaceId && ws.id === activeWorkspaceId);
										const displayName = getWorkspaceDisplayName(ws, props.t);
										return (
											<WorkspaceRow
												key={ws.id}
												workspaceId={ws.id}
												displayName={displayName}
												subText={describeWorkspace(ws, isActive, props.authUserId, props.t)}
												encrypted={ws.systemKind === 'SHARED_WITH_ME' ? null : ws.encrypted === true}
												isActive={isActive}
												menuOpen={menuOpenId === ws.id}
												// Not Personal or Shared with me: the server refuses Shared with me, and Personal is
												// recognised by its name, so renaming it would quietly make it deletable.
												canRename={canManageWorkspace(ws.role) && !isProtectedWorkspace(ws, props.t)}
												canDelete={ws.role === 'OWNER' && !isProtectedWorkspace(ws, props.t)}
												busy={busy}
												refreshing={refreshing}
												isRenaming={renameId === ws.id}
												renameValue={renameValue}
												t={props.t}
												onOpen={() => void activateWorkspace(ws.id)}
												onToggleMenu={() => {
													setMenuOpenId((current) => (current === ws.id ? null : ws.id));
													setRenameId(null);
													setRenameValue('');
												}}
												onStartRename={() => {
													// The strip closes: after saving or cancelling, the card is back as it was.
													setMenuOpenId(null);
													setRenameId(ws.id);
													setRenameValue(displayName);
												}}
												onRenameChange={setRenameValue}
												onRenameSave={() => void renameWorkspace(ws.id)}
												onRenameCancel={() => {
													setRenameId(null);
													setRenameValue('');
												}}
												onDelete={() => void deleteWorkspace(ws)}
											/>
										);
									})}
								</ul>
							)}
							<p className={styles.hint}>{props.t('workspace.listHint')}</p>
						</div>

						<footer className={styles.footer}>
							<button
								type="button"
								className={styles.primaryButton}
								onClick={() => {
									setCreating(true);
									setMenuOpenId(null);
									setRenameId(null);
									setRenameValue('');
									setError(null);
								}}
								disabled={busy}
							>
								{props.t('workspace.newWorkspace')}
							</button>
						</footer>
					</>
				)}
			</section>
		</div>
	);
}
