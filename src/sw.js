/* global self */

const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
const BUILD_TAG = typeof __BUILD_TAG__ === 'string' ? __BUILD_TAG__ : '';
const IS_DEV_BUILD = typeof __IS_DEV_BUILD__ === 'boolean' ? __IS_DEV_BUILD__ : false;
// In dev, fold the per-process build tag into the cache-version so every `npm run dev`
// restart gets fresh cache buckets — package.json's version rarely changes between dev
// iterations, so on its own it wasn't forcing anything to actually refresh. Doesn't
// affect production cache-versioning (still keyed on the real app version only).
const CACHE_VERSION = IS_DEV_BUILD && BUILD_TAG ? `${APP_VERSION}-${BUILD_TAG}` : APP_VERSION;
const APP_SHELL_CACHE = `freemannotes-app-shell-${CACHE_VERSION}`;
const STATIC_CACHE = `freemannotes-static-${CACHE_VERSION}`;
const API_CACHE = `freemannotes-api-${CACHE_VERSION}`;
const IMAGE_CACHE = `freemannotes-images-${CACHE_VERSION}`;
const CACHE_PREFIXES = ['freemannotes-app-shell-', 'freemannotes-static-', 'freemannotes-api-', 'freemannotes-images-'];
const OFFLINE_FALLBACK_URL = '/index.html';
const BACKGROUND_SYNC_TAG = 'freemannotes-background-sync';
const LARGE_IMAGE_LIMIT_BYTES = 2 * 1024 * 1024;

const injectedManifest = self.__WB_MANIFEST;
const precacheManifest = Array.isArray(injectedManifest) ? injectedManifest : [];
// Workbox injectManifest only gives us build-time asset URLs. We normalize them
// up front so cache cleanup can compare pathname-to-pathname across versions.
const precacheUrls = Array.from(new Set(precacheManifest.map((entry) => new URL(entry.url, self.location.origin).pathname)));

function isCacheableResponse(response) {
	return Boolean(response && (response.ok || response.type === 'opaque'));
}

function canStoreResponseInCache(response) {
	if (!isCacheableResponse(response)) return false;
	const cacheControl = String(response.headers.get('cache-control') || '').toLowerCase();
	return !cacheControl.includes('no-store');
}

function shouldHandleNavigation(url) {
	return url.origin === self.location.origin && !url.pathname.startsWith('/api/');
}

function isStaticAssetRequest(request, url) {
	if (url.origin !== self.location.origin) return false;
	if (request.destination === 'style' || request.destination === 'script' || request.destination === 'font' || request.destination === 'worker') return true;
	// /icons/ contains app UI assets (logo, nav icons) that are precached in
	// APP_SHELL_CACHE; they must use staleWhileRevalidate so the shell-cache
	// fallback path is available when the user is offline before first visit.
	return url.pathname.startsWith('/assets/') || url.pathname.startsWith('/locales/') || url.pathname.startsWith('/icons/');
}

function isNoteBannerAssetRequest(url) {
	return url.origin === self.location.origin && url.pathname.startsWith('/CardBanners/');
}

function isApiGetRequest(request, url) {
	// Auth/session probes must always hit the network so cookie truth wins over
	// any stale service-worker cache entry. The fingerprint lock's setting too: an old
	// cached "lock off", served while offline, would open a locked app (the app keeps its
	// own copy for offline, and a failed fetch leaves that copy standing). And encrypted
	// workspaces' keys: wrapped or not, they live in the app's own key store, which sign-out
	// clears, never in a cache that outlives it.
	return request.method === 'GET'
		&& url.origin === self.location.origin
		&& url.pathname.startsWith('/api/')
		&& !url.pathname.startsWith('/api/auth/')
		&& !url.pathname.startsWith('/api/app-lock')
		&& !url.pathname.startsWith('/api/e2ee/')
		&& !url.pathname.endsWith('/e2ee-keys');
}

function isImageRequest(request, url) {
	if (request.destination === 'image') return true;
	const acceptHeader = String(request.headers.get('accept') || '').toLowerCase();
	if (acceptHeader.includes('image/')) return true;
	return /\.(?:avif|gif|jpe?g|png|svg|webp)(?:$|[?#])/i.test(url.pathname);
}

function isLikelyThumbnail(url) {
	return /thumbnail|preview|thumb/i.test(url.pathname) || /thumbnail|preview|thumb/i.test(url.search);
}

async function trimPrecache(cache) {
	const keys = await cache.keys();
	const keep = new Set(precacheUrls);
	await Promise.all(
		keys
			.map((request) => new URL(request.url))
			.filter((url) => url.origin === self.location.origin && !keep.has(url.pathname))
			.map((url) => cache.delete(url.pathname))
	);
}

async function precacheAppShell() {
	const cache = await caches.open(APP_SHELL_CACHE);

	// Find any previous-version app shell cache to use as a fallback when the
	// server is temporarily offline during a SW update.  deleteOutdatedCaches()
	// only runs on activate (after this install completes), so old caches are
	// still available here.
	const allKeys = await caches.keys();
	const oldShellKey = allKeys.find((k) => k.startsWith('freemannotes-app-shell-') && k !== APP_SHELL_CACHE);
	const oldShellCache = oldShellKey ? await caches.open(oldShellKey) : null;

	await Promise.all(
		precacheUrls.map(async (url) => {
			try {
				const response = await fetch(new Request(url, { cache: 'reload' }));
				if (isCacheableResponse(response)) {
					await cache.put(url, response.clone());
				} else if (oldShellCache) {
					// Non-ok response (e.g. server restarting) — preserve from old cache.
					const old = await oldShellCache.match(url);
					if (old) await cache.put(url, old);
				}
			} catch {
				// Fetch threw (server offline) — preserve from old cache so a SW
				// update during a brief online window doesn't lose working assets.
				if (oldShellCache) {
					const old = await oldShellCache.match(url);
					if (old) await cache.put(url, old);
				}
			}
		})
	);
	await trimPrecache(cache);
}

async function deleteOutdatedCaches() {
	const keys = await caches.keys();
	await Promise.all(
		keys
			.filter((key) => CACHE_PREFIXES.some((prefix) => key.startsWith(prefix)))
			.filter((key) => ![APP_SHELL_CACHE, STATIC_CACHE, API_CACHE, IMAGE_CACHE].includes(key))
			.map((key) => caches.delete(key))
	);
}

async function staleWhileRevalidate(request, cacheName) {
	const cache = await caches.open(cacheName);
	const cached = await cache.match(request);
	const networkPromise = fetch(request)
		.then(async (response) => {
			if (canStoreResponseInCache(response)) {
				await cache.put(request, response.clone());
			}
			// Non-ok responses are silently ignored — keep the existing cached entry
			// rather than evicting it.  A transient 502/503 (server restarting) must
			// not destroy an asset that is correctly served from cache.
			return response;
		})
		.catch(() => null);
	if (cached) {
		void networkPromise;
		return cached;
	}
	const networkResponse = await networkPromise;
	if (networkResponse) return networkResponse;
	// Fall back to the precache (APP_SHELL_CACHE) for assets that were stored
	// during SW install but haven't been fetched online yet in this session
	// (e.g. lazy-loaded chunks like the drawing editor that are only requested
	// the first time a user opens a drawing note).
	const shellCache = await caches.open(APP_SHELL_CACHE);
	return (await shellCache.match(request)) || Response.error();
}

async function networkFirst(request, cacheName) {
	const cache = await caches.open(cacheName);
	try {
		const response = await fetch(request);
		// Use isCacheableResponse (not canStoreResponseInCache) so that API responses
		// with Cache-Control: no-store are still stored here.  That header targets
		// browser and CDN proxy caches; a same-origin service worker acting as a
		// local offline fallback is not a shared proxy, so the directive does not apply.
		if (isCacheableResponse(response)) {
			await cache.put(request, response.clone());
		} else {
			await cache.delete(request);
		}
		return response;
	} catch {
		return (await cache.match(request)) || Response.error();
	}
}

async function networkFirstStaticAsset(request) {
	const cache = await caches.open(STATIC_CACHE);
	try {
		const response = await fetch(request, { cache: 'no-store' });
		if (canStoreResponseInCache(response)) {
			await cache.put(request, response.clone());
		} else {
			await cache.delete(request);
		}
		return response;
	} catch {
		const cached = await cache.match(request);
		if (cached) return cached;
		const shellCache = await caches.open(APP_SHELL_CACHE);
		return (await shellCache.match(request)) || Response.error();
	}
}

async function precachedBannerFirst(request) {
	const shellCache = await caches.open(APP_SHELL_CACHE);
	const staticCache = await caches.open(STATIC_CACHE);
	const precached = await shellCache.match(request);
	const cached = precached || await staticCache.match(request);
	const networkPromise = fetch(request, { cache: 'no-store' })
		.then(async (response) => {
			if (canStoreResponseInCache(response)) {
				await staticCache.put(request, response.clone());
			}
			// Non-ok responses during revalidation are silently ignored.
			return response;
		})
		.catch(() => null);
	if (cached) {
		void networkPromise;
		return cached;
	}
	const networkResponse = await networkPromise;
	if (networkResponse) return networkResponse;
	return Response.error();
}

async function cacheFirstImage(request) {
	const cache = await caches.open(IMAGE_CACHE);
	const cached = await cache.match(request);
	if (cached) return cached;
	try {
		const response = await fetch(request);
		if (!isCacheableResponse(response)) return response;
		const size = Number(response.headers.get('content-length') || '0');
		// Full-size note images can be much larger than the thumbnails that make card
		// rails feel instant offline. Skip caching oversized local originals so the PWA
		// keeps space for the assets users actually revisit most often.
		if (request.url.startsWith(self.location.origin) && !isLikelyThumbnail(new URL(request.url)) && Number.isFinite(size) && size > LARGE_IMAGE_LIMIT_BYTES) {
			return response;
		}
		if (canStoreResponseInCache(response)) {
			await cache.put(request, response.clone());
		} else {
			await cache.delete(request);
		}
		return response;
	} catch {
		// Offline and not cached — return a graceful error response instead of
		// letting the unhandled rejection surface as a broken image placeholder.
		return Response.error();
	}
}

async function refreshNavigationShell(request) {
	try {
		const response = await fetch(new Request(request.url, { cache: 'no-store' }));
		if (!response || !response.ok) return null;
		const cache = await caches.open(APP_SHELL_CACHE);
		await cache.put(OFFLINE_FALLBACK_URL, response.clone());
		return response;
	} catch {
		return null;
	}
}

async function handleNavigation(request) {
	const cache = await caches.open(APP_SHELL_CACHE);
	const cachedShell = await cache.match(OFFLINE_FALLBACK_URL);
	if (cachedShell) {
		void refreshNavigationShell(request);
		return cachedShell;
	}
	return (await refreshNavigationShell(request)) || Response.error();
}

async function postMessageToClients(message) {
	const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
	for (const client of clients) {
		client.postMessage(message);
	}
}

self.addEventListener('install', (event) => {
	// Nothing gets served from these caches in dev (see the fetch handler's IS_DEV_BUILD
	// bail-out above) — precaching would just be a pointless fetch-and-store cycle.
	if (IS_DEV_BUILD) return;
	event.waitUntil(precacheAppShell());
});

self.addEventListener('activate', (event) => {
	event.waitUntil((async () => {
		// Always runs, even in dev — cleans up cache buckets left behind by previous
		// dev sessions (each one is uniquely tagged, so they'd otherwise accumulate).
		await deleteOutdatedCaches();
		await self.clients.claim();
	})());
});

self.addEventListener('message', (event) => {
	if (!event.data || typeof event.data !== 'object') return;
	if (event.data.type === 'SKIP_WAITING') {
		self.skipWaiting();
		return;
	}
	if (event.data.type === 'FREEMANNOTES_SCHEDULE_SYNC') {
		event.waitUntil((async () => {
			try {
				if (self.registration.sync) {
					await self.registration.sync.register(event.data.tag || BACKGROUND_SYNC_TAG);
				}
			} catch {
				// iOS Safari and some desktop browsers do not support Background Sync.
			}
			// Ask every open client to flush immediately as well, so sync still happens
			// in browsers that accept the message but never fire a background sync event.
			await postMessageToClients({ type: 'FREEMANNOTES_SW_FLUSH_QUEUES' });
		})());
	}
});

self.addEventListener('sync', (event) => {
	if (event.tag !== BACKGROUND_SYNC_TAG) return;
	event.waitUntil((async () => {
		await postMessageToClients({ type: 'FREEMANNOTES_SW_SYNC_STATUS', status: 'started' });
		await postMessageToClients({ type: 'FREEMANNOTES_SW_FLUSH_QUEUES' });
		await postMessageToClients({ type: 'FREEMANNOTES_SW_SYNC_STATUS', status: 'complete' });
	})());
});

// Share to Freeman Notes (Android's share sheet, Windows' Share). The manifest's share_target posts
// whatever was shared here; nothing goes to the server. It's kept in IndexedDB and the app is opened
// with ?share=<id>, and useShareTarget turns it into a new note once you're signed in. So it works
// offline, and a share made while signed out waits until you sign in.
//
// Handled in dev builds too, unlike everything below: this caches nothing and can't serve a stale
// module, and without it there's no way to try sharing on a phone against `npm run dev`.
// SHARE_DB_NAME / SHARE_STORE must match src/core/sharedInbox.ts (tests/share-target.test.js checks).
const SHARE_TARGET_PATH = '/share-target';
const SHARE_DB_NAME = 'freemannotes-share-inbox';
const SHARE_STORE = 'shares';

function openShareDb() {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(SHARE_DB_NAME, 1);
		request.onupgradeneeded = () => {
			if (!request.result.objectStoreNames.contains(SHARE_STORE)) request.result.createObjectStore(SHARE_STORE, { keyPath: 'id' });
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

async function receiveShare(request) {
	try {
		const form = await request.formData();
		const files = form.getAll('files').filter((value) => value && typeof value === 'object' && typeof value.size === 'number' && value.size > 0);
		const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
		const record = {
			id,
			receivedAt: Date.now(),
			title: String(form.get('title') || ''),
			text: String(form.get('text') || ''),
			url: String(form.get('url') || ''),
			files,
		};
		const db = await openShareDb();
		await new Promise((resolve, reject) => {
			const tx = db.transaction(SHARE_STORE, 'readwrite');
			tx.objectStore(SHARE_STORE).put(record);
			tx.oncomplete = () => resolve();
			tx.onerror = () => reject(tx.error);
			tx.onabort = () => reject(tx.error);
		});
		db.close();
		return Response.redirect(`/?share=${encodeURIComponent(id)}`, 303);
	} catch (error) {
		console.warn('[sw] could not keep a share', error);
		return Response.redirect('/?share=failed', 303);
	}
}

self.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method === 'POST' && new URL(request.url).pathname === SHARE_TARGET_PATH) {
		event.respondWith(receiveShare(request));
		return;
	}
	if (request.method !== 'GET') return;
	// Dev builds keep the SW registered (installed dev PWAs need a live one so push
	// subscriptions survive reloads — see initPwa() in pwa.ts), but must NOT intercept
	// any fetches. Caching here means Vite dev-server requests — the navigated shell,
	// HMR-fetched modules, everything — can get served stale on top of a dev server that
	// already has the real update, which is exactly the "which build am I even looking
	// at" confusion this whole build-tag system exists to kill. Let every request hit
	// the network exactly as if there were no SW at all.
	if (IS_DEV_BUILD) return;
	const url = new URL(request.url);

	if (request.mode === 'navigate' && shouldHandleNavigation(url)) {
		event.respondWith(handleNavigation(request));
		return;
	}

	if (isApiGetRequest(request, url)) {
		event.respondWith(networkFirst(request, API_CACHE));
		return;
	}

	if (isStaticAssetRequest(request, url)) {
		event.respondWith(staleWhileRevalidate(request, STATIC_CACHE));
		return;
	}

	if (isNoteBannerAssetRequest(url)) {
		event.respondWith(precachedBannerFirst(request));
		return;
	}

	if (isImageRequest(request, url)) {
		event.respondWith(cacheFirstImage(request));
	}
});

// ─────────────────────────────────────────────────────────────────────────────
// Push notification handlers
//
// The `push` event fires when a push message arrives from the server.
// `notificationclick` handles user taps on displayed notifications.
//
// Architecture:
//   1. Server sends a push via VAPID, iPhones included. (FCM is for a native iOS build, which has no SW.)
//   2. SW receives the payload, extracts { title, body, data } from JSON.
//   3. SW shows a system notification with an icon + badge.
//   4. On click: focus an existing window or open a new one, navigating to
//      the note/workspace URL embedded in the notification data.
//   5. SW posts a PUSH_NOTIFICATION_RECEIVED message to all clients so the
//      in-app notification bell can refresh its badge count.
// ─────────────────────────────────────────────────────────────────────────────

const NOTIFICATION_ICON = '/notification-icon.png';
const NOTIFICATION_BADGE = '/notification-badge.png';

function normalizeVibrate(value) {
	if (Array.isArray(value)) {
		return value.map((entry) => Number(entry)).filter((entry) => Number.isFinite(entry) && entry >= 0);
	}
	if (typeof value === 'string') {
		return value
			.split(',')
			.map((entry) => Number(entry.trim()))
			.filter((entry) => Number.isFinite(entry) && entry >= 0);
	}
	return [150, 50, 150];
}

self.addEventListener('push', (event) => {
	// Safely extract notification payload — fall back to defaults if malformed.
	let payload = {
		title: 'Freeman Notes',
		body: 'You have a new notification.',
		icon: NOTIFICATION_ICON,
		badge: NOTIFICATION_BADGE,
		image: undefined,
		data: {},
	};
	if (event.data) {
		try {
			const raw = event.data.json();
			payload = {
				title: String(raw.title || payload.title),
				body: String(raw.body || payload.body),
				icon: typeof raw.icon === 'string' && raw.icon ? raw.icon : (raw.data?.icon || payload.icon),
				badge: typeof raw.badge === 'string' && raw.badge ? raw.badge : (raw.data?.badge || payload.badge),
				image: typeof raw.image === 'string' && raw.image ? raw.image : (raw.data?.image || undefined),
				data: raw.data && typeof raw.data === 'object' ? raw.data : {},
			};
		} catch {
			try {
				payload.body = event.data.text() || payload.body;
			} catch {
				// ignore
			}
		}
	}

	const showPromise = self.registration.showNotification(payload.title, {
		body: payload.body,
		icon: payload.icon || NOTIFICATION_ICON,
		badge: payload.badge || NOTIFICATION_BADGE,
		image: typeof payload.image === 'string' && payload.image ? payload.image : undefined,
		// Collapse duplicate notifications from the same type, but give each
		// reminder its own slot so multiple due notes don't override each other.
		tag: typeof payload.data.tag === 'string' && payload.data.tag
			? payload.data.tag
			: payload.data.type ? `freeman-notes-${String(payload.data.type)}` : 'freeman-notes',
		renotify: true,
		data: payload.data,
		vibrate: normalizeVibrate(payload.data?.vibrate),
		requireInteraction: payload.data?.requireInteraction === true,
	}).then(async () => {
		// Notify open app windows so the bell badge can refresh immediately.
		await postMessageToClients({ type: 'FREEMANNOTES_PUSH_RECEIVED', notificationData: payload.data });
	});

	event.waitUntil(showPromise);
});

self.addEventListener('notificationclick', (event) => {
	event.notification.close();
	if (event.action === 'dismiss') return;

	const data = event.notification.data || {};
	let targetUrl = '/';
	if (data.url && typeof data.url === 'string') {
		try {
			const parsed = new URL(data.url, self.location.origin);
			if (parsed.origin === self.location.origin) {
				targetUrl = parsed.pathname + parsed.search + parsed.hash;
			}
		} catch {
			targetUrl = '/';
		}
	} else if (data.workspaceId && data.noteId) {
		const docQuery = data.docId ? `&doc=${encodeURIComponent(String(data.docId))}` : '';
		targetUrl = `/?workspace=${encodeURIComponent(String(data.workspaceId))}&note=${encodeURIComponent(String(data.noteId))}${docQuery}`;
	} else if (typeof data.docId === 'string' && data.docId.includes(':')) {
		const separatorIndex = data.docId.indexOf(':');
		const workspaceId = data.docId.slice(0, separatorIndex);
		const noteId = data.docId.slice(separatorIndex + 1);
		targetUrl = `/?workspace=${encodeURIComponent(workspaceId)}&note=${encodeURIComponent(noteId)}&doc=${encodeURIComponent(String(data.docId))}`;
	} else if (typeof data.tag === 'string') {
		const match = data.tag.match(/^freeman-notes-reminder-(.+)$/);
		if (match && match[1].includes(':')) {
			const docId = match[1];
			const separatorIndex = docId.indexOf(':');
			const workspaceId = docId.slice(0, separatorIndex);
			const noteId = docId.slice(separatorIndex + 1);
			targetUrl = `/?workspace=${encodeURIComponent(workspaceId)}&note=${encodeURIComponent(noteId)}&doc=${encodeURIComponent(docId)}`;
		}
	}

	const absoluteTargetUrl = new URL(targetUrl, self.location.origin).href;
	let workspaceId = data.workspaceId;
	let noteId = data.noteId;
	let docId = data.docId;
	try {
		const parsedTarget = new URL(targetUrl, self.location.origin);
		workspaceId = workspaceId || parsedTarget.searchParams.get('workspace') || undefined;
		noteId = noteId || parsedTarget.searchParams.get('note') || undefined;
		docId = docId || parsedTarget.searchParams.get('doc') || undefined;
	} catch {
		// ignore
	}
	const openMessage = {
		type: 'FREEMANNOTES_NOTIFICATION_OPEN',
		url: targetUrl,
		workspaceId,
		noteId,
		docId,
	};

	const filterSameOriginClients = (clientList) =>
		clientList.filter((client) => {
			try {
				return new URL(client.url).origin === self.location.origin;
			} catch {
				return false;
			}
		});

	const wakeExistingClients = async (sameOriginClients) => {
		for (const client of sameOriginClients) {
			try {
				client.postMessage(openMessage);
			} catch {
				// ignore
			}
		}
		const targetClient =
			sameOriginClients.find((client) => client.visibilityState === 'visible') ??
			sameOriginClients[sameOriginClients.length - 1];
		if (!targetClient) return false;
		if (typeof targetClient.navigate === 'function') {
			await targetClient.navigate(targetUrl).catch(() => {});
		}
		if (typeof targetClient.focus === 'function') {
			await targetClient.focus().catch(() => {});
		}
		return true;
	};

	// Tap the notification body to open the note (no action buttons — Android
	// Chrome does not reliably grant openWindow/focus to notification actions).
	event.waitUntil(
		(async () => {
			const clientList = await self.clients.matchAll({
				type: 'window',
				includeUncontrolled: true,
			});
			const sameOriginClients = filterSameOriginClients(clientList);
			if (sameOriginClients.length > 0) {
				const woke = await wakeExistingClients(sameOriginClients);
				if (woke) return;
			}

			if (typeof self.clients.openWindow === 'function') {
				const opened = await self.clients.openWindow(absoluteTargetUrl).catch(() => null);
				if (opened) {
					try {
						opened.postMessage(openMessage);
					} catch {
						// ignore
					}
				}
			}
		})()
	);
});