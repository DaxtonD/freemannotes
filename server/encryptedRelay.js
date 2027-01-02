'use strict';

// The relay for encrypted workspaces (encrypted-workspaces-plan.md section 3, "option C"). Devices
// send encrypted Yjs updates; the server stores them in order and passes them on, and it can't read
// any of them. Ordinary rooms are y-websocket rooms on /yjs; encrypted rooms come here, on /e2ee, and
// never become a Yjs document on the server (plan decision 14; /yjs refuses them).
//
// What the server keeps per room (prisma: encrypted_room, encrypted_room_update):
//   - the latest checkpoint a device posted: a whole-document snapshot, encrypted, that covers every
//     update up to some sequence number;
//   - every update since, numbered 1, 2, 3... with no gaps.
// A device that connects says what it already has (HELLO), gets what it lacks, then everything live.
// The wire format is in server/encryptedRelayProtocol.js.
//
// Ordering is handled here, not by timing. Every write to a room, and every catch-up read, goes
// through that room's queue in this process, so a device always receives updates in order with no
// gaps, and a newcomer's catch-up can't interleave with someone's write. That makes this relay
// single-process: running two server processes on one database would need the queue in the
// database instead. (Freeman runs as one process.)
//
// Who may open a room is decided by server/roomAccess.js, the same check /yjs uses.
//
// A deleted note stays deleted: its room is tombstoned (deleted_encrypted_room, written in the same
// transaction as the delete), and this refuses it with 1008 'deleted' at HELLO and whenever a write
// would rebuild it. Without that, any copy still open would bring the note back on its next keystroke.

const { WebSocketServer } = require('ws');
const {
	FRAME_KIND,
	MAX_MESSAGE_BYTES,
	MESSAGE,
	PROTOCOL_VERSION,
	RelayProtocolError,
	decodeMessage,
	encodeMessage,
	readFrameHeader,
	wholeNumber,
} = require('./encryptedRelayProtocol');

const OPEN = 1;
const ROOM_PATH = /^\/e2ee\/(.+)$/;
// Presence is a few hundred bytes; a lot more than that is somebody using the relay as a pipe.
const MAX_AWARENESS_BYTES = 256 * 1024;

/** A write or a connection for a note that was deleted. */
class RoomDeletedError extends Error {
	constructor(docName) {
		super('this note was deleted');
		this.name = 'RoomDeletedError';
		this.docName = docName;
	}
}
// What a device may send before its room is ready: HELLO, plus whatever it typed meanwhile.
const MAX_HELD_MESSAGES = 64;

/**
 * @param {{
 *   store: ReturnType<typeof createPrismaEncryptedRoomStore>,
 *   getSession: (req: import('http').IncomingMessage) => { userId: string, workspaceId: string } | null,
 *   checkSessionEnded: (session: object) => Promise<string | null>,
 *   resolveAccess: (session: object, raw: string) => Promise<{ ok: boolean, docName?: string, workspaceId?: string, readOnly?: boolean, reason?: string }>,
 *   isEncryptedWorkspace: (workspaceId: string) => Promise<boolean>,
 *   isCheckedIn: (userId: string, workspaceId: string) => Promise<boolean>,
 *   isLockedWorkspace?: (workspaceId: string) => Promise<boolean>,
 *   trackConnection?: (conn: import('ws').WebSocket, entry: object) => void,
 *   log?: (level: 'info' | 'warn' | 'error', message: string, details?: object) => void,
 *   sessionEndedCode?: number,
 *   pingIntervalMs?: number,
 * }} deps
 */
function createEncryptedRelay(deps) {
	const {
		store,
		getSession,
		checkSessionEnded,
		resolveAccess,
		isEncryptedWorkspace,
		// Checked in to the workspace, or its maker (server/e2eePeople.js). No default: forgetting it would
		// quietly let every member in, checked or not.
		isCheckedIn,
		// Start over locked it (server/e2eeStartOver.js): read, never written, until the old phrase opens it.
		isLockedWorkspace = async () => false,
		trackConnection = () => {},
		log = () => {},
		sessionEndedCode = 4001,
		pingIntervalMs = 30_000,
	} = deps;
	if (typeof isCheckedIn !== 'function') throw new TypeError('createEncryptedRelay needs isCheckedIn');

	const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
	/** docName -> { conns: Map<WebSocket, Peer>, queue: Promise<void> } */
	const rooms = new Map();
	const alive = new WeakMap();

	// A socket that stops answering pings is dead (a phone that walked out of range never says
	// goodbye); without this its room would wait for it forever.
	const pinger = setInterval(() => {
		for (const conn of wss.clients) {
			if (alive.get(conn) === false) {
				conn.terminate();
				continue;
			}
			alive.set(conn, false);
			try {
				conn.ping();
			} catch {
				conn.terminate();
			}
		}
	}, pingIntervalMs);
	pinger.unref?.();

	function roomFor(docName) {
		let room = rooms.get(docName);
		if (!room) rooms.set(docName, (room = { conns: new Map(), queue: Promise.resolve() }));
		return room;
	}

	/** Runs `task` after everything already queued for the room. */
	function inRoom(room, task) {
		const run = room.queue.then(() => task());
		room.queue = run.catch(() => {});
		return run;
	}

	function send(conn, type, head, body) {
		if (conn.readyState !== OPEN) return;
		try {
			conn.send(encodeMessage(type, head, body));
		} catch {
			// The socket is going away; its close handler tidies up.
		}
	}

	function close(conn, code, reason) {
		try {
			conn.close(code, reason);
		} catch {
			// Already closing.
		}
	}

	function fail(conn, error) {
		if (error instanceof RoomDeletedError) {
			close(conn, 1008, 'deleted');
			return;
		}
		if (error instanceof RelayProtocolError) {
			log('warn', 'closed a connection that broke the protocol', { reason: error.message });
			close(conn, 1003, 'bad message');
			return;
		}
		log('error', 'relay error', { error: error && error.message ? error.message : String(error) });
		close(conn, 1011, 'internal error');
	}

	async function admit(conn, req) {
		const session = getSession(req);
		if (!session || !session.userId || !session.workspaceId) {
			close(conn, 1008, 'unauthorized');
			return null;
		}
		// Before anything waits: a change to this person's access while the checks below wait on the
		// database closes this socket too, and the app reconnects through them (server/liveConnections.js).
		trackConnection(conn, { userId: session.userId, kind: 'yjs', room: null, pending: true });
		const endedBecause = await checkSessionEnded(session).catch(() => null);
		if (endedBecause) {
			close(conn, sessionEndedCode, 'session-ended');
			return null;
		}
		const match = ROOM_PATH.exec(new URL(req.url || '/', 'http://localhost').pathname);
		const access = await resolveAccess(session, match ? match[1] : '');
		if (!access.ok) {
			log('warn', 'refused a room', { userId: session.userId, reason: access.reason });
			close(conn, 1008, 'forbidden');
			return null;
		}
		// Ordinary rooms belong to /yjs. Storing one here would hide it from everything that reads notes.
		if (!(await isEncryptedWorkspace(access.workspaceId))) {
			close(conn, 1008, 'not-encrypted');
			return null;
		}
		// A member still waiting to be checked in has nothing to read these with, and gets nothing to
		// hold on to either: not the ciphertext, not who's typing (plan decision 66). Before 'deleted',
		// so they don't learn which notes were deleted.
		if (!(await isCheckedIn(session.userId, access.workspaceId))) {
			close(conn, 1008, 'not-checked-in');
			return null;
		}
		if (await store.isDeleted(access.docName)) {
			close(conn, 1008, 'deleted');
			return null;
		}
		// Locked by Start over: a device that kept the old keys can still read it, but nothing changes
		// until the old phrase opens it again (finding it re-admits everyone: liveConnections.js).
		const readOnly = access.readOnly === true || (await isLockedWorkspace(access.workspaceId));
		// The note's row, as soon as someone who can write opens it, as /yjs does: sharing, collaborators
		// and attachments all look a note up by that row, and a brand-new note used to have none until
		// its first edit was stored (its own owner got 403 from the collaborator list meanwhile).
		// Closed while the checks waited (an access change, say): nothing more to do for it.
		if (conn.readyState !== OPEN) return null;
		if (!readOnly && typeof store.ensureRoomExists === 'function') await store.ensureRoomExists(access.docName, access.workspaceId);
		if (conn.readyState !== OPEN) return null;
		const peer = {
			conn,
			userId: session.userId,
			docName: access.docName,
			workspaceId: access.workspaceId,
			readOnly,
			room: roomFor(access.docName),
			helloSeen: false,
			live: false,
		};
		peer.room.conns.set(conn, peer);
		// Kind 'yjs' on purpose: closing someone's sockets when their access changes
		// (server/liveConnections.js) is about note rooms, whichever door they came through.
		trackConnection(conn, { userId: session.userId, kind: 'yjs', room: access.docName });
		return peer;
	}

	function leave(peer) {
		const { room, docName } = peer;
		room.conns.delete(peer.conn);
		if (room.conns.size > 0) return;
		// Forget the room once its queue is idle, so a write still in flight can't race a fresh room
		// object for the same note.
		room.queue.then(() => {
			if (room.conns.size === 0 && rooms.get(docName) === room) rooms.delete(docName);
		});
	}

	async function catchUp(peer, head) {
		if (head.v !== PROTOCOL_VERSION) throw new RelayProtocolError(`protocol version ${head.v}, this server speaks ${PROTOCOL_VERSION}`);
		const generation = wholeNumber(head.generation, 'generation');
		const after = wholeNumber(head.after, 'after');
		const room = await store.readRoom(peer.docName);
		const lastSeq = room ? room.lastSeq : 0;
		const roomGeneration = room ? room.generation : 0;
		const coversSeq = room ? room.coversSeq : 0;
		// Start from the checkpoint when the device's position doesn't fit this room: a new checkpoint
		// since it last connected (it re-checks what it holds against it), a position older than the
		// checkpoint, or a position past the end (the server lost data, say a restored backup).
		const reset = generation !== roomGeneration || after < coversSeq || after > lastSeq;
		const from = reset ? coversSeq : after;
		const checkpoint = reset && room && room.checkpoint ? room.checkpoint : undefined;
		send(peer.conn, MESSAGE.CATCHUP, { from, reset, generation: roomGeneration, covers: coversSeq }, checkpoint);
		if (lastSeq > from) {
			for (const entry of await store.readUpdates(peer.docName, from)) send(peer.conn, MESSAGE.LOG, { seq: entry.seq }, entry.frame);
		}
		send(peer.conn, MESSAGE.SYNCED, { lastSeq, generation: roomGeneration, reset, readOnly: peer.readOnly, logCount: lastSeq - coversSeq });
		peer.live = true;
	}

	function refuseWrite(peer) {
		if (!peer.readOnly) return false;
		log('warn', 'a read-only connection tried to write, closing', { userId: peer.userId, room: peer.docName });
		close(peer.conn, 1008, 'read-only');
		return true;
	}

	async function onUpdate(peer, message) {
		if (refuseWrite(peer)) return;
		const ref = wholeNumber(message.head.ref, 'ref');
		const header = readFrameHeader(message.body);
		if (header.kind !== FRAME_KIND.UPDATE) throw new RelayProtocolError('an UPDATE must carry an update frame');
		const frame = Buffer.from(message.body);
		await inRoom(peer.room, async () => {
			const seq = await store.appendUpdate(peer.docName, peer.workspaceId, {
				frame,
				epoch: header.epoch,
				writerKeyId: header.writerKeyId,
				content: header.content,
				authorUserId: peer.userId,
			});
			send(peer.conn, MESSAGE.ACK, { ref, seq });
			for (const other of peer.room.conns.values()) {
				if (other !== peer && other.live) send(other.conn, MESSAGE.LOG, { seq }, frame);
			}
		});
	}

	function onAwareness(peer, message) {
		const header = readFrameHeader(message.body);
		if (header.kind !== FRAME_KIND.AWARENESS) throw new RelayProtocolError('AWARENESS must carry an awareness frame');
		if (message.body.length > MAX_AWARENESS_BYTES) throw new RelayProtocolError('awareness frame too large');
		// Read-only people still show up as present; presence isn't a write.
		for (const other of peer.room.conns.values()) {
			if (other !== peer && other.live) send(other.conn, MESSAGE.PEER_AWARENESS, {}, message.body);
		}
	}

	async function onCheckpoint(peer, message) {
		// A checkpoint is a whole document: from a viewer it would be a write like any other.
		if (refuseWrite(peer)) return;
		const ref = wholeNumber(message.head.ref, 'ref');
		const covers = wholeNumber(message.head.covers, 'covers');
		const header = readFrameHeader(message.body);
		if (header.kind !== FRAME_KIND.CHECKPOINT) throw new RelayProtocolError('a CHECKPOINT must carry a checkpoint frame');
		const frame = Buffer.from(message.body);
		await inRoom(peer.room, async () => {
			const stored = await store.storeCheckpoint(peer.docName, { frame, covers });
			if (stored) send(peer.conn, MESSAGE.CHECKPOINT_ACK, { ref, generation: stored.generation, covers: stored.covers });
			else send(peer.conn, MESSAGE.NACK, { ref, reason: 'stale' });
		});
	}

	async function handleMessage(peer, data) {
		// Once the server has closed a socket (say on revocation, code 4000), ws still delivers what
		// arrives until the other side answers or 30 seconds pass. An app that ignores the close
		// mustn't get those 30 seconds of writes.
		if (peer.conn.readyState !== OPEN) return;
		const message = decodeMessage(data);
		if (!peer.helloSeen) {
			if (message.type !== MESSAGE.HELLO) throw new RelayProtocolError('HELLO must come first');
			peer.helloSeen = true;
			return inRoom(peer.room, () => catchUp(peer, message.head));
		}
		switch (message.type) {
			case MESSAGE.UPDATE:
				return onUpdate(peer, message);
			case MESSAGE.AWARENESS:
				return onAwareness(peer, message);
			case MESSAGE.CHECKPOINT:
				return onCheckpoint(peer, message);
			default:
				throw new RelayProtocolError(`unexpected message type ${message.type}`);
		}
	}

	function onConnection(conn, req) {
		alive.set(conn, true);
		conn.on('pong', () => alive.set(conn, true));
		conn.on('error', () => {});

		// The access check awaits the database, and the app sends HELLO the moment the socket opens:
		// hold what arrives meanwhile. Then one message at a time, in order, per connection.
		const held = [];
		let heldBytes = 0;
		let peer = null;
		let chain = Promise.resolve();
		const enqueue = (data) => {
			chain = chain.then(() => handleMessage(peer, data)).catch((error) => fail(conn, error));
		};
		conn.on('message', (data, isBinary) => {
			if (!isBinary) {
				close(conn, 1003, 'binary messages only');
				return;
			}
			if (peer) {
				enqueue(data);
				return;
			}
			held.push(data);
			heldBytes += data.length;
			if (held.length > MAX_HELD_MESSAGES || heldBytes > MAX_MESSAGE_BYTES) {
				held.length = 0;
				close(conn, 1009, 'too much data before the room was ready');
			}
		});
		conn.on('close', () => {
			if (peer) leave(peer);
		});

		admit(conn, req)
			.then((admitted) => {
				if (!admitted) return;
				peer = admitted;
				for (const data of held.splice(0)) enqueue(data);
			})
			.catch((error) => fail(conn, error));
	}

	return {
		/** For server.js's upgrade handler, after it has checked the origin. */
		handleUpgrade(req, socket, head) {
			wss.handleUpgrade(req, socket, head, (conn) => onConnection(conn, req));
		},
		/** How many rooms are open; for tests and diagnostics. */
		openRoomCount: () => rooms.size,
		/**
		 * A note was just deleted (its tombstone is already written): close every copy that has its
		 * room open, so none of them writes it back, and forget that its rows exist.
		 */
		roomDeleted(docName) {
			store.forget?.(docName);
			const room = rooms.get(docName);
			if (!room) return;
			for (const conn of room.conns.keys()) close(conn, 1008, 'deleted');
		},
		close() {
			clearInterval(pinger);
			for (const conn of wss.clients) close(conn, 1001, 'server shutting down');
			wss.close();
		},
	};
}

/**
 * The relay's storage in PostgreSQL. Each room keeps its document row as the anchor the sharing and
 * attachment tables point at, with an EMPTY state (a trigger refuses anything else in an encrypted
 * workspace), and its content in encrypted_room / encrypted_room_update.
 */
function createPrismaEncryptedRoomStore(prisma) {
	// Rooms whose anchor rows are known to exist, so a stream of updates doesn't re-check every time.
	const ensured = new Set();

	async function isDeleted(client, docName) {
		const tombstone = await client.deletedEncryptedRoom.findUnique({ where: { docId: docName }, select: { docId: true } });
		return Boolean(tombstone);
	}

	async function ensureRoom(tx, docName, workspaceId) {
		// Recreating a deleted note's rows is exactly what the tombstone exists to stop.
		if (await isDeleted(tx, docName)) throw new RoomDeletedError(docName);
		await tx.document.upsert({
			where: { docId: docName },
			create: { docId: docName, workspaceId, state: Buffer.alloc(0), stateVector: Buffer.alloc(0) },
			update: {},
		});
	}

	return {
		isDeleted: (docName) => isDeleted(prisma, docName),

		/** Its rows went (the note was deleted): check again before trusting they exist. */
		forget(docName) {
			ensured.delete(docName);
		},

		/** The note's empty anchor row (RoomDeletedError if it was deleted). */
		async ensureRoomExists(docName, workspaceId) {
			if (ensured.has(docName)) return;
			await prisma.$transaction((tx) => ensureRoom(tx, docName, workspaceId));
			ensured.add(docName);
		},

		async readRoom(docName) {
			const room = await prisma.encryptedRoom.findUnique({
				where: { docId: docName },
				select: { lastSeq: true, checkpoint: true, checkpointGeneration: true, checkpointCoversSeq: true },
			});
			if (!room) return null;
			return {
				lastSeq: Number(room.lastSeq),
				generation: room.checkpointGeneration,
				coversSeq: Number(room.checkpointCoversSeq),
				checkpoint: room.checkpoint ? new Uint8Array(room.checkpoint) : null,
			};
		},

		async readUpdates(docName, afterSeq) {
			const rows = await prisma.encryptedRoomUpdate.findMany({
				where: { docId: docName, seq: { gt: BigInt(afterSeq) } },
				orderBy: { seq: 'asc' },
				select: { seq: true, frame: true },
			});
			return rows.map((row) => ({ seq: Number(row.seq), frame: new Uint8Array(row.frame) }));
		},

		/** Stores one update as the room's next sequence number and returns it. */
		async appendUpdate(docName, workspaceId, entry) {
			try {
				return await prisma.$transaction(async (tx) => {
					if (!ensured.has(docName)) await ensureRoom(tx, docName, workspaceId);
					const room = await tx.encryptedRoom.upsert({
						where: { docId: docName },
						create: { docId: docName, lastSeq: 1n },
						update: { lastSeq: { increment: 1 } },
						select: { lastSeq: true },
					});
					await tx.encryptedRoomUpdate.create({
						data: {
							docId: docName,
							seq: room.lastSeq,
							epoch: entry.epoch,
							writerKeyId: Buffer.from(entry.writerKeyId),
							content: entry.content,
							authorUserId: entry.authorUserId || null,
							frame: Buffer.from(entry.frame),
						},
					});
					ensured.add(docName);
					return Number(room.lastSeq);
				});
			} catch (error) {
				// The note may have been deleted under us; check again next time.
				ensured.delete(docName);
				if (!(error instanceof RoomDeletedError) && (await isDeleted(prisma, docName).catch(() => false))) throw new RoomDeletedError(docName);
				throw error;
			}
		},

		/**
		 * Stores a checkpoint covering every update up to `covers` and drops those updates. Null when it
		 * covers nothing new or more than exists (someone else's checkpoint got there first).
		 */
		async storeCheckpoint(docName, { frame, covers }) {
			return prisma.$transaction(async (tx) => {
				const room = await tx.encryptedRoom.findUnique({
					where: { docId: docName },
					select: { lastSeq: true, checkpointCoversSeq: true },
				});
				if (!room || covers <= Number(room.checkpointCoversSeq) || covers > Number(room.lastSeq)) return null;
				const updated = await tx.encryptedRoom.update({
					where: { docId: docName },
					data: { checkpoint: Buffer.from(frame), checkpointGeneration: { increment: 1 }, checkpointCoversSeq: BigInt(covers) },
					select: { checkpointGeneration: true },
				});
				await tx.encryptedRoomUpdate.deleteMany({ where: { docId: docName, seq: { lte: BigInt(covers) } } });
				return { generation: updated.checkpointGeneration, covers };
			});
		},
	};
}

module.exports = { createEncryptedRelay, createPrismaEncryptedRoomStore, RoomDeletedError };
