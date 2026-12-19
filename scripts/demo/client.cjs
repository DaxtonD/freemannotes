'use strict';

// One signed-in demo person talking to the demo server the way the app does: REST for accounts,
// sharing and preferences, and the notes' own WebSocket rooms for everything inside a note.

const WebSocket = require('ws');
const { WebsocketProvider } = require('y-websocket');
const { DEMO_PORT } = require('./demoEnv.cjs');

const HTTP_BASE = `http://127.0.0.1:${DEMO_PORT}`;
const SOCKET_BASE = `ws://127.0.0.1:${DEMO_PORT}/yjs`;
// This is a script on the same machine as its server; a room that isn't in step by now is stuck,
// and saying so beats hanging.
const ROOM_SYNC_LIMIT_MS = 30_000;

class DemoClient {
	constructor(key, person) {
		this.key = key;
		this.name = person.name;
		this.email = person.email;
		this.cookie = '';
		this.id = null;
		this.avatarUrl = null;
		this.personalWorkspaceId = null;
	}

	async request(method, pathname, body) {
		const isForm = body instanceof FormData;
		const response = await fetch(`${HTTP_BASE}${pathname}`, {
			method,
			headers: {
				Origin: HTTP_BASE,
				...(this.cookie ? { Cookie: this.cookie } : {}),
				...(body && !isForm ? { 'Content-Type': 'application/json' } : {}),
			},
			body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
		});
		for (const line of response.headers.getSetCookie()) {
			this.cookie = line.split(';')[0];
		}
		const answer = await response.json().catch(() => null);
		if (!response.ok) {
			throw new Error(`${this.name}: ${method} ${pathname} answered ${response.status} ${answer?.error ?? ''}`.trim());
		}
		return answer;
	}

	async signUp(password, avatarPng) {
		const created = await this.request('POST', '/api/auth/register', {
			email: this.email,
			name: this.name,
			password,
			locale: 'en',
		});
		this.id = created.user.id;
		this.personalWorkspaceId = created.workspace.id;
		const form = new FormData();
		form.append('file', new Blob([avatarPng], { type: 'image/png' }), 'avatar.png');
		this.avatarUrl = (await this.request('POST', '/api/user/profile-image', form)).profileImage;
	}

	/**
	 * Joins a room with `doc`, optionally changes it once both sides are in step, and leaves. Anything
	 * already in `doc` is sent on joining. Leaving is what makes the server save the room and send
	 * the notifications for any mentions in it.
	 */
	async visitRoom(room, doc, change) {
		const headers = { Cookie: this.cookie, Origin: HTTP_BASE };
		class SignedInSocket extends WebSocket {
			constructor(url, protocols) {
				super(url, protocols, { headers });
			}
		}
		const provider = new WebsocketProvider(SOCKET_BASE, room, doc, { WebSocketPolyfill: SignedInSocket, disableBc: true });
		try {
			await new Promise((resolve, reject) => {
				const limit = setTimeout(() => reject(new Error(`${this.name}: room ${room} never got in step`)), ROOM_SYNC_LIMIT_MS);
				provider.on('sync', (inStep) => {
					if (!inStep) return;
					clearTimeout(limit);
					resolve();
				});
				provider.on('connection-close', (event) => {
					if (event?.code !== 1008) return;
					clearTimeout(limit);
					reject(new Error(`${this.name}: the server refused room ${room} (${event.reason})`));
				});
			});
			change?.(doc);
		} finally {
			provider.destroy();
			// Not covered by the line above, and its timer would keep the script running for good.
			provider.awareness.destroy();
		}
	}
}

module.exports = { DemoClient };
