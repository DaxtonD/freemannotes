// An encrypted room's connection, shaped like the y-websocket provider DocumentManager already drives.
//
// DocumentManager manages hundreds of rooms through y-websocket's provider: it reads `wsconnected`,
// `wsconnecting`, `shouldConnect` and `synced`, listens for `status`, `sync`, `connection-close`
// and `connection-error`, calls connect / disconnect / destroy, and hands `awareness` to the editor.
// Rewriting all of that around a second provider type would put the riskiest file in the app through
// a rewrite for one feature. Instead this wraps EncryptedRelayProvider in that same surface, so a
// room in an encrypted workspace is managed exactly like any other: pooled, prioritised, reconnected
// on foreground, torn down on revocation.
//
// Two differences DocumentManager has to know about, and both are simplifications:
//   - There is no raw socket (`ws` is always null). y-websocket can't say whether the server got an
//     edit, so DocumentManager asks it separately (syncConfirm.ts). The relay acknowledges every
//     update, so "the server holds everything this device has" is simply known: this emits
//     `confirmed` when it becomes true, and DocumentManager clears the room's unsent-edit marker on
//     that instead of asking.
//   - The keys arrive asynchronously (opening a workspace key is a key exchange), so the relay
//     itself is made the first time it's needed, and `connect()` before then just records the wish.
//     A room this device has no key for never connects and says so once; it's never torn down for it.

import type * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import { RoomCipher } from '../crypto/updateCipher';
import { EncryptedRelayProvider, type RelaySyncStateStore } from './EncryptedRelayProvider';

export interface EncryptedRoomKeys {
	/** The room's key for `epoch` (workspaceKeys.ts deriveRoomKey). */
	roomKey: Uint8Array;
	/** This device's key id: names it as the writer in every frame. */
	writerKeyId: Uint8Array;
	epoch: number;
}

type Event = 'status' | 'sync' | 'synced' | 'connection-close' | 'connection-error' | 'confirmed';
type Listener = (value: any) => void;

export interface EncryptedRoomConnectionOptions {
	/** `wss://host/e2ee/<room>`. */
	url: string;
	/** The canonical `<workspaceId>:<noteId>`, never a shared-placement alias. */
	roomId: string;
	doc: Y.Doc;
	resolveKeys: () => Promise<EncryptedRoomKeys | null>;
	syncState: RelaySyncStateStore;
	connect: boolean;
	/** For tests in Node, where the socket needs a cookie header. */
	createSocket?: (url: string) => WebSocket;
}

export class EncryptedRoomConnection {
	readonly doc: Y.Doc;
	readonly awareness: Awareness;
	/** Never a socket: see the note at the top. */
	readonly ws: null = null;
	/** y-websocket's handler table; nothing reads this one. Present so code that registers on it doesn't throw. */
	readonly messageHandlers: unknown[] = [];
	/** y-websocket's backoff counter. DocumentManager resets it before reconnecting; the relay keeps its own. */
	wsUnsuccessfulReconnects = 0;

	private readonly options: EncryptedRoomConnectionOptions;
	private readonly listeners = new Map<Event, Set<Listener>>();
	private relay: EncryptedRelayProvider | null = null;
	private making: Promise<void> | null = null;
	private wantConnected: boolean;
	private destroyed = false;
	private keyMissingSaid = false;

	constructor(options: EncryptedRoomConnectionOptions) {
		this.options = options;
		this.doc = options.doc;
		this.awareness = new Awareness(options.doc);
		this.wantConnected = options.connect;
		if (this.wantConnected) void this.ensureRelay();
	}

	get wsconnected(): boolean {
		return this.relay?.status === 'connected';
	}

	get wsconnecting(): boolean {
		if (this.relay) return this.relay.status === 'connecting';
		return this.wantConnected && this.making !== null;
	}

	get shouldConnect(): boolean {
		return this.wantConnected;
	}

	get synced(): boolean {
		return this.relay?.synced === true;
	}

	/** True while this device holds edits the server hasn't acknowledged. */
	get hasPendingChanges(): boolean {
		return this.relay?.hasPendingChanges ?? false;
	}

	get readOnly(): boolean {
		return this.relay?.readOnly === true;
	}

	on(event: Event, listener: Listener): void {
		let set = this.listeners.get(event);
		if (!set) this.listeners.set(event, (set = new Set()));
		set.add(listener);
	}

	off(event: Event, listener: Listener): void {
		this.listeners.get(event)?.delete(listener);
	}

	private emit(event: Event, value: unknown): void {
		for (const listener of [...(this.listeners.get(event) ?? [])]) {
			try {
				listener(value);
			} catch (error) {
				console.warn('[e2ee] connection listener failed', error);
			}
		}
	}

	connect(): void {
		if (this.destroyed) return;
		this.wantConnected = true;
		if (this.relay) this.relay.connect();
		else void this.ensureRelay();
	}

	disconnect(): void {
		this.wantConnected = false;
		this.relay?.disconnect();
	}

	destroy(): void {
		if (this.destroyed) return;
		this.destroyed = true;
		this.wantConnected = false;
		this.relay?.destroy();
		this.relay = null;
		this.awareness.destroy();
		this.listeners.clear();
	}

	private ensureRelay(): Promise<void> {
		if (this.relay || this.destroyed) return Promise.resolve();
		this.making ??= this.makeRelay().finally(() => {
			this.making = null;
		});
		return this.making;
	}

	private async makeRelay(): Promise<void> {
		this.emit('status', { status: 'connecting' });
		let keys: EncryptedRoomKeys | null = null;
		try {
			keys = await this.options.resolveKeys();
		} catch (error) {
			this.emit('connection-error', error);
		}
		if (this.destroyed || this.relay) return;
		if (!keys) {
			// Not a refusal: this device simply can't open the room yet. Nothing is torn down.
			if (!this.keyMissingSaid) {
				this.keyMissingSaid = true;
				console.warn(`[e2ee] no key on this device for ${this.options.roomId}; it stays as it is here`);
			}
			this.emit('status', { status: 'disconnected' });
			return;
		}
		const { roomKey, epoch, writerKeyId } = keys;
		const cipher = new RoomCipher(this.options.roomId, (wanted) => (wanted === epoch ? roomKey : null));
		const relay = new EncryptedRelayProvider({
			url: this.options.url,
			roomId: this.options.roomId,
			doc: this.doc,
			cipher,
			writerKeyId,
			epoch,
			syncState: this.options.syncState,
			awareness: this.awareness,
			createSocket: this.options.createSocket,
			connect: false,
		});
		this.relay = relay;
		relay.on('status', (status) => {
			this.emit('status', { status });
			if (status === 'disconnected') this.emit('connection-close', { code: null, reason: '' });
		});
		relay.on('synced', (isSynced) => {
			this.emit('sync', isSynced);
			this.emit('synced', isSynced);
			if (isSynced === true && !relay.hasPendingChanges) this.emit('confirmed', true);
		});
		relay.on('pending', (pending) => {
			if (pending === false) this.emit('confirmed', true);
		});
		relay.on('denied', (reason) => {
			// The server refused the room (not a member any more, the workspace isn't encrypted):
			// the same signal y-websocket gives, so DocumentManager's revocation handling applies.
			this.emit('connection-close', { code: 1008, reason: typeof reason === 'string' ? reason : '' });
		});
		relay.on('error', (error) => this.emit('connection-error', error));
		if (this.wantConnected) relay.connect();
	}
}
