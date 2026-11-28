/**
 * "Did the server actually RECEIVE my edits?" — the one question the Yjs sync protocol cannot
 * answer, asked explicitly.
 *
 * ## Why this exists
 *
 * `DocumentManager`'s provider `onSync` handler used to clear a room's unsent-edit marker with
 * a comment reading *"This room's edits have demonstrably gone out."* That comment was false,
 * and believing it is the best fit we have for a real incident: a phone on a terrible
 * connection kept every checklist tick, showed a reassuring "connecting" animation for hours,
 * and a collaborator saw a stale list the whole time.
 *
 * `provider.synced = true` fires on an **inbound** SyncStep2 — the server answering the
 * client's SyncStep1. The client's own edits leave on a completely **different, uncorrelated**
 * message: its SyncStep2 reply to the *server's* SyncStep1. Nothing in the protocol ties the
 * two together, and there is no acknowledgement of any kind — the only server-to-client frames
 * are sync-protocol and awareness, and nothing is sent after the write lands. So "this room
 * completed a sync" is evidence about the WRONG DIRECTION of transfer. The socket can die
 * between those two messages, losing the outbound frame with no retry: `resyncInterval`
 * re-sends SyncStep1 **only**, which asks the server for its state and never re-offers ours.
 *
 * ## The shape, and why it is opt-in
 *
 * Request/response over the socket the room already has, sent **only** when we are holding a
 * marker for that room — i.e. exactly where the marker used to be cleared blindly. Zero extra
 * frames in the common case. Deliberately NOT per update: that would be ~100 acks for a typed
 * paragraph, for a signal only needed when something is owed.
 *
 * A new message type is safe in both directions because of two properties that were checked
 * rather than assumed: `y-websocket` copies its handler table **per provider instance**
 * (`this.messageHandlers = messageHandlers.slice()`), so registering a type needs no library
 * patch and cannot disturb the existing ones; and an unknown type does not throw on either
 * side — the client logs `Unable to compute message` and the server's switch simply has no
 * case. That matters, because a PWA can serve a service-worker-cached client across a deploy.
 * Old client, new server: nothing is ever sent unprompted. New client, old server: the request
 * is ignored, no reply arrives, the marker stays set. Degrading to the conservative answer is
 * the whole point.
 *
 * ## What counts as proof
 *
 * Every clientID in our state vector must be covered by the server's — **not just our own.**
 * A `Y.Doc` gets a fresh clientID every session, so edits made before a restart carry a
 * DIFFERENT id, and those are precisely the offline edits this exists for. Checking only the
 * current clientID would miss them entirely.
 *
 * This can occasionally be conservative: a BroadcastChannel peer in another tab can hand us an
 * update the server has not seen, and we will then refuse to clear our marker over work that
 * was never ours. Conservative means the marker stays set and the room keeps its socket, which
 * is the safe direction to be wrong in.
 *
 * ## Deliberate narrowing
 *
 * The server answers from its LIVE doc, not from Postgres, so this proves "received", not
 * "persisted" — the persisted `Document.stateVector` lags by up to the 5s trailing debounce,
 * and asking about persistence would mean either waiting on that debounce or forcing a
 * database write on every confirmation. A server crash inside that window still loses the
 * update with the marker cleared. That window is seconds wide; the thing being replaced was
 * unbounded.
 *
 * ## No timers
 *
 * There is nothing here to tune. If the server is not caught up we send it exactly the diff it
 * is missing (computable from the vector it just handed us) and ask again on the same
 * connection; if that fails too the marker stays set, the room keeps its socket, and the next
 * reconnect's sync tries again. The cadence is the connection lifecycle, not a window.
 */

import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';

/**
 * Message types for the confirmation exchange.
 *
 * `y-websocket` and `y-protocols` occupy 0-3 (sync, awareness, auth, queryAwareness). These sit
 * well clear of that so the library can grow without colliding, and both stay under 128 so
 * each is a single varint byte.
 *
 * ## THESE INTEGERS ARE DUPLICATED IN `server.js` AND MUST AGREE.
 *
 * There is no shared-module precedent across the `src/` (TS/ESM) and `server/` (CJS) boundary
 * in this codebase, so the constants are declared twice on purpose rather than inventing one.
 * `tests/sync-confirm-protocol-parity.test.js` reads both files and asserts they match — the
 * same trick `locale-parity.test.js` uses. Do not change a value here without changing it
 * there; a mismatch would be silent, because the other side simply ignores a frame it does not
 * recognise.
 */
export const SYNC_CONFIRM_REQUEST_MESSAGE_TYPE = 120;
export const SYNC_CONFIRM_STATE_MESSAGE_TYPE = 121;

/**
 * Bit 0 of the reply's flags: this connection is read-only (a workspace VIEWER).
 *
 * It has to be on the wire, because the client cannot work it out and gets punished for
 * guessing. `server.js` closes a read-only connection with 1008 the moment it sends a sync
 * UPDATE — so a viewer trying to push the diff it is owed would be kicked out of the room for
 * it, and a 1008 tears the room down. With the flag, the client knows not to try.
 */
export const SYNC_CONFIRM_FLAG_READ_ONLY = 1;

/** Client to server. No payload: the socket already identifies the room. */
export function encodeSyncConfirmRequest(): Uint8Array {
	const encoder = encoding.createEncoder();
	encoding.writeVarUint(encoder, SYNC_CONFIRM_REQUEST_MESSAGE_TYPE);
	return encoding.toUint8Array(encoder);
}

/**
 * Server to client. Mirrors what `server.js` writes; it lives here so the format is covered by
 * a test rather than by two hand-written halves agreeing on luck.
 */
export function encodeSyncConfirmState(flags: number, stateVector: Uint8Array): Uint8Array {
	const encoder = encoding.createEncoder();
	encoding.writeVarUint(encoder, SYNC_CONFIRM_STATE_MESSAGE_TYPE);
	encoding.writeVarUint(encoder, flags);
	encoding.writeVarUint8Array(encoder, stateVector);
	return encoding.toUint8Array(encoder);
}

export type SyncConfirmState = {
	/** Raw `Y.encodeStateVector` bytes from the server's live doc. */
	stateVector: Uint8Array;
	readOnly: boolean;
};

/**
 * Re-exported so a caller registering a `y-websocket` message handler can type its decoder
 * parameter without importing lib0 itself. The handler table hands the decoder over positioned
 * just past the message type, which is what `readSyncConfirmState` expects.
 */
export type SyncConfirmDecoder = decoding.Decoder;

/**
 * Read a reply whose message type has already been consumed — which is the position
 * `y-websocket` hands a registered handler its decoder in.
 */
export function readSyncConfirmState(decoder: decoding.Decoder): SyncConfirmState {
	const flags = decoding.readVarUint(decoder);
	return {
		readOnly: (flags & SYNC_CONFIRM_FLAG_READ_ONLY) !== 0,
		stateVector: decoding.readVarUint8Array(decoder),
	};
}

/** Parse a whole reply frame, message type included. For tests, and for symmetry. */
export function decodeSyncConfirmState(frame: Uint8Array): SyncConfirmState {
	const decoder = decoding.createDecoder(frame);
	const messageType = decoding.readVarUint(decoder);
	if (messageType !== SYNC_CONFIRM_STATE_MESSAGE_TYPE) {
		throw new Error(`not a sync-confirm state frame: message type ${messageType}`);
	}
	return readSyncConfirmState(decoder);
}

/**
 * `y-websocket`'s own `messageSync`, redeclared rather than imported so this module stays out of
 * the provider's import graph (it is required directly by a Node test). Pinned by
 * `tests/sync-confirm-protocol-parity.test.js`, which asserts it equals the library's exported
 * value — a comment would rot, an assertion cannot.
 */
const YJS_MESSAGE_SYNC = 0;

/**
 * The repair frame: exactly the updates the server told us it was missing, as an ordinary Yjs
 * sync update.
 *
 * This is what makes the confirmation worth asking for rather than merely honest. The server's
 * state vector is precisely the argument `Y.encodeStateAsUpdate` wants, so the reply that tells
 * us we have a problem also tells us the minimum needed to fix it — no full-document resend, no
 * guessing.
 *
 * It must NOT be sent on a read-only connection; see `SYNC_CONFIRM_FLAG_READ_ONLY`.
 */
export function encodeSyncRepairUpdate(update: Uint8Array): Uint8Array {
	const encoder = encoding.createEncoder();
	encoding.writeVarUint(encoder, YJS_MESSAGE_SYNC);
	syncProtocol.writeUpdate(encoder, update);
	return encoding.toUint8Array(encoder);
}

/**
 * Does the server hold everything we hold?
 *
 * EVERY clientID in `local` must be matched or beaten in `server`. A clientID absent from the
 * server's vector reads as clock 0, which is correct: it means the server has seen nothing from
 * that client. It is also why a local clock of 0 is trivially covered.
 */
export function stateVectorCovers(server: Map<number, number>, local: Map<number, number>): boolean {
	for (const [clientId, localClock] of local) {
		if ((server.get(clientId) ?? 0) < localClock) return false;
	}
	return true;
}

/**
 * Which clients the server is behind on, and by how much. Purely for the breadcrumb trail —
 * when this fires in the field the next question is always "behind on whose edits, ours or a
 * previous session's", and a clientID is the only thing that can answer it.
 *
 * Bounded, because a long-lived doc accumulates a clientID per session and this ends up in
 * localStorage.
 */
export function describeUncoveredClients(
	server: Map<number, number>,
	local: Map<number, number>,
	limit = 4
): Array<{ client: number; local: number; server: number }> {
	const behind: Array<{ client: number; local: number; server: number }> = [];
	for (const [clientId, localClock] of local) {
		const serverClock = server.get(clientId) ?? 0;
		if (serverClock < localClock) behind.push({ client: clientId, local: localClock, server: serverClock });
	}
	// Worst offender first, so a truncated list is still the useful part of the story.
	behind.sort((a, b) => b.local - b.server - (a.local - a.server));
	return behind.slice(0, limit);
}
