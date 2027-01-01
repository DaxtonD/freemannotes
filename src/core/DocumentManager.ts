import * as Y from 'yjs';
import { IndexeddbPersistence } from './yIndexeddb';
import { WebsocketProvider } from 'y-websocket';
import { EncryptedRoomConnection, type EncryptedRoomKeys } from './encryptedRelay/EncryptedRoomConnection';
import { deviceRelaySyncStateStore } from './encryptedRelay/relaySyncStateStore';
import { flushEncryptedWorkspace, whenStorageLoaded } from './encryptedRelay/encryptedWorkspaceFlush';
import { encryptedWorkspacesHere, isEncryptedWorkspaceHere, onEncryptedWorkspacesChanged, rememberEncryptedWorkspaces } from './e2ee/encryptedWorkspaceSet';
import { touchUpdatedAt, setNoteArchived, setNoteTrashed, readTrashState, setNoteCollection, setNoteLabelIds, readCollectionState, readDrawingLinkState, readLabelState } from './noteModel';
import { RICHTEXT_INTERNAL_ORIGIN } from './richText';
import { NOTE_ORDER_RECONCILE_ORIGIN } from './pendingNoteChanges';
import { COLLECTIONS_REGISTRY_DOC_ID, createCollection, readCollectionsFromDoc, type CollectionRecord } from '../services/collectionService';
import { LABELS_REGISTRY_DOC_ID, createLabel, readLabelsFromDoc, type LabelRecord } from '../services/labelService';
import {
	logClientEvent,
	getOrCreateNoteDebugSessionId,
	clearNoteDebugSession,
	getNoteDebugContext,
	peekNoteDebugContext,
	initIndexedDbDebugLogging,
} from './debugLogger';
import { EMPTY_MOVE_NOTE_METADATA_MAPPING, type MoveNoteMetadataIdPair, type MoveNoteMetadataMapping } from './noteMoveMetadata';
import { clearWorkspaceOfflineEdit, markWorkspaceOfflineEdit } from './workspaceOfflineEditMarkers';
import { compareConnectionRank, computeConnectionPool } from './roomConnectionPool';
import { FirstLoadQueue, type FirstLoadAnswer, type FirstLoadDeps } from './firstLoadQueue';
import { forgetStubAction, readStubAction, rememberStubAction, watchStubNote, type StubNoteAction } from './stubNoteWrites';
import {
	clearRoomOfflineEdit,
	hasRoomOfflineEdit,
	isRoomOfflineEditTrackingInitialised,
	markRoomOfflineEdit,
	markRoomOfflineEditTrackingInitialised,
	readRoomsWithOfflineEdits,
} from './roomOfflineEditMarkers';
import { recordSyncBreadcrumb } from './syncBreadcrumbs';
import { LIST_REFUSED_CLOSE_REASON, isUnscopedRoomName, namesAWorkspace } from './roomNames';
import {
	SYNC_CONFIRM_STATE_MESSAGE_TYPE,
	describeUncoveredClients,
	encodeSyncConfirmRequest,
	encodeSyncRepairUpdate,
	readSyncConfirmState,
	stateVectorCovers,
	type SyncConfirmDecoder,
} from './syncConfirm';
import {
	recordSyncDiagClose,
	recordSyncDiagRoomDestroyed,
	recordSyncDiagWatchdogRescue,
	recordSyncDiagError,
	recordSyncDiagIdbReady,
	recordSyncDiagConnectionIntent,
	recordSyncDiagLifecycle,
	recordSyncDiagEvent,
	setSyncDiagLiveCountsReader,
	recordSyncDiagRequested,
	recordSyncDiagStatus,
	recordSyncDiagSynced,
	recordSyncDiagWsCreated,
	setSyncDiagProviderStateReader,
} from './syncTimingDiagnostics';

const NOTES_REGISTRY_ID = '__notes_registry__';
const NOTES_LIST_KEY = 'notesList';
const NOTE_ORDER_KEY = 'noteOrder';

/**
 * How long the flush started on leaving an encrypted workspace keeps its relay connections open.
 * Nothing waits on it, so this is a cap on held sockets, not a correctness timer: a room's mark clears
 * only on the relay's acknowledgement, and anything not acknowledged when this runs out stays marked
 * for the next flush (a reconnect, the next start, or opening the workspace again). So a slow link
 * keeps edits marked a little longer and never loses them. A minute covers opening the workspace key
 * plus a handshake on a weak phone signal with room to spare, without holding a socket per owing room
 * for the rest of the session.
 */
const ENCRYPTED_BACKGROUND_FLUSH_MS = 60_000;

type LocalMoveCollectionMapping = {
	collectionId: string | null;
	collectionIdPairs: MoveNoteMetadataIdPair[];
};

/**
 * Thrown by getDocReady when the active workspace changes mid-flight.
 * Caught by initializeRegistry to silently abort stale initialization chains.
 */
class WorkspaceChangedError extends Error {
	constructor() {
		super('doc-init aborted: workspace changed');
		this.name = 'WorkspaceChangedError';
	}
}

export type NoteRegistryItem = {
	id: string;
	title: string;
};

export type ConnectionState = 'connected' | 'connecting' | 'offline';

export type ConnectionSnapshot = {
	state: ConnectionState;
	hasPendingSync: boolean;
	// Subset of note IDs that currently contain local edits made while websocket sync
	// was disconnected. This is intentionally note-scoped (not global) so UI can place
	// sync indicators on individual cards and avoid misleading global "pending" states.
	pendingSyncNoteIds: readonly string[];
	// True once the notes registry Y.Doc has been hydrated from IndexedDB.
	// UI can gate grid rendering on this flag to avoid flash-of-empty-content
	// and ensure noteOrder is available before the first paint.
	registryReady: boolean;
	// True once the registry room has completed at least one WebSocket sync in
	// this session. On a fresh login (empty IDB) docs are ready immediately but
	// content arrives over WS. NoteGrid uses this to keep the shimmer up until
	// the first server sync completes, preventing height-jump layout shifts.
	registryWsSynced: boolean;
	// Number of note rooms that had no IndexedDB content when first loaded.
	// On a fresh install every note doc is an empty Y.Doc stub; the WS sync
	// for each room is what delivers real content. NoteGrid gates the shimmer
	// on this reaching zero so it never shows empty Untitled cards.
	pendingNoteWsSync: number;
	// True while notes this device has never had can be fetched in bulk: signed in, online, and the
	// last request worked. While it's false nothing should wait for them (see isNoteArriving).
	bulkLoadRunning: boolean;
};

export type DocumentManagerOptions = {
	/**
	 * When false, WebSocket providers are created with connect=false and the
	 * manager will not attempt automatic reconnects.
	 *
	 * Primary use-case in this app:
	 *   - During the auth gate (not authenticated), we want IndexedDB + local
	 *     editing UI to exist, but we must not connect to the Yjs websocket layer
	 *     because there is no authorized workspace yet.
	 *
	 * When toggled from false -> true:
	 *   - Existing providers are connected and normal reconnect behavior resumes.
	 * When toggled from true -> false:
	 *   - Existing providers are disconnected and reconnect logic is suppressed.
	 */
	enableWebsocketSync?: boolean;
	/**
	 * Pre-seed the active workspace ID at construction time.
	 *
	 * When the app uses optimistic auth (reading a cached session from
	 * localStorage), the workspace ID is known before React renders. Passing
	 * it here ensures the notes registry is hydrated under the correct
	 * workspace-prefixed room name from the very first tick, avoiding a race
	 * where child component effects start awaiting a non-prefixed room that
	 * gets torn down when setActiveWorkspaceId runs in a parent effect.
	 */
	initialWorkspaceId?: string | null;
	/**
	 * Fetches many notes in one request, for a device that has never had them. Passed in rather than
	 * imported because this class makes no network calls of its own, only live connections. Without
	 * it every such note gets a live connection, the way it was before.
	 */
	loadNoteStates?: FirstLoadDeps['load'];
};

export class DocumentManager {
	// In-memory caches for active Yjs docs and their persistence/sync providers.
	private readonly docs = new Map<string, Y.Doc>();
	private readonly providers = new Map<string, IndexeddbPersistence>();
	private readonly websocketProviders = new Map<string, WebsocketProvider>();
	private readonly externalRoomAliases = new Map<string, string>();
	// Workspaces whose rooms go through the encrypted relay (/e2ee) instead of /yjs
	// (encrypted-workspaces-plan.md). Only ever grows while signed in: a workspace can't stop being
	// encrypted, and a list that's briefly empty while it loads must not send an encrypted room back
	// to /yjs. Told by the app from the workspace list; also learned from the server's 1008
	// 'encrypted-room' when a room got to /yjs before the list said.
	private readonly encryptedWorkspaceIds = new Set<string>();
	// Opens a room's key on this device (src/core/e2ee/workspaceKeys.ts), set by the app once
	// it knows who's signed in. Null: encrypted rooms wait, unconnected, until it's set.
	private encryptedRoomKeys: ((roomName: string) => Promise<EncryptedRoomKeys | null>) | null = null;
	/** Encrypted workspaces with a background flush running, by lower-cased id (flushEncryptedWorkspaceEdits). */
	private readonly encryptedFlushes = new Map<string, Promise<void>>();
	/** Those flushes' temporary room copies' storage: paused and resumed with every room's (setStoragePaused). */
	private readonly flushStorages = new Set<IndexeddbPersistence>();
	// Told when an encrypted note is trashed or restored here: the server can't read that out of the
	// note, so the app passes it on (src/core/e2ee/encryptedTrashReporter.ts, plan decision 45b).
	private readonly encryptedTrashSubscribers = new Set<(roomName: string, trashed: boolean) => void>();
	private readonly connectionSubscribers = new Set<() => void>();
	// Notified when the server slams a room shut with 1008. Normally that means access was
	// revoked and there is nothing to do, but an attached drawing can be refused simply
	// because nobody ever wrote its collaborator rows — see attachedDrawingAccessRecovery.
	private readonly accessDeniedSubscribers = new Set<(roomName: string) => void>();
	// Notified after a list the server refused (it held another workspace's entries) has been
	// thrown away here. See discardRefusedList.
	private readonly listRefusedSubscribers = new Set<(refused: { roomName: string; activeWorkspace: boolean }) => void>();
	// Notified whenever a room is torn down. Consumers holding a reference to that Y.Doc are
	// otherwise left holding a corpse: see subscribeRoomDestroyed.
	private readonly roomDestroyedSubscribers = new Set<(roomName: string) => void>();
	/** Rooms torn down since the last notification flush, so a mass teardown notifies once. */
	private readonly pendingDestroyedRooms = new Set<string>();
	private destroyedNotifyTimer: ReturnType<typeof setTimeout> | null = null;
	// Internal room-level pending tracker. This includes all rooms, then emitConnectionStatus
	// filters out non-user rooms (such as the notes registry) before exposing snapshot data.
	private readonly pendingSyncRooms = new Set<string>();
	// Debounce map: when a room is detected as disconnected during an edit, we wait
	// PENDING_DISPLAY_DEBOUNCE_MS before promoting it into pendingSyncRooms. This
	// prevents brief reconnect windows (e.g. force-reconnect on foreground-resume)
	// from flashing the pending-sync badge for edits that will sync within seconds.
	private static readonly PENDING_DISPLAY_DEBOUNCE_MS = 3_000;
	/**
	 * Total window the staggered `connect()` calls are spread across, whatever the room count.
	 *
	 * A fixed per-socket spacing was the obvious thing and it is wrong: it makes the delay
	 * scale with workspace size, so it would be free on this author's 98-room workspace through
	 * Cloudflare (which only serves ~7 handshakes/second anyway) and a real regression on a
	 * LAN deployment with a fast path, where firing everything at once genuinely is quickest.
	 * Spreading across a fixed window instead caps what staggering can ever cost at this
	 * number, for 98 rooms or 10,000.
	 */
	private static readonly CONNECT_STAGGER_WINDOW_MS = 1_500;
	/** How often the connection watchdog sweeps. */
	private static readonly WATCHDOG_INTERVAL_MS = 10_000;
	/**
	 * How long a room keeps its socket after nothing wants it any more.
	 *
	 * This is the answer to "what if someone scrolls the grid up and down like a game". A
	 * note that leaves the viewport stays connected for this long, so a round trip through
	 * the grid costs no handshakes at all, and a flick past a note costs none either because
	 * the grid only reports a note as visible once it has held still (see NoteGrid's settle
	 * window). The handshake path serves ~7/s, so thrash here would be worse than the
	 * eagerness it replaces.
	 */
	private static readonly ROOM_INTEREST_GRACE_MS = 30_000;
	/**
	 * Ceiling on the warm tail — rooms kept connected that are NOT currently on screen.
	 *
	 * Visible rooms are never counted against it: refusing to connect something the user is
	 * looking at would be the one unambiguous regression here. The cap exists so that
	 * scrolling an entire workspace settles back to a steady state instead of climbing to one
	 * socket per note, which is what browsers cap at ~200 (Firefox) / ~255 (Chromium) and
	 * what made ~96 of them a cold-boot cost of twenty seconds.
	 */
	private static readonly MAX_WARM_ROOMS = 25;
	/**
	 * How long the one-off upgrade boot is allowed to stay eager before we trust the room
	 * markers anyway.
	 *
	 * The first boot after per-room markers shipped connects every room, because an empty
	 * marker set cannot be told apart from "nothing to send" and an edit made offline before
	 * the markers existed would otherwise be stranded. The question is when that boot is
	 * finished. "When every room has synced" is the honest answer and also a trap: this very
	 * codebase has two or three rooms that are known not to sync (see the plan's step 2), plus
	 * any room the server refuses with a 1008, so that condition can never be met on the
	 * author's own device — the flag would stay false forever and every boot would keep paying
	 * the full twenty-second connect bill. So: all-synced if it happens, this ceiling if it
	 * does not. Closing the app sooner leaves the flag false and the next boot eager, which is
	 * the safe direction to fail in.
	 */
	private static readonly LEGACY_FLUSH_CEILING_MS = 45_000;
	private readonly pendingSyncQueuedAt = new Map<string, number>();
	private readonly pendingSyncTimers = new Map<string, ReturnType<typeof setTimeout>>();
	// Tracks rooms whose WS provider has completed at least one sync in this session.
	// A room is only eligible for the "pending sync" badge after its first WS sync,
	// preventing false positives during the initial boot window (IDB hydrated but WS
	// not yet connected). Before first sync, the connection header already shows
	// "connecting" which is sufficient feedback.
	private readonly wsEverSynced = new Set<string>();
	// Tracks note rooms (not registry) whose Y.Doc had no content in IndexedDB at
	// load time. On a fresh install these are stub docs that will receive real
	// content on their first WS sync. Decrements as each room syncs. NoteGrid
	// reads pendingNoteWsSync (= this.noIdbContentRooms.size) to hold the shimmer
	// until all note content has arrived, preventing empty-card flashes.
	private readonly noIdbContentRooms = new Set<string>();
	/** Fetches those rooms in bulk instead of opening a live connection for each. See firstLoadQueue.ts. */
	private readonly firstLoad: FirstLoadQueue | null;
	private readonly bulkLoadOrigin = Symbol('DocumentManagerBulkLoad');
	/**
	 * Rooms that had nothing on this device when first opened this session. An edit can't have been
	 * left behind in one of those, so the upgrade boot in shouldRoomConnect doesn't concern them.
	 * Every note on a brand new device is one, and a connection each is what we're avoiding.
	 */
	private readonly startedEmptyRooms = new Set<string>();
	private statusTimer: ReturnType<typeof setTimeout> | null = null;
	/**
	 * Rooms we have already pushed a repair diff for on the CURRENT connection.
	 *
	 * The only bound on the confirm/repair exchange, and it needs no timer: a reply saying "I am
	 * still behind" triggers one repair and one re-ask, and after that we stop until the
	 * connection is replaced. Without it, a server that somehow never catches up would get an
	 * ask/repair/ask ping-pong for as long as the socket stayed open.
	 *
	 * Cleared on `connection-close`, which is the natural reset: a new socket means the server
	 * sends a fresh SyncStep1, we answer with our full state, and the whole question is live
	 * again on better evidence.
	 */
	private readonly syncRepairAttempted = new Set<string>();
	private readonly wsCleanup = new Map<string, () => void>();
	private readonly docCleanup = new Map<string, () => void>();
	private readonly readyPromises = new Map<string, Promise<void>>();
	private readonly readyPromiseResolvers = new Map<string, () => void>();
	private readonly websocketReadyPromises = new Map<string, Promise<void>>();
	private readonly websocketUrl: string;
	// Opt-in verbose websocket lifecycle logging. Keep disabled by default so
	// normal editing/drag interactions don't flood the console or add overhead.
	private readonly wsDebug = ((import.meta as any).env?.VITE_DEBUG_YJS_WS === '1');
	private websocketEnabled: boolean;
	// Active workspace ID used to namespace Yjs room names.
	//
	// Why namespacing matters:
	// - The server persists documents by Yjs room name (docId) and the schema
	//   enforces docId uniqueness globally.
	// - Multi-workspace support therefore requires room names to be unique per
	//   workspace (e.g. "<workspaceId>:__notes_registry__").
	// - Namespacing the room name also keeps the client-side IndexedDB cache
	//   separated per workspace.
	private activeWorkspaceId: string | null = null;
	/**
	 * Who is signed in, for stamping actions onto the notes they affect.
	 *
	 * This class manages rooms, not sessions, so it is told rather than asked - the same
	 * arrangement as `activeWorkspaceId`. Holding it here keeps every `trashNote` caller unchanged
	 * instead of threading a user id through a dozen call sites, and it means a caller can never
	 * forget to pass it and silently produce an unattributable tombstone.
	 *
	 * Null is a legitimate state (signed out, or before auth resolves) and simply records nothing.
	 */
	private actingUserId: string | null = null;
	private readonly internalOrigin = Symbol('DocumentManagerInternal');
	private readonly accessOrigin = Symbol('DocumentManagerAccess');
	// Dedicated origin for automatic updatedAt timestamp writes.
	// Used to tag afterTransaction callbacks so they do not recursively re-trigger
	// themselves or get confused with user-initiated edits.
	private readonly updatedAtOrigin = Symbol('DocumentManagerUpdatedAt');
	// Tracks which note docs already have an afterTransaction listener attached
	// for automatic updatedAt stamping. Prevents double-attaching if getDoc()
	// is called multiple times for the same noteId.
	private readonly updatedAtDocs = new Set<string>();
	private readonly localEditTrackedRooms = new Set<string>();
	/**
	 * Room -> the last time anything wanted it connected, as epoch ms.
	 *
	 * Opening a socket used to be a side effect of asking for a document, which made "do not
	 * connect this" literally unexpressable — and meant ~96 sockets into a path that serves
	 * about 7 handshakes a second, so the note you actually opened could be 50 s down a queue
	 * it had no way to jump. Interest is now explicit, and timestamped rather than a plain
	 * set, because an unbounded set is the same bug wearing a hat: open fifty notes over an
	 * afternoon and you are back to fifty sockets.
	 *
	 * Refreshed while a note is on screen, and on any deliberate open (the editor, an
	 * attached drawing, a move). A room stays in the pool for ROOM_INTEREST_GRACE_MS after
	 * interest stops, which is what makes scrolling down and straight back up free.
	 */
	private readonly roomInterest = new Map<string, number>();
	/**
	 * The room open in the editor, which is never allowed to lose its socket.
	 *
	 * Timestamped interest alone is wrong for this one case, and badly: interest is recorded
	 * when a document is requested, so a note open in the editor for longer than the grace
	 * window would have had its connection closed underneath the person typing into it. An
	 * editor session has an explicit beginning and end, so it gets an explicit hold.
	 */
	private pinnedRoom: string | null = null;
	/** When sync was first switched on this session, for the upgrade-boot ceiling above. */
	private websocketFirstEnabledAt: number | null = null;
	/** Rooms on screen right now. Never evicted by the cap — you are looking at them. */
	private viewportRooms: ReadonlySet<string> = new Set<string>();
	/**
	 * Room -> its position on screen, top first.
	 *
	 * Exists because the first prod measurement of this work showed the socket count drop from
	 * ~96 to 16 and the thing the user actually waits for — a collaborator's edit to the note
	 * they opened — barely move: 6-17 s became a consistent 6-8 s. The handshake path serves
	 * about 4.3 sockets a second, so a batch of 16 takes ~3.7 s to drain, and the pool was
	 * UNORDERED. Their note sat at a random position in that queue, which is the original bug
	 * at one sixth the scale. Queue length sets when the LAST room syncs; queue position sets
	 * when YOURS does, and position was being left to chance.
	 */
	private viewportOrder: ReadonlyMap<string, number> = new Map<string, number>();
	/** The computed outcome: rooms the pool says should hold a socket. */
	private pooledRooms: ReadonlySet<string> = new Set<string>();
	private connectionState: ConnectionState = 'connecting';
	private browserOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
	/**
	 * True while the page is hidden: no room's IndexedDB provider starts a transaction (see
	 * pausableWrites.ts). A copy of the app that Android freezes in the background must not be
	 * frozen holding a write lock, or the next copy (a share opens one) waits on that note for ever.
	 * Rooms created while hidden start paused; everything resumes when the page is visible again.
	 *
	 * Phones and tablets only (`pointerCoarse`). That's where Android freezes a backgrounded copy of
	 * the app and a share opens a second one; a desktop tab keeps saving exactly as it always has,
	 * so the change reaches no further than the bug it fixes.
	 */
	private readonly pauseStorageWhenHidden = typeof window !== 'undefined'
		&& typeof window.matchMedia === 'function'
		&& window.matchMedia('(pointer: coarse)').matches;
	private storagePaused = this.pauseStorageWhenHidden && typeof document !== 'undefined' && document.visibilityState === 'hidden';
	// Becomes true once the notes registry doc has been fully hydrated from
	// IndexedDB plus websocket provider wiring has been established.
	private registryHydrated = false;
	// Becomes true once the registry room fires onSync(true) for the first time.
	// Cleared on workspace switch so fresh logins to new workspaces also wait.
	private registryWsSynced = false;
	private connectionSnapshot: ConnectionSnapshot = {
		state: 'connecting',
		hasPendingSync: false,
		pendingSyncNoteIds: [],
		registryReady: false,
		registryWsSynced: false,
		pendingNoteWsSync: 0,
		bulkLoadRunning: false,
	};
	// Cleanup function for the global visibility lifecycle listeners that
	// trigger reconnect-on-foreground behavior. Stored so the manager can be
	// torn down cleanly in tests or hot-module-replacement scenarios.
	private readonly lifecycleCleanup: (() => void) | null = null;
	private onlineReconnectTimer: number | null = null;

	public constructor(websocketUrl = 'ws://localhost:1234', options?: DocumentManagerOptions) {
		// Normalize trailing slashes to avoid duplicate room URLs.
		this.websocketUrl = String(websocketUrl || 'ws://localhost:1234').replace(/\/+$/, '');
		this.websocketEnabled = options?.enableWebsocketSync ?? true;
		this.firstLoad = options?.loadNoteStates ? new FirstLoadQueue({
			load: options.loadNoteStates,
			compare: (left, right) => this.compareConnectionRank(left, right),
			onAnswers: (answers) => this.mergeBulkLoad(answers),
			onRefused: () => this.reconcileRoomConnections(),
			onChange: () => this.emitConnectionStatus(),
		}) : null;
		this.firstLoad?.setEnabled(this.websocketEnabled && this.browserOnline);

		initIndexedDbDebugLogging();

		// The device's list of encrypted workspaces grew (another tab, the key store, a create): any
		// of their rooms already on /yjs move across now. One manager per page, so never unsubscribed.
		onEncryptedWorkspacesChanged(() => this.markEncryptedWorkspaces(encryptedWorkspacesHere()));

		// Pre-seed workspace so room names use the correct prefix from the start.
		const initialWs = typeof options?.initialWorkspaceId === 'string' ? options.initialWorkspaceId.trim() : '';
		if (initialWs.length > 0) {
			this.activeWorkspaceId = initialWs;
		}

		if (typeof window !== 'undefined') {
			const clearOnlineReconnectTimer = (): void => {
				if (this.onlineReconnectTimer !== null) {
					window.clearTimeout(this.onlineReconnectTimer);
					this.onlineReconnectTimer = null;
				}
			};
			const disconnectProvidersForOffline = (): void => {
				for (const provider of this.websocketProviders.values()) {
					try {
						provider.disconnect();
					} catch {
						// Best effort: browser offline transitions can race with provider teardown.
					}
				}
			};
			const onOnline = (): void => {
				this.browserOnline = true;
				this.updateConnectionState();
				this.emitConnectionStatus();
				// Delay reconnect long enough for App's online handler to replay queued
				// workspace mutations first. Offline-created workspaces are not yet
				// authorized on the server at the instant connectivity returns, so
				// reconnecting their Yjs rooms immediately can trigger forbidden closes
				// and exponential backoff before the workspace replay completes.
				clearOnlineReconnectTimer();
				this.onlineReconnectTimer = window.setTimeout(() => {
					this.onlineReconnectTimer = null;
					if (!this.browserOnline || !this.websocketEnabled) return;
					this.firstLoad?.setEnabled(true);
					this.reconnectAllProviders('online-event');
				}, 1500);
			};
			const onOffline = (): void => {
				clearOnlineReconnectTimer();
				this.browserOnline = false;
				this.firstLoad?.setEnabled(false);
				disconnectProvidersForOffline();
				this.updateConnectionState();
				this.emitConnectionStatus();
			};

			window.addEventListener('online', onOnline);
			window.addEventListener('offline', onOffline);

			// ── Visibility lifecycle ─────────────────────────────────────
			// Mobile browsers (iOS Safari, Android Chrome) aggressively suspend
			// background tabs, silently closing WebSocket connections without
			// firing `close` events. When the user returns to the tab, the Yjs
			// provider thinks it is still connected but the underlying socket
			// is dead. We detect the tab returning to the foreground via the
			// Page Visibility API, then force-disconnect and
			// reconnect every WebSocket provider so that:
			//   1. The provider re-establishes a fresh TCP/TLS connection.
			//   2. The Yjs sync protocol re-runs Step 1 (full state vector
			//      exchange) on the new connection, fetching any updates the
			//      client missed while backgrounded.
			//   3. The reconnect counter is reset so backoff doesn't accumulate
			//      across foreground/background cycles.
			//
			// This is intentionally aggressive (disconnect + reconnect every
			// provider) rather than subtle (check individual provider state)
			// because mobile OS suspension behavior is unpredictable and
			// provider-level `wsconnected` flags can be stale.
			const onVisibilityChange = (): void => {
				if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
					this.reconnectAllProviders('visibilitychange');
				}
			};

			if (typeof document !== 'undefined') {
				document.addEventListener('visibilitychange', onVisibilityChange);
			}

			// ── Storage pause while hidden ─────────────────────────────────
			// Separate from the reconnect above on purpose: that one is about sockets the OS killed,
			// this one about IndexedDB locks a frozen page would hold. `freeze` and `pagehide` are
			// belt and braces for a page frozen or cached without being hidden first.
			const onStorageVisibility = (): void => {
				if (typeof document === 'undefined') return;
				this.setStoragePaused(document.visibilityState === 'hidden', `visibility ${document.visibilityState}`);
			};
			const onStoragePageHide = (): void => this.setStoragePaused(true, 'pagehide');
			const onStorageFreeze = (): void => this.setStoragePaused(true, 'freeze');
			const onStorageBack = (event: Event): void => {
				if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
				this.setStoragePaused(false, event.type);
			};
			if (typeof document !== 'undefined') {
				document.addEventListener('visibilitychange', onStorageVisibility);
				document.addEventListener('freeze', onStorageFreeze);
				document.addEventListener('resume', onStorageBack);
			}
			window.addEventListener('pagehide', onStoragePageHide);
			window.addEventListener('pageshow', onStorageBack);

			this.lifecycleCleanup = () => {
				clearOnlineReconnectTimer();
				this.firstLoad?.setEnabled(false);
				if (this.statusTimer !== null) {
					clearTimeout(this.statusTimer);
					this.statusTimer = null;
				}
				if (this.watchdogTimer !== null) {
					clearInterval(this.watchdogTimer);
					this.watchdogTimer = null;
				}
				if (this.destroyedNotifyTimer !== null) {
					clearTimeout(this.destroyedNotifyTimer);
					this.destroyedNotifyTimer = null;
				}
				for (const timer of this.staggeredConnectTimers.values()) clearTimeout(timer);
				this.staggeredConnectTimers.clear();
				window.removeEventListener('online', onOnline);
				window.removeEventListener('offline', onOffline);
				if (typeof document !== 'undefined') {
					document.removeEventListener('visibilitychange', onVisibilityChange);
					document.removeEventListener('visibilitychange', onStorageVisibility);
					document.removeEventListener('freeze', onStorageFreeze);
					document.removeEventListener('resume', onStorageBack);
				}
				window.removeEventListener('pagehide', onStoragePageHide);
				window.removeEventListener('pageshow', onStorageBack);
			};
		}

		this.updateConnectionState();
		this.emitConnectionStatus();

		// Eagerly kick off registry hydration so noteOrder is available as early
		// as possible. This runs in the background; subsequent calls to
		// getNotesRegistryDoc() reuse the same cached doc and providers.
		// Skip when no workspace is set and sync is disabled (auth-gated flow):
		// the room would use an un-prefixed name that gets torn down as soon as
		// setActiveWorkspaceId is called, potentially orphaning in-flight Promises.
		logClientEvent('APP_BOOTSTRAP', {
			event: 'document-manager-init',
			workspaceId: this.activeWorkspaceId,
			wsEnabled: this.websocketEnabled,
			browserOnline: this.browserOnline,
		});
		if (this.activeWorkspaceId || this.websocketEnabled) {
			this.initializeRegistry();
		}
	}

	public getAccessOrigin(): symbol {
		return this.accessOrigin;
	}

	/**
	 * Tell the manager who is acting, so structural changes can record it on the note itself.
	 *
	 * See `NOTE_TRASHED_BY_FIELD` in noteModel for why the actor belongs on the note rather than on
	 * a separate event: the event is debounced and carries no note ids, so matching the two up
	 * needed a time window, and the window was wrong on any connection it was not tuned for.
	 */
	public setActingUserId(userId: string | null): void {
		this.actingUserId = typeof userId === 'string' && userId.length > 0 ? userId : null;
	}

	public setActiveWorkspaceId(workspaceId: string | null): void {
		const normalized = typeof workspaceId === 'string' ? workspaceId.trim() : '';
		const next = normalized.length > 0 ? normalized : null;
		if (this.activeWorkspaceId === next) return;

		logClientEvent('WORKSPACE_SWITCH', {
			event: 'set-active-workspace',
			from: this.activeWorkspaceId,
			to: next,
			wsEnabled: this.websocketEnabled,
			cachedDocCount: this.docs.size,
		});

		recordSyncDiagLifecycle(`workspace-switch to=${next === null ? 'null (logout)' : next.slice(0, 8)} docs=${this.docs.size}`);
		const previousWorkspaceId = this.activeWorkspaceId;
		if (next === null) {
			// Logout / auth loss: full tear-down to free all resources.
			this.teardownAllRooms();
		} else {
			// Workspace switch: disconnect and discard WebSocket providers only.
			//
			// Room names embed the workspace ID (e.g. "wsA:__notes_registry__"),
			// so Y.Doc instances and IDB providers for the old workspace are entirely
			// isolated from the new workspace's rooms.  Keeping them alive means that
			// when the user switches back, getDocReady() finds the doc already in
			// this.docs with its ready-promise already resolved — instant return,
			// no IDB wait, no skeleton shimmer on revisit.
			//
			// WS providers MUST be discarded: they authenticate against a specific
			// workspace namespace and must not reconnect to the wrong one.
			for (const roomName of Array.from(this.websocketProviders.keys())) {
				this.wsCleanup.get(roomName)?.();
				this.wsCleanup.delete(roomName);
				// Also run the doc-level cleanup. This used to be about stale closures
				// over a destroyed provider; the local-edit handler no longer captures
				// one (it looks the room up), so that hazard is gone. What remains is
				// that these handlers get re-attached on the next getOrCreateDocEntry
				// for this room - see the early-return branch there, which is the only
				// path a surviving doc ever takes again.
				this.docCleanup.get(roomName)?.();
				this.docCleanup.delete(roomName);
				const wsProvider = this.websocketProviders.get(roomName);
				// An encrypted room's relay knows whether the server holds everything this device has.
				// An edit it sent that isn't acknowledged yet was made while connected, so nothing marked
				// it: mark it now, or once this connection goes nothing would know the room still owes
				// the server something (flushEncryptedWorkspaceEdits sends it).
				if ((wsProvider as unknown) instanceof EncryptedRoomConnection && (wsProvider as unknown as EncryptedRoomConnection).hasPendingChanges) {
					markRoomOfflineEdit(roomName);
					const owingWorkspaceId = this.workspaceIdForRoom(roomName);
					if (owingWorkspaceId) markWorkspaceOfflineEdit(owingWorkspaceId);
				}
				this.websocketProviders.delete(roomName);
				this.websocketReadyPromises.delete(roomName);
				try {
					wsProvider?.disconnect?.();
					wsProvider?.destroy?.();
				} catch {
					// ignore
				}
			}
			this.pendingSyncRooms.clear();
			for (const timer of this.pendingSyncTimers.values()) clearTimeout(timer);
			this.pendingSyncTimers.clear();
			this.pendingSyncQueuedAt.clear();
			this.wsEverSynced.clear();
			this.noIdbContentRooms.clear();
			this.firstLoad?.clear();
			this.updatedAtDocs.clear();
			this.localEditTrackedRooms.clear();
			// The viewport belonged to the workspace we just left.
			this.roomInterest.clear();
			this.viewportRooms = new Set<string>();
			this.viewportOrder = new Map<string, number>();
			this.pinnedRoom = null;
			this.pooledRooms = new Set<string>();
			this.registryHydrated = false;
			this.registryWsSynced = false;
		}

		this.activeWorkspaceId = next;
		this.registryHydrated = false;
		this.updateConnectionState();
		this.emitConnectionStatus();
		// Null workspace means logout / auth loss — skip registry re-init.
		if (next) {
			this.initializeRegistry();
		}
		// Leaving an encrypted workspace with edits the server doesn't have yet: send them now rather
		// than at the next start or reconnect. The relay needs no server session for it, unlike /yjs,
		// which is why other workspaces wait for flushPreviousWorkspaceEdits. Nothing waits on this.
		if (next && previousWorkspaceId && this.browserOnline && this.isEncryptedWorkspace(previousWorkspaceId)) {
			void this.flushEncryptedWorkspaceEdits(previousWorkspaceId, ENCRYPTED_BACKGROUND_FLUSH_MS);
		}
	}

	/** Returns the currently active workspace ID, or null if no workspace is active. */
	public getActiveWorkspaceId(): string | null {
		return this.activeWorkspaceId;
	}

	/**
	 * Turn Yjs sync on or off wholesale.
	 *
	 * `reason` is diagnostic only and exists because of a measured, unexplained cost: two of
	 * three prod cold boots showed this called with `false` and then `true` again about 640 ms
	 * later, several seconds AFTER startup had already enabled it. The concurrency trace priced
	 * it at ~3.9 s of connection work discarded and redone — open count reached 4, dropped to 0,
	 * and took until 10 s to rebuild. There are ~28 call sites in App.tsx and reading them did
	 * not identify which one fires; this codebase has a documented five-for-five failure rate on
	 * diagnosing by source-reading (see the media-sheet note in CLAUDE.md), so the label goes in
	 * and the next report names the caller.
	 *
	 * Do not add a debounce or coalescing here before that report. A spurious disable might be
	 * something worth fixing at its source rather than papering over.
	 */
	public setWebsocketEnabled(enabled: boolean, reason?: string): void {
		// This is intentionally idempotent and safe to call frequently.
		// The App uses it to turn sync on/off based on authentication state.
		const next = enabled === true;
		if (this.websocketEnabled === next) return;
		this.websocketEnabled = next;
		recordSyncDiagLifecycle(
			`websocket-${next ? 'ENABLED' : 'DISABLED'} providers=${this.websocketProviders.size}`
			+ ` by=${reason ?? 'unlabelled'}`
			// The workspace id is here to answer the question that decides the fix: if a
			// disable and the re-enable after it name the SAME workspace, no switch
			// happened and the teardown was pure waste.
			+ ` ws=${(this.activeWorkspaceId ?? 'none').slice(0, 8)}`
		);
		// Always-on durable trail. syncDiag's lifecycle log answers the same question but keeps
		// 60 events and is off unless somebody armed it before the fault; this survives a
		// rollover and Android killing the process. See syncBreadcrumbs.ts.
		recordSyncBreadcrumb(next ? 'ws-on' : 'ws-off', {
			reason: reason ?? 'unlabelled',
			providers: this.websocketProviders.size,
			workspace: (this.activeWorkspaceId ?? 'none').slice(0, 8),
		});
		this.firstLoad?.setEnabled(next && this.browserOnline);
		if (!next && typeof window !== 'undefined' && this.onlineReconnectTimer !== null) {
			window.clearTimeout(this.onlineReconnectTimer);
			this.onlineReconnectTimer = null;
		}

		if (!next) {
			for (const provider of this.websocketProviders.values()) {
				try {
					// Hard disconnect and prevent reconnect attempts.
					provider.disconnect();
				} catch {
					// ignore
				}
			}
			for (const timer of this.staggeredConnectTimers.values()) clearTimeout(timer);
			this.staggeredConnectTimers.clear();
			this.updateConnectionState();
			this.emitConnectionStatus();
			return;
		}

		if (this.websocketFirstEnabledAt === null) this.websocketFirstEnabledAt = Date.now();

		// Make sure the pool's rooms actually have providers before we connect them —
		// bootstrap disables sync, requests documents, then enables it, so this is the
		// first point at which anything is allowed to open a socket at all.
		this.reconcileRoomConnections();

		// Registries before notes, then the notes spread out.
		//
		// This is the moment startup has been waiting for, and until now it fired every
		// provider at once — 98 sockets into a path measured at roughly 7 handshakes per
		// second, so the note you actually opened could be 50 s down the queue with no way to
		// jump it. The registries are what the grid's note list and ordering come from, so
		// they go first and unstaggered (there are three of them); everything else follows at
		// a spacing the server can actually keep up with.
		const registries: WebsocketProvider[] = [];
		const notes: WebsocketProvider[] = [];
		for (const [roomName, provider] of this.websocketProviders.entries()) {
			(this.isRegistryRoom(roomName) ? registries : notes).push(provider);
		}
		for (const provider of registries) {
			try {
				(provider as any).wsUnsuccessfulReconnects = 0;
				provider.connect();
			} catch {
				// ignore
			}
		}
		this.connectProvidersStaggered(
			this.sortByConnectionPriority(notes),
			DocumentManager.CONNECT_STAGGER_WINDOW_MS
		);

		this.updateConnectionState();
		this.emitConnectionStatus();
	}

	/**
	 * These workspaces are encrypted: their rooms connect through the relay. Additive (see the field);
	 * a room already on /yjs for one of them is moved across.
	 */
	public markEncryptedWorkspaces(workspaceIds: Iterable<string>): void {
		let added = false;
		const learned: string[] = [];
		for (const id of workspaceIds) {
			const normalized = String(id || '').trim().toLowerCase();
			if (!normalized) continue;
			learned.push(normalized);
			if (this.encryptedWorkspaceIds.has(normalized)) continue;
			this.encryptedWorkspaceIds.add(normalized);
			added = true;
		}
		// The device's own list, which outlives this page and any later "not encrypted" from the
		// server (e2ee/encryptedWorkspaceSet.ts). Its change announcement lands back here, harmlessly.
		rememberEncryptedWorkspaces(learned);
		if (!added) return;
		let moved = false;
		for (const [roomName, provider] of [...this.websocketProviders]) {
			if (!this.isEncryptedRoom(roomName) || (provider as unknown) instanceof EncryptedRoomConnection) continue;
			this.detachWebsocketProvider(roomName, { deferEmit: true });
			moved = true;
		}
		if (moved) this.reconcileRoomConnections();
	}

	/** Signing out: the next person's workspaces are their own business. */
	public forgetEncryptedWorkspaces(): void {
		this.encryptedWorkspaceIds.clear();
		this.encryptedRoomKeys = null;
	}

	/** Hear about trash and restore in encrypted rooms on this device. Returns the unsubscribe. */
	public subscribeEncryptedNoteTrash(listener: (roomName: string, trashed: boolean) => void): () => void {
		this.encryptedTrashSubscribers.add(listener);
		return () => this.encryptedTrashSubscribers.delete(listener);
	}

	/** How this device opens an encrypted room's key; set once someone is signed in. */
	public setEncryptedRoomKeyResolver(resolver: ((roomName: string) => Promise<EncryptedRoomKeys | null>) | null): void {
		this.encryptedRoomKeys = resolver;
		if (!resolver) return;
		// Rooms that were waiting for a key get another go.
		for (const [roomName, provider] of this.websocketProviders) {
			if ((provider as unknown) instanceof EncryptedRoomConnection && this.websocketEnabled && this.shouldRoomConnect(roomName)) {
				(provider as unknown as EncryptedRoomConnection).connect();
			}
		}
	}

	private isEncryptedRoom(roomName: string): boolean {
		return this.isEncryptedWorkspace(this.workspaceIdForRoom(roomName));
	}

	/**
	 * Told by the app this page, or on the device's own list from before (encryptedWorkspaceSet.ts).
	 * Either is enough: a room that belongs on the relay must never go to /yjs, which hands the
	 * server the whole note on connecting.
	 */
	private isEncryptedWorkspace(workspaceId: string | null | undefined): boolean {
		const normalized = String(workspaceId || '').trim().toLowerCase();
		if (!normalized) return false;
		return this.encryptedWorkspaceIds.has(normalized) || isEncryptedWorkspaceHere(normalized);
	}

	/** `wss://host/e2ee/<room>`: the relay lives beside /yjs on the same server. */
	private relayUrlFor(roomName: string): string {
		try {
			const base = new URL(this.websocketUrl);
			return `${base.protocol}//${base.host}/e2ee/${roomName}`;
		} catch {
			return `${this.websocketUrl.replace(/\/yjs$/, '')}/e2ee/${roomName}`;
		}
	}

	/**
	 * An encrypted room's connection. Shaped like y-websocket's provider (EncryptedRoomConnection.ts
	 * says what it does and doesn't have), so everything below manages it like any other room. Stored
	 * in websocketProviders under that type for the same reason.
	 */
	private createEncryptedConnection(roomName: string, doc: Y.Doc): WebsocketProvider {
		const connection = new EncryptedRoomConnection({
			url: this.relayUrlFor(roomName),
			roomId: roomName,
			doc,
			resolveKeys: () => (this.encryptedRoomKeys ? this.encryptedRoomKeys(roomName) : Promise.resolve(null)),
			syncState: deviceRelaySyncStateStore(),
			connect: this.websocketEnabled,
		});
		return connection as unknown as WebsocketProvider;
	}

	public setExternalRoomAliases(aliases: Readonly<Record<string, string>>): void {
		const nextAliases = new Map<string, string>();
		for (const [aliasId, roomName] of Object.entries(aliases || {})) {
			const normalizedAliasId = typeof aliasId === 'string' ? aliasId.trim() : '';
			const normalizedRoomName = typeof roomName === 'string' ? roomName.trim() : '';
			if (!normalizedAliasId || !normalizedRoomName) continue;
			nextAliases.set(normalizedAliasId, normalizedRoomName);
		}

		const previousRoomNames = new Set(this.externalRoomAliases.values());
		const nextRoomNames = new Set(nextAliases.values());
		// Counted for the report. This is the path that broke image loading in 1.21.4 by
		// destroying rooms on every refreshNoteShareState, so how often it runs and how much
		// it destroys is worth being able to see rather than infer.
		let destroyedForAliases = 0;
		const destroyedRoomNames: string[] = [];
		for (const roomName of previousRoomNames) {
			if (nextRoomNames.has(roomName)) continue;
			// Never bin a room belonging to the workspace we are looking at. A stale alias
			// target that genuinely needs collecting lives in SOMEONE ELSE'S workspace — that
			// is what made it an alias. A room under the active workspace's own prefix is just
			// a local note, and destroying one takes its unsaved content with it, because
			// `getDoc` will cheerfully build an empty replacement under the same name.
			//
			// The second loop below has had the equivalent guard all along
			// (`rawAliasRoomName === roomName` -> skip); this one did not, and that asymmetry
			// is what made attached drawings unsaveable.
			if (this.activeWorkspaceId && roomName.startsWith(`${this.activeWorkspaceId}:`)) continue;
			this.pendingSyncRooms.delete(roomName);
			if (this.docs.has(roomName)) {
				if (this.destroyRoom(roomName, 'stale-alias-target')) {
					destroyedForAliases++;
					destroyedRoomNames.push(roomName);
				}
			}
		}

		for (const [aliasId, roomName] of nextAliases.entries()) {
			const rawAliasRoomName = this.activeWorkspaceId ? `${this.activeWorkspaceId}:${aliasId}` : aliasId;
			if (rawAliasRoomName === roomName) continue;
			this.pendingSyncRooms.delete(rawAliasRoomName);
			if (this.docs.has(rawAliasRoomName)) {
				if (this.destroyRoom(rawAliasRoomName, 'alias-shadowed-local-room')) {
					destroyedForAliases++;
					destroyedRoomNames.push(rawAliasRoomName);
				}
			}
		}
		if (destroyedForAliases > 0) {
			// The NAMES, not just a count. A drawing created on a note stopped being saveable
			// ("empty note discarded"), and the suspicion is this path: the alias map is
			// rebuilt from server placements merged with locally-registered manual aliases,
			// and if a freshly-created drawing's manual alias is missing from that merge its
			// room lands in `previousRoomNames` without being in `nextRoomNames` and gets
			// destroyed. `getDoc` then silently creates a replacement EMPTY doc, which reads
			// as an empty note and is discarded. Counting was not enough to confirm it.
			recordSyncDiagLifecycle(
				`external-aliases destroyed=${destroyedForAliases} aliases=${nextAliases.size}`
				+ ` rooms=[${destroyedRoomNames.join(' ')}]`
			);
		}

		this.externalRoomAliases.clear();
		for (const [aliasId, roomName] of nextAliases.entries()) {
			this.externalRoomAliases.set(aliasId, roomName);
		}

		this.emitConnectionStatus();
	}

	public hasDoc(noteId: string): boolean {
		const raw = this.normalizeNoteId(noteId);
		return this.docs.has(this.roomNameFor(raw));
	}

	public peekDoc(noteId: string): Y.Doc | null {
		const raw = this.normalizeNoteId(noteId);
		return this.docs.get(this.roomNameFor(raw)) ?? null;
	}

	/**
	 * Is this note's first copy still on its way, by a route that's working?
	 *
	 * True from the moment a note is listed until it has been read from this device or fetched in
	 * bulk. The grid leaves such a note out instead of guessing what it looks like, so this has to
	 * turn false as soon as waiting stops making sense: offline, requests failing, or a note that had
	 * to be handed to a live connection. A shared note nobody has told us the room of isn't on its way
	 * either.
	 */
	public isNoteArriving(noteId: string): boolean {
		if (!this.firstLoad) return false;
		// Before sign-in has finished nothing has been tried yet, so it's still on its way.
		const notStartedYet = this.websocketFirstEnabledAt === null && this.browserOnline;
		if (!this.firstLoad.running && !notStartedYet) return false;
		const raw = this.normalizeNoteId(noteId);
		if (raw.startsWith('shared-placement:') && !this.externalRoomAliases.has(raw)) return false;
		const roomName = this.roomNameFor(raw);
		if (this.firstLoad.has(roomName)) return true;
		return !this.docs.has(roomName) || (this.providers.get(roomName) as { synced?: boolean } | undefined)?.synced !== true;
	}

	public resolveRoomName(noteId: string): string {
		const raw = this.normalizeNoteId(noteId);
		return this.roomNameFor(raw);
	}

	/**
	 * Returns the live Yjs awareness channel for a note room when its websocket
	 * provider has already been attached.
	 */
	public getAwareness(noteId: string): WebsocketProvider['awareness'] | null {
		const raw = this.normalizeNoteId(noteId);
		const provider = this.websocketProviders.get(this.roomNameFor(raw));
		return provider?.awareness ?? null;
	}

	/** Returns the Yjs WebSocket server URL used by this manager. */
	public getWebsocketUrl(): string {
		return this.websocketUrl;
	}

	public subscribeConnectionStatus(listener: () => void): () => void {
		this.connectionSubscribers.add(listener);
		return () => {
			this.connectionSubscribers.delete(listener);
		};
	}

	/**
	 * Fires with the room name whenever the server refuses a websocket with 1008. The room is
	 * torn down right afterwards, so a listener that wants the room back has to re-open it.
	 */
	public subscribeRoomAccessDenied(listener: (roomName: string) => void): () => void {
		this.accessDeniedSubscribers.add(listener);
		return () => {
			this.accessDeniedSubscribers.delete(listener);
		};
	}

	/**
	 * Fires once this device's copy of a list has been thrown away because the server refused it
	 * for holding another workspace's entries. `activeWorkspace` says whether it was a list the
	 * screen is showing, which is held by too many components to swap under them; main.tsx reloads.
	 */
	public subscribeListRefused(listener: (refused: { roomName: string; activeWorkspace: boolean }) => void): () => void {
		this.listRefusedSubscribers.add(listener);
		return () => {
			this.listRefusedSubscribers.delete(listener);
		};
	}

	/**
	 * Fires with the room name whenever a room is torn down, for any reason.
	 *
	 * This exists because destroying a room silently was costing people their sync. A doc
	 * created early in startup can be caught by `teardownAllRooms()` (reached via
	 * `setActiveWorkspaceId`) or by an alias set shrinking in `setExternalRoomAliases`, and the
	 * caller that asked for it is never told. NoteGrid, for one, keeps the Y.Doc in React state
	 * and only re-checks its notes when its effect dependencies change — which a room vanishing
	 * underneath it does not cause. So the note simply had no connection to the server, with no
	 * error and nothing to see, until something incidentally re-ran that effect.
	 *
	 * Measured across four reports on two devices: consistently three notes of ninety-five,
	 * reporting `connects=0 closes=0 errors=0` (a socket never opened, not one that failed) and
	 * `destroys=1`, with the doc gone from `this.docs` entirely — so not even the connection
	 * watchdog could rescue them, since it sweeps live docs. A user noticing that scrolling the
	 * grid fixed the count is what identified it.
	 *
	 * **Nothing subscribes to this today, and subscribing naively is a trap — read this first.**
	 *
	 * NoteGrid did subscribe, in 1.21.4, re-requesting any note whose room had been torn down.
	 * That shipped and broke image loading across the app, because `setExternalRoomAliases`
	 * destroys rooms *every time it runs* (and it runs on every `refreshNoteShareState`): the
	 * grid re-requested the destroyed room, recreated it — under the wrong name, if the alias
	 * that justified it was gone — and the next alias refresh destroyed it again. An unbounded
	 * create/destroy loop, each cycle opening another WebSocket, which saturated the socket
	 * budget and starved `/uploads/` image requests behind ~90 pending handshakes.
	 *
	 * So a subscriber has to be bounded (at most one re-request per room per session) AND has
	 * to distinguish "torn down because the workspace changed, and the note is still wanted"
	 * from "torn down because this room should not exist any more". Teardown alone does not
	 * tell you which, and guessing produced the loop above.
	 *
	 * Kept because the hard-won fact is worth more than the ten lines: the manager destroys
	 * rooms silently and callers are left holding a dead Y.Doc, which is how a handful of notes
	 * ended up with no server connection at all. Whatever fixes that properly will need this
	 * signal — just not the way it was used the first time.
	 */
	/**
	 * Coalesced on purpose. `teardownAllRooms()` destroys every room in one go, and notifying
	 * per room would hand subscribers ~98 separate events — which for NoteGrid means ~98 state
	 * updates and effect runs to accomplish one re-request pass. One flush per macrotask
	 * instead, which also means a mass teardown cannot turn into a notification storm.
	 *
	 * Deferred rather than synchronous because destroyRoom still has cleanup to run below the
	 * call site, and a listener that re-requested the room immediately could race it.
	 */
	private queueRoomDestroyedNotification(roomName: string): void {
		if (this.roomDestroyedSubscribers.size === 0) return;
		this.pendingDestroyedRooms.add(roomName);
		if (this.destroyedNotifyTimer !== null) return;
		this.destroyedNotifyTimer = setTimeout(() => {
			this.destroyedNotifyTimer = null;
			const rooms = Array.from(this.pendingDestroyedRooms);
			this.pendingDestroyedRooms.clear();
			for (const listener of this.roomDestroyedSubscribers) {
				for (const room of rooms) {
					try {
						listener(room);
					} catch {
						// One bad listener must not stop the others being told.
					}
				}
			}
		}, 0);
	}

	public subscribeRoomDestroyed(listener: (roomName: string) => void): () => void {
		this.roomDestroyedSubscribers.add(listener);
		return () => {
			this.roomDestroyedSubscribers.delete(listener);
		};
	}

	public getConnectionSnapshot(): ConnectionSnapshot {
		return this.connectionSnapshot;
	}

	public getDoc(noteId: string): Y.Doc {
		const raw = this.normalizeNoteId(noteId);
		// With no workspace (signing in or out) there is no room to open, and a screen recomputing on
		// the way out must not crash, so it gets a loose doc: saved nowhere, connected to nothing.
		return this.getOrCreateDocEntry(raw)?.doc ?? new Y.Doc();
	}

	/**
	 * The room for a note id, made on first use. Null when it would name no workspace: such a room
	 * is never made. Under the bare name every workspace shared one local copy, and the server
	 * filed it under whatever workspace the sign-in cookie named, which is how one workspace's
	 * note list got synced into another's (src/core/roomNames.ts).
	 */
	private getOrCreateDocEntry(rawNoteId: string): { key: string; doc: Y.Doc } | null {
		const key = this.roomNameFor(rawNoteId);
		if (!namesAWorkspace(key)) return null;

		const existing = this.docs.get(key);
		if (existing) {
			this.ensureStructure(existing);
			this.ensureProvider(key, existing);
			// Re-attach, do not assume. Both of these are idempotent, and the
			// workspace-switch teardown deliberately KEEPS this doc while running
			// its docCleanup - so arriving here with the handlers detached is
			// normal, not exceptional, and the create path below never runs again
			// for this room. updatedAt stamping was silently dead in exactly that
			// case before these two lines existed.
			this.ensureUpdatedAtTracking(key, existing);
			this.ensureLocalEditTracking(key, existing);
			return { key, doc: existing };
		}

		getOrCreateNoteDebugSessionId(key);
		logClientEvent('DOC_LIFECYCLE', { ...getNoteDebugContext(key), event: 'doc-create' });

		// Create once, register immediately to prevent accidental duplicate creation
		// if higher-level code re-enters getDoc during initialization.
		const doc = new Y.Doc();
		this.docs.set(key, doc);

		this.ensureStructure(doc);
		this.ensureProvider(key, doc);
		this.ensureUpdatedAtTracking(key, doc);
		this.ensureLocalEditTracking(key, doc);
		this.ensureConnectionWatchdog();
		return { key, doc };
	}

	public async getDocReady(noteId: string): Promise<Y.Doc> {
		return (await this.getDocReadyEntry(this.normalizeNoteId(noteId))).doc;
	}

	/**
	 * getDocReady, also handing back the room name the doc was opened under. Anything that goes on
	 * to wire the doc up has to use THAT name: working it out again after the wait could name the
	 * room of a workspace switched to in between, and pair this workspace's copy with it.
	 */
	private async getDocReadyEntry(raw: string): Promise<{ key: string; doc: Y.Doc }> {
		// Capture the workspace at call time so we can detect mid-flight switches.
		// If setActiveWorkspaceId is called while we are waiting for IDB hydration,
		// the room we just created belongs to the wrong workspace and must be abandoned.
		const expectedWorkspaceId = this.activeWorkspaceId;
		for (let attempt = 0; attempt < 4; attempt++) {
			// Guard: abort if workspace changed between retries.
			if (this.activeWorkspaceId !== expectedWorkspaceId) {
				throw new WorkspaceChangedError();
			}
			const entry = this.getOrCreateDocEntry(raw);
			// No workspace to open it in. Callers already treat this like a switch mid-open.
			if (!entry) throw new WorkspaceChangedError();
			const { key, doc } = entry;
			const ready = this.readyPromises.get(key);
			if (!ready) {
				// getDoc() should always install a provider + ready promise.
				throw new Error(`Document provider was not initialized for noteId: ${key}`);
			}
			await ready;
			// Guard: abort if workspace changed while waiting for IDB hydration.
			// Without this check a teardownAllRooms() during the await resolves the
			// ready promise vacuously; on retry getOrCreateDocEntry uses the new
			// (possibly null) workspace ID and creates a disconnected unscoped provider,
			// leaving websocketProviders with a permanently-offline entry.
			if (this.activeWorkspaceId !== expectedWorkspaceId) {
				throw new WorkspaceChangedError();
			}
			if (this.docs.get(key) === doc) {
				return { key, doc };
			}
		}
		throw new Error(`Document room kept changing before sync completed: ${this.roomNameFor(raw)}`);
	}

	/**
	 * Hydrate a document from IndexedDB and, unless told otherwise, keep it connected.
	 *
	 * `connect: false` means "I only want to read what is already on this device" — the note
	 * grid drawing cards, the galleries counting attachments, offline search walking every
	 * note. Those four callers between them used to open a socket for every note in the
	 * workspace, which is why a single offline search could re-open ~96 of them. None of them
	 * needs a collaborative session; they need the contents of IndexedDB.
	 *
	 * It is not a veto. A room that qualifies under `shouldRoomConnect` for its own reasons —
	 * unsent local edits above all — connects anyway, because the alternative is losing it.
	 *
	 * Defaults to `true`, so every other caller behaves exactly as it always has.
	 */
	public async getDocWithSync(noteId: string, options?: { connect?: boolean }): Promise<Y.Doc> {
		const raw = this.normalizeNoteId(noteId);
		const expectedWorkspaceId = this.activeWorkspaceId;
		// The name the doc was opened under. This used to be worked out again here, after the wait,
		// so a workspace switch landing in between named the NEW workspace's room while the doc was
		// still the old workspace's copy, and the connection below would have synced one into the
		// other. A switch kept the old doc alive under its old name, so check the workspace too.
		const { key: roomName, doc } = await this.getDocReadyEntry(raw);
		if (this.activeWorkspaceId !== expectedWorkspaceId || this.docs.get(roomName) !== doc) {
			throw new WorkspaceChangedError();
		}
		// A trash/archive asked for while this note was still empty here, from an earlier session.
		if (readStubAction(roomName)) this.watchStubIntent(roomName, doc);
		if (options?.connect !== false) this.noteRoomInterest(roomName);
		// Track note rooms with no IDB content (empty Y.Doc stubs on fresh install).
		// These rooms need their first WS sync before they have real content; NoteGrid
		// holds the shimmer until pendingNoteWsSync reaches zero.
		if (!this.isNotesRegistryRoom(roomName) && !this.noIdbContentRooms.has(roomName) && !this.wsEverSynced.has(roomName)) {
			const hasIdbContent = this.hasPersistedNoteContent(doc);
			recordSyncDiagRequested(roomName, hasIdbContent);
			if (!hasIdbContent) {
				this.noIdbContentRooms.add(roomName);
				this.startedEmptyRooms.add(roomName);
				// Somebody opening this one note shouldn't wait behind a hundred others: it gets its
				// live connection. Everybody else's copy comes in bulk.
				// Not an encrypted room: the server can't hand those out in bulk (it can't read them), so
				// they go straight to their relay connection.
				if (options?.connect === false && !this.isEncryptedRoom(roomName)) this.firstLoad?.add(roomName);
				this.queueConnectionStatus();
			}
		}
		// Note the ordering: the no-IDB-content bookkeeping above runs first, so a room that
		// has nothing locally is already in noIdbContentRooms by the time shouldRoomConnect
		// is asked about it.
		const wantsConnection = this.shouldRoomConnect(roomName);
		recordSyncDiagConnectionIntent(roomName, wantsConnection);
		if (wantsConnection) this.ensureWebsocketProvider(roomName, doc);
		// Offline-first behavior: return once the document is hydrated from IndexedDB
		// and websocket wiring exists. Connection establishment can happen asynchronously.
		return doc;
	}

	public async getNotesRegistryDoc(): Promise<Y.Doc> {
		const doc = await this.getDocWithSync(NOTES_REGISTRY_ID);
		doc.getArray<Y.Map<any>>(NOTES_LIST_KEY);
		doc.getArray<string>(NOTE_ORDER_KEY);
		return doc;
	}

	public async getNotesList(): Promise<Y.Array<Y.Map<any>>> {
		const doc = await this.getNotesRegistryDoc();
		return doc.getArray<Y.Map<any>>(NOTES_LIST_KEY);
	}

	public async getNoteOrder(): Promise<Y.Array<string>> {
		const doc = await this.getNotesRegistryDoc();
		return doc.getArray<string>(NOTE_ORDER_KEY);
	}

	/**
	 * Return the Yjs layout map from the notes-registry doc.
	 * Currently stores 'columnSlots' (number[]) — the number of cards per
	 * column at the last drag-and-drop commit.  Other devices read this to
	 * reconstruct the same column grouping via splitIntoColumnsBySlotLengths,
	 * avoiding height-based packing divergence across viewports.
	 */
	public async getNoteLayout(): Promise<Y.Map<unknown>> {
		const doc = await this.getNotesRegistryDoc();
		return doc.getMap('noteLayout');
	}

	public async setNoteOrder(noteIds: readonly string[]): Promise<void> {
		const noteOrder = await this.getNoteOrder();
		const next = Array.from(new Set(noteIds.map((id) => this.normalizeNoteId(id))));
		const current = noteOrder.toArray();
		if (current.length === next.length && current.every((id, index) => id === next[index])) {
			return;
		}

		const registryDoc = (noteOrder as any).doc as Y.Doc | undefined | null;
		const run = (): void => {
			if (noteOrder.length > 0) {
				noteOrder.delete(0, noteOrder.length);
			}
			if (next.length > 0) {
				noteOrder.insert(0, next.slice());
			}
		};

		if (registryDoc) registryDoc.transact(run);
		else run();
	}

	public async createNote(noteId: string, title = ''): Promise<void> {
		// Registry + order are maintained independently for efficient list rendering and DnD updates.
		const key = this.normalizeNoteId(noteId);
		const notesList = await this.getNotesList();
		const noteOrder = await this.getNoteOrder();
		const needsListEntry = !notesList.toArray().some((item) => String(item.get('id') ?? '').trim() === key);
		const needsOrderEntry = !noteOrder.toArray().includes(key);
		if (!needsListEntry && !needsOrderEntry) {
			await this.getDocWithSync(key);
			return;
		}

		// ONE transaction for both arrays, and that is load-bearing rather than tidy.
		//
		// These used to be two separate transacts, which meant two separate updates on the wire -
		// and a collaborator could observe the notesList entry before the noteOrder entry. Their
		// grid has a self-healing repair (`ensureOrderContainsAllRegistryIds` in NoteGrid) that
		// appends any registry id missing from the order, so in that gap THEIR device wrote the
		// id into noteOrder itself. A local write, which the pending-change rules then
		// (correctly, by their own logic) read as "this user did it" - so a note created by
		// somebody else appeared instantly on everyone's grid instead of waiting behind the chip.
		// Measured: the receiving device's diff reported `local: true`.
		//
		// Writing both arrays atomically means nobody can ever see the half-state.
		const registryDoc = (notesList as any).doc as Y.Doc | undefined
			?? (noteOrder as any).doc as Y.Doc | undefined
			?? null;
		const run = (): void => {
			if (needsListEntry) {
				const map = new Y.Map<any>();
				map.set('id', key);
				map.set('title', String(title ?? ''));
				notesList.push([map]);
			}
			if (needsOrderEntry) noteOrder.insert(0, [key]);
		};
		if (registryDoc) registryDoc.transact(run);
		else run();

		// Ensure note doc + providers are initialized.
		await this.getDocWithSync(key);
	}

	/**
	 * Insert shared-note reference ids (e.g. `shared-placement:<uuid>`) at the
	 * front of the active workspace's noteOrder, same as a newly created note.
	 * Unlike createNote, this never touches notesList and never calls
	 * getDocWithSync — a reference has no local doc to create; it already
	 * resolves through externalRoomAliases to a doc owned by another
	 * workspace. Ids already present in noteOrder are skipped. Caller is
	 * responsible for ordering refIds (e.g. newest-accepted first).
	 */
	public async addNoteReferences(refIds: readonly string[], options?: { origin?: unknown }): Promise<void> {
		if (refIds.length === 0) return;
		const noteOrder = await this.getNoteOrder();
		const existing = new Set(noteOrder.toArray());
		const toInsert = refIds
			.map((id) => this.normalizeNoteId(id))
			.filter((id) => !existing.has(id));
		if (toInsert.length === 0) return;
		const registryDoc = (noteOrder as any).doc as Y.Doc | undefined | null;
		const run = (): void => {
			noteOrder.insert(0, toInsert);
		};
		if (registryDoc) registryDoc.transact(run, options?.origin);
		else run();
	}

	/** Remove shared-note reference ids from the active workspace's noteOrder
	 *  (e.g. after the share was revoked or left). Positionless — removes
	 *  wherever the id currently sits, including a manually dragged position. */
	public async removeNoteReferences(refIds: readonly string[], options?: { origin?: unknown }): Promise<void> {
		if (refIds.length === 0) return;
		const noteOrder = await this.getNoteOrder();
		const toRemove = new Set(refIds.map((id) => this.normalizeNoteId(id)));
		const current = noteOrder.toArray();
		const registryDoc = (noteOrder as any).doc as Y.Doc | undefined | null;
		const run = (): void => {
			for (let i = current.length - 1; i >= 0; i--) {
				if (toRemove.has(current[i])) noteOrder.delete(i, 1);
			}
		};
		if (registryDoc) registryDoc.transact(run, options?.origin);
		else run();
	}

	public async deleteNote(noteId: string, destroyNoteDoc = true): Promise<void> {
		// Remove from both user-visible registry and order list.
		const key = this.normalizeNoteId(noteId);
		const notesList = await this.getNotesList();
		const noteOrder = await this.getNoteOrder();
		const arr = notesList.toArray();
		const idx = arr.findIndex((item) => String(item.get('id') ?? '').trim() === key);
		if (idx !== -1) {
			const registryDoc = (notesList as any).doc as Y.Doc | undefined | null;
			const run = (): void => {
				notesList.delete(idx, 1);
			};
			if (registryDoc) registryDoc.transact(run);
			else run();
		}

		const orderIdx = noteOrder.toArray().findIndex((id) => String(id).trim() === key);
		if (orderIdx !== -1) {
			const registryDoc = (noteOrder as any).doc as Y.Doc | undefined | null;
			const run = (): void => {
				noteOrder.delete(orderIdx, 1);
			};
			if (registryDoc) registryDoc.transact(run);
			else run();
		}

		if (destroyNoteDoc) {
			this.destroyDoc(key);
		}
	}

	// ─── Trash (soft-delete) API ──────────────────────────────────────────

	/**
	 * Move a note to trash (soft-delete).
	 *
	 * Sets `metadata.trashed = true` and `metadata.trashedAt = Date.now()`
	 * inside the note's Yjs document. The note is NOT removed from the
	 * registry or ordering arrays — the change propagates through normal
	 * CRDT sync and the UI filters trashed notes out of the main grid.
	 *
	 * The note doc and its providers remain alive so the trash state change
	 * syncs to the server and other tabs. Physical deletion (registry
	 * removal + doc destroy) is handled by the server-side cleanup process
	 * once the retention period expires, or immediately via permanentlyDeleteNote().
	 */
	public async trashNote(noteId: string): Promise<void> {
		await this.writeNoteState(noteId, 'trash');
	}

	/**
	 * Restore a trashed note (un-trash / undo soft-delete).
	 *
	 * Sets `metadata.trashed = false` and clears `metadata.trashedAt` to null.
	 * The note reappears in the main grid for all connected clients.
	 */
	public async restoreNote(noteId: string): Promise<void> {
		await this.writeNoteState(noteId, 'restore');
	}

	/** Archive a note, or bring it back. Like trashing, it stays in the order: the views decide who sees it. */
	public async setNoteArchived(noteId: string, archived: boolean): Promise<void> {
		await this.writeNoteState(noteId, archived ? 'archive' : 'unarchive');
	}

	private applyNoteState(doc: Y.Doc, action: StubNoteAction): void {
		// The actor goes in the same transaction as the flag, so a collaborator's device can name
		// whoever did this from the update that told it the note was trashed - rather than waiting
		// ~10s for a separate event and guessing which note it referred to.
		if (action === 'trash') setNoteTrashed(doc, true, undefined, this.actingUserId);
		else if (action === 'restore') setNoteTrashed(doc, false);
		else setNoteArchived(doc, action === 'archive');
	}

	/**
	 * Trash / restore / archive / unarchive, made to stick on a note this device has no copy of yet.
	 *
	 * Written straight away either way (the card goes the instant it's pressed, offline included).
	 * If the doc was an empty stub, the write never saw the creator's copy and can lose to it when
	 * that arrives - measured at exactly half the time - so the intent is remembered and re-checked
	 * once real content lands. See stubNoteWrites.ts.
	 */
	private async writeNoteState(noteId: string, action: StubNoteAction): Promise<void> {
		const key = this.normalizeNoteId(noteId);
		const doc = await this.getDocWithSync(key);
		const room = this.roomNameFor(key);
		const wasStub = !this.hasPersistedNoteContent(doc);
		this.applyNoteState(doc, action);
		if ((action === 'trash' || action === 'restore') && this.isEncryptedRoom(room)) {
			for (const listener of this.encryptedTrashSubscribers) {
				try {
					listener(room, action === 'trash');
				} catch (err) {
					console.warn('[e2ee] trash listener failed', err);
				}
			}
		}
		if (!wasStub) {
			// It knew everything already, so nothing can undo it. Drop any older intent for this room.
			forgetStubAction(room);
			return;
		}
		rememberStubAction(room, action);
		this.watchStubIntent(room, doc);
	}

	private watchStubIntent(room: string, doc: Y.Doc): void {
		watchStubNote({
			room,
			doc,
			isStub: (target) => !this.hasPersistedNoteContent(target),
			apply: (target, action) => this.applyNoteState(target, action),
		});
	}

	/**
	 * Check whether a specific note is currently trashed.
	 *
	 * Reads the `trashed` flag directly from the note's Yjs metadata map.
	 * Returns false for notes that pre-date the trash feature (legacy notes
	 * with no `trashed` field in their metadata).
	 */
	public async isNoteTrashed(noteId: string): Promise<boolean> {
		const key = this.normalizeNoteId(noteId);
		const doc = await this.getDocWithSync(key);
		return readTrashState(doc).trashed;
	}

	/**
	 * Permanently delete a note — removes from registry, order, and destroys
	 * the Yjs document and all its providers. This is irreversible.
	 *
	 * Use this for:
	 *   - Immediate permanent deletion (skip trash).
	 *   - Server-side cleanup of expired trashed notes.
	 *   - User-initiated "empty trash" / "delete permanently" actions.
	 */
	public async permanentlyDeleteNote(noteId: string): Promise<void> {
		forgetStubAction(this.roomNameFor(this.normalizeNoteId(noteId)));
		await this.deleteNote(noteId, true);
	}

	public async moveNoteToWorkspaceLocally(noteId: string, targetWorkspaceId: string, opts?: { sourceWorkspaceId?: string | null; title?: string | null }): Promise<MoveNoteMetadataMapping> {
		const key = this.normalizeNoteId(noteId);
		const sourceWorkspaceId = typeof opts?.sourceWorkspaceId === 'string' && opts.sourceWorkspaceId.trim()
			? opts.sourceWorkspaceId.trim()
			: this.activeWorkspaceId;
		const normalizedTargetWorkspaceId = typeof targetWorkspaceId === 'string' ? targetWorkspaceId.trim() : '';
		const sourceWorkspaceIsActive = sourceWorkspaceId === this.activeWorkspaceId;
		if (!sourceWorkspaceId) {
			throw new Error('Cannot move a note without an active source workspace');
		}
		if (!normalizedTargetWorkspaceId) {
			throw new Error('Target workspace is required');
		}
		if (normalizedTargetWorkspaceId === sourceWorkspaceId) {
			return EMPTY_MOVE_NOTE_METADATA_MAPPING;
		}

		const sourceNoteRoomName = `${sourceWorkspaceId}:${key}`;
		const sourceRegistryRoomName = `${sourceWorkspaceId}:${NOTES_REGISTRY_ID}`;
		// Rollbacks can target a workspace that is no longer active in the UI. In that
		// case read the source note and registry through isolated IndexedDB rooms instead
		// of the live active-workspace providers.
		const sourceNoteRoom = sourceWorkspaceIsActive
			? null
			: await this.openIsolatedRoom(sourceNoteRoomName, { initializeRegistry: false });
		const sourceRegistryRoom = sourceWorkspaceIsActive
			? null
			: await this.openIsolatedRoom(sourceRegistryRoomName, { initializeRegistry: true });
		const sourceDoc = sourceWorkspaceIsActive
			? await this.getDocReady(key)
			: sourceNoteRoom!.doc;
		const noteTitle = String(opts?.title || sourceDoc.getText('title').toString() || key).trim() || key;
		const noteState = Y.encodeStateAsUpdate(sourceDoc);
		const drawingIds = readDrawingLinkState(sourceDoc).drawingIds.filter((drawingId) => !drawingId.includes(':'));
		const metadataMapping = await this.remapNoteMoveMetadata(sourceDoc, normalizedTargetWorkspaceId);
		const targetNoteRoomName = `${normalizedTargetWorkspaceId}:${key}`;
		const targetRegistryRoomName = `${normalizedTargetWorkspaceId}:${NOTES_REGISTRY_ID}`;
		// Move via isolated rooms so the destination note and registry can be fully
		// persisted before we tear down the source room and delete its IndexedDB.
		const targetNoteRoom = await this.openIsolatedRoom(targetNoteRoomName, { initializeRegistry: false });
		const cachedTargetRegistryDoc = this.docs.get(targetRegistryRoomName) ?? null;
		const targetRegistryRoom = cachedTargetRegistryDoc
			? null
			: await this.openIsolatedRoom(targetRegistryRoomName, { initializeRegistry: true });
		const targetRegistryDoc = cachedTargetRegistryDoc ?? targetRegistryRoom!.doc;
		const targetDrawingRooms: Array<{
			sourceRoomName: string;
			targetRoomName: string;
			state: Uint8Array;
			targetRoom: { doc: Y.Doc; destroy: () => void };
		}> = [];
		const sourceDrawingRooms: Array<{ roomName: string; room: { doc: Y.Doc; destroy: () => void } }> = [];

		try {
			for (const drawingId of drawingIds) {
				const sourceDrawingRoomName = `${sourceWorkspaceId}:${drawingId}`;
				const sourceDrawingRoom = sourceWorkspaceIsActive
					? null
					: await this.openIsolatedRoom(sourceDrawingRoomName, { initializeRegistry: false });
				if (sourceDrawingRoom) {
					sourceDrawingRooms.push({ roomName: sourceDrawingRoomName, room: sourceDrawingRoom });
				}
				const sourceDrawingDoc = sourceWorkspaceIsActive
					? await this.getDocReady(drawingId)
					: sourceDrawingRoom!.doc;
				const targetRoomName = `${normalizedTargetWorkspaceId}:${drawingId}`;
				targetDrawingRooms.push({
					sourceRoomName: sourceDrawingRoomName,
					targetRoomName: targetRoomName,
					state: Y.encodeStateAsUpdate(sourceDrawingDoc),
					targetRoom: await this.openIsolatedRoom(targetRoomName, { initializeRegistry: false }),
				});
			}
			Y.applyUpdate(targetNoteRoom.doc, noteState);
			targetNoteRoom.doc.transact(() => {
				setNoteCollection(targetNoteRoom.doc, metadataMapping.collectionId);
				setNoteLabelIds(targetNoteRoom.doc, metadataMapping.labelIds);
				targetNoteRoom.doc.getMap<any>('metadata').set('updatedAt', Date.now());
			}, this.internalOrigin);
			this.upsertRegistryNoteEntry(targetRegistryDoc, key, noteTitle);
			await this.waitForIsolatedRoomPersistence(targetNoteRoomName, targetNoteRoom.doc, { initializeRegistry: false });
			await this.waitForIsolatedRoomPersistence(targetRegistryRoomName, targetRegistryDoc, { initializeRegistry: true });
			for (const drawingRoom of targetDrawingRooms) {
				Y.applyUpdate(drawingRoom.targetRoom.doc, drawingRoom.state);
				await this.waitForIsolatedRoomPersistence(drawingRoom.targetRoomName, drawingRoom.targetRoom.doc, { initializeRegistry: false });
			}
			const sourceRegistryDoc = sourceWorkspaceIsActive
				? await this.getNotesRegistryDoc()
				: sourceRegistryRoom!.doc;
			this.removeRegistryNoteEntry(sourceRegistryDoc, key);
			if (sourceWorkspaceIsActive) {
				await this.waitForPersistenceTurn();
			} else {
				await this.waitForIsolatedRoomPersistence(sourceRegistryRoomName, sourceRegistryDoc, { initializeRegistry: true });
			}
			this.destroyRoom(sourceNoteRoomName);
			await this.deleteIndexedDbDatabase(sourceNoteRoomName);
			for (const drawingRoom of targetDrawingRooms) {
				this.destroyRoom(drawingRoom.sourceRoomName);
				await this.deleteIndexedDbDatabase(drawingRoom.sourceRoomName);
			}
			return metadataMapping;
		} finally {
			for (const drawingRoom of sourceDrawingRooms) {
				drawingRoom.room.destroy();
			}
			sourceNoteRoom?.destroy();
			sourceRegistryRoom?.destroy();
			for (const drawingRoom of targetDrawingRooms) {
				drawingRoom.targetRoom.destroy();
			}
			targetNoteRoom.destroy();
			targetRegistryRoom?.destroy();
		}
	}

	private async remapNoteMoveMetadata(sourceDoc: Y.Doc, targetWorkspaceId: string): Promise<MoveNoteMetadataMapping> {
		const sourceCollectionId = readCollectionState(sourceDoc).collectionId;
		const sourceLabelIds = readLabelState(sourceDoc).labelIds;
		if (!sourceCollectionId && sourceLabelIds.length === 0) {
			return EMPTY_MOVE_NOTE_METADATA_MAPPING;
		}

		const sourceCollectionsDoc = await this.getDocWithSync(COLLECTIONS_REGISTRY_DOC_ID);
		const sourceLabelsDoc = await this.getDocWithSync(LABELS_REGISTRY_DOC_ID);
		const targetCollectionsRoomName = `${targetWorkspaceId}:${COLLECTIONS_REGISTRY_DOC_ID}`;
		const targetLabelsRoomName = `${targetWorkspaceId}:${LABELS_REGISTRY_DOC_ID}`;
		const cachedTargetCollectionsDoc = this.docs.get(targetCollectionsRoomName) ?? null;
		const cachedTargetLabelsDoc = this.docs.get(targetLabelsRoomName) ?? null;
		const targetCollectionsRoom = await this.openIsolatedRoom(`${targetWorkspaceId}:${COLLECTIONS_REGISTRY_DOC_ID}`);
		const targetLabelsRoom = await this.openIsolatedRoom(`${targetWorkspaceId}:${LABELS_REGISTRY_DOC_ID}`);
		try {
			const collectionMapping = this.ensureTargetCollectionForMove(
				readCollectionsFromDoc(sourceCollectionsDoc),
				targetCollectionsRoom.doc,
				sourceCollectionId,
			);
			const labelMapping = this.ensureTargetLabelsForMove(
				readLabelsFromDoc(sourceLabelsDoc),
				targetLabelsRoom.doc,
				sourceLabelIds,
			);
			await this.waitForIsolatedRoomPersistence(`${targetWorkspaceId}:${COLLECTIONS_REGISTRY_DOC_ID}`, targetCollectionsRoom.doc);
			await this.waitForIsolatedRoomPersistence(`${targetWorkspaceId}:${LABELS_REGISTRY_DOC_ID}`, targetLabelsRoom.doc);
			if (cachedTargetCollectionsDoc && cachedTargetCollectionsDoc !== targetCollectionsRoom.doc) {
				Y.applyUpdate(cachedTargetCollectionsDoc, Y.encodeStateAsUpdate(targetCollectionsRoom.doc), this.internalOrigin);
			}
			if (cachedTargetLabelsDoc && cachedTargetLabelsDoc !== targetLabelsRoom.doc) {
				Y.applyUpdate(cachedTargetLabelsDoc, Y.encodeStateAsUpdate(targetLabelsRoom.doc), this.internalOrigin);
			}
			return {
				collectionId: collectionMapping.collectionId,
				labelIds: labelMapping.labelIds,
				collectionIdPairs: collectionMapping.collectionIdPairs,
				labelIdPairs: labelMapping.labelIdPairs,
			};
		} finally {
			targetCollectionsRoom.destroy();
			targetLabelsRoom.destroy();
		}
	}

	private ensureTargetLabelsForMove(sourceLabels: readonly LabelRecord[], targetLabelsDoc: Y.Doc, sourceLabelIds: readonly string[]): Pick<MoveNoteMetadataMapping, 'labelIds' | 'labelIdPairs'> {
		if (sourceLabelIds.length === 0) return { labelIds: [], labelIdPairs: [] };
		const sourceById = new Map(sourceLabels.map((label) => [label.id, label]));
		const targetLabels = readLabelsFromDoc(targetLabelsDoc);
		const targetByName = new Map(targetLabels.map((label) => [label.name.trim().toLocaleLowerCase(), label]));
		const nextLabelIds: string[] = [];
		const labelIdPairs: MoveNoteMetadataIdPair[] = [];
		for (const sourceLabelId of sourceLabelIds) {
			const sourceLabel = sourceById.get(sourceLabelId) ?? null;
			if (!sourceLabel) continue;
			const comparableName = sourceLabel.name.trim().toLocaleLowerCase();
			let targetLabel = targetByName.get(comparableName) ?? null;
			if (!targetLabel) {
				targetLabel = createLabel(targetLabelsDoc, { name: sourceLabel.name, color: sourceLabel.color }) ?? null;
				if (targetLabel) {
					targetByName.set(comparableName, targetLabel);
				}
			}
			if (targetLabel && !nextLabelIds.includes(targetLabel.id)) {
				nextLabelIds.push(targetLabel.id);
				labelIdPairs.push({ sourceId: sourceLabel.id, targetId: targetLabel.id });
			}
		}
		return { labelIds: nextLabelIds, labelIdPairs };
	}

	private ensureTargetCollectionForMove(sourceCollections: readonly CollectionRecord[], targetCollectionsDoc: Y.Doc, sourceCollectionId: string | null): LocalMoveCollectionMapping {
		if (!sourceCollectionId) return { collectionId: null, collectionIdPairs: [] };
		const sourceById = new Map(sourceCollections.map((collection) => [collection.id, collection]));
		const sourceChain: CollectionRecord[] = [];
		let cursor = sourceById.get(sourceCollectionId) ?? null;
		const seen = new Set<string>();
		while (cursor && !seen.has(cursor.id)) {
			seen.add(cursor.id);
			sourceChain.unshift(cursor);
			cursor = cursor.parentId ? sourceById.get(cursor.parentId) ?? null : null;
		}
		if (sourceChain.length === 0) return { collectionId: null, collectionIdPairs: [] };

		let targetParentId: string | null = null;
		const collectionIdPairs: MoveNoteMetadataIdPair[] = [];
		for (const sourceCollection of sourceChain) {
			const comparableName = sourceCollection.name.trim().toLocaleLowerCase();
			let targetCollection = readCollectionsFromDoc(targetCollectionsDoc).find((collection) => (
				collection.parentId === targetParentId && collection.name.trim().toLocaleLowerCase() === comparableName
			)) ?? null;
			if (!targetCollection) {
				targetCollection = createCollection(targetCollectionsDoc, {
					name: sourceCollection.name,
					parentId: targetParentId,
				}) ?? null;
			}
			if (!targetCollection) {
				return {
					collectionId: targetParentId,
					collectionIdPairs,
				};
			}
			collectionIdPairs.push({ sourceId: sourceCollection.id, targetId: targetCollection.id });
			targetParentId = targetCollection.id;
		}
		return { collectionId: targetParentId, collectionIdPairs };
	}

	public destroyDoc(noteId: string): void {
		const raw = this.normalizeNoteId(noteId);
		this.destroyRoom(this.roomNameFor(raw));
	}

	/**
	 * Tear a room down completely — document, IndexedDB provider and socket.
	 *
	 * Returns false when it refuses. **It refuses for a room holding local edits the server
	 * has not seen**, because destroying one of those is not a tidy-up, it is throwing away
	 * the user's work: `getDoc` will happily create a fresh empty document under the same
	 * name afterwards, and nothing downstream can tell the difference between "this note is
	 * empty" and "this note was destroyed before it synced". A note created offline and then
	 * caught by an alias refresh would simply vanish.
	 *
	 * The cost of refusing is a room lingering under a name the alias map no longer wants,
	 * which is untidy and recoverable. The cost of not refusing is lost data. Once the server
	 * confirms it holds those edits the marker clears and a later pass can collect it.
	 */
	private destroyRoom(roomName: string, reason?: string): boolean {
		const doc = this.docs.get(roomName);
		if (!doc) return false;

		logClientEvent('DOC_LIFECYCLE', { ...peekNoteDebugContext(roomName), event: 'doc-destroy' });
		if (hasRoomOfflineEdit(roomName)) {
			console.warn(
				`[yjs] refusing to destroy room with unsent local edits — ${roomName} (reason=${reason ?? 'unspecified'})`
			);
			recordSyncDiagLifecycle(`destroy-REFUSED room=${roomName} reason=${reason ?? 'unspecified'} (unsent edits)`);
			return false;
		}
		recordSyncDiagRoomDestroyed(roomName, reason);
		clearNoteDebugSession(roomName);

		const wsProvider = this.websocketProviders.get(roomName);
		const provider = this.providers.get(roomName);

		this.docs.delete(roomName);
		this.providers.delete(roomName);
		this.websocketProviders.delete(roomName);
		this.queueRoomDestroyedNotification(roomName);
		this.readyPromiseResolvers.get(roomName)?.();
		this.readyPromiseResolvers.delete(roomName);
		this.readyPromises.delete(roomName);
		this.websocketReadyPromises.delete(roomName);
		this.pendingSyncRooms.delete(roomName);
		{
			const timer = this.pendingSyncTimers.get(roomName);
			if (timer !== undefined) clearTimeout(timer);
			this.pendingSyncTimers.delete(roomName);
		}
		this.pendingSyncQueuedAt.delete(roomName);
		this.wsEverSynced.delete(roomName);
		this.updatedAtDocs.delete(roomName);
		this.localEditTrackedRooms.delete(roomName);
		this.roomInterest.delete(roomName);
		this.noIdbContentRooms.delete(roomName);
		this.startedEmptyRooms.delete(roomName);
		this.firstLoad?.remove(roomName);

		this.wsCleanup.get(roomName)?.();
		this.docCleanup.get(roomName)?.();
		this.wsCleanup.delete(roomName);
		this.docCleanup.delete(roomName);

		try {
			wsProvider?.disconnect?.();
			wsProvider?.destroy?.();
		} catch {
			// ignore
		}
		try {
			provider?.destroy?.();
		} catch {
			// ignore
		}
		doc.destroy();
		this.updateConnectionState();
		this.emitConnectionStatus();
		return true;
	}

	private teardownAllRooms(): void {
		// Copy keys first since destroyRoom mutates the map.
		const rooms = Array.from(this.docs.keys());
		for (const roomName of rooms) {
			this.destroyRoom(roomName, 'teardown-all');
		}
		this.pendingSyncRooms.clear();
		for (const timer of this.pendingSyncTimers.values()) clearTimeout(timer);
		this.pendingSyncTimers.clear();
		this.pendingSyncQueuedAt.clear();
		this.wsEverSynced.clear();
		this.noIdbContentRooms.clear();
		this.startedEmptyRooms.clear();
		this.firstLoad?.clear();
		this.updatedAtDocs.clear();
		this.localEditTrackedRooms.clear();
		this.roomInterest.clear();
		this.viewportRooms = new Set<string>();
		this.viewportOrder = new Map<string, number>();
		this.pinnedRoom = null;
		this.pooledRooms = new Set<string>();
		this.registryHydrated = false;
		this.registryWsSynced = false;
	}

	private ensureRegistryStructure(doc: Y.Doc): void {
		doc.transact(() => {
			doc.getArray<Y.Map<any>>(NOTES_LIST_KEY);
			doc.getArray<string>(NOTE_ORDER_KEY);
			doc.getMap('noteLayout');
		}, this.internalOrigin);
	}

	private removeRegistryNoteEntry(doc: Y.Doc, noteId: string): void {
		this.ensureRegistryStructure(doc);
		const notesList = doc.getArray<Y.Map<any>>(NOTES_LIST_KEY);
		const noteOrder = doc.getArray<string>(NOTE_ORDER_KEY);
		const normalizedNoteId = this.normalizeNoteId(noteId);
		doc.transact(() => {
			for (let index = notesList.length - 1; index >= 0; index--) {
				const item = notesList.get(index);
				if (String(item?.get?.('id') ?? '').trim() === normalizedNoteId) {
					notesList.delete(index, 1);
				}
			}
			for (let index = noteOrder.length - 1; index >= 0; index--) {
				if (String(noteOrder.get(index) ?? '').trim() === normalizedNoteId) {
					noteOrder.delete(index, 1);
				}
			}
		}, this.internalOrigin);
	}

	private upsertRegistryNoteEntry(doc: Y.Doc, noteId: string, title: string): void {
		this.ensureRegistryStructure(doc);
		const notesList = doc.getArray<Y.Map<any>>(NOTES_LIST_KEY);
		const noteOrder = doc.getArray<string>(NOTE_ORDER_KEY);
		const normalizedNoteId = this.normalizeNoteId(noteId);
		doc.transact(() => {
			for (let index = notesList.length - 1; index >= 0; index--) {
				const item = notesList.get(index);
				if (String(item?.get?.('id') ?? '').trim() === normalizedNoteId) {
					notesList.delete(index, 1);
				}
			}
			const entry = new Y.Map<any>();
			entry.set('id', normalizedNoteId);
			entry.set('title', String(title || ''));
			notesList.insert(0, [entry]);
			for (let index = noteOrder.length - 1; index >= 0; index--) {
				if (String(noteOrder.get(index) ?? '').trim() === normalizedNoteId) {
					noteOrder.delete(index, 1);
				}
			}
			noteOrder.insert(0, [normalizedNoteId]);
		}, this.internalOrigin);
	}

	private ensureStructure(doc: Y.Doc): void {
		// Yjs root types are created on first access and are stable thereafter.
		// Re-running this method is safe and will not create duplicates.
		// All four root types that constitute the canonical note shape are
		// pre-initialized here so downstream code can assume they exist.
		doc.transact(() => {
			doc.getText('title');
			doc.getText('content');
			doc.getXmlFragment('contentRich');
			doc.getArray<Y.Map<any>>('checklist');
			doc.getMap<any>('metadata');
		}, this.internalOrigin);
	}

	private hasPersistedNoteContent(doc: Y.Doc): boolean {
		const metadata = doc.getMap<any>('metadata');
		if (
			metadata.has('type') &&
			metadata.has('createdAt') &&
			metadata.has('updatedAt') &&
			metadata.has('trashed') &&
			metadata.has('archived') &&
			metadata.has('collectionId') &&
			metadata.has('labelIds') &&
			metadata.has('reminderAt') &&
			metadata.has('isPinned') &&
			metadata.has('lastAccessedAt')
		) return true;

		if (doc.getText('title').length > 0) return true;
		if (doc.getText('content').length > 0) return true;
		if (doc.getXmlFragment('contentRich').length > 0) return true;
		if (doc.getArray<Y.Map<any>>('checklist').length > 0) return true;

		return false;
	}

	private async openIsolatedRoom(roomName: string, opts?: { initializeRegistry?: boolean }): Promise<{ doc: Y.Doc; destroy: () => void }> {
		if (typeof (globalThis as any).indexedDB === 'undefined') {
			throw new Error('IndexedDB is not available in this runtime');
		}
		const doc = new Y.Doc();
		if (opts?.initializeRegistry) this.ensureRegistryStructure(doc);
		else this.ensureStructure(doc);
		const provider = new IndexeddbPersistence(roomName, doc);
		await this.waitForIsolatedProviderSynced(provider);
		return {
			doc,
			destroy: () => {
				try {
					provider.destroy();
				} catch {
					// ignore
				}
				try {
					doc.destroy();
				} catch {
					// ignore
				}
			},
		};
	}

	private waitForIsolatedProviderSynced(provider: IndexeddbPersistence): Promise<void> {
		if ((provider as any).synced === true) {
			return Promise.resolve();
		}
		return new Promise<void>((resolve, reject) => {
			const onSynced = (): void => {
				cleanup();
				resolve();
			};
			const onError = (error: unknown): void => {
				cleanup();
				reject(error instanceof Error ? error : new Error(String(error)));
			};
			const cleanup = (): void => {
				(provider as any).off?.('synced', onSynced);
				(provider as any).off?.('error', onError);
			};
			(provider as any).on?.('synced', onSynced);
			(provider as any).on?.('error', onError);
			queueMicrotask(() => {
				if ((provider as any).synced === true) {
					onSynced();
				}
			});
		});
	}

	private async waitForIsolatedRoomPersistence(roomName: string, expectedDoc: Y.Doc, opts?: { initializeRegistry?: boolean; timeoutMs?: number }): Promise<void> {
		const expectedStateVector = Y.encodeStateVector(expectedDoc);
		const timeoutAt = Date.now() + (opts?.timeoutMs ?? 4_000);
		while (true) {
			// Re-open the room through IndexedDB and compare state vectors instead of
			// trusting a single persistence callback; this catches slow write flushes
			// before the source workspace data is removed.
			const verifyRoom = await this.openIsolatedRoom(roomName, { initializeRegistry: opts?.initializeRegistry });
			try {
				const actualStateVector = Y.encodeStateVector(verifyRoom.doc);
				if (this.uint8ArraysEqual(actualStateVector, expectedStateVector)) {
					return;
				}
			} finally {
				verifyRoom.destroy();
			}
			if (Date.now() >= timeoutAt) {
				throw new Error(`Timed out waiting for IndexedDB persistence for ${roomName}`);
			}
			await this.waitForPersistenceTurn(40);
		}
	}

	private uint8ArraysEqual(left: Uint8Array, right: Uint8Array): boolean {
		if (left.length !== right.length) return false;
		for (let index = 0; index < left.length; index += 1) {
			if (left[index] !== right[index]) return false;
		}
		return true;
	}

	private waitForPersistenceTurn(delayMs = 0): Promise<void> {
		return new Promise((resolve) => {
			if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
				window.setTimeout(resolve, delayMs);
				return;
			}
			setTimeout(resolve, delayMs);
		});
	}

	private deleteIndexedDbDatabase(name: string): Promise<void> {
		if (typeof indexedDB === 'undefined' || !name) {
			return Promise.resolve();
		}
		return new Promise((resolve) => {
			try {
				const request = indexedDB.deleteDatabase(name);
				request.onsuccess = () => resolve();
				request.onerror = () => resolve();
				request.onblocked = () => resolve();
			} catch {
				resolve();
			}
		});
	}

	private ensureProvider(roomName: string, doc: Y.Doc): void {
		if (this.providers.has(roomName)) {
			return;
		}

		if (typeof (globalThis as any).indexedDB === 'undefined') {
			throw new Error(
				'IndexedDB is not available in this runtime. ' +
					'DocumentManager requires IndexedDB for offline persistence (y-indexeddb).'
			);
		}

		// One IndexedDB room per Yjs room name. Paused from the start if the page is hidden.
		const provider = new IndexeddbPersistence(roomName, doc, { paused: this.storagePaused });
		this.providers.set(roomName, provider);
		recordSyncDiagRequested(roomName);
		logClientEvent('IDB_LIFECYCLE', { ...peekNoteDebugContext(roomName), event: 'hydration-start' });

		if (!this.readyPromises.has(roomName)) {
			this.readyPromises.set(roomName, this.waitForSynced(roomName, provider));
		}
	}

	/**
	 * Lower connects sooner. The whole point is that position in the connect queue stops being
	 * arbitrary: the note you have open, then what is on screen from the top down, then the
	 * rooms kept warm for other reasons.
	 *
	 * `connectProvidersStaggered` fires index 0 immediately and spreads the rest, so whatever
	 * sorts first here pays one handshake and nothing else.
	 */
	/**
	 * Where this room sits in the connect queue. The rules live in roomConnectionPool.ts as a
	 * pure function, where they are tested — see the note there on why queue POSITION, not
	 * queue length, is what the user actually experiences.
	 */
	private compareConnectionRank(left: string, right: string): number {
		return compareConnectionRank(left, right, {
			pinnedRoom: this.pinnedRoom,
			viewportOrder: this.viewportOrder,
			interest: this.roomInterest,
		});
	}

	/** Order providers so the ones the user is waiting on are at the front of the queue. */
	private sortByConnectionPriority(providers: WebsocketProvider[]): WebsocketProvider[] {
		return providers
			.map((provider, index) => ({ provider, index }))
			// Index as a final tiebreaker keeps this stable regardless of the engine's sort.
			.sort((left, right) =>
				this.compareConnectionRank(left.provider.roomname, right.provider.roomname)
				|| (left.index - right.index)
			)
			.map((entry) => entry.provider);
	}

	/** Something wants this room connected, now. Recomputes the pool and acts on it. */
	private noteRoomInterest(roomName: string): void {
		this.roomInterest.set(roomName, Date.now());
		this.reconcileRoomConnections();
	}

	/**
	 * Recompute which rooms should hold a socket. The rules themselves live in
	 * roomConnectionPool.ts as a pure function, where they can actually be tested.
	 *
	 * Expiry is evaluated here rather than on a timer of its own — the watchdog tick calls
	 * through, so a grace window is never more than ~10 s late in being noticed.
	 */
	private recomputeConnectionPool(): void {
		const { pooled, expired } = computeConnectionPool({
			viewportRooms: this.viewportRooms,
			pinnedRoom: this.pinnedRoom,
			interest: this.roomInterest,
			now: Date.now(),
			graceMs: DocumentManager.ROOM_INTEREST_GRACE_MS,
			maxWarm: DocumentManager.MAX_WARM_ROOMS,
		});
		for (const roomName of expired) this.roomInterest.delete(roomName);
		this.pooledRooms = pooled;
	}

	/**
	 * Bring every live document's socket into line with what the pool now says.
	 *
	 * Both directions matter. Connecting what should be connected is the obvious half; the
	 * other half is closing sockets nothing wants any more, which is the only thing stopping
	 * a long session from arriving at one socket per note by a slower route.
	 */
	private reconcileRoomConnections(): void {
		this.recomputeConnectionPool();
		let detached = false;
		// Collected rather than acted on inline, because a provider connects the moment it is
		// constructed (`connect: this.websocketEnabled`) — so the order these are CREATED in is
		// the order they hit the handshake queue. Iterating `this.docs` directly meant that
		// order was whatever the Map happened to hold.
		const toAttach: string[] = [];
		for (const roomName of this.docs.keys()) {
			const wanted = this.shouldRoomConnect(roomName);
			recordSyncDiagConnectionIntent(roomName, wanted);
			const hasProvider = this.websocketProviders.has(roomName);
			if (wanted === hasProvider) continue;
			if (wanted) {
				toAttach.push(roomName);
			} else {
				// deferEmit: a scroll can retire a dozen rooms' grace windows in one pass, and
				// emitting per room would be a dozen React state updates to say one thing.
				this.detachWebsocketProvider(roomName, { deferEmit: true });
				detached = true;
			}
		}
		toAttach.sort((left, right) => this.compareConnectionRank(left, right));
		for (const roomName of toAttach) {
			const doc = this.docs.get(roomName);
			if (!doc) continue;
			try {
				this.ensureWebsocketProvider(roomName, doc);
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				console.warn(`[yjs-ws] could not attach provider for room=${roomName}: ${msg}`);
			}
		}
		if (detached) {
			this.updateConnectionState();
			this.emitConnectionStatus();
		}
	}

	/**
	 * Close and discard this room's socket while KEEPING its document.
	 *
	 * Deliberately does not run `docCleanup`. Those are doc-level listeners and one of them
	 * is what records that you edited this note with nothing to push it — detaching that
	 * along with the socket would recreate, exactly, the hole that moving it out of
	 * ensureWebsocketProvider was meant to close. The document, its IndexedDB provider and
	 * its handlers all stay; only the connection goes.
	 */
	private detachWebsocketProvider(roomName: string, options?: { deferEmit?: boolean }): void {
		const wsProvider = this.websocketProviders.get(roomName);
		if (!wsProvider) return;
		this.wsCleanup.get(roomName)?.();
		this.wsCleanup.delete(roomName);
		this.websocketProviders.delete(roomName);
		this.websocketReadyPromises.delete(roomName);
		// Destroying a provider emits no disconnect event, so the report's gauges have to be
		// told explicitly or they drift upward for the rest of the session.
		recordSyncDiagRoomDestroyed(roomName, 'pool-evicted');
		const timer = this.staggeredConnectTimers.get(roomName);
		if (timer !== undefined) {
			clearTimeout(timer);
			this.staggeredConnectTimers.delete(roomName);
		}
		try {
			wsProvider.disconnect?.();
			wsProvider.destroy?.();
		} catch {
			// ignore
		}
		if (options?.deferEmit !== true) {
			this.updateConnectionState();
			this.emitConnectionStatus();
		}
	}

	/**
	 * Hold a connection for the room open in the editor, or release it with null.
	 *
	 * Also refreshes the room's ordinary interest, so closing the editor leaves it warm for
	 * the grace window rather than dropping it the instant the overlay animates out — closing
	 * a note and immediately reopening it is common and should cost nothing.
	 */
	public setPinnedRoom(noteId: string | null): void {
		const raw = noteId ? this.normalizeNoteId(noteId) : '';
		const next = raw ? this.roomNameFor(raw) : null;
		if (next === this.pinnedRoom) return;
		const previous = this.pinnedRoom;
		this.pinnedRoom = next;
		if (previous) this.roomInterest.set(previous, Date.now());
		if (next) this.roomInterest.set(next, Date.now());
		this.reconcileRoomConnections();
		if (next) this.connectRoomNow(next);
	}

	/**
	 * Skip this room to the front of the queue.
	 *
	 * Opening a note is the one moment the user is unambiguously waiting on one specific room.
	 * Its provider may already exist and be sitting on a staggered timer behind a dozen others,
	 * which measured as 6-8 s before a collaborator's edit appeared. Cancelling that timer and
	 * connecting costs one handshake.
	 *
	 * Note what this does NOT do: disconnect first. A provider that is already connected is
	 * left alone, and a provider mid-attempt is only told to connect, never torn down — see the
	 * stranding trap in connectProvidersStaggered.
	 */
	private connectRoomNow(roomName: string): void {
		if (!this.websocketEnabled) return;
		const provider = this.websocketProviders.get(roomName) as any;
		if (!provider) return;
		if (provider.wsconnected === true) return;
		const timer = this.staggeredConnectTimers.get(roomName);
		if (timer !== undefined) {
			clearTimeout(timer);
			this.staggeredConnectTimers.delete(roomName);
		}
		try {
			provider.wsUnsuccessfulReconnects = 0;
			provider.connect();
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			console.warn(`[yjs-ws] priority connect failed for room=${roomName}: ${msg}`);
		}
	}

	/**
	 * Tell the manager which notes are on screen, and which ones this user actually uses.
	 *
	 * `recentNoteIds` is why a note at the BOTTOM of the grid is not punished for being
	 * there. People arrange their most-used notes at the top and the bottom, those being the
	 * two fastest places to reach, and a purely viewport-driven pool would leave the bottom
	 * ones cold until you arrived — which you would see, as the card updating a beat after
	 * you got there. Seeding the pool with the notes you open most means your habitual notes
	 * are live before you scroll anywhere near them, and makes the behaviour the same on
	 * every launch instead of depending on what you happened to scroll past.
	 *
	 * Both lists are note ids, not room names; aliases resolve through roomNameFor.
	 */
	public setViewportRooms(viewportNoteIds: readonly string[], recentNoteIds?: readonly string[]): void {
		const next = new Set<string>();
		for (const noteId of viewportNoteIds) {
			const raw = this.normalizeNoteId(noteId);
			if (!raw) continue;
			next.add(this.roomNameFor(raw));
		}
		const now = Date.now();
		// Refresh interest for everything visible, so leaving the viewport starts the grace
		// window from NOW rather than from whenever it first appeared.
		for (const roomName of next) this.roomInterest.set(roomName, now);
		for (const noteId of recentNoteIds ?? []) {
			const raw = this.normalizeNoteId(noteId);
			if (!raw) continue;
			const roomName = this.roomNameFor(raw);
			// Only a floor, never a refresh: a recently-opened note that is off screen should
			// age out like anything else, or the seed would pin it for the whole session.
			if (!this.roomInterest.has(roomName)) this.roomInterest.set(roomName, now);
		}
		// Order is preserved from the caller's array (NoteGrid sends them top-first) and is
		// what connectionRank reads. A Set keeps insertion order, so `next` carries it too.
		const order = new Map<string, number>();
		let position = 0;
		for (const roomName of next) order.set(roomName, position++);
		this.viewportOrder = order;
		this.viewportRooms = next;
		this.reconcileRoomConnections();
	}

	/**
	 * Should this room hold a live socket right now?
	 *
	 * Four of these are not negotiable, and each one is a bug we would otherwise be choosing:
	 *
	 *   - **Registries.** The grid's note list and ordering come from them. Nothing renders
	 *     without them, so they are never subject to any of this.
	 *   - **A room with unsent local edits.** You edited it offline and nothing has pushed it
	 *     yet. Leave this out and the edit sits in IndexedDB forever while the person you
	 *     share it with sees nothing — no error, no badge, nothing wrong on screen.
	 *   - **A room with no local content at all**, unless it's being fetched in bulk. A
	 *     connection each is how 1,343 imported notes took seven minutes, so the bulk route
	 *     (firstLoadQueue.ts) has first go. One the server had nothing for, or everything if the
	 *     server can't do it, still connects. This set drains itself either way.
	 *   - **The upgrade boot.** Until the room markers have been initialised once, an empty
	 *     marker set is indistinguishable from "nothing to send", and an edit made offline
	 *     BEFORE this shipped would be stranded behind a socket that now never opens. So the
	 *     first boot connects everything, exactly as before, and the markers are only trusted
	 *     afterwards. See roomOfflineEditMarkers.ts.
	 */
	private shouldRoomConnect(roomName: string): boolean {
		if (this.isRegistryRoom(roomName)) return true;
		if (hasRoomOfflineEdit(roomName)) return true;
		if (this.noIdbContentRooms.has(roomName) && !this.firstLoad?.has(roomName)) return true;
		if (!isRoomOfflineEditTrackingInitialised() && !this.startedEmptyRooms.has(roomName)) return true;
		return this.pooledRooms.has(roomName);
	}

	/**
	 * Notes that came back in bulk. The same update a live connection would have sent, merged the same
	 * way, so it doesn't matter if one of those got there first or somebody has typed in the meantime.
	 * IndexedDB saves it like any other change.
	 *
	 * A note the server had nothing for (made on another device seconds ago, say) stays in
	 * noIdbContentRooms, and since the queue has let go of it, it gets a live connection.
	 */
	private mergeBulkLoad(answers: readonly FirstLoadAnswer[]): void {
		for (const { roomName, state } of answers) {
			const doc = this.docs.get(roomName);
			if (!doc) continue;
			try {
				if (state) Y.applyUpdate(doc, state, this.bulkLoadOrigin);
			} catch (err) {
				console.warn(`[yjs] bulk copy unreadable, leaving it to the live connection: ${roomName}`, err);
			}
			if (this.hasPersistedNoteContent(doc)) this.noIdbContentRooms.delete(roomName);
		}
		this.reconcileRoomConnections();
		this.emitConnectionStatus();
	}

	private ensureWebsocketProvider(roomName: string, doc: Y.Doc): void {
		// A connection syncs this doc with the server's room of this name, both ways. So it is only
		// ever made for the doc registered under that name, and only for a name with its workspace
		// in it: anything else syncs one room's copy into another room (src/core/roomNames.ts).
		if (!namesAWorkspace(roomName) || this.docs.get(roomName) !== doc) {
			console.warn(`[yjs-ws] refusing to connect a doc under a room it is not registered as: ${roomName}`);
			recordSyncBreadcrumb('ws-refused-mismatch', { room: roomName });
			return;
		}
		const existing = this.websocketProviders.get(roomName);
		if (existing) {
			if (!this.websocketReadyPromises.has(roomName)) {
				this.websocketReadyPromises.set(roomName, this.waitForWebsocketConnected(existing));
			}
			return;
		}

		if (typeof (globalThis as any).WebSocket === 'undefined') {
			throw new Error(
				'WebSocket is not available in this runtime. ' +
					'DocumentManager requires WebSocket support for collaborative sync (y-websocket).'
			);
		}

		// Attach only after IndexedDB hydration has completed (enforced by getDocWithSync).
		// ── Mobile-resilient provider configuration ──────────────────────
		//   resyncInterval: 30 000 ms (30 s) — periodically re-sends Yjs
		//     Sync Step 1 to the server, causing it to reply with any updates
		//     the client is missing. This covers silent message loss on flaky
		//     mobile networks where the WS connection stays alive but
		//     individual frames are dropped by intermediate proxies/NAT.
		//   maxBackoffTime: 5 000 ms — caps the exponential reconnect delay
		//     to 5 seconds. The default 2.5 s is fine for desktop; 5 s gives
		//     mobile radios a bit more time to come back up after a cell
		//     tower switch without making the user wait too long.
		//   disableBc: false (default) — BroadcastChannel remains enabled
		//     for same-origin same-browser cross-tab sync (instant, no WS).
		const encrypted = this.isEncryptedRoom(roomName);
		const wsProvider = encrypted
			? this.createEncryptedConnection(roomName, doc)
			: new WebsocketProvider(this.websocketUrl, roomName, doc, {
				connect: this.websocketEnabled,
				resyncInterval: 30_000,
				maxBackoffTime: 5_000,
			});

		recordSyncDiagWsCreated(roomName, this.websocketEnabled);
		logClientEvent('WS_LIFECYCLE', { ...peekNoteDebugContext(roomName), event: 'ws-provider-create' });

		const onStatus = (event: { status: string }): void => {
			recordSyncDiagStatus(roomName, event.status);
			logClientEvent('WS_LIFECYCLE', { ...peekNoteDebugContext(roomName), event: 'ws-status', status: event.status });
			if (this.wsDebug) {
				console.info(`[yjs-ws] room=${roomName} status=${event.status} url=${this.websocketUrl}`);
			}
			this.updateConnectionState();
			this.emitConnectionStatus();
		};
		const onConnectionClose = (event?: CloseEvent): void => {
			// A new socket re-offers our full state, so the repair budget resets with it.
			this.syncRepairAttempted.delete(roomName);
			recordSyncDiagClose(roomName, (event as any)?.code ?? null);
			logClientEvent('WS_LIFECYCLE', {
				...peekNoteDebugContext(roomName),
				event: 'ws-connection-close',
				code: (event as any)?.code ?? null,
				reason: (event as any)?.reason ?? null,
			});
			if ((event as any)?.code === 1008 && (event as any)?.reason === 'encrypted-room' && !encrypted) {
				// Not a refusal: this workspace is encrypted and the room belongs on the relay. Move it
				// across once this handler has unwound. Never torn down for it.
				const workspaceId = this.workspaceIdForRoom(roomName);
				if (workspaceId) setTimeout(() => this.markEncryptedWorkspaces([workspaceId]), 0);
				this.updateConnectionState();
				this.emitConnectionStatus();
				return;
			}
			if ((event as any)?.code === 1008 && encrypted && (event as any)?.reason === 'deleted' && !this.isRegistryRoom(roomName)) {
				// The note was deleted: by someone's delete-forever, or the auto-delete after its time in
				// the trash (plan decision 45d). The server can't edit an encrypted note list, so this
				// device takes it out of the open workspace's list itself. Not while it holds unsent edits
				// to it: those stay, visible, rather than vanish with the note.
				//
				// And only for a note already in the trash HERE (attack review M7). The close is the
				// server's word, and the server is who encryption doesn't trust: taking its word would let
				// it delete any note from every device's list. Both real deletions start in the trash, and
				// the device that deleted it forever also takes it out of the list itself, which reaches
				// this device through the relay. So a note not trashed here stays, with its copy open;
				// its edits are marked unsent from now on, which is the truth. Not destroyed either: the
				// next open would be refused again, round and round.
				const doc = this.docs.get(roomName);
				if (!doc || !readTrashState(doc).trashed) {
					console.warn(`[e2ee] the server says ${roomName} was deleted, but it isn't in the trash here: keeping it`);
					this.updateConnectionState();
					this.emitConnectionStatus();
					return;
				}
				const workspaceId = this.workspaceIdForRoom(roomName);
				if (workspaceId && workspaceId === this.activeWorkspaceId && !hasRoomOfflineEdit(roomName)) {
					const noteId = roomName.slice(workspaceId.length + 1);
					setTimeout(() => {
						void this.deleteNote(noteId, true).catch((err) => console.warn(`[e2ee] could not drop deleted note ${roomName}`, err));
					}, 0);
					return;
				}
			}
			if ((event as any)?.code === 1008 && (event as any)?.reason === LIST_REFUSED_CLOSE_REASON) {
				// Not an access refusal: this device's copy of the list holds another workspace's
				// entries, and the server won't take it. Unwound after this handler, like the teardown below.
				setTimeout(() => { void this.discardRefusedList(roomName); }, 0);
				return;
			}
			if ((event as any)?.code === 1008) {
				// Server explicitly denied access (share revoked or note deleted).
				// Stop retrying — schedule room destruction to unwind after this handler.
				// Announce it first, though: an attached drawing can be refused purely because
				// its collaborator rows were never written, and that is recoverable.
				for (const listener of this.accessDeniedSubscribers) {
					try {
						listener(roomName);
					} catch {
						// A listener throwing must not block the teardown below.
					}
				}
				setTimeout(() => { if (this.docs.has(roomName)) this.destroyRoom(roomName); }, 0);
				return;
			}
			if (this.wsDebug) {
				console.info(`[yjs-ws] room=${roomName} connection-close url=${this.websocketUrl}`);
			}
			this.updateConnectionState();
			this.emitConnectionStatus();
		};
		const onConnectionError = (err: unknown): void => {
			recordSyncDiagError(roomName);
			const msg = err instanceof Error ? err.message : String(err);
			logClientEvent('WS_LIFECYCLE', {
				...peekNoteDebugContext(roomName),
				event: 'ws-connection-error',
				error: msg,
				browserOnline: this.browserOnline,
			});
			if (this.browserOnline) {
				console.warn(`[yjs-ws] room=${roomName} connection-error=${msg} url=${this.websocketUrl}`);
			} else if (this.wsDebug) {
				console.info(`[yjs-ws] room=${roomName} connection-error=${msg} url=${this.websocketUrl} offline=true`);
			}
			this.updateConnectionState();
			this.emitConnectionStatus();
		};
		const onSync = (isSynced: boolean): void => {
			if (isSynced) recordSyncDiagSynced(roomName);
			logClientEvent('WS_LIFECYCLE', { ...peekNoteDebugContext(roomName), event: 'ws-sync', isSynced });
			if (isSynced) {
				this.wsEverSynced.add(roomName);
				// Mark the registry as WS-synced for the first time. NoteGrid uses this
				// to hold the shimmer up until server content is available, preventing
				// layout shifts on fresh login when IDB is empty.
				if (this.isNotesRegistryRoom(roomName) && !this.registryWsSynced) {
					this.registryWsSynced = true;
				}
				// This used to clear the room's unsent-edit marker outright, under a comment
				// claiming the edits had "demonstrably gone out". They had not. `synced` fires on
				// the server answering OUR SyncStep1; our edits leave on a different, uncorrelated
				// message, and the protocol has no acknowledgement at all. So a socket dying
				// between the two dropped the edits AND the only record that they were owed.
				//
				// Now we ask, and only when we are actually owing something — so the common case
				// costs no frames. The marker is cleared in the reply handler, or not at all.
				// An encrypted room needs no question: the relay acknowledges every update, and its
				// `confirmed` (below) clears the marker.
				if (hasRoomOfflineEdit(roomName) && !encrypted) this.requestSyncConfirmation(roomName, wsProvider);
				const syncedWorkspaceId = this.workspaceIdForRoom(roomName);
				if (syncedWorkspaceId && syncedWorkspaceId === this.activeWorkspaceId) {
					// Only for the active workspace. A non-active one stays marked until a real
					// flush confirms its edits went out, because nothing else will open its rooms.
					clearWorkspaceOfflineEdit(syncedWorkspaceId);
				}
				// If this room had no IDB content at load time, it now has content from
				// the server — remove it from the pending set so NoteGrid can lift the shimmer.
				this.noIdbContentRooms.delete(roomName);
				// Clear any queued promotion — sync beat the debounce, no icon needed.
				const timer = this.pendingSyncTimers.get(roomName);
				if (timer !== undefined) {
					clearTimeout(timer);
					this.pendingSyncTimers.delete(roomName);
				}
				this.pendingSyncQueuedAt.delete(roomName);
				this.pendingSyncRooms.delete(roomName);
				this.emitConnectionStatus();
			}
		};

		// Register our confirmation reply on THIS provider's own handler table. y-websocket does
		// `this.messageHandlers = messageHandlers.slice()` per instance, so this adds a type
		// without patching the library and without touching how sync or awareness are handled.
		if (!encrypted) {
			wsProvider.messageHandlers[SYNC_CONFIRM_STATE_MESSAGE_TYPE] = (_encoder, decoder) => {
				this.handleSyncConfirmation(roomName, wsProvider, decoder);
			};
		}
		// The relay says when the server holds everything this device has: evidence, so the unsent-edit
		// marker clears on it (the y-websocket path gets the same from handleSyncConfirmation).
		const onConfirmed = (): void => {
			if (hasRoomOfflineEdit(roomName)) clearRoomOfflineEdit(roomName, 'relay-acknowledged');
		};
		if (encrypted) (wsProvider as any).on?.('confirmed', onConfirmed);

		(wsProvider as any).on?.('status', onStatus);
		(wsProvider as any).on?.('connection-close', onConnectionClose);
		(wsProvider as any).on?.('connection-error', onConnectionError);
		(wsProvider as any).on?.('sync', onSync);

		this.websocketProviders.set(roomName, wsProvider);
		this.ensureConnectionWatchdog();
		this.wsCleanup.set(roomName, () => {
			(wsProvider as any).off?.('status', onStatus);
			(wsProvider as any).off?.('connection-close', onConnectionClose);
			(wsProvider as any).off?.('connection-error', onConnectionError);
			(wsProvider as any).off?.('sync', onSync);
			(wsProvider as any).off?.('confirmed', onConfirmed);
		});
		if (!this.websocketReadyPromises.has(roomName)) {
			this.websocketReadyPromises.set(roomName, this.waitForWebsocketConnected(wsProvider));
		}
		this.updateConnectionState();
		this.emitConnectionStatus();
	}

	// ─── "Did you actually receive my edits?" ────────────────────────────
	//
	// The Yjs protocol cannot answer that, so we ask. See `src/core/syncConfirm.ts` for why
	// `provider.synced` is the wrong signal and what the exchange looks like on the wire.

	/** Raw send on a provider's socket. Returns false when there is nothing open to send on. */
	private sendOnProviderSocket(provider: WebsocketProvider, frame: Uint8Array): boolean {
		const socket = provider.ws;
		if (!socket || socket.readyState !== socket.OPEN) return false;
		try {
			socket.send(frame);
			return true;
		} catch {
			// A socket that throws on send is already gone. The marker stays set and the next
			// connection asks again, which is exactly the behaviour we want here.
			return false;
		}
	}

	/**
	 * Ask the server what it actually holds for this room.
	 *
	 * Only ever called while we hold an unsent-edit marker, so this costs nothing in the common
	 * case. A failed send is not an error worth reporting: the marker stays set, the room keeps
	 * its socket, and the next sync asks again.
	 */
	private requestSyncConfirmation(roomName: string, provider: WebsocketProvider): void {
		this.sendOnProviderSocket(provider, encodeSyncConfirmRequest());
	}

	/**
	 * The server told us what it holds. Decide whether we still owe it anything.
	 *
	 * Three outcomes, and the marker only clears in the first:
	 *
	 * 1. **Covered** — the server has every clientID we have, at or past our clock. The edits
	 *    really did land. Clear the marker, on evidence this time.
	 * 2. **Behind, and we may write** — send it precisely the diff it is missing (the vector it
	 *    just gave us is the argument `encodeStateAsUpdate` wants) and ask again on the same
	 *    socket. WebSocket ordering guarantees it processes the diff before the second question,
	 *    so one round trip both repairs and confirms. Once per connection; see
	 *    `syncRepairAttempted`.
	 * 3. **Behind, and we may not write** — a VIEWER connection. The server drops a read-only
	 *    client's state deliberately and would close us with 1008 for pushing an update, so
	 *    there is nothing to attempt. The marker stays set, which is the honest answer: those
	 *    edits are on this device and are not going anywhere. (This is half of sub-bug S1 — the
	 *    marker used to be cleared here, making it silent data loss. It is now merely stuck,
	 *    and visible in the breadcrumbs.)
	 */
	private handleSyncConfirmation(roomName: string, provider: WebsocketProvider, decoder: SyncConfirmDecoder): void {
		const doc = this.docs.get(roomName);
		if (!doc) return;

		// Kept as raw bytes as well as a parsed Map: the Map answers "are we covered", and the
		// bytes are exactly what `encodeStateAsUpdate` wants if we are not.
		let serverVectorBytes: Uint8Array;
		let serverVector: Map<number, number>;
		let readOnly: boolean;
		try {
			const state = readSyncConfirmState(decoder);
			readOnly = state.readOnly;
			serverVectorBytes = state.stateVector;
			serverVector = Y.decodeStateVector(serverVectorBytes);
		} catch {
			// A malformed or truncated reply is no evidence at all, so it must not be treated as
			// permission to forget the edits.
			recordSyncBreadcrumb('confirm-unreadable', { room: roomName });
			return;
		}

		// Round trip because yjs exposes no public accessor for the store's state vector as a Map.
		// State vectors are a few bytes per client, so this is not worth avoiding.
		const localVector = Y.decodeStateVector(Y.encodeStateVector(doc));

		if (stateVectorCovers(serverVector, localVector)) {
			clearRoomOfflineEdit(roomName, 'ws-confirmed');
			return;
		}

		const behind = describeUncoveredClients(serverVector, localVector);

		if (readOnly) {
			recordSyncBreadcrumb('confirm-readonly', { room: roomName, behind });
			return;
		}

		if (this.syncRepairAttempted.has(roomName)) {
			// Already pushed a diff on this connection and the server still says it is behind.
			// Stop asking rather than loop; the marker holds the room's socket and the next
			// reconnect starts the conversation over with a full state offer.
			recordSyncBreadcrumb('confirm-still-behind', { room: roomName, behind });
			return;
		}
		this.syncRepairAttempted.add(roomName);

		// Not a full resend: diffed against the server's own vector, so this carries only what it
		// told us it was missing.
		const repair = encodeSyncRepairUpdate(Y.encodeStateAsUpdate(doc, serverVectorBytes));
		if (!this.sendOnProviderSocket(provider, repair)) return;
		recordSyncBreadcrumb('confirm-repair-sent', { room: roomName, behind, bytes: repair.length });
		this.requestSyncConfirmation(roomName, provider);
	}

	// ─── Reconnect-on-foreground ─────────────────────────────────────────

	/**
	 * Force-disconnect and reconnect every active WebSocket provider.
	 *
	 * This is the primary mechanism for ensuring mobile browsers receive
	 * instant CRDT updates after returning from a suspended/backgrounded
	 * state. Mobile OS behaviour (iOS, Android) silently drops WebSocket
	 * connections when tabs go to the background but does NOT fire the
	 * standard `close` event, leaving y-websocket believing it is still
	 * connected. The Yjs awareness heartbeat (15 s) eventually detects the
	 * dead socket but only after 30 s of `messageReconnectTimeout` — during
	 * which all new remote edits are invisible to the user.
	 *
	 * By explicitly calling `disconnect()` then `connect()` on each
	 * provider we:
	 *   1. Tear down the dead underlying WebSocket immediately.
	 *   2. Reset the reconnect backoff counter (`wsUnsuccessfulReconnects`).
	 *   3. Open a fresh TCP/TLS connection.
	 *   4. Run Yjs Sync Step 1 on the new connection, which brings the
	 *      entire Y.Doc up to date in a single round-trip.
	 *
	 * The method uses a short timestamp throttle so rapid successive foreground
	 * events only trigger one reconnect cycle.
	 *
	 * @param reason — Human-readable tag for log output (e.g. "visibilitychange").
	 */
	private lastReconnectAt = 0;
	/**
	 * Pending staggered connect timers, keyed by room.
	 *
	 * Was a flat Set, which meant a second pass cancelled EVERY pending connect including ones
	 * belonging to rooms it wasn't being asked about. Keyed per room, a pass can only cancel
	 * the work it is itself replacing.
	 */
	private staggeredConnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
	private watchdogTimer: ReturnType<typeof setInterval> | null = null;

	/**
	 * Attach a websocket provider to any live doc that somehow has none.
	 *
	 * Narrow on purpose. An earlier version of this also cycled providers that existed but
	 * looked stuck, on the theory that the three chronically-unsynced rooms held a wedged
	 * socket. The forensics disproved that theory and the shipped version then made things
	 * measurably worse — see the comment in the body where that pass used to be. What is left
	 * is the one non-destructive case: creating a provider where none exists.
	 */
	private sweepStuckProviders(): void {
		if (!this.websocketEnabled || !this.browserOnline) return;
		this.maybeMarkRoomTrackingInitialised();
		// Also the moment grace windows actually expire, and where a room that fell out
		// of the pool gets its socket closed.
		this.reconcileRoomConnections();

		// First: a live doc with NO websocket provider at all.
		//
		// This is the case the first version of this watchdog would have walked straight past,
		// because it only iterated websocketProviders — and a room with no provider is not in
		// there. The user found it: scrolling the grid moved the sync count past the three
		// stuck rooms, which only makes sense if re-requesting the doc *creates* a provider,
		// which means there wasn't one. Their event counts said the same thing and I misread
		// it: connects=0 AND closes=0 AND errors=0 is not a socket that failed, it is a socket
		// that was never opened. A room gets into this state when its doc is created early
		// enough to be caught by a teardown (bootstrap calls teardownAllRooms via
		// setActiveWorkspaceId) and nothing happens to re-request it afterwards — NoteGrid's
		// loading effect only re-runs when its deps change, which a destroyed room does not
		// cause. Hence: scroll the grid, the effect re-runs, the room finally connects.
		for (const [roomName, doc] of this.docs.entries()) {
			if (this.websocketProviders.has(roomName)) continue;
			// Only rooms that are SUPPOSED to be connected. This pass used to attach a
			// provider to any live doc that had none, which under connect-what-you-look-at
			// describes every lazily-loaded note — it would have quietly re-opened all ~96
			// sockets within one ten-second tick and undone the entire change.
			if (!this.shouldRoomConnect(roomName)) continue;
			console.warn(`[yjs-ws] watchdog: room has no websocket provider, attaching — ${roomName}`);
			recordSyncDiagWatchdogRescue(roomName);
			logClientEvent('WS_LIFECYCLE', {
				...peekNoteDebugContext(roomName),
				event: 'ws-watchdog-attach-missing-provider',
			});
			try {
				this.ensureWebsocketProvider(roomName, doc);
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				console.warn(`[yjs-ws] watchdog attach failed for room=${roomName}: ${msg}`);
			}
		}

		// There is deliberately NO second pass here cycling providers that exist but look
		// stuck.
		//
		// There was one, and the measurement says it did harm. It was built on the theory that
		// these rooms held a wedged socket — a theory the forensics then disproved
		// (connects=0 closes=0 errors=0 means a socket that was never opened, not one that
		// failed). Shipped anyway, it cycled ~40 rooms four or five times each on a resume,
		// contributed 10-15 closes and 9-11 errors per room, and the resume ended with 0 of 96
		// rooms connected. It was speculative machinery that made the thing it was guarding
		// worse.
		//
		// The one case worth acting on is the one above: a doc that exists with no provider at
		// all. That is non-destructive — it only creates something where nothing was. Anything
		// that tears down a working connection in the hope of getting a better one needs
		// evidence first, and the evidence pointed the other way.
	}

	/**
	 * Decide that the room markers can be trusted from now on.
	 *
	 * Legitimate once the eager upgrade boot has drained: either every room we hold a document
	 * for has synced, or LEGACY_FLUSH_CEILING_MS has passed since sync was switched on, which
	 * is there because "every room" is a condition some devices can never satisfy. Checked
	 * from the watchdog tick rather than on a timer of its own.
	 *
	 * If the app is closed before either happens the flag stays false and the next boot
	 * connects everything again. That is the correct direction to fail in — a slow boot costs
	 * seconds, a stranded edit costs someone their grocery list.
	 */
	private maybeMarkRoomTrackingInitialised(): void {
		if (isRoomOfflineEditTrackingInitialised()) return;
		// Needs a real server connection before anything can be called flushed.
		if (!this.registryWsSynced) return;
		if (this.docs.size === 0) return;
		if (this.websocketFirstEnabledAt === null) return;
		const elapsed = Date.now() - this.websocketFirstEnabledAt;
		if (elapsed < DocumentManager.LEGACY_FLUSH_CEILING_MS) {
			// Fast path: if everything has actually synced there is nothing left to wait for.
			for (const roomName of this.docs.keys()) {
				if (!this.wsEverSynced.has(roomName) && !this.startedEmptyRooms.has(roomName)) return;
			}
		}
		markRoomOfflineEditTrackingInitialised();
	}

	private ensureConnectionWatchdog(): void {
		if (this.watchdogTimer !== null || typeof setInterval === 'undefined') return;
		// Let the sync-timing report read live provider flags for a room that produced no
		// events at all. Event counts cannot explain a socket that was never opened; only the
		// flags can say whether anything still intends to open it. No-op unless ?syncDiag=1.
		setSyncDiagLiveCountsReader(() => {
			let connected = 0;
			for (const provider of this.websocketProviders.values()) {
				if ((provider as any).wsconnected === true) connected++;
			}
			return {
				providers: this.websocketProviders.size,
				connected,
				pooled: this.pooledRooms.size,
				docs: this.docs.size,
			};
		});
		setSyncDiagProviderStateReader((room) => {
			const hasDoc = this.docs.has(room);
			const provider = this.websocketProviders.get(room) as any;
			if (!provider) {
				return `NO PROVIDER (doc ${hasDoc ? 'alive' : 'GONE TOO'}), wsEnabled=${this.websocketEnabled}, online=${this.browserOnline}`;
			}
			return [
				`doc=${hasDoc ? 'alive' : 'GONE'}`,
				`shouldConnect=${provider.shouldConnect}`,
				`wsconnecting=${provider.wsconnecting}`,
				`wsconnected=${provider.wsconnected}`,
				`socket=${provider.ws === null || provider.ws === undefined ? 'null' : 'present'}`,
				`unsuccessfulReconnects=${provider.wsUnsuccessfulReconnects}`,
				`synced=${provider.synced}`,
				`wsEnabled=${this.websocketEnabled}`,
			].join(' ');
		});
		this.watchdogTimer = setInterval(() => {
			try {
				this.sweepStuckProviders();
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				console.warn(`[yjs-ws] watchdog sweep failed: ${msg}`);
			}
		}, DocumentManager.WATCHDOG_INTERVAL_MS);
	}

	/**
	 * Issue `connect()` across providers spread over a short window instead of all at once.
	 *
	 * Measured, on a resume with 98 rooms: every socket died with 1006 when the OS suspended
	 * the tab, then `reconnectAllProviders` reopened all 98 simultaneously with every backoff
	 * counter reset to zero in the same instant — so they retried in lockstep. Result was
	 * ~500 failed attempts and **nothing connected at all for over two minutes**. Even a cold
	 * boot only drains about 7 handshakes per second through Cloudflare and nginx (13.5 s for
	 * 95 sockets on desktop, 13.8 s on a phone — near-identical, so that rate is the server
	 * path, not the client's radio), which means firing 98 at once was never going to be
	 * served any faster. It just turned a queue into a thundering herd.
	 */
	private connectProvidersStaggered(
		providers: WebsocketProvider[],
		windowMs: number,
		options?: { cycle?: boolean }
	): void {
		// Derived, not fixed — see CONNECT_STAGGER_WINDOW_MS. One room connects immediately
		// either way.
		const spacingMs = providers.length > 1 ? windowMs / (providers.length - 1) : 0;
		const cycle = options?.cycle === true;
		providers.forEach((provider, index) => {
			const roomName = provider.roomname;
			const existingTimer = this.staggeredConnectTimers.get(roomName);
			if (existingTimer !== undefined) {
				clearTimeout(existingTimer);
				this.staggeredConnectTimers.delete(roomName);
			}
			const run = (): void => {
				try {
					if (cycle) {
						// Tear down and bring back in ONE step. Doing the disconnect up front and
						// the connect from a timer opened a window where a provider could be
						// left disconnected with `shouldConnect === false` and no pending
						// callback — which y-websocket will never retry out of, because it only
						// retries when it still intends to be connected. That is a one-way door,
						// and it is how a resume ended with 0 of 96 rooms connected and nothing
						// even trying. Cancelling a callback now leaves the provider exactly as
						// it was instead of orphaning it.
						provider.disconnect();
					}
					// Reset backoff so a previously-disconnected provider doesn't sit in a
					// "give up" state waiting out an accumulated exponential delay.
					(provider as any).wsUnsuccessfulReconnects = 0;
					provider.connect();
				} catch (err) {
					const msg = err instanceof Error ? err.message : String(err);
					console.warn(`[yjs-ws] connect failed for room=${roomName}: ${msg}`);
				}
			};
			if (index === 0) {
				// Whatever is first goes immediately — staggering must never add latency to
				// the first connection, only spread out the ones behind it.
				run();
				return;
			}
			// Jitter is as load-bearing as the spacing: without it, providers that failed
			// together just retry together on the next pass and the herd reforms.
			const jitter = Math.random() * spacingMs;
			const timer = setTimeout(() => {
				this.staggeredConnectTimers.delete(roomName);
				// Only the app-level switch is honoured here. `browserOnline` deliberately is
				// not: the offline handler disconnects providers itself, and skipping on a
				// transient `navigator.onLine` reading is what used to orphan them.
				if (!this.websocketEnabled) return;
				run();
			}, index * spacingMs + jitter);
			this.staggeredConnectTimers.set(roomName, timer);
		});
	}

	public reconnectAllProviders(reason: string): void {
		if (!this.websocketEnabled) return;
		if (!this.browserOnline) return;

		// Throttle: collapse rapid-fire events into a single reconnect pass.
		const now = Date.now();
		if (now - this.lastReconnectAt < 250) return;
		this.lastReconnectAt = now;

		this.firstLoad?.retryNow();
		const providers = Array.from(this.websocketProviders.values());
		if (providers.length === 0) return;
		recordSyncDiagLifecycle(`reconnect-all reason=${reason} providers=${providers.length}`);

		if (this.wsDebug) {
			console.info(
				`[yjs-ws] reconnectAllProviders reason=${reason} providers=${providers.length}`
			);
		}

		// Each provider is torn down and brought back in a single step, spread out. See
		// connectProvidersStaggered: separating the two halves orphaned providers.
		this.connectProvidersStaggered(
			this.sortByConnectionPriority(providers),
			DocumentManager.CONNECT_STAGGER_WINDOW_MS,
			{ cycle: true }
		);

		this.updateConnectionState();
		this.emitConnectionStatus();
	}

	private updateConnectionState(): void {
		const prev = this.connectionState;
		if (!this.browserOnline) {
			this.connectionState = 'offline';
		} else if (this.websocketProviders.size === 0) {
			this.connectionState = 'connecting';
		} else {
			const providers = Array.from(this.websocketProviders.values());
			const anyConnected = providers.some((provider) => (provider as any).wsconnected === true);
			if (anyConnected) {
				this.connectionState = 'connected';
			} else {
				// During y-websocket's exponential backoff, wsconnecting is temporarily
				// false while shouldConnect remains true (the provider still intends to
				// reconnect). Without this check, the UI flashes 'offline' red during
				// every backoff interval even though a reconnect is imminent.
				const anyConnecting = providers.some(
					(provider) => (provider as any).wsconnecting === true || (provider as any).shouldConnect === true
				);
				if (anyConnecting) {
					this.connectionState = 'connecting';
				} else if (!this.websocketEnabled) {
					// WS is intentionally disabled (e.g. auth gate before session probe
					// completes). Treat as "connecting" rather than "offline" because the
					// app is still initializing — not genuinely disconnected.
					this.connectionState = 'connecting';
				} else {
					this.connectionState = 'offline';
				}
			}
		}
		if (prev !== this.connectionState) {
			// Per-room breakdown so a "stuck connecting" report can be traced back to
			// whether every room is looping (server/network-wide issue) or just one
			// (that room's own auth/state problem) — the aggregate state alone can't
			// distinguish those, since it flips to 'connected' as soon as ANY single
			// room connects (see anyConnected above).
			const rooms = Array.from(this.websocketProviders.entries()).map(([room, provider]) => ({
				room,
				connected: (provider as any).wsconnected === true,
				connecting: (provider as any).wsconnecting === true,
				shouldConnect: (provider as any).shouldConnect === true,
			}));
			logClientEvent('CONNECTION_STATE', {
				event: 'state-change',
				from: prev,
				to: this.connectionState,
				wsProviders: this.websocketProviders.size,
				browserOnline: this.browserOnline,
				rooms,
			});
		}
	}

	/**
	 * For news that comes in bursts. A big workspace finds it's missing its notes one at a time, and
	 * telling the grid about each redrew the whole thing 1,343 times to say one thing.
	 */
	private queueConnectionStatus(): void {
		if (this.statusTimer !== null) return;
		this.statusTimer = setTimeout(() => {
			this.statusTimer = null;
			this.emitConnectionStatus();
		}, 100);
	}

	private emitConnectionStatus(): void {
		// Derive and sort snapshot IDs for stable identity semantics.
		// Stable ordering prevents unnecessary React external-store emissions and keeps
		// subscribe/update behavior deterministic across browsers.
		const nextPendingSyncNoteIds = Array.from(this.pendingSyncRooms)
			.filter((roomId) => !this.isNotesRegistryRoom(roomId))
			.map((roomId) => this.rawNoteIdFromRoomName(roomId))
			.sort();
		const nextHasPendingSync = nextPendingSyncNoteIds.length > 0;
		const nextPendingNoteWsSync = this.noIdbContentRooms.size;
		const nextBulkLoadRunning = this.firstLoad?.running ?? false;
		const pendingUnchanged =
			this.connectionSnapshot.pendingSyncNoteIds.length === nextPendingSyncNoteIds.length &&
			this.connectionSnapshot.pendingSyncNoteIds.every((id, index) => id === nextPendingSyncNoteIds[index]);
		if (
			this.connectionSnapshot.state === this.connectionState &&
			this.connectionSnapshot.hasPendingSync === nextHasPendingSync &&
			this.connectionSnapshot.registryReady === this.registryHydrated &&
			this.connectionSnapshot.registryWsSynced === this.registryWsSynced &&
			this.connectionSnapshot.pendingNoteWsSync === nextPendingNoteWsSync &&
			this.connectionSnapshot.bulkLoadRunning === nextBulkLoadRunning &&
			pendingUnchanged
		) {
			return;
		}

		this.connectionSnapshot = {
			state: this.connectionState,
			hasPendingSync: nextHasPendingSync,
			pendingSyncNoteIds: nextPendingSyncNoteIds,
			registryReady: this.registryHydrated,
			registryWsSynced: this.registryWsSynced,
			pendingNoteWsSync: nextPendingNoteWsSync,
			bulkLoadRunning: nextBulkLoadRunning,
		};

		for (const listener of this.connectionSubscribers) {
			listener();
		}
	}

	private waitForWebsocketConnected(provider: WebsocketProvider): Promise<void> {
		const alreadyConnected = (provider as any).wsconnected === true;
		if (alreadyConnected) {
			return Promise.resolve();
		}

		return new Promise<void>((resolve) => {
			const onStatus = (event: { status: string }): void => {
				if (event.status === 'connected') {
					cleanup();
					resolve();
				}
			};

			const cleanup = (): void => {
				(provider as any).off?.('status', onStatus);
			};

			(provider as any).on?.('status', onStatus);

			queueMicrotask(() => {
				if ((provider as any).wsconnected === true) {
					cleanup();
					resolve();
				}
			});
		});
	}

	private setStoragePaused(paused: boolean, reason: string): void {
		if (!this.pauseStorageWhenHidden) return;
		if (this.storagePaused === paused) return;
		this.storagePaused = paused;
		let held = 0;
		for (const provider of [...this.providers.values(), ...this.flushStorages]) {
			held += provider.heldUpdates;
			if (paused) provider.pause();
			else provider.resume();
		}
		recordSyncDiagEvent(`storage ${paused ? 'paused' : 'resumed'} (${reason}) rooms=${this.providers.size}${paused ? '' : ` held updates written=${held}`}`);
	}

	private waitForSynced(roomName: string, provider: IndexeddbPersistence): Promise<void> {
		const alreadySynced = (provider as any).synced === true;
		if (alreadySynced) {
			recordSyncDiagIdbReady(roomName);
			return Promise.resolve();
		}

		return new Promise<void>((resolve) => {
			this.readyPromiseResolvers.set(roomName, () => {
				cleanup();
				resolve();
			});

			const onSynced = (): void => {
				recordSyncDiagIdbReady(roomName);
				logClientEvent('IDB_LIFECYCLE', { ...peekNoteDebugContext(roomName), event: 'hydration-end' });
				cleanup();
				resolve();
			};

			// The room's IndexedDB copy couldn't be opened or read (yIndexeddb.ts emits this; the
			// package used to fail silently and leave this promise pending for ever). Carry on
			// without it: the doc stays as it is, which for a note this device holds nothing
			// readable for is an empty stub, and everything downstream already treats that as
			// "not on this device yet" and fetches the server's copy. Rejecting instead would
			// throw into callers that have never had to handle it (this path never ran before).
			const onError = (error: unknown): void => {
				const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
				logClientEvent('IDB_LIFECYCLE', { ...peekNoteDebugContext(roomName), event: 'hydration-error', error: message });
				recordSyncDiagEvent(`storage FAILED ${roomName}: ${message}; carrying on without this device's copy`);
				console.warn(`[idb] could not read this device's copy of ${roomName}; using the server's`, error);
				cleanup();
				resolve();
			};

			const cleanup = (): void => {
				this.readyPromiseResolvers.delete(roomName);
				(provider as any).off?.('synced', onSynced);
				(provider as any).off?.('error', onError);
			};

			(provider as any).on?.('synced', onSynced);
			(provider as any).on?.('error', onError);

			// In case sync finishes between the initial check and handler registration.
			queueMicrotask(() => {
				if ((provider as any).synced === true) {
					onSynced();
				}
			});
		});
	}

	private normalizeNoteId(noteId: string): string {
		if (typeof noteId !== 'string') {
			throw new TypeError('noteId must be a string');
		}
		const trimmed = noteId.trim();
		if (trimmed.length === 0) {
			throw new TypeError('noteId must be a non-empty string');
		}
		return trimmed;
	}

	private roomNameFor(rawNoteId: string): string {
		const externalRoomName = this.externalRoomAliases.get(rawNoteId);
		if (externalRoomName) return externalRoomName;
		// Room names are globally unique across workspaces.
		// If no active workspace is set yet (auth gate), fall back to raw IDs.
		if (!this.activeWorkspaceId) return rawNoteId;
		return `${this.activeWorkspaceId}:${rawNoteId}`;
	}

	private rawNoteIdFromRoomName(roomName: string): string {
		for (const [aliasId, aliasedRoomName] of this.externalRoomAliases.entries()) {
			if (aliasedRoomName === roomName) return aliasId;
		}
		if (!this.activeWorkspaceId) {
			// Best-effort: if the room looks namespaced, strip the first segment.
			const idx = roomName.indexOf(':');
			return idx > 0 ? roomName.slice(idx + 1) : roomName;
		}
		const prefix = `${this.activeWorkspaceId}:`;
		return roomName.startsWith(prefix) ? roomName.slice(prefix.length) : roomName;
	}

	private isNotesRegistryRoom(roomName: string): boolean {
		return roomName === NOTES_REGISTRY_ID || roomName.endsWith(`:${NOTES_REGISTRY_ID}`);
	}

	/** Any of the three registry rooms — notes, collections or labels. */
	private isRegistryRoom(roomName: string): boolean {
		return this.isNotesRegistryRoom(roomName)
			|| roomName === COLLECTIONS_REGISTRY_DOC_ID
			|| roomName.endsWith(`:${COLLECTIONS_REGISTRY_DOC_ID}`)
			|| roomName === LABELS_REGISTRY_DOC_ID
			|| roomName.endsWith(`:${LABELS_REGISTRY_DOC_ID}`);
	}

	/**
	 * The workspace a room belongs to, from `<workspaceId>:<docId>`. Null for an unprefixed
	 * room name (a `markup:*` room, or a stub created before a workspace was known) — callers
	 * treat that as "not attributable to a workspace" rather than guessing at the active one.
	 */
	private workspaceIdForRoom(roomName: string): string | null {
		const separator = roomName.indexOf(':');
		if (separator <= 0) return null;
		if (roomName.startsWith('markup:')) return null;
		return roomName.slice(0, separator);
	}

	/** Is there a live, connected socket for this room right now? */
	private isRoomConnected(roomName: string): boolean {
		return (this.websocketProviders.get(roomName) as any)?.wsconnected === true;
	}

	/**
	 * Notice that a local edit landed on a room with nothing to push it, and remember.
	 *
	 * This used to live inside ensureWebsocketProvider, which quietly made "no socket for
	 * this room" and "no record that you edited this room" the same condition - the one
	 * combination where remembering matters most. Harmless while every doc got a socket the
	 * moment it was asked for. A silent way to lose an offline edit the moment sockets became
	 * something we only open for notes you are actually looking at. It is a doc listener, so
	 * it now lives with the doc, beside ensureUpdatedAtTracking.
	 *
	 * Deliberately NOT skipped for the registry room, unlike ensureUpdatedAtTracking: a note
	 * created offline lives in the registry, and the workspace marker is what gets it
	 * flushed. The per-note pending badge is filtered out inside the handler instead.
	 */
	private ensureLocalEditTracking(roomName: string, doc: Y.Doc): void {
		if (this.localEditTrackedRooms.has(roomName)) return;
		this.localEditTrackedRooms.add(roomName);

		const handler = (tx: Y.Transaction): void => {
			if (!tx.local) return;
			// An encrypted room's relay sends every local change whatever its origin, and until it says
			// the server holds it the change exists only here. Signing out deletes encrypted rooms from the
			// device, so it has to know: a connection that looks fine can be half dead, and a page can close
			// before the acknowledgement comes back (attack review M1). Marked quietly, cleared on the
			// relay's `confirmed`; the offline case below marks it the usual way. The workspace isn't marked
			// here: that would cost an activate call on every startup, and the room's mark is enough to keep
			// the edit (it earns the room a socket, and signing out lists it).
			if (tx.changed.size > 0) {
				const live = this.websocketProviders.get(roomName) as unknown;
				if (live instanceof EncryptedRoomConnection && live.wsconnected && !live.readOnly) markRoomOfflineEdit(roomName, { quiet: true });
			}
			if (tx.origin === this.internalOrigin) return;
			if (tx.origin === this.accessOrigin) return;
			if (tx.origin === this.updatedAtOrigin) return;
			if (tx.origin === RICHTEXT_INTERNAL_ORIGIN) return;
			// A note-order RECONCILE is this device mirroring server/registry state, not the user
			// editing anything. Without this it counts as an unsent offline edit, which makes the
			// registry room refuse destruction and permanently claim a socket.
			if (tx.origin === NOTE_ORDER_RECONCILE_ORIGIN) return;
			if (tx.changed.size > 0 && !this.isRoomConnected(roomName)) {
				// Remember that this workspace owes the server something, so startup can flush
				// only the workspaces that actually need it instead of all of them. Marked
				// ABOVE the two guards below on purpose: the registry matters (a note created
				// offline lives there) and so does a room that has never synced, which is the
				// precise case the startup flush exists to rescue.
				const editedWorkspaceId = this.workspaceIdForRoom(roomName);
				if (editedWorkspaceId) markWorkspaceOfflineEdit(editedWorkspaceId);
				// And the room itself. The workspace marker alone was sufficient only while
				// every room got a socket regardless: the active workspace's marker is
				// cleared the moment its REGISTRY syncs, which says nothing about whether
				// this note's edits ever left the device. Under connect-what-you-look-at
				// that gap is how an off-screen offline edit would sit in IndexedDB
				// forever. A marked room always earns a socket.
				markRoomOfflineEdit(roomName);
			}
			// Registry room writes (order/title metadata) should not produce per-note pending badges.
			// Without this filter, routine registry mutations could produce false-positive sync indicators
			// after refresh/startup even when no actual note content edits occurred offline.
			if (this.isNotesRegistryRoom(roomName)) return;
			// Skip transactions that didn't actually change any Y.Types (e.g. structure
			// assertions, read-only bindings). Without this guard, editor mount can mark a
			// room as pending even when no content was modified.
			if (tx.changed.size === 0) return;
			// Only flag as pending-sync if this room has completed at least one WS
			// sync in this session. Before that, we don't know whether IDB state
			// diverges from the server — the connection header already shows
			// "connecting" which is sufficient feedback during the startup window.
			if (!this.wsEverSynced.has(roomName)) return;
			const connected = this.isRoomConnected(roomName);
			if (!connected && !this.pendingSyncQueuedAt.has(roomName)) {
				// Debounce: queue the room and promote to displayed-pending only if it
				// remains disconnected after PENDING_DISPLAY_DEBOUNCE_MS. This prevents
				// brief reconnect windows (e.g. force-reconnect on foreground-resume)
				// from flashing the sync-pending badge for edits that will sync within
				// seconds without any user action required.
				this.pendingSyncQueuedAt.set(roomName, Date.now());
				const timer = setTimeout(() => {
					this.pendingSyncTimers.delete(roomName);
					if (!this.pendingSyncQueuedAt.has(roomName)) return; // cleared by sync
					const stillConnected = this.isRoomConnected(roomName);
					if (!stillConnected) {
						this.pendingSyncRooms.add(roomName);
						this.emitConnectionStatus();
					} else {
						// Reconnected before debounce fired — discard the queue entry.
						this.pendingSyncQueuedAt.delete(roomName);
					}
				}, DocumentManager.PENDING_DISPLAY_DEBOUNCE_MS);
				this.pendingSyncTimers.set(roomName, timer);
			}
		};
		doc.on('afterTransaction', handler);

		const existingCleanup = this.docCleanup.get(roomName);
		this.docCleanup.set(roomName, () => {
			doc.off('afterTransaction', handler);
			existingCleanup?.();
		});
	}

	/**
	 * Attach an afterTransaction listener on a note doc that automatically
	 * stamps `metadata.updatedAt` with the current epoch-ms on every local
	 * mutation. This covers all edit paths (title, content, checklist items)
	 * without requiring individual editors to manually call touchUpdatedAt.
	 *
	 * The listener is:
	 *   - Skipped for the notes registry doc (registry writes are not user content).
	 *   - Skipped for transactions originated by DocumentManager internals.
	 *   - Skipped for transactions originated by this listener itself (prevents recursion).
	 *   - Only attached once per noteId (tracked via updatedAtDocs set).
	 */
	private ensureUpdatedAtTracking(noteId: string, doc: Y.Doc): void {
		/* Registry doc does not represent user content – no timestamp needed. */
		if (this.isNotesRegistryRoom(noteId)) return;
		/* Already wired for this noteId – avoid double-attach. */
		if (this.updatedAtDocs.has(noteId)) return;
		this.updatedAtDocs.add(noteId);

		const handler = (tx: Y.Transaction): void => {
			/* Only stamp for local user edits, not remote sync or internal writes. */
			if (!tx.local) return;
			if (tx.origin === this.internalOrigin) return;
			if (tx.origin === this.accessOrigin) return;
			if (tx.origin === this.updatedAtOrigin) return;
			if (tx.origin === RICHTEXT_INTERNAL_ORIGIN) return;
			if (tx.origin === NOTE_ORDER_RECONCILE_ORIGIN) return;
			// Guard: a transaction with no actual Yjs map/array changes (e.g. a
			// metadata-only read that wrote `lastAccessedAt` as a side-effect)
			// should not advance `updatedAt` and trigger a bubble score bump.
			if (tx.changed.size === 0) return;
			// Optional diagnostics — enable via window.DEBUG = true in DevTools.
			if (window.DEBUG) {
				console.debug('[BubbleScore] touchUpdatedAt triggered', noteId, 'tx.origin=', tx.origin);
			}
			/* Use the model-layer touchUpdatedAt so the timestamp format is canonical. */
			touchUpdatedAt(doc, this.updatedAtOrigin);
		};
		doc.on('afterTransaction', handler);

		/* Register cleanup so destroyDoc() detaches the listener. */
		const existingCleanup = this.docCleanup.get(noteId);
		this.docCleanup.set(noteId, () => {
			doc.off('afterTransaction', handler);
			existingCleanup?.();
		});
	}

	/**
	 * A chosen sign-out with encrypted workspaces on this device (encrypted-workspaces-plan.md phase 5,
	 * canvas board 5): their rooms leave the device entirely. Every open room of theirs is closed,
	 * unsent edits or not (the person was shown them and typed that they accept losing them), then
	 * every IndexedDB copy whose name starts with one of the workspace ids is deleted. `knownRoomNames`
	 * covers a browser that can't list its databases. Nothing of any other workspace is touched.
	 *
	 * A copy another tab still holds open is deleted once that tab lets go of it.
	 */
	public async removeLocalWorkspaceData(workspaceIds: readonly string[], knownRoomNames: readonly string[] = []): Promise<void> {
		const prefixes = workspaceIds.map((id) => `${String(id || '').trim().toLowerCase()}:`).filter((prefix) => prefix.length > 1);
		if (prefixes.length === 0) return;
		const belongs = (name: string) => prefixes.some((prefix) => name.toLowerCase().startsWith(prefix));
		for (const roomName of [...this.docs.keys()]) {
			if (!belongs(roomName)) continue;
			// destroyRoom keeps a room with unsent edits; these are being given up on purpose.
			clearRoomOfflineEdit(roomName, 'sign-out-removal');
			this.destroyRoom(roomName, 'sign-out-removal');
		}
		let listed: string[] = [];
		try {
			if (typeof (globalThis as any).indexedDB !== 'undefined' && typeof (indexedDB as any).databases === 'function') {
				listed = ((await (indexedDB as any).databases()) as { name?: string }[]).map((db) => db.name ?? '');
			}
		} catch {
			// Can't list them: the known names below still go.
		}
		const names = new Set([...listed, ...knownRoomNames].filter(belongs));
		await Promise.all([...names].map((name) => this.deleteIndexedDbDatabase(name)));
	}

	/**
	 * The server refused this device's copy of a list because it holds entries of another
	 * workspace's list (server/registryCrossover.js). Kept, it would be offered again on every
	 * connect and refused every time, so it goes, along with any changes it hadn't sent: those are
	 * mixed in with the other workspace's entries and can't be told apart here. The notes are rooms
	 * of their own and aren't touched; a note whose entry went with it shows under "Scan for
	 * unreachable notes". The next open fetches the server's copy, which never took the bad entries.
	 */
	private async discardRefusedList(roomName: string): Promise<void> {
		const activeWorkspace = Boolean(this.activeWorkspaceId) && roomName.startsWith(`${this.activeWorkspaceId}:`);
		console.warn(`[yjs] the server refused this device's copy of ${roomName}: it holds another workspace's entries. Replacing it with the server's copy.`);
		recordSyncBreadcrumb('list-refused', { room: roomName, activeWorkspace });
		logClientEvent('WS_LIFECYCLE', { ...peekNoteDebugContext(roomName), event: 'list-refused', activeWorkspace });
		// Without this, destroyRoom keeps a room with unsent changes, and these are the ones refused.
		clearRoomOfflineEdit(roomName, 'list-refused');
		this.destroyRoom(roomName, 'list-refused');
		await this.deleteIndexedDbDatabase(roomName);
		for (const listener of this.listRefusedSubscribers) {
			try {
				listener({ roomName, activeWorkspace });
			} catch {
				// One listener failing must not stop the others.
			}
		}
	}

	/**
	 * Delete this device's local copies of rooms that name no workspace: a list under its bare name
	 * ("__notes_registry__") or a bare note id. Older versions opened the note list that way while
	 * signing in, before the app knew its workspace, so every workspace shared one copy and the
	 * server filed it under whichever workspace the cookie named. Nothing opens rooms like that any
	 * more, and the server refuses the name, so what is left is only a way for the mix-up to happen
	 * again. Returns what it removed, and leaves a breadcrumb saying so.
	 */
	public async removeUnscopedRoomDatabases(): Promise<string[]> {
		if (typeof (globalThis as any).indexedDB === 'undefined') return [];
		if (typeof (indexedDB as any).databases !== 'function') return [];
		let names: string[];
		try {
			const all: { name?: string }[] = await (indexedDB as any).databases();
			names = all.map((db) => db.name ?? '');
		} catch {
			return [];
		}
		const unscoped = names.filter((name) => isUnscopedRoomName(name) && !this.docs.has(name));
		for (const name of unscoped) await this.deleteIndexedDbDatabase(name);
		if (unscoped.length > 0) {
			console.warn(`[yjs] removed ${unscoped.length} local room cop${unscoped.length === 1 ? 'y' : 'ies'} that named no workspace`);
			recordSyncBreadcrumb('unscoped-rooms-removed', {
				count: unscoped.length,
				noteList: unscoped.includes(NOTES_REGISTRY_ID),
			});
		}
		return unscoped;
	}

	/**
	 * Discover all workspace IDs that currently have IndexedDB data stored locally.
	 *
	 * Uses `indexedDB.databases()` to enumerate all room databases and extracts the
	 * unique workspace-ID prefix from each `${workspaceId}:${docId}` database name.
	 * Returns an empty array when the API is unavailable.
	 */
	public async discoverLocalWorkspaceIds(): Promise<string[]> {
		if (typeof (globalThis as any).indexedDB === 'undefined') return [];
		try {
			if (typeof (indexedDB as any).databases !== 'function') return [];
			const allDbs: { name?: string }[] = await (indexedDB as any).databases();
			const workspaceIds = new Set<string>();
			for (const db of allDbs) {
				const name = db.name ?? '';
				const colonIdx = name.indexOf(':');
				if (colonIdx > 0) {
					workspaceIds.add(name.slice(0, colonIdx));
				}
			}
			return Array.from(workspaceIds);
		} catch {
			return [];
		}
	}

	/**
	 * Flush any pending offline Yjs edits for a workspace that is no longer active.
	 *
	 * Called in the online-reconnect path when the user switches workspace while offline.
	 * For each workspace the user edited while offline we must:
	 *   1. Ensure the server session has that workspace active (caller's responsibility).
	 *   2. Open temporary IndexedDB + WS providers for all of that workspace's rooms.
	 *   3. Wait for the Yjs state-vector exchange to upload any pending local edits.
	 *   4. Destroy the temporary providers.
	 *
	 * The temporary providers are outside DocumentManager's managed maps so they cannot
	 * interfere with the currently-active workspace and setWebsocketEnabled() does not
	 * affect them.
	 *
	 * @param previousWorkspaceId — workspace whose offline edits need syncing.
	 * @param timeoutMs           — max time to wait for sync before giving up (default 5 s).
	 */
	public async flushPreviousWorkspaceEdits(previousWorkspaceId: string, timeoutMs = 5_000): Promise<void> {
		if (!previousWorkspaceId || !this.websocketUrl) return;
		// Never flush the currently-active workspace — its rooms are managed by the
		// normal WS providers and opening a second set of providers would cause conflicts.
		if (previousWorkspaceId === this.activeWorkspaceId) return;
		// An encrypted workspace's rooms only go through the relay; /yjs, which the rest of this drives,
		// refuses them.
		if (this.isEncryptedWorkspace(previousWorkspaceId)) {
			return this.flushEncryptedWorkspaceEdits(previousWorkspaceId, timeoutMs);
		}

		// Discover which y-indexeddb databases (= Yjs rooms) exist for the previous
		// workspace by enumerating IndexedDB database names with the workspace prefix.
		// indexedDB.databases() is available on Chrome 71+, Firefox 126+, Safari 15.4+.
		const prefix = `${previousWorkspaceId}:`;
		let roomNames: string[] = [];
		try {
			if (typeof (indexedDB as any).databases === 'function') {
				const allDbs: { name?: string }[] = await (indexedDB as any).databases();
				roomNames = allDbs.map((db) => db.name ?? '').filter((name) => name.startsWith(prefix));
			} else {
				// Fallback: at minimum sync the registry doc. Individual note docs will sync
				// the next time the user opens workspace A.
				roomNames = [`${previousWorkspaceId}:${NOTES_REGISTRY_ID}`];
			}
		} catch {
			return; // Unable to enumerate – skip flush; edits will sync on next manual switch.
		}

		if (roomNames.length === 0) return;

		const tempDocs: Y.Doc[] = [];
		const tempIdbProviders: IndexeddbPersistence[] = [];
		const tempWsProviders: WebsocketProvider[] = [];

		const cleanup = (): void => {
			for (const provider of tempWsProviders) {
				try { provider.disconnect(); provider.destroy(); } catch { /* ignore */ }
			}
			for (const provider of tempIdbProviders) {
				try { provider.destroy(); } catch { /* ignore */ }
			}
			for (const doc of tempDocs) {
				try { doc.destroy(); } catch { /* ignore */ }
			}
		};

		try {
			// Step 1: Open IndexedDB providers for all rooms and wait for local hydration.
			// WS providers must only open AFTER IndexedDB is hydrated so the state vector
			// sent in Sync Step 1 reflects the full local state (including offline edits).
			const idbReadyPromises: Promise<void>[] = [];
			for (const roomName of roomNames) {
				const doc = new Y.Doc();
				tempDocs.push(doc);
				const idb = new IndexeddbPersistence(roomName, doc);
				tempIdbProviders.push(idb);
				idbReadyPromises.push(
					Promise.race([
						new Promise<void>((resolve) => {
							if ((idb as any).synced) { resolve(); return; }
							idb.on('synced', () => resolve());
						}),
						new Promise<void>((resolve) => { window.setTimeout(resolve, 3_000); }),
					])
				);
			}
			await Promise.all(idbReadyPromises);

			// Step 2: Open WS providers (server session still has previousWorkspaceId).
			const wsReadyPromises: Promise<void>[] = [];
			for (let i = 0; i < roomNames.length; i++) {
				const wsProvider = new WebsocketProvider(this.websocketUrl, roomNames[i], tempDocs[i], {
					connect: true,
					resyncInterval: 0,
					maxBackoffTime: 2_000,
				});
				tempWsProviders.push(wsProvider);
				wsReadyPromises.push(
					new Promise<void>((resolve) => {
						if ((wsProvider as any).synced === true) { resolve(); return; }
						const onSync = (isSynced: boolean): void => {
							if (isSynced) {
								(wsProvider as any).off?.('sync', onSync);
								resolve();
							}
						};
						(wsProvider as any).on?.('sync', onSync);
					})
				);
			}

			// Wait for all WS syncs to report back, or bail after timeoutMs.
			let allSynced = false;
			await Promise.race([
				Promise.all(wsReadyPromises).then(() => { allSynced = true; }),
				new Promise<void>((resolve) => { window.setTimeout(resolve, timeoutMs); }),
			]);
			// Only clear the marker when every room reported back. Timing out means we do not
			// know whether the edits landed, and re-flushing next boot is much cheaper than
			// leaving someone's offline note stranded on one device.
			if (allSynced) clearWorkspaceOfflineEdit(previousWorkspaceId);
		} finally {
			cleanup();
		}
	}

	/**
	 * flushPreviousWorkspaceEdits for an encrypted workspace, through the relay instead of /yjs. Also
	 * started the moment someone leaves one (setActiveWorkspaceId), since the relay needs no server
	 * session for it. The rules (only marked rooms, marks clear on the relay's acknowledgement, a copy
	 * connects only once fully loaded, the deadline only bounds the wait) are in
	 * encryptedRelay/encryptedWorkspaceFlush.ts.
	 *
	 * One flush per workspace at a time; a second call joins the first.
	 */
	private flushEncryptedWorkspaceEdits(workspaceId: string, timeoutMs: number): Promise<void> {
		const key = workspaceId.toLowerCase();
		const running = this.encryptedFlushes.get(key);
		if (running) return running;
		const flush = this.runEncryptedWorkspaceFlush(workspaceId, timeoutMs)
			.catch((error) => {
				console.warn(`[e2ee] background flush of ${workspaceId} failed; its edits stay marked`, error);
			})
			.finally(() => {
				if (this.encryptedFlushes.get(key) === flush) this.encryptedFlushes.delete(key);
			});
		this.encryptedFlushes.set(key, flush);
		return flush;
	}

	private async runEncryptedWorkspaceFlush(workspaceId: string, timeoutMs: number): Promise<void> {
		if (!this.websocketUrl) return;
		// Its open rooms already send for themselves.
		if (workspaceId === this.activeWorkspaceId) return;
		const result = await flushEncryptedWorkspace(workspaceId, timeoutMs, {
			roomsWithUnsentEdits: () => readRoomsWithOfflineEdits(),
			clearRoomMark: (roomName) => clearRoomOfflineEdit(roomName, 'relay-acknowledged-flush'),
			clearWorkspaceMark: (id) => clearWorkspaceOfflineEdit(id),
			openCopy: (roomName) => {
				const doc = this.docs.get(roomName);
				if (!doc) return null;
				return { doc, ready: this.readyPromises.get(roomName) ?? null, connected: this.websocketProviders.has(roomName) };
			},
			newCopy: (roomName) => {
				// Paused with every other room while the page is hidden, so a copy of the app frozen in
				// the background can't be frozen holding this note's storage (yIndexeddb.ts).
				const doc = new Y.Doc();
				const storage = new IndexeddbPersistence(roomName, doc, { paused: this.storagePaused });
				this.flushStorages.add(storage);
				const destroy = (): void => {
					this.flushStorages.delete(storage);
					storage.destroy();
				};
				return { doc, storage: { loaded: whenStorageLoaded(storage as any), destroy } };
			},
			connect: (roomName, doc) =>
				new EncryptedRoomConnection({
					url: this.relayUrlFor(roomName),
					roomId: roomName,
					doc,
					resolveKeys: () => (this.encryptedRoomKeys ? this.encryptedRoomKeys(roomName) : Promise.resolve(null)),
					syncState: deviceRelaySyncStateStore(),
					connect: true,
				}),
		});
		if (result.rooms > 0) recordSyncDiagLifecycle(`encrypted-flush ws=${workspaceId.slice(0, 8)} rooms=${result.rooms} sent=${result.sent}`);
	}

	/**
	 * Pull a workspace's full dataset (registry + all notes) from the server into
	 * IndexedDB so it is available offline, even if the user has never visited it.
	 *
	 * Unlike flushPreviousWorkspaceEdits (which only opens rooms that ALREADY exist
	 * in IDB), this method always syncs the registry first to discover the full note
	 * list, then opens every note room. This is the correct path for the initial
	 * offline-preload use case where a workspace has never been loaded on this device.
	 *
	 * The server session MUST already be set to previousWorkspaceId before calling
	 * (the caller is responsible for the POST /activate call).
	 *
	 * @param workspaceId — workspace to pull.
	 * @param timeoutMs   — max time to wait per-sync phase before moving on (default 8 s).
	 * @param onSynced    — optional: handed the synced docs just before they are destroyed, so the
	 *                      caller can draw something from them (a render snapshot, so a later switch
	 *                      to this workspace has cards to show instead of a splash). Called ONLY when
	 *                      the registry itself reported synced: a registry that timed out reads as an
	 *                      empty workspace, and a snapshot built from that would promise "no notes"
	 *                      for a workspace that has plenty. Note docs that timed out are simply blank
	 *                      in the map and it is the caller's job to skip them.
	 */
	public async preloadWorkspaceFromServer(
		workspaceId: string,
		timeoutMs = 8_000,
		onSynced?: (synced: { orderedNoteIds: string[]; docsByNoteId: ReadonlyMap<string, Y.Doc> }) => void
	): Promise<void> {
		if (!workspaceId || !this.websocketUrl) return;
		if (workspaceId === this.activeWorkspaceId) return;
		// Same as flushPreviousWorkspaceEdits: /yjs can't carry an encrypted workspace's rooms.
		if (this.isEncryptedWorkspace(workspaceId)) return;

		const tempDocs: Y.Doc[] = [];
		const tempIdbProviders: IndexeddbPersistence[] = [];
		const tempWsProviders: WebsocketProvider[] = [];

		const cleanup = (): void => {
			for (const p of tempWsProviders) { try { p.disconnect(); p.destroy(); } catch { /* ignore */ } }
			for (const p of tempIdbProviders) { try { p.destroy(); } catch { /* ignore */ } }
			for (const d of tempDocs) { try { d.destroy(); } catch { /* ignore */ } }
		};

		const waitIdb = (idb: IndexeddbPersistence, ms: number): Promise<void> =>
			Promise.race([
				new Promise<void>((resolve) => {
					if ((idb as any).synced) { resolve(); return; }
					idb.on('synced', () => resolve());
				}),
				new Promise<void>((resolve) => { window.setTimeout(resolve, ms); }),
			]);

		// Resolves true when the room really synced, false when it gave up waiting.
		const waitWs = (ws: WebsocketProvider, ms: number): Promise<boolean> =>
			Promise.race([
				new Promise<boolean>((resolve) => {
					if ((ws as any).synced === true) { resolve(true); return; }
					const onSync = (ok: boolean): void => {
						if (ok) { (ws as any).off?.('sync', onSync); resolve(true); }
					};
					(ws as any).on?.('sync', onSync);
				}),
				new Promise<boolean>((resolve) => { window.setTimeout(() => resolve(false), ms); }),
			]);

		try {
			// ── Phase 1: sync the registry to discover the workspace's note IDs ──────
			const registryRoom = `${workspaceId}:${NOTES_REGISTRY_ID}`;
			const registryDoc = new Y.Doc();
			tempDocs.push(registryDoc);

			const registryIdb = new IndexeddbPersistence(registryRoom, registryDoc);
			tempIdbProviders.push(registryIdb);
			await waitIdb(registryIdb, 3_000);

			const registryWs = new WebsocketProvider(this.websocketUrl, registryRoom, registryDoc, {
				connect: true, resyncInterval: 0, maxBackoffTime: 2_000,
			});
			tempWsProviders.push(registryWs);
			const registrySynced = await waitWs(registryWs, timeoutMs);

			// Read note IDs from the synced registry. notesList (NOTES_LIST_KEY) is only
			// ever populated by createNote/upsertRegistryNoteEntry — shared-placement
			// aliases are deliberately never written there (addNoteReferences's own
			// comment: "this never touches notesList"), only into noteOrder. For a
			// Shared-With-Me workspace, notesList is therefore ALWAYS empty by design,
			// so reading only notesList meant this function found zero note IDs and
			// returned here before ever syncing a single note — confirmed 2026-08-20
			// as the reason Shared-With-Me showed no notes at all offline while
			// ordinary owned workspaces preloaded correctly. Union both arrays so this
			// works for every workspace kind.
			const notesList = registryDoc.getArray<Y.Map<any>>(NOTES_LIST_KEY);
			const noteOrderArray = registryDoc.getArray<string>(NOTE_ORDER_KEY);
			// noteOrder first, so the union keeps the grid's order for anything that has one.
			const noteIds = [...new Set([
				...noteOrderArray.toArray().map((id) => String(id ?? '').trim()).filter(Boolean),
				...notesList.toArray().map((item) => String(item.get?.('id') ?? '').trim()).filter(Boolean),
			])];
			const docsByNoteId = new Map<string, Y.Doc>();
			const reportSynced = (): void => {
				if (!onSynced || !registrySynced) return;
				try {
					onSynced({ orderedNoteIds: noteIds, docsByNoteId });
				} catch (err) {
					console.warn('[DocumentManager] preload onSynced handler failed', err);
				}
			};

			if (noteIds.length === 0) {
				reportSynced();
				return;
			}

			// ── Phase 2: sync every note doc in parallel ──────────────────────────────
			const noteWaitPromises: Promise<boolean>[] = [];
			for (const noteId of noteIds) {
				// A shared-placement alias needs to resolve to its real underlying room
				// (the owner's actual workspaceId:noteId), never workspaceId:aliasId —
				// same resolution roomNameFor() does for the active workspace. Can't
				// reuse roomNameFor() directly here: it falls back to
				// this.activeWorkspaceId, which is wrong while preloading a DIFFERENT
				// (inactive) workspace in the background. externalRoomAliases itself has
				// no notion of "current" workspace, so reading it directly is safe
				// regardless of which workspace is actually active right now.
				const noteRoom = this.externalRoomAliases.get(noteId) || `${workspaceId}:${noteId}`;
				const noteDoc = new Y.Doc();
				tempDocs.push(noteDoc);
				docsByNoteId.set(noteId, noteDoc);

				const noteIdb = new IndexeddbPersistence(noteRoom, noteDoc);
				tempIdbProviders.push(noteIdb);
				// Wait for IDB hydration so the state vector reflects existing local data
				// before the WS provider sends Sync Step 1.
				await waitIdb(noteIdb, 2_000);

				const noteWs = new WebsocketProvider(this.websocketUrl, noteRoom, noteDoc, {
					connect: true, resyncInterval: 0, maxBackoffTime: 2_000,
				});
				tempWsProviders.push(noteWs);
				noteWaitPromises.push(waitWs(noteWs, timeoutMs));
			}

			await Promise.race([
				Promise.all(noteWaitPromises),
				new Promise<void>((resolve) => { window.setTimeout(resolve, timeoutMs + 2_000); }),
			]);
			reportSynced();
		} finally {
			cleanup();
		}
	}

	/**
	 * Eagerly initialize the notes registry doc (IndexedDB hydration + WS wiring).
	 *
	 * Called once from the constructor so downstream getNotesRegistryDoc() calls
	 * reuse the same cached doc/providers. Sets registryHydrated = true once
	 * IndexedDB syncing completes and emits a connection status update so UI
	 * components gating on registryReady can render.
	 */
	private initializeRegistry(): void {
		const startTime = Date.now();
		logClientEvent('IDB_LIFECYCLE', { event: 'registry-hydration-start', workspaceId: this.activeWorkspaceId });
		this.getNotesRegistryDoc()
			.then(() => {
				this.registryHydrated = true;
				logClientEvent('IDB_LIFECYCLE', { event: 'registry-hydration-end', workspaceId: this.activeWorkspaceId, durationMs: Date.now() - startTime });
				this.emitConnectionStatus();
			})
			.catch((err: unknown) => {
				// WorkspaceChangedError is expected whenever setActiveWorkspaceId is called
				// while the registry is still hydrating — silently abort, the new workspace
				// will spin up its own initializeRegistry call.
				if (err instanceof WorkspaceChangedError) return;
				console.error('[DocumentManager] Registry initialization failed:', err);
			});
	}
}

