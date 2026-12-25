import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import fs from 'node:fs';
import path from 'node:path';

// Dev-only: host the Yjs websocket backend on the SAME port as Vite under /yjs/*.
// This avoids the “desktop tabs sync locally but phone sees no notes” trap when
// a reverse proxy forwards only :27015 (HTTP) but not a separate :1234 (WS).
//
// NOTE: Vite also uses a websocket (/) for HMR. We only handle upgrades for /yjs.
import { WebSocketServer, type WebSocket } from 'ws';
import { setupWSConnection } from 'y-websocket/bin/utils';
import type { Plugin } from 'vite';

const packageJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8')) as { version?: string };
const appVersion = String(packageJson.version || 'dev');

// A random per-process fingerprint, regenerated every time Vite starts (both `npm run
// dev` and `npm run build`) — shown in the app's About section and logged to the
// console on boot. package.json's version rarely changes between dev iterations, so on
// its own it can't answer "am I actually looking at what I just built" — this can.
function generateBuildTag(): string {
	const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
	let tag = '';
	for (let i = 0; i < 4; i += 1) tag += alphabet[Math.floor(Math.random() * alphabet.length)];
	return tag;
}
const buildTag = generateBuildTag();
// Same info as the browser console banner (main.tsx), but printed server-side so the
// tag is visible the instant `npm run dev`/`npm run build` starts — no browser required.
console.log(`[vite.config] Freeman Notes v${appVersion} · build ${buildTag}`);

function parsePublicOrigin(rawValue: string): URL | null {
	const normalized = String(rawValue || '').trim();
	if (!normalized) return null;
	try {
		const url = new URL(normalized);
		url.pathname = '/';
		url.search = '';
		url.hash = '';
		return url;
	} catch {
		return null;
	}
}

/**
 * The home-screen shortcuts' icon: the dark tile, the same as the app icon. The plain logo is
 * light grey on transparent, and Android puts shortcut icons on a white plate, so it all but
 * vanished (his screenshot, 2026-12-20). Shortcut icons can't follow the phone's theme, so
 * matching the app icon is the readable choice. Maskable so the launcher can trim it to its shape;
 * the same file as "any" for launchers that don't.
 */
const SHORTCUT_ICONS = [
	{ src: 'pwa-192x192-maskable.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' as const },
	{ src: 'pwa-192x192-maskable.png', sizes: '192x192', type: 'image/png', purpose: 'any' as const },
];

function attachProxyErrorHandlers(proxy: any, label: string): void {
	const swallowSocketError = (socket: any): void => {
		if (!socket || typeof socket.on !== 'function') return;
		socket.on('error', () => {
			// Ignore raw socket resets so Vite stays alive while the backend restarts.
			// HTTP callers still get a 502 via the `error` handler below when applicable.
		});
	};

	proxy.on('error', (err: Error, _req: unknown, resOrSocket: any) => {
		const message = err instanceof Error ? err.message : String(err);
		console.warn(`[vite-proxy:${label}] ${message}`);

		if (!resOrSocket) return;
		if (typeof resOrSocket.writeHead === 'function' && !resOrSocket.headersSent) {
			resOrSocket.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
			resOrSocket.end('Proxy target unavailable');
			return;
		}
		if (typeof resOrSocket.end === 'function') {
			try {
				resOrSocket.end();
			} catch {
				// ignore
			}
		}
	});

	proxy.on('proxyReqWs', (_proxyReq: unknown, _req: unknown, socket: any) => {
		swallowSocketError(socket);
	});

	proxy.on('open', (proxySocket: any) => {
		swallowSocketError(proxySocket);
	});
}

function yjsWebsocketPlugin(): Plugin {
	return {
		name: 'freemannotes:yjs-websocket',
		apply: 'serve',
		configureServer(server) {
			const httpServer = server.httpServer;
			if (!httpServer) return;

			const wss = new WebSocketServer({ noServer: true });

			httpServer.on('upgrade', (req, socket, head) => {
				// Clients (especially mobile + proxies) can disconnect mid-upgrade.
				// If nobody listens to the socket error, Node will crash the process.
				socket.on('error', () => {
					// Intentionally ignored (common ECONNRESET).
				});

				const url = req.url || '/';
				if (!url.startsWith('/yjs')) {
					return;
				}
				console.info(`[yjs-ws-dev] upgrade ${url}`);

				try {
					wss.handleUpgrade(req, socket, head, (conn: WebSocket) => {
						wss.emit('connection', conn, req);
					});
				} catch {
					try {
						socket.destroy();
					} catch {
						// ignore
					}
				}
			});

			wss.on('connection', (conn, req) => {
				console.info(`[yjs-ws-dev] connected ${(req.url || '/').toString()}`);
				// y-websocket expects the room name in the path, typically '/<room>'.
				// Our client connects to '/yjs/<room>', so strip the prefix.
				(req as any).url = String(req.url || '/').replace(/^\/yjs/, '') || '/';
				setupWSConnection(conn, req, { gc: true });
			});

			httpServer.once('close', () => {
				wss.close();
			});
		},
	};
}

/**
 * Removes Vite's dev client <script> when HMR is off.
 *
 * Vite injects `<script type="module" src="/@vite/client">` into head-prepend whenever it is
 * serving, regardless of `server.hmr`. That script opens the HMR WebSocket, and the client
 * hard-reloads the page whenever that socket closes — see the long note next to `hmrEnabled`.
 * With HMR disabled nothing else pulls the client in (no module carries `import.meta.hot`, since
 * plugin-react skips Fast Refresh and this codebase never uses the API directly), so dropping
 * the tag means no socket at all, and therefore no surprise refreshes.
 *
 * The cost, stated plainly: no hot reload and no error overlay. Changes need a manual refresh.
 * That is the right trade for on-device debugging, where an unannounced reload destroys the
 * state you were trying to look at.
 */
function stripViteHmrClientPlugin(): Plugin {
	return {
		name: 'freemannotes:strip-vite-hmr-client',
		apply: 'serve',
		transformIndexHtml: {
			order: 'post',
			handler(html: string): string {
				return html.replace(/\s*<script[^>]*src="[^"]*@vite\/client"[^>]*><\/script>/g, '');
			},
		},
	};
}

export default defineConfig(({ mode, command }) => {
	const isDevServer = command === 'serve';
	const envDir = './env.vite';
	const env = loadEnv(mode, envDir, 'VITE_');
	const devPort = Number(env.VITE_DEV_PORT || 5173);
	const apiProxyTarget = String(env.VITE_API_PROXY_TARGET || 'http://localhost:27015').trim();
	const publicDevOrigin = parsePublicOrigin(String(env.VITE_DEV_PUBLIC_ORIGIN || ''));
	const yjsEmbedEnv = String(env.VITE_YJS_EMBED || '').trim();
	const yjsProxyEnv = String(env.VITE_YJS_PROXY || '').trim();
	const strictDevPort = publicDevOrigin
		? true
		: String(env.VITE_DEV_STRICT_PORT || '').trim() === '1';
	const hmrConfig = publicDevOrigin
		? {
			protocol: publicDevOrigin.protocol === 'https:' ? 'wss' : 'ws',
			host: publicDevOrigin.hostname,
			clientPort: publicDevOrigin.port
				? Number(publicDevOrigin.port)
				: (publicDevOrigin.protocol === 'https:' ? 443 : 80),
		}
		: undefined;
	// HMR is OFF by default through a reverse-proxied dev origin, and on for plain localhost.
	//
	// Why: Vite's dev client hard-reloads the page every time its WebSocket closes, and there is
	// no option to turn that off. From node_modules/vite/dist/client/client.mjs — the disconnect
	// event is synthesised locally by the socket's own 'close' handler, so the server cannot
	// prevent it:
	//
	//     if (payload.event === "vite:ws:disconnect") {
	//         console.log(`[vite] server connection lost. Polling for restart...`);
	//         await waitForSuccessfulPing(url.href); location.reload();
	//     }
	//
	// Through NPM/Cloudflare on a phone that socket closes constantly — proxy idle timeouts,
	// and every single time Android suspends a backgrounded tab or PWA. Each close means a hard
	// refresh on return, which is what made editors, Preferences and any on-device debugging
	// session unusable for a very long time. Six reloads in five minutes in the 2026-10-06
	// checklist logs, all `navigationType: "reload"` with no RELOAD_* entry, which is exactly
	// this and not the service worker (that was separately cleared over two days of logs).
	//
	// Setting `hmr: false` alone is NOT enough. It stops the server sending update/full-reload,
	// and it makes @vitejs/plugin-react skip Fast Refresh (its `skipFastRefresh` reads
	// `config.server.hmr === false`), so no module gets `import.meta.hot` and nothing imports
	// the client that way. But Vite still injects `<script type="module" src="/@vite/client">`
	// into head-prepend, and that alone opens the socket. Both halves are needed: the flag here
	// and the tag-stripping plugin below.
	//
	// VITE_DEV_HMR=1 forces it back on, VITE_DEV_HMR=0 forces it off.
	const hmrOverride = String(env.VITE_DEV_HMR || '').trim().toLowerCase();
	const hmrEnabled = hmrOverride === '1' || hmrOverride === 'true' || hmrOverride === 'on'
		? true
		: (hmrOverride === '0' || hmrOverride === 'false' || hmrOverride === 'off'
			? false
			: !publicDevOrigin);
	// Branch policy for Yjs transport in Vite:
	// - Development branch: proxy /yjs to server.js, same as production, so dev
	//   testing actually proves prod behavior. The embedded in-Vite-process
	//   plugin below (yjsWebsocketPlugin) used to be the dev default instead —
	//   it runs in a separate Node process from server.js, so it has no access
	//   to persistAdapter and never calls registerDocWorkspace(). Since
	//   YjsPersistenceAdapter.bindState()'s PostgreSQL read is workspace-scoped
	//   (`WHERE docId = ... AND workspaceId = ...`), any room whose workspace
	//   was never registered silently loaded as empty — invisible for your own
	//   notes (they happen to get their workspace registered some other way)
	//   but permanently broken for a note shared into your workspace from
	//   someone else's, since nothing else ever registers that mapping. It
	//   also skipped auth and workspace-membership checks entirely. It was
	//   originally embedded instead of proxied "to eliminate noisy /yjs ws
	//   proxy disconnect logs during iterative mobile testing" — a real but
	//   cosmetic annoyance, not worth trading correctness for. Proxying costs
	//   noisier reconnect logs on flaky connections; it does not reintroduce
	//   this bug.
	// - Non-development branch: respect explicit env toggles for proxy/embed.
	const useYjsProxy = mode === 'development' ? true : yjsProxyEnv === '1';
	const embedYjs = mode === 'development' ? false : yjsEmbedEnv === '1';

	return {
		envDir,
		plugins: [
			react(),
			// Only when HMR is off — otherwise this would break hot reload by removing the
			// very client that implements it.
			...(isDevServer && !hmrEnabled ? [stripViteHmrClientPlugin()] : []),
			VitePWA({
				strategies: 'injectManifest',
				srcDir: 'src',
				filename: 'sw.js',
				injectRegister: false,
				registerType: 'autoUpdate',
				includeAssets: [
					'pwa-192x192.png',
					'pwa-512x512.png',
					'pwa-192x192-maskable.png',
					'pwa-512x512-maskable.png',
					'apple-touch-icon.png',
				],
				manifest: {
					name: 'Freeman Notes',
					short_name: 'Freeman Notes',
					description: 'Offline-first collaborative note taking for personal and shared workspaces. (Beta)',
					// NOT `version`/`version_name` — those aren't real Web App Manifest fields
					// (that's a Chrome *Extension* manifest field; browsers silently ignore it
					// here). There is no standard mechanism to control the version number Android
					// shows in its WebAPK App Info screen — it's a fixed "1" no matter what a PWA's
					// manifest says. The About-section build tag (__BUILD_TAG__) is the actual way
					// to verify what's running; don't re-add these expecting them to do anything.
					start_url: '/',
					scope: '/',
					display: 'standalone',
					orientation: 'portrait',
					// Match the default app background so Android standalone chrome does
					// not flash a white navigation bar before the runtime theme sync runs.
					theme_color: '#0b0f16',
					background_color: '#0b0f16',
					icons: [
						// 'any' icons are displayed as-is (transparent background preserved).
						// Used for browser tabs, notification trays, and launchers that
						// render the icon without cropping or background-filling.
						{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
						{ src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
						// 'maskable' icons have an opaque background (app dark theme colour)
						// and the logo scaled to fit within the inner 80% safe zone.
						// Android adaptive-icon launchers prefer these — without them the
						// launcher fills the transparent area with its own colour (often
						// white), making a light logo invisible.
						{ src: 'pwa-192x192-maskable.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
						{ src: 'pwa-512x512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
					],
					// Long-press the icon on Android, right-click it in the Windows taskbar. iPhones
					// don't do these for home-screen apps. src/core/useLaunchShortcut.ts reads the
					// parameter. English only: a manifest can't follow the app's language setting.
					// Android picks up changes when it next refreshes the installed app, which can
					// take a day; reinstalling shows them at once.
					// Order matters: Android shows at most four items on a long-press and Chrome takes one
					// for its own "Site settings", so only the first THREE appear there (he picked these,
					// 2026-12-20). New drawing is last on purpose; Windows' taskbar menu still shows it.
					shortcuts: [
						{ name: 'New note', short_name: 'Note', url: '/?shortcut=new-note', icons: SHORTCUT_ICONS },
						{ name: 'New checklist', short_name: 'Checklist', url: '/?shortcut=new-checklist', icons: SHORTCUT_ICONS },
						{ name: 'Quick reminder', short_name: 'Reminder', url: '/?shortcut=quick-reminder', icons: SHORTCUT_ICONS },
						{ name: 'New drawing', short_name: 'Drawing', url: '/?shortcut=new-drawing', icons: SHORTCUT_ICONS },
					],
					// Share to Freeman Notes from other apps (Android's share sheet, Windows' Share; iPhones
					// don't let home-screen apps receive shares). The service worker answers the POST on
					// its own (src/sw.js, receiveShare), so nothing goes to the server and it works
					// offline; src/core/sharedInbox.ts turns it into a new note. The document types are
					// NOTE_DOCUMENT_ACCEPT's (noteDocumentStore.ts), MIME types and extensions both so
					// Android offers the app for files it can only name by one or the other;
					// tests/share-target.test.js keeps the two lists in step. Like shortcuts, Android
					// picks this up when it next refreshes the installed app.
					share_target: {
						action: '/share-target',
						method: 'POST',
						enctype: 'multipart/form-data',
						params: {
							title: 'title',
							text: 'text',
							url: 'url',
							files: [
								{
									name: 'files',
									accept: [
										'image/*',
										'application/pdf', '.pdf',
										'application/msword', '.doc',
										'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.docx',
										'application/vnd.oasis.opendocument.text', '.odt',
										'application/rtf', 'text/rtf', '.rtf',
										'application/vnd.ms-excel', '.xls',
										'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xlsx',
										'application/vnd.oasis.opendocument.spreadsheet', '.ods',
										'text/csv', '.csv',
										'application/vnd.ms-powerpoint', '.ppt',
										'application/vnd.openxmlformats-officedocument.presentationml.presentation', '.pptx',
										'application/vnd.oasis.opendocument.presentation', '.odp',
										'text/plain', '.txt',
										'text/markdown', 'text/x-markdown', '.md',
									],
								},
							],
						},
					},
				},
				injectManifest: {
					// mjs: the PDF viewer's pdf.js worker ships as an .mjs file. Without it in the
					// precache the viewer works online and silently can't open anything offline.
					globPatterns: ['**/*.{js,mjs,css,html,ico,png,svg,json,woff2}'],
					maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
				},
				devOptions: {
					enabled: true,
					type: 'classic',
					navigateFallback: '/index.html',
				},
			}),
			...(embedYjs ? [yjsWebsocketPlugin()] : []),
		],
		define: {
			__APP_VERSION__: JSON.stringify(appVersion),
			__BUILD_TAG__: JSON.stringify(buildTag),
			__IS_DEV_BUILD__: JSON.stringify(isDevServer),
		},
		server: {
			host: true,
			port: devPort,
			// Reverse-proxied dev domains need a stable port; ad-hoc local sessions can
			// still opt into fallback ports by leaving VITE_DEV_PUBLIC_ORIGIN unset.
			strictPort: strictDevPort,
			origin: publicDevOrigin?.origin,
			hmr: hmrEnabled ? hmrConfig : false,
			allowedHosts: true,
			proxy: {
				// Proxy API + uploads to the Node server so cookie-based auth remains same-origin.
				'/api': {
					target: apiProxyTarget,
					changeOrigin: true,
					xfwd: true,
					configure(proxy) {
						attachProxyErrorHandlers(proxy, 'api');
					},
				},
				'/uploads': {
					target: apiProxyTarget,
					changeOrigin: true,
					xfwd: true,
					configure(proxy) {
						attachProxyErrorHandlers(proxy, 'uploads');
					},
				},
				// A share the service worker didn't answer goes to the server's fallback
				// (server/shareTargetFallback.js), same as production.
				'/share-target': {
					target: apiProxyTarget,
					changeOrigin: true,
					xfwd: true,
					configure(proxy) {
						attachProxyErrorHandlers(proxy, 'share-target');
					},
				},
				'/ws': {
					target: apiProxyTarget,
					ws: true,
					changeOrigin: true,
					// The server only takes sockets opened by its own pages (server/socketOrigin.js).
					// changeOrigin rewrites Host to the server's, so rewrite Origin to match.
					headers: { origin: apiProxyTarget },
					xfwd: true,
					configure(proxy) {
						attachProxyErrorHandlers(proxy, 'ws');
					},
				},
				// Proxy Yjs websocket rooms to the Node server so dev can see persisted notes.
				// Branch notes:
				// - When `embedYjs` is true, Vite itself handles /yjs upgrades via plugin.
				// - Only when `embedYjs` is false *and* `useYjsProxy` is true do we
				//   register the ws proxy entry.
				...((embedYjs || !useYjsProxy)
					? {}
					: {
						'/yjs': {
							target: apiProxyTarget,
							ws: true,
							changeOrigin: true,
							// See '/ws': the server checks Origin against the Host it sees.
							headers: { origin: apiProxyTarget },
							xfwd: true,
							configure(proxy) {
								attachProxyErrorHandlers(proxy, 'yjs');
							},
						},
					}),
			},
		},
		preview: {
			host: true,
			port: Number(env.VITE_PREVIEW_PORT || 4173),
			strictPort: true,
		},
		optimizeDeps: {
			esbuildOptions: {
				// ES2022, the same as build.target below (top-level await and class fields pass through as-is).
				target: 'es2022',
				treeShaking: true,
			},
		},
		build: {
			// The verified publish flow already deletes dist-build-temp before invoking
			// Vite. Keep nested builds (notably vite-plugin-pwa injectManifest's custom
			// service worker build) from emptying the shared outDir and deleting the
			// client build artifacts before Workbox scans them.
			target: 'es2022',
			emptyOutDir: false,
		},
	};
});
