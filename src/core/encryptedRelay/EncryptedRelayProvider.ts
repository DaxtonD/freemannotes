// Connects one Yjs document to the encrypted relay (server/encryptedRelay.js). A sibling of
// y-websocket's provider, not a fork: same job, different wire. The server stores and relays what
// this sends and can't read any of it.
//
// What the provider tracks, per room, and saves through `syncState`:
//   - generation: which server checkpoint it last started from;
//   - after: every update up to this sequence number has been applied here;
//   - serverStateVector: what the server holds, as a Yjs state vector. On every connect the provider
//     sends exactly what the document has beyond that (Y.encodeStateAsUpdate against it), which
//     covers edits made offline, updates whose acknowledgement was lost, and anything a bad
//     checkpoint left out. Over-sending is harmless: Yjs applies an update twice as once.
//
// Flow control comes from acknowledgements, not timers: one update in flight at a time, and local
// edits made meanwhile are merged into the next one. On a fast connection that's many small frames;
// on a slow one, fewer bigger ones. Nothing here depends on how long anything takes.
//
// Only an UPDATE or CHECKPOINT frame ever becomes document state. A read-only member holds the note
// key too, so it could make a valid frame of any kind; the server refuses its UPDATEs and
// CHECKPOINTs, and this refuses to treat anything else (presence, say) as content.

import * as Y from 'yjs';
import { applyAwarenessUpdate, encodeAwarenessUpdate, type Awareness } from 'y-protocols/awareness';
import { FRAME_KIND, parseFrame } from '../crypto/frames';
import type { RoomCipher } from '../crypto/updateCipher';
import { MESSAGE, PROTOCOL_VERSION, decodeMessage, encodeMessage, wholeNumber, type RelayMessage } from './protocol';

export interface RelaySyncState {
	generation: number;
	after: number;
	/** Encoded with Y.encodeStateVector; null when nothing is known about the server. */
	serverStateVector: Uint8Array | null;
}

/** Where a room's sync state lives between sessions. It must live beside the document's own copy. */
export interface RelaySyncStateStore {
	load(roomId: string): Promise<RelaySyncState | null>;
	save(roomId: string, state: RelaySyncState): Promise<void>;
}

export type RelayStatus = 'disconnected' | 'connecting' | 'connected';

export interface EncryptedRelayProviderOptions {
	/** The full socket address, `wss://host/e2ee/<room>`. */
	url: string;
	/** The canonical `<workspaceId>:<noteId>`, bound into every frame (never a shared-placement alias). */
	roomId: string;
	doc: Y.Doc;
	cipher: RoomCipher;
	/** This device's key id (deviceKeys.ts); names the writer in every frame. */
	writerKeyId: Uint8Array;
	/** The epoch new frames are written at. */
	epoch: number;
	syncState: RelaySyncStateStore;
	awareness?: Awareness;
	/** For tests in Node, where the socket needs a cookie header. */
	createSocket?: (url: string) => WebSocket;
	connect?: boolean;
	/** Post a checkpoint once the log since the last one is this long. */
	compactAfterUpdates?: number;
	/** Plan decision 19: whether an update changed content or only housekeeping. Default: content. */
	isContentUpdate?: (update: Uint8Array) => boolean;
}

type EventName = 'status' | 'synced' | 'pending' | 'denied' | 'error';
type Listener = (value: unknown) => void;

const EMPTY_UPDATE_LENGTH = 2;
const MAX_BACKOFF_MS = 5000;

function decodeVector(encoded: Uint8Array | null): Map<number, number> {
	return encoded ? Y.decodeStateVector(encoded) : new Map();
}

/** True when `have` contains everything `need` describes. */
function covers(have: Map<number, number>, need: Map<number, number>): boolean {
	for (const [client, clock] of need) if ((have.get(client) ?? 0) < clock) return false;
	return true;
}

/**
 * Adds what `update` holds to what the server is known to hold. Not Y.encodeStateVectorFromUpdate:
 * that only counts a client whose changes start at clock 0, so it reports nothing for every update
 * after a client's first (found the hard way: a device's second edit stayed "pending" for ever).
 * parseUpdateMeta gives each client's clock range; a range only counts if it joins on to what's
 * already known, so a gap is never papered over (the next connect re-sends instead, harmlessly).
 */
function mergeVector(target: Map<number, number>, update: Uint8Array): void {
	const { from, to } = Y.parseUpdateMeta(update);
	for (const [client, end] of to) {
		const known = target.get(client) ?? 0;
		if ((from.get(client) ?? 0) <= known && end > known) target.set(client, end);
	}
}

export class EncryptedRelayProvider {
	readonly doc: Y.Doc;
	readonly awareness: Awareness | null;
	status: RelayStatus = 'disconnected';
	synced = false;
	readOnly = false;

	private readonly options: EncryptedRelayProviderOptions;
	private readonly listeners = new Map<EventName, Set<Listener>>();
	private socket: WebSocket | null = null;
	private stateLoaded: Promise<void> | null = null;
	private generation = 0;
	private after = 0;
	private serverVector = new Map<number, number>();
	private pending: Uint8Array[] = [];
	private inFlight: { ref: number; update: Uint8Array } | null = null;
	private checkpointInFlight = false;
	// The checkpoint this device was given couldn't be read although it holds that epoch's key: a
	// damaged or forged frame. Once this device's own state is stored, it posts a checkpoint to replace it.
	private replaceCheckpoint = false;
	private nextRef = 1;
	private received: Promise<void> = Promise.resolve();
	private saving: Promise<void> = Promise.resolve();
	private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
	private attempts = 0;
	private wantConnected = false;
	private destroyed = false;

	constructor(options: EncryptedRelayProviderOptions) {
		this.options = options;
		this.doc = options.doc;
		this.awareness = options.awareness ?? null;
		this.doc.on('update', this.onDocUpdate);
		this.awareness?.on('update', this.onAwarenessUpdate);
		if (options.connect !== false) this.connect();
	}

	on(event: EventName, listener: Listener): () => void {
		let set = this.listeners.get(event);
		if (!set) this.listeners.set(event, (set = new Set()));
		set.add(listener);
		return () => set!.delete(listener);
	}

	private emit(event: EventName, value: unknown): void {
		for (const listener of this.listeners.get(event) ?? []) listener(value);
	}

	/** True while this device holds edits the server hasn't confirmed. */
	get hasPendingChanges(): boolean {
		if (this.inFlight || this.pending.length > 0) return true;
		return !covers(this.serverVector, Y.decodeStateVector(Y.encodeStateVector(this.doc)));
	}

	connect(): void {
		if (this.destroyed) return;
		this.wantConnected = true;
		if (this.socket) return;
		void this.open();
	}

	/** Closes the connection; the document and its local copy stay as they are. */
	disconnect(): void {
		this.wantConnected = false;
		if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
		this.reconnectTimer = null;
		// No goodbye for presence: sending one means encrypting it first, and the socket would close
		// before that finished. The others drop presence that goes quiet (y-protocols, 30 seconds).
		this.socket?.close(1000, 'disconnect');
	}

	destroy(): void {
		this.disconnect();
		this.destroyed = true;
		this.doc.off('update', this.onDocUpdate);
		this.awareness?.off('update', this.onAwarenessUpdate);
	}

	private loadState(): Promise<void> {
		this.stateLoaded ??= this.options.syncState.load(this.options.roomId).then((saved) => {
			if (!saved) return;
			this.generation = saved.generation;
			this.after = saved.after;
			this.serverVector = decodeVector(saved.serverStateVector);
		});
		return this.stateLoaded;
	}

	private saveState(): void {
		const snapshot: RelaySyncState = {
			generation: this.generation,
			after: this.after,
			serverStateVector: this.serverVector.size > 0 ? Y.encodeStateVector(this.serverVector) : null,
		};
		this.saving = this.saving
			.then(() => this.options.syncState.save(this.options.roomId, snapshot))
			.catch((error) => this.emit('error', error));
	}

	private forgetServer(): void {
		this.generation = 0;
		this.after = 0;
		this.serverVector = new Map();
	}

	private setStatus(status: RelayStatus): void {
		if (this.status === status) return;
		this.status = status;
		this.emit('status', status);
	}

	private async open(): Promise<void> {
		this.setStatus('connecting');
		await this.loadState();
		if (!this.wantConnected || this.socket || this.destroyed) return;
		// The saved position only means something if this document really holds what it describes.
		// Cleared storage, or a crash between saving the position and the document, would otherwise
		// make the server skip updates this copy never had.
		if (!covers(Y.decodeStateVector(Y.encodeStateVector(this.doc)), this.serverVector)) this.forgetServer();

		const socket = this.options.createSocket ? this.options.createSocket(this.options.url) : new WebSocket(this.options.url);
		socket.binaryType = 'arraybuffer';
		this.socket = socket;
		socket.onopen = () => {
			socket.send(encodeMessage(MESSAGE.HELLO, { v: PROTOCOL_VERSION, generation: this.generation, after: this.after }));
		};
		socket.onmessage = (event: MessageEvent) => {
			// Decrypting is asynchronous; one message at a time keeps updates in order.
			this.received = this.received
				.then(() => (this.socket === socket ? this.handle(decodeMessage(event.data as ArrayBuffer)) : undefined))
				.catch((error) => this.desync(socket, error));
		};
		socket.onclose = (event: CloseEvent) => this.onClose(socket, event.code, event.reason);
		socket.onerror = () => {
			// onclose follows; that's where it's handled.
		};
	}

	private onClose(socket: WebSocket, code: number, reason: string): void {
		if (this.socket !== socket) return;
		this.socket = null;
		this.synced = false;
		this.inFlight = null;
		this.checkpointInFlight = false;
		// Whatever wasn't acknowledged is re-sent from the state vector on the next connect.
		this.pending = [];
		this.setStatus('disconnected');
		this.emit('synced', false);
		if (!this.wantConnected || this.destroyed) return;
		if (code === 1008) {
			// Refused: not allowed in, read-only and wrote anyway, or the workspace isn't encrypted.
			// Trying again changes nothing until something else does.
			this.wantConnected = false;
			this.emit('denied', reason);
			return;
		}
		// A resync (4000) goes straight back the first time; if it keeps happening something is wrong
		// that reconnecting won't fix, so it backs off like any other failure (attempts resets on SYNCED).
		const delay = code === 4000 && this.attempts === 0 ? 0 : Math.min(MAX_BACKOFF_MS, 100 * 2 ** this.attempts) * (0.5 + Math.random() / 2);
		this.attempts += 1;
		this.reconnectTimer = setTimeout(() => {
			this.reconnectTimer = null;
			if (this.wantConnected) void this.open();
		}, delay);
	}

	/** Something didn't add up: forget what the server holds and start over from its checkpoint. */
	private desync(socket: WebSocket, error: unknown): void {
		this.emit('error', error);
		this.forgetServer();
		this.saveState();
		if (this.socket === socket) socket.close(4000, 'resync');
	}

	private async decrypt(body: Uint8Array, kind: number): Promise<Uint8Array> {
		const { header, plaintext } = await this.options.cipher.decrypt(body);
		if (header.kind !== kind) throw new Error(`relay: expected a frame of kind ${kind}, got ${header.kind}`);
		return plaintext;
	}

	private async handle(message: RelayMessage): Promise<void> {
		switch (message.type) {
			case MESSAGE.CATCHUP: {
				const from = wholeNumber(message.head.from, 'from');
				if (message.head.reset === true) {
					this.forgetServer();
					this.generation = wholeNumber(message.head.generation, 'generation');
					this.after = from;
					if (message.body.length > 0) {
						try {
							const snapshot = await this.decrypt(message.body, FRAME_KIND.CHECKPOINT);
							Y.applyUpdate(this.doc, snapshot, this);
							mergeVector(this.serverVector, snapshot);
						} catch (error) {
							// Not fatal. Throwing here used to resync every device onto the same unreadable
							// checkpoint for ever. This device carries on from the log after it and sends all
							// it has (the server is treated as holding nothing it can vouch for). It replaces
							// the checkpoint only if the frame itself is bad: a device that simply lacks that
							// epoch's key (rotated after it left, say) must never overwrite newer notes with
							// its older copy.
							this.emit('error', error);
							let epoch = -1;
							try {
								epoch = parseFrame(message.body).header.epoch;
							} catch {
								// Unparseable: certainly bad.
							}
							this.replaceCheckpoint = epoch < 0 || this.options.cipher.hasKeyForEpoch(epoch);
						}
					}
				} else if (from !== this.after) {
					throw new Error(`relay: catch-up from ${from}, but this copy is at ${this.after}`);
				}
				return;
			}
			case MESSAGE.LOG: {
				const seq = wholeNumber(message.head.seq, 'seq');
				if (seq !== this.after + 1) throw new Error(`relay: update ${seq} after ${this.after}`);
				try {
					const update = await this.decrypt(message.body, FRAME_KIND.UPDATE);
					Y.applyUpdate(this.doc, update, this);
					mergeVector(this.serverVector, update);
				} catch (error) {
					// One unreadable frame (a key this device doesn't have, a forged one) is skipped, not
					// fatal: there is nothing better to do with it, and stopping would stop the room.
					this.emit('error', error);
				}
				this.after = seq;
				if (this.synced) this.saveState();
				return;
			}
			case MESSAGE.SYNCED: {
				const lastSeq = wholeNumber(message.head.lastSeq, 'lastSeq');
				if (lastSeq !== this.after) throw new Error(`relay: synced at ${lastSeq}, but this copy is at ${this.after}`);
				this.readOnly = message.head.readOnly === true;
				this.synced = true;
				this.attempts = 0;
				this.saveState();
				this.setStatus('connected');
				this.emit('synced', true);
				this.sendAwareness(this.awareness ? [this.doc.clientID] : []);
				// Everything this copy has that the server doesn't: offline edits, unacknowledged sends.
				const missing = Y.encodeStateAsUpdate(this.doc, Y.encodeStateVector(this.serverVector));
				if (missing.length > EMPTY_UPDATE_LENGTH) this.pending.push(missing);
				await this.sendNext();
				const logCount = typeof message.head.logCount === 'number' ? message.head.logCount : 0;
				await this.maybeCheckpoint(logCount);
				await this.maybeReplaceCheckpoint();
				return;
			}
			case MESSAGE.ACK: {
				const ref = wholeNumber(message.head.ref, 'ref');
				const seq = wholeNumber(message.head.seq, 'seq');
				if (!this.inFlight || this.inFlight.ref !== ref) throw new Error(`relay: acknowledgement for ${ref} that wasn't sent`);
				if (seq !== this.after + 1) throw new Error(`relay: acknowledged as ${seq} after ${this.after}`);
				mergeVector(this.serverVector, this.inFlight.update);
				this.after = seq;
				this.inFlight = null;
				this.saveState();
				await this.sendNext();
				if (!this.hasPendingChanges) this.emit('pending', false);
				await this.maybeReplaceCheckpoint();
				return;
			}
			case MESSAGE.PEER_AWARENESS: {
				if (!this.awareness) return;
				applyAwarenessUpdate(this.awareness, await this.decrypt(message.body, FRAME_KIND.AWARENESS), this);
				return;
			}
			case MESSAGE.CHECKPOINT_ACK: {
				this.checkpointInFlight = false;
				this.generation = wholeNumber(message.head.generation, 'generation');
				this.saveState();
				return;
			}
			case MESSAGE.NACK: {
				this.checkpointInFlight = false;
				return;
			}
			default:
				throw new Error(`relay: unexpected message type ${message.type}`);
		}
	}

	private readonly onDocUpdate = (update: Uint8Array, origin: unknown): void => {
		if (origin === this) return;
		if (this.readOnly) return;
		this.pending.push(update);
		this.emit('pending', true);
		void this.sendNext().catch((error) => this.emit('error', error));
	};

	private async sendNext(): Promise<void> {
		const socket = this.socket;
		if (!socket || !this.synced || this.readOnly || this.inFlight || this.pending.length === 0) return;
		const update = this.pending.length === 1 ? this.pending[0] : Y.mergeUpdates(this.pending);
		this.pending = [];
		const ref = this.nextRef++;
		// Claimed before the await, so a second edit can't send alongside it.
		this.inFlight = { ref, update };
		const frame = await this.options.cipher.encrypt({
			kind: FRAME_KIND.UPDATE,
			content: this.options.isContentUpdate ? this.options.isContentUpdate(update) : true,
			epoch: this.options.epoch,
			writerKeyId: this.options.writerKeyId,
			plaintext: update,
		});
		// If the socket went away meanwhile, the next connect's catch-up re-sends this.
		if (this.socket === socket && socket.readyState === 1) socket.send(encodeMessage(MESSAGE.UPDATE, { ref }, frame));
	}

	/**
	 * After an unreadable checkpoint: once everything this device has is stored (so the new checkpoint
	 * covers a sequence number past the bad one's, which the server requires), post one of its own.
	 */
	private async maybeReplaceCheckpoint(): Promise<void> {
		if (!this.replaceCheckpoint || this.readOnly || this.inFlight || this.pending.length > 0) return;
		this.replaceCheckpoint = false;
		await this.maybeCheckpoint(0, true);
	}

	private async maybeCheckpoint(logCount: number, force = false): Promise<void> {
		const socket = this.socket;
		const threshold = this.options.compactAfterUpdates ?? 500;
		if (!socket || this.readOnly || this.checkpointInFlight || (!force && logCount < threshold)) return;
		this.checkpointInFlight = true;
		// Everything up to `after` is in this document, so the snapshot covers it.
		const coversSeq = this.after;
		const frame = await this.options.cipher.encrypt({
			kind: FRAME_KIND.CHECKPOINT,
			content: false,
			epoch: this.options.epoch,
			writerKeyId: this.options.writerKeyId,
			plaintext: Y.encodeStateAsUpdate(this.doc),
		});
		if (this.socket === socket && socket.readyState === 1) {
			socket.send(encodeMessage(MESSAGE.CHECKPOINT, { ref: this.nextRef++, covers: coversSeq }, frame));
		}
	}

	private readonly onAwarenessUpdate = (
		changes: { added: number[]; updated: number[]; removed: number[] },
		origin: unknown,
	): void => {
		// What came from the relay isn't sent back to it.
		if (origin === this) return;
		this.sendAwareness([...changes.added, ...changes.updated, ...changes.removed]);
	};

	private sendAwareness(clients: number[]): void {
		const socket = this.socket;
		if (!this.awareness || !socket || !this.synced || clients.length === 0) return;
		const update = encodeAwarenessUpdate(this.awareness, clients);
		void this.options.cipher
			.encrypt({ kind: FRAME_KIND.AWARENESS, content: false, epoch: this.options.epoch, writerKeyId: this.options.writerKeyId, plaintext: update })
			.then((frame) => {
				if (this.socket === socket && socket.readyState === 1) socket.send(encodeMessage(MESSAGE.AWARENESS, {}, frame));
			})
			.catch((error) => this.emit('error', error));
	}
}
