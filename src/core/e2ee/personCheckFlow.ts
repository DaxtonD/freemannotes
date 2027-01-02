// Checking a person in to an encrypted workspace, from start to "let in", with no screen attached
// (encrypted-workspaces-plan.md, decisions 64 and 66). The same ceremony and the same seven pictures
// as between your own devices (pairingFlow.ts, whose Flow this builds on), between two people:
//
//   joiner (Jake, waiting in Family)               holder (Dan, who can let people in)
//   start(): open a check, wait                    start(sessionId): answer it
//   read who answered; commit to that              take the commitment; its key
//   reveal; pictures, numbered                     encapsulate; seven forced-choice rounds
//   confirm() once Jake saw them                   answer(choice) per round, then confirm
//   both confirmed: hand over Jake's identity      both confirmed: hand over Dan's identity
//   Dan's hand-over: hold it against what the      Jake's hand-over: hold it against what the
//     server shows, record "I checked Dan",          server shows, record "I checked Jake"
//     then done                                    Jake's done: let him in (letPersonIn), done
//
// Why that order: the joiner's commitment binds who answered, so it can't exist before someone has.
// Jake records Dan before his done, and Dan lets him in only after it, so Jake's device already trusts
// the key when it arrives. If letting in fails, Dan's record of the check stands and letting Jake in
// later needs no pictures (letCheckedPersonIn).
//
// The hand-over is the person's identity key and user id, sealed in the channel the pictures confirmed
// (ceremony.ts seal/open). A server that showed a different key, there or later, is caught by holding
// one against the other; it ends the check as a mismatch, since something is in between.

import { JoinerCeremony, KeyHolderCeremony, type CeremonySession } from '../crypto/ceremony';
import { type Bytes, concatBytes, equalBytes, utf8 } from '../crypto/bytes';
import { buildForcedChoiceRounds, isCorrectAnswer, type ForcedChoiceAnswer, type ForcedChoiceRound } from '../crypto/sas';
import { signTrust } from '../crypto/personSignatures';
import { fromBase64Url, toBase64Url } from './base64url';
import type { KeyStore } from './keyStore';
import { letPersonIn } from './letPersonIn';
import type { PairingMessage, PairingMessageType, PairingRead } from './pairingApi';
import { browserTimers, Flow, PairingFlowError, POLL_MS, type PairingEndReason, type Timers } from './pairingFlow';
import { defaultPeopleApi, type PeopleApi } from './personCheckApi';

const X25519_LENGTH = 32;
const IDENTITY_PUBLIC_KEY_LENGTH = 32;
const HANDOVER = 'person-handover';

/** Who this device's person is, for the other side: identity key, then user id. */
function handoverPayload(identityPublicKey: Uint8Array, userId: string): Bytes {
	return concatBytes(identityPublicKey, utf8(userId));
}

/** The other side's hand-over, if it names who it should. */
function readHandover(payload: Uint8Array, expectedUserId: string): Bytes {
	if (payload.length <= IDENTITY_PUBLIC_KEY_LENGTH) throw new PairingFlowError('failed', 'the hand-over is the wrong size');
	const userId = new TextDecoder().decode(payload.subarray(IDENTITY_PUBLIC_KEY_LENGTH));
	if (userId !== expectedUserId) throw new PairingFlowError('mismatch', 'the hand-over names someone else');
	return payload.slice(0, IDENTITY_PUBLIC_KEY_LENGTH);
}

/** The server must show the same identity key the other side handed over in the checked channel. */
async function sameAsServerShows(api: Pick<PeopleApi, 'readPersonKeys'>, userId: string, workspaceId: string, handedOver: Uint8Array): Promise<void> {
	const shown = await api.readPersonKeys(userId, workspaceId);
	const key = shown.identityPublicKey ? fromBase64Url(shown.identityPublicKey) : null;
	if (!key || !equalBytes(key, handedOver)) throw new PairingFlowError('mismatch', 'the server shows a different identity than the check did');
}

async function ownIdentity(store: KeyStore, userId: string) {
	const person = await store.getPerson(userId);
	if (!person) throw new PairingFlowError('failed', 'this device has no encryption keys');
	return { person, identity: { privateKey: person.identityPrivateKey, publicKey: person.identityPublicKey } };
}

// ---- the person being checked in ----------------------------------------------------------------

export type PersonJoinerState =
	| { stage: 'opening' }
	/** Open and waiting for someone who may let them in to answer. */
	| { stage: 'waiting'; expiresAt: string }
	/** Someone answered: this is who they are checking with. */
	| { stage: 'answered'; holderUserId: string }
	| { stage: 'pictures'; holderUserId: string; pictures: number[]; confirmed: boolean }
	| { stage: 'receiving'; holderUserId: string; pictures: number[] }
	/** Checked, and the holder recorded. Being let in is the holder's move; the workspace opens when it lands. */
	| { stage: 'done'; holderUserId: string }
	| { stage: 'ended'; reason: PairingEndReason };

export type PersonJoinerDeps = {
	userId: string;
	workspaceId: string;
	appDeviceId: string;
	label: string;
	store: KeyStore;
	api?: PeopleApi;
	timers?: Timers;
	pollMs?: number;
};

export class PersonJoinerFlow extends Flow<PersonJoinerState, PeopleApi> {
	protected readonly otherSide = 'holder' as const;
	private readonly api: PeopleApi;
	private session: CeremonySession | null = null;
	private ceremony: JoinerCeremony | null = null;
	private pictures: number[] = [];
	private confirmQueued = false;
	private ownConfirmSent = false;
	private theirConfirmSeen = false;
	private handoverQueued = false;
	private starting: Promise<void> | null = null;

	constructor(private readonly deps: PersonJoinerDeps) {
		const api = deps.api ?? defaultPeopleApi;
		super({ stage: 'opening' }, api, deps.timers ?? browserTimers, deps.pollMs ?? POLL_MS);
		this.api = api;
	}

	private get holderUserId(): string {
		return this.session?.keyHolderUserId ?? '';
	}

	/** Open the check. A second call while the first is on its way joins it. */
	start(): Promise<void> {
		if (!this.starting) this.starting = this.open().finally(() => { this.starting = null; });
		return this.starting;
	}

	private async open(): Promise<void> {
		if (this.token || !this.isOpen) return;
		try {
			const opened = await this.reach(() => this.api.openCheck({ workspaceId: this.deps.workspaceId, appDeviceId: this.deps.appDeviceId, label: this.deps.label }));
			if (!opened.ok) return;
			if (!this.isOpen) {
				await this.api.abortPairing(opened.value.sessionId, opened.value.token).catch(() => undefined);
				return;
			}
			this.sessionId = opened.value.sessionId;
			this.token = opened.value.token;
			this.setState({ stage: 'waiting', expiresAt: opened.value.expiresAt });
			this.startPolling();
		} catch (error) {
			await this.fail(error);
		}
	}

	/** This device's person saw the seven pictures, and the other person asked about them. */
	async confirm(): Promise<void> {
		const state = this.getSnapshot().state;
		if (state.stage !== 'pictures' || state.confirmed || this.confirmQueued || !this.ceremony) return;
		try {
			this.confirmQueued = true;
			const message = await this.ceremony.confirm();
			this.setState({ stage: 'pictures', holderUserId: this.holderUserId, pictures: this.pictures, confirmed: true });
			await this.send('confirm', toBase64Url(message.mac));
		} catch (error) {
			await this.fail(error);
		}
	}

	/** Someone answered: bind who, and commit. */
	protected override async beforeMessages(read: PairingRead): Promise<void> {
		if (this.ceremony || read.status !== 'answering' || !read.session) return;
		const session = read.session;
		if (session.sessionId !== this.sessionId || session.purpose !== 'person' || session.joinerUserId !== this.deps.userId || !session.keyHolderUserId || session.keyHolderUserId === this.deps.userId) {
			throw new PairingFlowError('failed', 'the server described a different check');
		}
		this.session = { sessionId: session.sessionId, purpose: 'person', keyHolderUserId: session.keyHolderUserId, joinerUserId: session.joinerUserId };
		const { ceremony, message } = await JoinerCeremony.start(this.session);
		this.ceremony = ceremony;
		this.setState({ stage: 'answered', holderUserId: this.holderUserId });
		await this.send('commit', toBase64Url(message.commitment));
	}

	protected abortCeremony(): void {
		this.ceremony?.abort();
	}

	protected override async afterSent(type: PairingMessageType): Promise<void> {
		if (type === 'confirm') {
			this.ownConfirmSent = true;
			await this.handOverIfReady();
		} else if (type === 'done') {
			this.setState({ stage: 'done', holderUserId: this.holderUserId });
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
			this.setState({ stage: 'pictures', holderUserId: this.holderUserId, pictures, confirmed: false });
			return;
		}
		if (message.type === 'confirm') {
			await ceremony.receiveConfirmation({ mac: body });
			this.theirConfirmSeen = true;
			await this.handOverIfReady();
			return;
		}
		if (message.type === 'handover') {
			const holderKey = readHandover(await ceremony.open(HANDOVER, body), this.holderUserId);
			await sameAsServerShows(this.api, this.holderUserId, this.deps.workspaceId, holderKey);
			const { identity } = await ownIdentity(this.deps.store, this.deps.userId);
			const signature = await signTrust(identity, this.deps.userId, this.holderUserId, holderKey);
			await this.api.recordTrust({ subjectUserId: this.holderUserId, workspaceId: this.deps.workspaceId, subjectIdentityKey: toBase64Url(holderKey), signature: toBase64Url(signature) });
			// Recorded: now the holder may let this person in, and the key it sends will open here.
			await this.send('done', '');
		}
	}

	private async handOverIfReady(): Promise<void> {
		if (this.handoverQueued || !this.ownConfirmSent || !this.theirConfirmSeen || !this.ceremony || !this.isOpen) return;
		this.setState({ stage: 'receiving', holderUserId: this.holderUserId, pictures: this.pictures });
		const { person } = await ownIdentity(this.deps.store, this.deps.userId);
		// Sealing moves the ceremony's counter on, so it happens once; a dropped connection resends these bytes.
		const sealed = await this.ceremony.seal(HANDOVER, handoverPayload(person.identityPublicKey, this.deps.userId));
		this.handoverQueued = true;
		await this.send('handover', toBase64Url(sealed));
	}
}

// ---- whoever lets them in -----------------------------------------------------------------------

export type PersonHolderState =
	| { stage: 'answering' }
	/** Answered: waiting for their commitment. */
	| { stage: 'waiting' }
	| { stage: 'choosing'; round: number; total: number; options: number[] }
	| { stage: 'sending' }
	/** Checked: sealing the key to their devices and letting them in. */
	| { stage: 'letting-in' }
	| { stage: 'done' }
	| { stage: 'ended'; reason: PairingEndReason };

export type PersonHolderDeps = {
	userId: string;
	/** This device's key id: the server checks it's yours and not removed. */
	deviceKeyId: string;
	workspaceId: string;
	/** Who is being checked in, from the bell item: the server must describe the check as theirs. */
	subjectUserId: string;
	store: KeyStore;
	api?: PeopleApi;
	timers?: Timers;
	pollMs?: number;
	randomInt?: (exclusiveMax: number) => number;
};

export class PersonHolderFlow extends Flow<PersonHolderState, PeopleApi> {
	protected readonly otherSide = 'joiner' as const;
	private readonly api: PeopleApi;
	private session: CeremonySession | null = null;
	private ceremony: KeyHolderCeremony | null = null;
	private rounds: ForcedChoiceRound[] = [];
	private round = 0;
	private ownConfirmSent = false;
	private theirConfirmSeen = false;
	private handoverQueued = false;
	/** Their identity key, once handed over and held against the server's. */
	private checkedKey: Bytes | null = null;
	private lettingIn = false;
	private starting: Promise<void> | null = null;

	constructor(private readonly deps: PersonHolderDeps) {
		const api = deps.api ?? defaultPeopleApi;
		super({ stage: 'answering' }, api, deps.timers ?? browserTimers, deps.pollMs ?? POLL_MS);
		this.api = api;
	}

	/** Answer their open check. A second call while the first is on its way joins it. */
	start(sessionId: string): Promise<void> {
		if (!this.starting) this.starting = this.takeCheck(sessionId).finally(() => { this.starting = null; });
		return this.starting;
	}

	private async takeCheck(sessionId: string): Promise<void> {
		if (this.token || !this.isOpen) return;
		try {
			this.sessionId = sessionId;
			const answered = await this.reach(() => this.api.answerCheck(sessionId, this.deps.deviceKeyId));
			if (!answered.ok) return;
			if (!this.isOpen) {
				await this.api.abortPairing(sessionId, answered.value.token).catch(() => undefined);
				return;
			}
			const { session, token } = answered.value;
			if (session.sessionId !== sessionId || session.purpose !== 'person' || session.keyHolderUserId !== this.deps.userId || session.joinerUserId !== this.deps.subjectUserId) {
				throw new PairingFlowError('failed', 'the server described a different check');
			}
			this.session = { sessionId, purpose: 'person', keyHolderUserId: session.keyHolderUserId, joinerUserId: session.joinerUserId };
			this.token = token;
			this.setState({ stage: 'waiting' });
			this.startPolling();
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

	protected override async afterSent(type: PairingMessageType): Promise<void> {
		if (type === 'confirm') {
			this.ownConfirmSent = true;
			await this.handOverIfReady();
		} else if (type === 'done') {
			this.setState({ stage: 'done' });
		}
	}

	protected async handle(message: PairingMessage): Promise<void> {
		const body = fromBase64Url(message.body);
		if (message.type === 'commit') {
			if (!this.session || this.ceremony) throw new PairingFlowError('failed', 'a commitment out of place');
			const { ceremony, message: key } = await KeyHolderCeremony.start(this.session, { commitment: body });
			this.ceremony = ceremony;
			await this.send('key', toBase64Url(key.x25519));
			return;
		}
		const ceremony = this.ceremony;
		if (!ceremony) throw new PairingFlowError('failed', 'no check running here');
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
			return;
		}
		if (message.type === 'handover') {
			const theirKey = readHandover(await ceremony.open(HANDOVER, body), this.deps.subjectUserId);
			await sameAsServerShows(this.api, this.deps.subjectUserId, this.deps.workspaceId, theirKey);
			this.checkedKey = theirKey;
			// Recorded straight away: if letting them in fails below, the check still counts and the
			// next try needs no pictures.
			const { identity } = await ownIdentity(this.deps.store, this.deps.userId);
			const signature = await signTrust(identity, this.deps.userId, this.deps.subjectUserId, theirKey);
			await this.api.recordTrust({ subjectUserId: this.deps.subjectUserId, workspaceId: this.deps.workspaceId, subjectIdentityKey: toBase64Url(theirKey), signature: toBase64Url(signature) });
			return;
		}
		if (message.type === 'done') {
			// They've recorded this person: the key will open on their device. Let them in, then say done.
			if (!this.checkedKey || this.lettingIn) throw new PairingFlowError('failed', 'done before a hand-over');
			this.lettingIn = true;
			this.setState({ stage: 'letting-in' });
			await letPersonIn({ store: this.deps.store, api: this.api, userId: this.deps.userId, workspaceId: this.deps.workspaceId, subjectUserId: this.deps.subjectUserId, checkedIdentityKey: this.checkedKey });
			await this.send('done', '');
		}
	}

	private async handOverIfReady(): Promise<void> {
		if (this.handoverQueued || !this.ownConfirmSent || !this.theirConfirmSeen || !this.ceremony || !this.isOpen) return;
		const { person } = await ownIdentity(this.deps.store, this.deps.userId);
		const sealed = await this.ceremony.seal(HANDOVER, handoverPayload(person.identityPublicKey, this.deps.userId));
		this.handoverQueued = true;
		await this.send('handover', toBase64Url(sealed));
	}
}
