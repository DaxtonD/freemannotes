import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { loadImage } from './core/avatarProfileImage';
import { DocumentManager } from './core/DocumentManager';
import { DocumentManagerProvider } from './core/DocumentManagerContext';
import { fetchNoteStates } from './core/noteStatesApi';
import { initPwa } from './core/pwa';
import { logClientEvent } from './core/debugLogger';
import { StartupHydrationProvider } from './core/StartupHydrationContext';
import {
	hydrateStartupSnapshot,
	readSynchronousStartupHydrationSnapshot,
	readSynchronousWarmStartupBannerUrls,
	readSynchronousWarmStartupMediaDocIds,
	type StartupHydrationSnapshot,
} from './core/startupHydration';
import { warmWorkspaceImageMetadata } from './core/noteMediaStore';
import { applyTheme, getStoredThemeIdForUser } from './core/theme';
import { installTouchDragPolyfill } from './core/touchDragPolyfill';
import { I18nProvider } from './core/i18n';
import { loadViewMode } from './core/viewMode';
import { readWorkspaceSelectionCache } from './core/workspaceSelectionCache';
import { installHeadingCollapseDebugConsole } from './core/collapsibleHeadingCollapseDebug';
import { registerReferenceProvider } from './core/references/ReferenceProvider';
import { UserReferenceProvider } from './core/references/providers/UserReferenceProvider';
import { NoteReferenceProvider, setNoteReferenceSource } from './core/references/providers/NoteReferenceProvider';
import { setPassphraseKdfRunner } from './core/crypto/recovery';
import { createWorkerKdfRunner } from './core/crypto/argon2OffThread';
import { reloadOnceForRefusedList } from './core/listRefusedReload';
import './styles/variables.css';
import './styles/globals.css';
import './styles/layout.css';

// Unconditional, always-first-thing-that-runs build banner. Open devtools on ANY
// surface (desktop tab, mobile browser, installed PWA) and this tells you exactly
// what code actually loaded — the whole point being that this is a property of the
// JS that ran, not something a stale cache or an old SW can fake. If what's on screen
// doesn't match what you expect from your last build, the code you're looking at is
// stale — go look at the cache/SW, not the bug you think you're seeing.
console.info(`[Freeman Notes] v${__APP_VERSION__} · build ${__BUILD_TAG__}${__IS_DEV_BUILD__ ? ' (dev)' : ''}`);

// A recovery phrase's Argon2id (64 MiB, a second or two on a phone) runs in a worker, so the page
// keeps moving meanwhile (core/crypto/argon2OffThread.ts). Registered here, not in the crypto code,
// because only the app's bundler understands this way of naming a worker; tests run it in-thread.
if (typeof Worker !== 'undefined') {
	setPassphraseKdfRunner(createWorkerKdfRunner(() => new Worker(new URL('./core/crypto/argon2.worker.ts', import.meta.url), { type: 'module' })));
}

// Resolves default WS endpoint from current origin so desktop/mobile behave consistently
// in local and proxied environments.
function getDefaultWsUrl(): string {
	if (typeof window === 'undefined') return 'ws://localhost:1234';

	const { protocol, hostname, port } = window.location;
	const isHttps = protocol === 'https:';
	const wsScheme = isHttps ? 'wss' : 'ws';

	// The app expects the Yjs websocket backend to be available on the same origin
	// under `/yjs` (see vite.config.ts dev plugin + reverse-proxy config).
	// This makes behavior consistent across desktop + mobile.
	const portPart = port ? `:${port}` : '';
	return `${wsScheme}://${hostname}${portPart}/yjs`;
}

const wsUrl = (import.meta as any).env?.VITE_WS_URL || getDefaultWsUrl();

// Read cached workspace ID so the DocumentManager initializes the notes
// registry under the correct workspace-prefixed IndexedDB room name from
// the very first tick. Without this, child component effects that await
// registry data can race against the parent effect that sets the workspace,
// causing the IndexedDB ready Promise to hang forever (provider destroyed
// mid-await). See DocumentManagerOptions.initialWorkspaceId.
function readCachedWorkspaceId(): string | null {
	try {
		// Prefer the dedicated workspace-selection cache (updated on every switch,
		// including offline switches) over the auth cache (which reflects the server
		// session and may lag behind the latest local workspace change).
		const cachedWorkspaceSelection = readWorkspaceSelectionCache();
		if (cachedWorkspaceSelection?.workspaceId) {
			return cachedWorkspaceSelection.workspaceId;
		}
		const raw = localStorage.getItem('freemannotes.auth.cache.v1');
		if (!raw) return null;
		const parsed = JSON.parse(raw);
		if (parsed?.v !== 1 || typeof parsed.workspaceId !== 'string' || !parsed.workspaceId) return null;
		return parsed.workspaceId;
	} catch {
		return null;
	}
}

function readCachedAuthUserId(): string | null {
	try {
		const raw = localStorage.getItem('freemannotes.auth.cache.v1');
		if (!raw) return null;
		const parsed = JSON.parse(raw) as { v?: unknown; userId?: unknown } | null;
		return parsed?.v === 1 && typeof parsed.userId === 'string' && parsed.userId ? parsed.userId : null;
	} catch {
		return null;
	}
}

// Singleton manager owns Yjs docs + persistence providers for the entire app session.
// Websocket sync starts disabled because the App now gates sync behind auth.
// Once authenticated, App calls `manager.setWebsocketEnabled(true)`.
const manager = new DocumentManager(wsUrl, {
	enableWebsocketSync: false,
	initialWorkspaceId: readCachedWorkspaceId(),
	loadNoteStates: fetchNoteStates,
});

// Local copies of rooms that named no workspace, left by older versions: one shared copy of the note
// list is how a list got synced into another workspace's room (src/core/roomNames.ts). Nothing opens
// them any more; this clears out what is left.
void manager.removeUnscopedRoomDatabases();
// A list on screen that the server refused has just been thrown away; reload once to fetch it fresh.
manager.subscribeListRefused((refused) => {
	reloadOnceForRefusedList(refused);
});

const rootEl = document.getElementById('root');
if (!rootEl) {
	throw new Error('Missing #root element');
}

// Register @ reference providers. Order determines dropdown group order.
registerReferenceProvider(UserReferenceProvider);
registerReferenceProvider(NoteReferenceProvider);
setNoteReferenceSource(async () => {
	try {
		const list = await manager.getNotesList();
		return list.toArray()
			.map((item) => {
				const id = String(item.get('id') ?? '');
				const registryTitle = String(item.get('title') ?? '').trim();

				// peekDoc returns the Y.Doc only if already loaded — no side effects.
				let title = registryTitle;
				let noteType: string | undefined;
				let skip = false;
				try {
					const doc = manager.peekDoc(id);
					if (doc) {
						const metadata = doc.getMap<any>('metadata');
						// Title lives on the Y.Doc root as a Y.Text, not inside metadata.
						title = doc.getText('title').toString().trim();
						const raw = String(metadata.get('type') ?? '');
						if (raw) noteType = raw;
						// Exclude trashed notes from suggestions.
						if (Boolean(metadata.get('trashed'))) skip = true;
					} else if (!registryTitle) {
						// Unloaded note with no registry title: likely a stale/orphaned
						// registry entry. Skip it to avoid spurious "Untitled" rows.
						skip = true;
					}
				} catch { /* best-effort */ }
				return { id, title, noteType, skip };
			})
			.filter((n) => Boolean(n.id) && !n.skip);
	} catch {
		return [];
	}
});

// Firefox Android does not synthesize dragstart from touch long-press.
// Install a polyfill that bridges touch events → DragEvents so
// @atlaskit/pragmatic-drag-and-drop works on Firefox Android.
installTouchDragPolyfill();

// Prevent the browser from auto-restoring scroll position on history.back() /
// history.forward(). The app manages scroll positions manually via
// writeWorkspaceRenderSnapshotScroll / readWorkspaceRenderSnapshotScroll.
// Without this, history.back() on Android can snap the note grid to y=0 when
// the browser restores the scroll saved at the time a dismiss-layer entry was pushed.
if (typeof window !== 'undefined' && 'scrollRestoration' in history) {
	history.scrollRestoration = 'manual';
}

// Apply the last-used theme before React mounts so Android standalone chrome
// sees the current app background immediately instead of the HTML fallback.
const cachedAuthUserId = readCachedAuthUserId();
const startupThemeId = getStoredThemeIdForUser(cachedAuthUserId);
applyTheme(startupThemeId);

async function preloadWarmStartupBanners(): Promise<void> {
	const warmStartupBannerUrls = readSynchronousWarmStartupBannerUrls(startupThemeId, loadViewMode());
	if (warmStartupBannerUrls.length === 0 || typeof window === 'undefined') return;

	const startedAt = Date.now();
	let timedOut = false;
	let timeoutId = 0;
	await Promise.race([
		Promise.allSettled(warmStartupBannerUrls.map((url) => loadImage(url))),
		new Promise<void>((resolve) => {
			timeoutId = window.setTimeout(() => {
				timedOut = true;
				resolve();
			}, 900);
		}),
	]);
	window.clearTimeout(timeoutId);
	void logClientEvent('STARTUP_BANNER_PRELOAD', {
		urlCount: warmStartupBannerUrls.length,
		latencyMs: Date.now() - startedAt,
		timedOut,
	});
}

function BootRoot(): React.JSX.Element {
	const [startupHydration, setStartupHydration] = React.useState<StartupHydrationSnapshot>(() => readSynchronousStartupHydrationSnapshot());
	const firstRenderLoggedRef = React.useRef(false);

	React.useEffect(() => {
		let cancelled = false;
		void hydrateStartupSnapshot(manager).then((nextSnapshot) => {
			if (cancelled) return;
			setStartupHydration((current) => {
				if (current.hydratedAt >= nextSnapshot.hydratedAt) return current;
				return nextSnapshot;
			});
		});
		return () => {
			cancelled = true;
		};
	}, []);

	React.useEffect(() => {
		if (typeof window === 'undefined' || firstRenderLoggedRef.current) return;
		firstRenderLoggedRef.current = true;
		window.requestAnimationFrame(() => {
			void logClientEvent('UI_FIRST_RENDER', {
				hydratedAt: startupHydration.hydratedAt,
				hasWarmCache: startupHydration.hasWarmCache,
				workspaceId: startupHydration.workspaceId,
				workspaceCount: startupHydration.workspaceList.length,
			});
		});
	}, [startupHydration]);

	return (
		<StartupHydrationProvider value={startupHydration}>
			<I18nProvider>
				<DocumentManagerProvider manager={manager}>
					<App />
				</DocumentManagerProvider>
			</I18nProvider>
		</StartupHydrationProvider>
	);
}

void logClientEvent('APP_INIT', {
	cachedWorkspaceId: readCachedWorkspaceId(),
	cachedAuthUserId,
});

async function preloadWarmStartupImages(): Promise<void> {
	const docIds = readSynchronousWarmStartupMediaDocIds(16);
	if (docIds.length === 0) return;
	const startedAt = Date.now();
	let timedOut = false;
	let timeoutId = 0;
	// IDB-only warm: no online refresh here (App.tsx handles that after auth).
	// Race against 600 ms so image preload never delays cold start.
	await Promise.race([
		warmWorkspaceImageMetadata(docIds, { onlineRefreshLimit: 0 }),
		new Promise<void>((resolve) => {
			timeoutId = window.setTimeout(() => {
				timedOut = true;
				resolve();
			}, 600);
		}),
	]);
	window.clearTimeout(timeoutId);
	void logClientEvent('STARTUP_IMAGE_PRELOAD', {
		docIdCount: docIds.length,
		latencyMs: Date.now() - startedAt,
		timedOut,
	});
}

async function bootstrap(): Promise<void> {
	installHeadingCollapseDebugConsole();
	await Promise.all([
		preloadWarmStartupBanners(),
		preloadWarmStartupImages(),
	]);
	createRoot(rootEl).render(
		<React.StrictMode>
			<BootRoot />
		</React.StrictMode>
	);
	initPwa();
}

void bootstrap();
