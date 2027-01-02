// One check between two of your devices, from start to keys, with no screen attached
// (encrypted-workspaces-plan.md decisions 46-50). The screens subscribe to a flow and call its
// methods; the flow drives the ceremony (src/core/crypto/ceremony.ts) over the broker
// (pairingApi.ts) and ends in becomeDevice.ts.
//
//   joiner (the device asking, say the laptop)     holder (the device with the keys, say the phone)
//   start(): commitment, request                    start(request): answer, its key
//   reveal its keys                                 encapsulate; seven forced-choice rounds
//   show all seven pictures, numbered               answer(choice) per round: a wrong one or
//   confirm() once its person saw them                "none of these" ends the check
//   open the hand-over, become a device, done       confirm, then seal the hand-over once the
//                                                     joiner's confirmation checks out
//
// The laptop never needs to hear from the phone between the pictures and its confirm, so a slow
// link can't hold the comparison up (decision 50). Nothing secret moves until both people have
// confirmed and each device has checked the other's confirmation: the ceremony refuses to seal
// before then, and the broker refuses a hand-over before both confirms are in.
//
// How it moves: a device reads the other side's messages when it's woken (the server's metadata
// push, reason "e2ee-pairing", calls wake()) and on a fallback poll every POLL_MS while the check
// is open. Neither is a time window deciding anything: a message is acted on whenever it arrives,
// so a slow link only makes each step slower. A server that can't be reached doesn't end the
// check: what this device has to send is kept and sent on the next wake, unchanged (the ceremony
// can't make any of it twice), and the snapshot says unreachable for the screen.

import { JoinerCeremony, KeyHolderCeremony, type CeremonySession } from '../crypto/ceremony';
import { concatBytes } from '../crypto/bytes';
import { CeremonyError } from '../crypto/errors';
import { buildForcedChoiceRounds, isCorrectAnswer, type ForcedChoiceAnswer, type ForcedChoiceRound } from '../crypto/sas';
import { fromBase64Url, toBase64Url } from './base64url';
import { becomeDevice, type BecomeDeviceApi } from './becomeDevice';
import type { KeyStore } from './keyStore';
import * as defaultTransport from './pairingApi';
import { PairingRequestError, PairingUnreachableError, type PairingMessage, type PairingMessageType, type PairingRead, type PairingSession } from './pairingApi';

// Only how soon a missed wake is made up for: every step waits on a person, so a second or two is
// unnoticeable, and it's a handful of tiny requests for the few minutes a check lasts.
export const POLL_MS = 2000;

const X25519_LENGTH = 32;
const RECOVERY_MASTER_KEY_LENGTH = 32;
const IDENTITY_PUBLIC_KEY_LENGTH = 32;

/** Why a check ended without keys. Each gets its own words on screen. */
export type PairingEndReason =
	/** A picture didn't match, "none of these", or the two devices saw different exchanges: someone may be in between. */
	| 'mismatch'
	/** This device's person stopped it. */
	| 'cancelled'
	/** The other device stopped it (cancelled, or its person said it wasn't theirs). */
	| 'ended-elsewhere'
	/** Another of your devices answered first: this one has nothing to do. */
	| 'taken'
	/** The device asked said the request isn't yours (the asking side hears this one). */
	| 'not-me'
	/** It ran out of time, or the server no longer has it. */
	| 'gone'
	/** Checking a person in: one of the two can't take part any more (taken out, no longer allowed, turned off). */
	| 'access-changed'
	/** Anything else: the server refused something it shouldn't have, or becoming a device failed. */
	| 'failed';

/** The flow's own reasons to stop, beside the ceremony's and the server's. */
export class PairingFlowError extends Error {
	constructor(readonly reason: PairingEndReason, message: string) {
		super(message);
		this.name = 'PairingFlowError';
	}
}

export type JoinerState =
	| { stage: 'asking' }
	| { stage: 'waiting'; expiresAt: string }
	| { stage: 'pictures'; pictures: number[]; confirmed: boolean }
	| { stage: 'receiving'; pictures: number[] }
	| { stage: 'done'; deviceKeyId: string; opened: string[]; failed: string[]; carriedOver: string[] }
	| { stage: 'ended'; reason: PairingEndReason };

export type HolderState =
	| { stage: 'answering' }
	| { stage: 'waiting' }
	| { stage: 'choosing'; round: number; total: number; options: number[] }
	| { stage: 'sending' }
	| { stage: 'done' }
	| { stage: 'ended'; reason: PairingEndReason };

export type FlowSnapshot<State> = { state: State; unreachable: boolean };

type Transport = Pick<typeof defaultTransport, 'createPairing' | 'acceptPairing' | 'readPairingMessages' | 'postPairingMessage' | 'abortPairing'>;
/** What the shared part of a flow uses: reading, sending and ending. A person's check has its own routes for these (personCheckApi.ts). */
export type MessageTransport = Pick<typeof defaultTransport, 'readPairingMessages' | 'postPairingMessage' | 'abortPairing'>;

export type Timers = { setInterval: (fn: () => void, ms: number) => unknown; clearInterval: (handle: unknown) => void };
export const browserTimers: Timers = {
	setInterval: (fn, ms) => setInterval(fn, ms),
	clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

/** The other device stopped the check: why, as this device's ending. */
function endingFromAbort(reason: string | undefined): PairingEndReason {
	if (reason === 'mismatch') return 'mismatch';
	if (reason === 'not-me') return 'not-me';
	if (reason === 'access-changed') return 'access-changed';
	return 'ended-elsewhere';
}

export function endReasonFor(error: unknown): PairingEndReason {
	if (error instanceof PairingFlowError) return error.reason;
	if (error instanceof CeremonyError) return error.code === 'confirmation-mismatch' || error.code === 'commitment-mismatch' ? 'mismatch' : 'failed';
	if (error instanceof PairingRequestError) {
		if (error.code === 'E2EE_PAIRING_TAKEN') return 'taken';
		if (error.code === 'E2EE_CHECK_ACCESS_CHANGED') return 'access-changed';
		if (error.code === 'E2EE_PAIRING_GONE' || error.status === 404 || error.status === 410) return 'gone';
	}
	return 'failed';
}

/**
 * What every flow shares: state, listeners, polling, an outbox, and reading messages in order. Checking
 * a person in (personCheckFlow.ts) builds on it too, over its own routes.
 */
export abstract class Flow<State extends { stage: string }, T extends MessageTransport = Transport> {
	protected sessionId = '';
	protected token = '';
	protected lastSeq = 0;
	private snapshot: FlowSnapshot<State>;
	private listeners = new Set<() => void>();
	private pollHandle: unknown = null;
	private running: Promise<void> | null = null;
	private runAgain = false;
	// This side's messages not yet with the server, oldest first: sent exactly as made, never remade.
	private outbox: Array<{ type: PairingMessageType; body: string }> = [];

	protected constructor(
		initial: State,
		protected readonly transport: T,
		private readonly timers: Timers,
		private readonly pollMs: number,
	) {
		this.snapshot = { state: initial, unreachable: false };
	}

	getSnapshot(): FlowSnapshot<State> {
		return this.snapshot;
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	get isOpen(): boolean {
		return this.snapshot.state.stage !== 'done' && this.snapshot.state.stage !== 'ended';
	}

	/** Send what's waiting, then read whatever the other device sent. Safe to call any time, as often as you like. */
	wake(): Promise<void> {
		if (!this.token || (!this.isOpen && this.outbox.length === 0)) return Promise.resolve();
		if (this.running) {
			this.runAgain = true;
			return this.running;
		}
		this.running = (async () => {
			try {
				do {
					this.runAgain = false;
					if (!(await this.flush())) break;
					if (this.isOpen) await this.readOnce();
				} while (this.runAgain && (this.isOpen || this.outbox.length > 0));
			} catch (error) {
				await this.fail(error);
			} finally {
				this.running = null;
				if (!this.isOpen && this.outbox.length === 0) this.stopPolling();
			}
		})();
		return this.running;
	}

	/** Stop the check from this device. */
	async cancel(): Promise<void> {
		if (!this.isOpen) return;
		this.abortCeremony();
		this.outbox = [];
		this.end('cancelled');
		if (this.sessionId) await this.transport.abortPairing(this.sessionId, this.token || undefined).catch(() => undefined);
	}

	protected setState(state: State): void {
		this.snapshot = { state, unreachable: this.snapshot.unreachable };
		for (const listener of this.listeners) listener();
	}

	private setUnreachable(unreachable: boolean): void {
		if (this.snapshot.unreachable === unreachable) return;
		this.snapshot = { ...this.snapshot, unreachable };
		for (const listener of this.listeners) listener();
	}

	protected end(reason: PairingEndReason): void {
		this.stopPolling();
		this.setState({ stage: 'ended', reason } as unknown as State);
	}

	/** Ends the check for good, telling the server, after something went wrong here. */
	protected async fail(error: unknown): Promise<void> {
		if (!this.isOpen) return;
		this.abortCeremony();
		this.outbox = [];
		let reason = endReasonFor(error);
		// The expected endings (a mismatch, a cancel, a timeout) say so on screen; anything else is a bug
		// somewhere, and the person only sees "something went wrong", so leave the why where it can be found.
		if (reason === 'failed') console.warn('[e2ee] the check between your devices stopped:', error);
		// "Gone" covers both "ran out of time" and "the other device stopped it", and the person should
		// hear which. An ended check still reads, with its status, so ask.
		if (reason === 'gone' && this.sessionId && this.token) {
			const read = await this.transport.readPairingMessages(this.sessionId, this.token, this.lastSeq).catch(() => null);
			if (read?.status === 'aborted') reason = endingFromAbort(read.abortReason);
		}
		this.end(reason);
		const endedHere = reason !== 'ended-elsewhere' && reason !== 'taken' && reason !== 'not-me';
		// A picture that didn't match is said so, so the other device can tell its person which.
		if (endedHere && this.sessionId && this.token) await this.transport.abortPairing(this.sessionId, this.token, reason === 'mismatch' ? 'mismatch' : 'cancelled').catch(() => undefined);
	}

	protected startPolling(): void {
		if (this.pollHandle !== null || this.pollMs <= 0) return;
		this.pollHandle = this.timers.setInterval(() => void this.wake(), this.pollMs);
	}

	private stopPolling(): void {
		if (this.pollHandle === null) return;
		this.timers.clearInterval(this.pollHandle);
		this.pollHandle = null;
	}

	/** Runs a server call; a server that can't be reached is reported, not fatal. */
	protected async reach<T>(work: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
		try {
			const value = await work();
			this.setUnreachable(false);
			return { ok: true, value };
		} catch (error) {
			if (error instanceof PairingUnreachableError) {
				this.setUnreachable(true);
				return { ok: false };
			}
			throw error;
		}
	}

	/** Queue this side's next message and try to send everything queued. */
	protected async send(type: PairingMessageType, body: string): Promise<void> {
		this.outbox.push({ type, body });
		// A flush already running sends it next, in order. It may be this very flush, sending from
		// afterSent (the hand-over follows the confirm), so waiting for it here would wait for itself.
		if (this.isFlushing) return;
		await this.flush();
	}

	protected get hasUnsent(): boolean {
		return this.outbox.length > 0;
	}

	// One flush at a time. Two at once (a send, and a wake from the server's nudge or the poll, both
	// finding the same message first in the outbox) would post it twice, and the server refuses the
	// second as out of order, ending the check. Seen in a real browser; the tests never overlapped them.
	private isFlushing = false;
	private flushing: Promise<boolean> = Promise.resolve(true);

	/** Sends queued messages in order. False when the server couldn't be reached (they stay queued). */
	private flush(): Promise<boolean> {
		if (this.isFlushing) return this.flushing;
		this.isFlushing = true;
		this.flushing = this.flushQueued();
		return this.flushing;
	}

	private async flushQueued(): Promise<boolean> {
		try {
			while (this.outbox.length > 0) {
				const next = this.outbox[0];
				const sent = await this.reach(() => this.transport.postPairingMessage(this.sessionId, this.token, next.type, next.body));
				if (!sent.ok) return false;
				this.outbox.shift();
				await this.afterSent(next.type);
			}
			return true;
		} finally {
			// Cleared in the same turn the loop ends, so a send right after starts a new flush.
			this.isFlushing = false;
		}
	}

	private async readOnce(): Promise<void> {
		const read = await this.reach(() => this.transport.readPairingMessages(this.sessionId, this.token, this.lastSeq));
		if (!read.ok) return;
		await this.beforeMessages(read.value);
		if (!this.isOpen) return;
		for (const message of read.value.messages) {
			if (!this.isOpen) return;
			this.lastSeq = Math.max(this.lastSeq, message.seq);
			if (message.side !== this.otherSide) continue;
			await this.handle(message);
		}
		if (!this.isOpen) return;
		if (read.value.status === 'aborted') {
			this.abortCeremony();
			this.outbox = [];
			this.end(endingFromAbort(read.value.abortReason));
		} else if (read.value.status === 'done') {
			this.onServerDone();
		}
	}

	protected abstract readonly otherSide: 'joiner' | 'holder';
	protected abstract handle(message: PairingMessage): Promise<void>;
	protected abstract abortCeremony(): void;
	protected async afterSent(_type: PairingMessageType): Promise<void> {}
	/** Sees each read before its messages are handled (a person's check learns there who answered). */
	protected async beforeMessages(_read: PairingRead): Promise<void> {}
	protected onServerDone(): void {}
}

export type JoinerDeps = {
	userId: string;
	appDeviceId: string;
	/** What the other devices are shown: "Chrome on Windows". */
	label: string;
	store: KeyStore;
	becomeApi: BecomeDeviceApi;
	/** The person's encrypted workspaces, from the workspace list, asked for when the keys arrive. */
	workspaceIds: () => readonly string[];
	transport?: Transport;
	timers?: Timers;
	pollMs?: number;
	newSessionId?: () => string;
};

/** The device asking for the keys. */
export class JoinerFlow extends Flow<JoinerState> {
	protected readonly otherSide = 'holder' as const;
	private ceremony: JoinerCeremony | null = null;
	private pictures: number[] = [];
	private confirmQueued = false;
	private ownConfirmSent = false;
	private theirConfirmSeen = false;

	constructor(private readonly deps: JoinerDeps) {
		super({ stage: 'asking' }, deps.transport ?? defaultTransport, deps.timers ?? browserTimers, deps.pollMs ?? POLL_MS);
	}

	/**
	 * Ask. Resolves once the request is with the server, or couldn't be sent (call again), or the check
	 * ended. A call while a request is already on its way joins it: the server's nudge about this very
	 * request reaches this device too, often before the server's answer does, and a second request then
	 * would leave two sessions with their keys and tokens crossed.
	 */
	start(): Promise<void> {
		if (!this.starting) this.starting = this.ask().finally(() => { this.starting = null; });
		return this.starting;
	}

	private starting: Promise<void> | null = null;

	private async ask(): Promise<void> {
		if (this.token || !this.isOpen) return;
		try {
			// A new session and new keys each time: a request that never reached the server is simply forgotten.
			this.ceremony?.abort();
			const sessionId = (this.deps.newSessionId ?? (() => crypto.randomUUID()))();
			const session: CeremonySession = { sessionId, purpose: 'own-device', keyHolderUserId: this.deps.userId, joinerUserId: this.deps.userId };
			const { ceremony, message } = await JoinerCeremony.start(session);
			this.ceremony = ceremony;
			this.sessionId = sessionId;
			const asked = await this.reach(() => this.transport.createPairing({ sessionId, appDeviceId: this.deps.appDeviceId, label: this.deps.label, commitment: toBase64Url(message.commitment) }));
			if (!asked.ok) return;
			// Cancelled while the request was on its way: end it on the server too, or it would sit in the
			// other devices' bells for ten minutes asking to be answered.
			if (!this.isOpen) {
				await this.transport.abortPairing(sessionId, asked.value.token).catch(() => undefined);
				return;
			}
			if (!sameSession(asked.value.session, session)) throw new PairingFlowError('failed', 'the server described a different check');
			this.token = asked.value.token;
			this.setState({ stage: 'waiting', expiresAt: asked.value.expiresAt });
			this.startPolling();
		} catch (error) {
			await this.fail(error);
		}
	}

	/** This device's person saw the seven pictures, and the other device asked about them. */
	async confirm(): Promise<void> {
		const state = this.getSnapshot().state;
		if (state.stage !== 'pictures' || state.confirmed || this.confirmQueued || !this.ceremony) return;
		try {
			this.confirmQueued = true;
			const message = await this.ceremony.confirm();
			this.setState({ stage: 'pictures', pictures: this.pictures, confirmed: true });
			await this.send('confirm', toBase64Url(message.mac));
		} catch (error) {
			await this.fail(error);
		}
	}

	protected abortCeremony(): void {
		this.ceremony?.abort();
	}

	protected async afterSent(type: PairingMessageType): Promise<void> {
		if (type === 'confirm') {
			this.ownConfirmSent = true;
			if (this.theirConfirmSeen && this.isOpen) this.setState({ stage: 'receiving', pictures: this.pictures });
		}
	}

	protected async handle(message: PairingMessage): Promise<void> {
		const ceremony = this.ceremony;
		if (!ceremony) throw new PairingFlowError('failed', 'no check running here');
		const body = fromBase64Url(message.body);
		if (message.type === 'key') {
			const reveal = await ceremony.receiveKey({ x25519: body });
			await this.send('reveal', toBase64Url(concatBytes(reveal.x25519, reveal.mlkem)));
			return;
		}
		if (message.type === 'encapsulation') {
			const { pictures } = await ceremony.receiveEncapsulation({ mlkemCiphertext: body });
			this.pictures = pictures;
			this.setState({ stage: 'pictures', pictures, confirmed: false });
			return;
		}
		if (message.type === 'confirm') {
			await ceremony.receiveConfirmation({ mac: body });
			this.theirConfirmSeen = true;
			if (this.ownConfirmSent) this.setState({ stage: 'receiving', pictures: this.pictures });
			return;
		}
		if (message.type === 'handover') {
			const payload = await ceremony.open('handover', body);
			if (payload.length !== RECOVERY_MASTER_KEY_LENGTH + IDENTITY_PUBLIC_KEY_LENGTH) throw new PairingFlowError('failed', 'the hand-over is the wrong size');
			try {
				const result = await becomeDevice({
					store: this.deps.store,
					api: this.deps.becomeApi,
					userId: this.deps.userId,
					appDeviceId: this.deps.appDeviceId,
					recoveryMasterKey: payload.slice(0, RECOVERY_MASTER_KEY_LENGTH),
					expectedIdentityPublicKey: payload.slice(RECOVERY_MASTER_KEY_LENGTH),
					workspaceIds: this.deps.workspaceIds(),
				});
				// The keys are here and stored: done, whatever happens to the courtesy below. "done" stays
				// queued until it's sent, so the other device hears of it even after a dropped connection.
				this.setState({ stage: 'done', deviceKeyId: result.deviceKeyId, opened: [...result.opened], failed: [...result.failed], carriedOver: [...result.carriedOver] });
				await this.send('done', '');
			} finally {
				payload.fill(0);
			}
		}
	}
}

export type HolderDeps = {
	userId: string;
	/** This device's key id, from the key store: the server checks it's yours and not removed. */
	deviceKeyId: string;
	store: KeyStore;
	transport?: Transport;
	timers?: Timers;
	pollMs?: number;
	/** For tests: where the right picture sits in each round. */
	randomInt?: (exclusiveMax: number) => number;
};

/** The device with the keys, answering another device's request. */
export class HolderFlow extends Flow<HolderState> {
	protected readonly otherSide = 'joiner' as const;
	private ceremony: KeyHolderCeremony | null = null;
	private rounds: ForcedChoiceRound[] = [];
	private round = 0;
	private ownConfirmSent = false;
	private theirConfirmSeen = false;
	private handoverQueued = false;
	private handedOver = false;

	constructor(private readonly deps: HolderDeps) {
		super({ stage: 'answering' }, deps.transport ?? defaultTransport, deps.timers ?? browserTimers, deps.pollMs ?? POLL_MS);
	}

	/** Answer one request (from listPairingRequests). The first device to answer gets it. Call again if it couldn't be sent. */
	/** Answer. A second call while the first is on its way joins it. */
	start(sessionId: string): Promise<void> {
		if (!this.starting) this.starting = this.answerRequest(sessionId).finally(() => { this.starting = null; });
		return this.starting;
	}

	private starting: Promise<void> | null = null;

	private async answerRequest(sessionId: string): Promise<void> {
		if (this.token || !this.isOpen) return;
		try {
			this.sessionId = sessionId;
			const answered = await this.reach(() => this.transport.acceptPairing(sessionId, this.deps.deviceKeyId));
			if (!answered.ok) return;
			// Cancelled while answering: let the asking device hear it's over.
			if (!this.isOpen) {
				await this.transport.abortPairing(sessionId, answered.value.token).catch(() => undefined);
				return;
			}
			const { session, token, messages } = answered.value;
			if (session.sessionId !== sessionId || session.purpose !== 'own-device' || session.keyHolderUserId !== this.deps.userId || session.joinerUserId !== this.deps.userId) {
				throw new PairingFlowError('failed', 'the server described a different check');
			}
			this.token = token;
			const commit = messages.find((message) => message.side === 'joiner' && message.type === 'commit');
			if (!commit) throw new PairingFlowError('failed', 'the request carried no commitment');
			this.lastSeq = Math.max(0, ...messages.map((message) => message.seq));
			const { ceremony, message } = await KeyHolderCeremony.start(session, { commitment: fromBase64Url(commit.body) });
			this.ceremony = ceremony;
			this.setState({ stage: 'waiting' });
			this.startPolling();
			await this.send('key', toBase64Url(message.x25519));
		} catch (error) {
			await this.fail(error);
		}
	}

	/** This device's person's pick for the current round: one of its options, or 'none'. */
	async answer(choice: ForcedChoiceAnswer): Promise<void> {
		const state = this.getSnapshot().state;
		if (state.stage !== 'choosing' || !this.ceremony) return;
		try {
			const round = this.rounds[this.round];
			if (!round || !isCorrectAnswer(round, choice)) throw new PairingFlowError('mismatch', 'a picture did not match');
			this.round += 1;
			if (this.round < this.rounds.length) {
				this.setState({ stage: 'choosing', round: this.round, total: this.rounds.length, options: [...this.rounds[this.round].options] });
				return;
			}
			// All seven matched: this side confirms.
			const message = await this.ceremony.confirm();
			this.setState({ stage: 'sending' });
			await this.send('confirm', toBase64Url(message.mac));
		} catch (error) {
			await this.fail(error);
		}
	}

	protected abortCeremony(): void {
		this.ceremony?.abort();
	}

	protected async afterSent(type: PairingMessageType): Promise<void> {
		if (type === 'confirm') {
			this.ownConfirmSent = true;
			await this.handOverIfReady();
		} else if (type === 'handover') {
			this.handedOver = true;
		}
	}

	protected async handle(message: PairingMessage): Promise<void> {
		const ceremony = this.ceremony;
		if (!ceremony) throw new PairingFlowError('failed', 'no check running here');
		const body = fromBase64Url(message.body);
		if (message.type === 'reveal') {
			const { message: encapsulation, pictures } = await ceremony.receiveReveal({ x25519: body.slice(0, X25519_LENGTH), mlkem: body.slice(X25519_LENGTH) });
			this.rounds = buildForcedChoiceRounds(pictures, this.deps.randomInt);
			this.round = 0;
			this.setState({ stage: 'choosing', round: 0, total: this.rounds.length, options: [...this.rounds[0].options] });
			await this.send('encapsulation', toBase64Url(encapsulation.mlkemCiphertext));
			return;
		}
		if (message.type === 'confirm') {
			await ceremony.receiveConfirmation({ mac: body });
			this.theirConfirmSeen = true;
			await this.handOverIfReady();
		}
	}

	/** Seal the hand-over, once, when both people confirmed and the joiner's confirmation checked out. */
	private async handOverIfReady(): Promise<void> {
		if (this.handoverQueued || !this.ownConfirmSent || !this.theirConfirmSeen || !this.ceremony || !this.isOpen) return;
		const person = await this.deps.store.getPerson(this.deps.userId);
		if (!person) throw new PairingFlowError('failed', 'this device has no keys to hand over');
		const payload = concatBytes(person.recoveryMasterKey, person.identityPublicKey);
		try {
			// Sealing moves the ceremony's counter on, so it happens once; a dropped connection resends these bytes.
			const sealed = await this.ceremony.seal('handover', payload);
			this.handoverQueued = true;
			await this.send('handover', toBase64Url(sealed));
		} finally {
			payload.fill(0);
		}
	}

	protected override onServerDone(): void {
		if (this.handedOver) this.setState({ stage: 'done' });
	}
}

function sameSession(a: PairingSession, b: CeremonySession): boolean {
	return a.sessionId === b.sessionId && a.purpose === b.purpose && a.keyHolderUserId === b.keyHolderUserId && a.joinerUserId === b.joinerUserId;
}
