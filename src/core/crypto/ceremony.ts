// The check between two devices before a key changes hands (plan section 6). Device A holds the
// key; device B wants in, either a new device of A's person or another person's device. The
// server relays every message and must learn nothing it could use.
//
//   B -> A  commitment: SHA-256 of B's ephemeral X25519 and ML-KEM-768 public keys
//   A -> B  A's ephemeral X25519 public key
//   B -> A  B reveals its public keys; A checks them against the commitment
//   A -> B  ML-KEM ciphertext, encapsulated to B's ML-KEM key
//           both now show 7 pictures; A's person does the forced choice, B's person confirms
//   A <-> B MACs over the whole transcript, each sent only after that side's person confirmed
//           ONLY THEN does anything secret travel, through seal()/open()
//
// Why this order, and where each piece of the secret goes, matters more than anything else here:
//
// - The pictures come from the X25519 secret and the messages up to B's reveal, and NOT from the
//   ML-KEM part. Whoever sends the ML-KEM ciphertext chooses it last, after everything else is
//   fixed, so if the pictures depended on it a man in the middle could try trillions of
//   ciphertexts offline until the two sides' pictures matched (2^42 tries, within reach of a big
//   enough GPU farm inside the session's few minutes). X25519 has no such free move: the
//   commitment fixes B's key before B sees A's, and A sends its key before B reveals. (The plan's
//   September flow derived pictures from the combined secret; corrected 2026-12-25.)
// - The MACs and the channel keys come from BOTH secrets and the whole transcript, ciphertext
//   included. So once the pictures prove there's no man in the middle, a changed ciphertext still
//   makes both MACs fail, and a recording of the ceremony stays safe even after someone breaks
//   X25519, because the ML-KEM secret is in every key. Signal's PQXDH splits the jobs the same way:
//   classical keys authenticate, the hybrid secret keeps recordings safe.
// - Both people confirm, and seal() refuses until this device's person confirmed AND the other
//   device's MAC checked out. A one-sided check lets a substituting server through.
//
// A session is single-use: a retry starts over with new keys. The server enforces expiry.

import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { label } from './algorithms';
import { type Bytes, concatBytes, encodeFields, equalBytes, u32be, utf8, wipe } from './bytes';
import { MLKEM768_PUBLIC_LENGTH } from './deviceKeys';
import { CeremonyError, CryptoFormatError } from './errors';
import { MLKEM768_CIPHERTEXT_LENGTH } from './hybridKem';
import {
	GCM_IV_LENGTH,
	X25519_PUBLIC_LENGTH,
	aesGcmDecrypt,
	aesGcmEncrypt,
	exportX25519Public,
	generateX25519,
	hkdf,
	hmacSha256,
	hmacSha256Verify,
	importAesGcmKey,
	importX25519Public,
	sha256,
	x25519,
} from './primitives';
import { SAS_BYTES, sasPicturesFromBytes } from './sas';

/** What both devices were told about the session. If the server tells them different things, the pictures differ. */
export interface CeremonySession {
	sessionId: string;
	purpose: 'own-device' | 'person';
	keyHolderUserId: string;
	joinerUserId: string;
}

export interface CommitMessage {
	commitment: Bytes;
}
export interface KeyMessage {
	x25519: Bytes;
}
export interface RevealMessage {
	x25519: Bytes;
	mlkem: Bytes;
}
export interface EncapsulationMessage {
	mlkemCiphertext: Bytes;
}
export interface ConfirmMessage {
	mac: Bytes;
}

type Role = 'key-holder' | 'joiner';

function encodeSession(session: CeremonySession): Bytes {
	if (!session.sessionId || !session.keyHolderUserId || !session.joinerUserId) {
		throw new CryptoFormatError('ceremony: incomplete session');
	}
	return encodeFields([
		['session', utf8(session.sessionId)],
		['purpose', utf8(session.purpose)],
		['key-holder', utf8(session.keyHolderUserId)],
		['joiner', utf8(session.joinerUserId)],
	]);
}

async function commitmentOf(session: CeremonySession, x25519Public: Uint8Array, mlkemPublic: Uint8Array): Promise<Bytes> {
	return sha256(
		encodeFields([
			['label', label('ceremony/commit')],
			['session', encodeSession(session)],
			['joiner-x25519', x25519Public],
			['joiner-mlkem', mlkemPublic],
		]),
	);
}

/** Everything both sides have once B revealed: fixed before anyone has a free move left. */
function baseTranscript(
	session: CeremonySession,
	commitment: Uint8Array,
	keyHolderX25519: Uint8Array,
	joinerX25519: Uint8Array,
	joinerMlkem: Uint8Array,
): Bytes {
	return encodeFields([
		['label', label('ceremony/transcript')],
		['session', encodeSession(session)],
		['commitment', commitment],
		['key-holder-x25519', keyHolderX25519],
		['joiner-x25519', joinerX25519],
		['joiner-mlkem', joinerMlkem],
	]);
}

async function derivePictures(x25519Secret: Uint8Array, base: Uint8Array): Promise<number[]> {
	return sasPicturesFromBytes(await hkdf(x25519Secret, await sha256(base), label('ceremony/pictures'), SAS_BYTES));
}

interface SessionKeys {
	transcriptHash: Bytes;
	keyHolderMacKey: Bytes;
	joinerMacKey: Bytes;
	keyHolderToJoiner: CryptoKey;
	joinerToKeyHolder: CryptoKey;
}

async function deriveSessionKeys(mlkemSecret: Uint8Array, x25519Secret: Uint8Array, base: Uint8Array, mlkemCiphertext: Uint8Array): Promise<SessionKeys> {
	const transcriptHash = await sha256(concatBytes(base, encodeFields([['mlkem-ciphertext', mlkemCiphertext]])));
	const okm = await hkdf(concatBytes(mlkemSecret, x25519Secret), transcriptHash, label('ceremony/keys'), 128);
	try {
		// One MAC key and one channel key per direction, so nothing one side sends can be
		// reflected back to it as if the other side had sent it.
		return {
			transcriptHash,
			keyHolderMacKey: okm.slice(0, 32),
			joinerMacKey: okm.slice(32, 64),
			keyHolderToJoiner: await importAesGcmKey(okm.subarray(64, 96)),
			joinerToKeyHolder: await importAesGcmKey(okm.subarray(96, 128)),
		};
	} finally {
		okm.fill(0);
	}
}

function confirmationData(role: Role, transcriptHash: Uint8Array): Bytes {
	return encodeFields([
		['label', label('ceremony/confirm')],
		['role', utf8(role)],
		['transcript', transcriptHash],
	]);
}

// Channel messages use a counter as the IV. Safe because each direction has its own key, used
// for this one session, and the counter never repeats; it also makes a replayed or reordered
// message fail, since the receiver only accepts the next number.
function channelIv(seq: number): Bytes {
	const iv = new Uint8Array(GCM_IV_LENGTH);
	iv.set(u32be(seq), GCM_IV_LENGTH - 4);
	return iv;
}

function channelAad(sender: Role, seq: number, purpose: string): Bytes {
	return encodeFields([
		['label', label('ceremony/message')],
		['sender', utf8(sender)],
		['seq', u32be(seq)],
		// What the message is ("workspace key", "device keys"...), so one can't be read as another.
		['purpose', utf8(purpose)],
	]);
}

function expectLength(value: Uint8Array, length: number, what: string): void {
	if (!(value instanceof Uint8Array) || value.length !== length) throw new CryptoFormatError(`ceremony: ${what} has the wrong length`);
}

abstract class Ceremony {
	protected readonly session: CeremonySession;
	protected readonly role: Role;
	protected keys: SessionKeys | null = null;
	private confirmedHere = false;
	private confirmedThere = false;
	private ended = false;
	private sendSeq = 0;
	private receiveSeq = 0;

	protected constructor(session: CeremonySession, role: Role) {
		this.session = { ...session };
		this.role = role;
	}

	protected abstract wipeEphemeral(): void;

	/** Ends the ceremony and forgets its keys. Every later call throws. */
	abort(): void {
		this.ended = true;
		this.keys = null;
		this.wipeEphemeral();
	}

	/** Runs a step; any failure inside it ends the ceremony, so a half-failed one can't be continued. */
	protected async step<T>(run: () => Promise<T>): Promise<T> {
		if (this.ended) throw new CeremonyError('out-of-order', 'this check has already ended');
		try {
			return await run();
		} catch (error) {
			this.abort();
			throw error;
		}
	}

	private requireKeys(): SessionKeys {
		if (!this.keys) throw new CeremonyError('out-of-order', 'the pictures are not ready yet');
		return this.keys;
	}

	get bothConfirmed(): boolean {
		return this.confirmedHere && this.confirmedThere;
	}

	/** Call only after this device's person passed the check. Returns the message for the other device. */
	confirm(): Promise<ConfirmMessage> {
		return this.step(async () => {
			const keys = this.requireKeys();
			if (this.confirmedHere) throw new CeremonyError('out-of-order', 'already confirmed');
			this.confirmedHere = true;
			const ownKey = this.role === 'key-holder' ? keys.keyHolderMacKey : keys.joinerMacKey;
			return { mac: await hmacSha256(ownKey, confirmationData(this.role, keys.transcriptHash)) };
		});
	}

	/** Throws CeremonyError('confirmation-mismatch') if the other device saw a different exchange. */
	receiveConfirmation(message: ConfirmMessage): Promise<void> {
		return this.step(async () => {
			const keys = this.requireKeys();
			if (this.confirmedThere) throw new CeremonyError('out-of-order', 'already have their confirmation');
			const peer: Role = this.role === 'key-holder' ? 'joiner' : 'key-holder';
			const peerKey = peer === 'key-holder' ? keys.keyHolderMacKey : keys.joinerMacKey;
			if (!(await hmacSha256Verify(peerKey, confirmationData(peer, keys.transcriptHash), message.mac))) {
				throw new CeremonyError('confirmation-mismatch', 'the other device saw a different exchange');
			}
			this.confirmedThere = true;
		});
	}

	private requireConfirmed(): SessionKeys {
		const keys = this.requireKeys();
		if (!this.bothConfirmed) throw new CeremonyError('not-confirmed', 'both people have to confirm the pictures first');
		return keys;
	}

	/** Encrypts something secret for the other device. Refuses until both sides confirmed. */
	seal(purpose: string, payload: Uint8Array): Promise<Bytes> {
		return this.step(async () => {
			const keys = this.requireConfirmed();
			const key = this.role === 'key-holder' ? keys.keyHolderToJoiner : keys.joinerToKeyHolder;
			const seq = this.sendSeq++;
			return aesGcmEncrypt(key, channelIv(seq), payload, channelAad(this.role, seq, purpose));
		});
	}

	/** Opens the other device's next message. Anything changed, replayed or out of order ends the ceremony. */
	open(purpose: string, sealed: Uint8Array): Promise<Bytes> {
		return this.step(async () => {
			const keys = this.requireConfirmed();
			const peer: Role = this.role === 'key-holder' ? 'joiner' : 'key-holder';
			const key = this.role === 'key-holder' ? keys.joinerToKeyHolder : keys.keyHolderToJoiner;
			const seq = this.receiveSeq;
			const plaintext = await aesGcmDecrypt(key, channelIv(seq), sealed, channelAad(peer, seq, purpose), 'ceremony message');
			this.receiveSeq++;
			return plaintext;
		});
	}
}

/** Device A: already has the key, answers B's request. */
export class KeyHolderCeremony extends Ceremony {
	private readonly commitment: Bytes;
	private readonly ownPublic: Bytes;
	private ephemeral: CryptoKeyPair | null;

	private constructor(session: CeremonySession, commitment: Bytes, ephemeral: CryptoKeyPair, ownPublic: Bytes) {
		super(session, 'key-holder');
		this.commitment = commitment;
		this.ephemeral = ephemeral;
		this.ownPublic = ownPublic;
	}

	static async start(session: CeremonySession, commit: CommitMessage): Promise<{ ceremony: KeyHolderCeremony; message: KeyMessage }> {
		expectLength(commit.commitment, 32, 'commitment');
		encodeSession(session);
		const ephemeral = await generateX25519(false);
		const ownPublic = await exportX25519Public(ephemeral.publicKey);
		const ceremony = new KeyHolderCeremony(session, concatBytes(commit.commitment), ephemeral, ownPublic);
		return { ceremony, message: { x25519: ownPublic } };
	}

	protected wipeEphemeral(): void {
		this.ephemeral = null;
	}

	/** Checks B's keys against its commitment, then returns the pictures to show and the reply for B. */
	receiveReveal(reveal: RevealMessage): Promise<{ message: EncapsulationMessage; pictures: number[] }> {
		return this.step(async () => {
			if (!this.ephemeral || this.keys) throw new CeremonyError('out-of-order', 'not waiting for keys');
			expectLength(reveal.x25519, X25519_PUBLIC_LENGTH, 'X25519 key');
			expectLength(reveal.mlkem, MLKEM768_PUBLIC_LENGTH, 'ML-KEM key');
			if (!equalBytes(await commitmentOf(this.session, reveal.x25519, reveal.mlkem), this.commitment)) {
				throw new CeremonyError('commitment-mismatch', 'the other device revealed different keys from the ones it promised');
			}
			const x25519Secret = await x25519(this.ephemeral.privateKey, await importX25519Public(reveal.x25519));
			const { cipherText, sharedSecret } = ml_kem768.encapsulate(reveal.mlkem);
			try {
				const base = baseTranscript(this.session, this.commitment, this.ownPublic, reveal.x25519, reveal.mlkem);
				const pictures = await derivePictures(x25519Secret, base);
				this.keys = await deriveSessionKeys(sharedSecret, x25519Secret, base, cipherText);
				this.ephemeral = null;
				return { message: { mlkemCiphertext: cipherText }, pictures };
			} finally {
				wipe(x25519Secret);
				wipe(sharedSecret);
			}
		});
	}
}

/** Device B: wants the key. Starts the exchange with its commitment. */
export class JoinerCeremony extends Ceremony {
	private readonly commitment: Bytes;
	private readonly ownPublic: Bytes;
	private ephemeral: CryptoKeyPair | null;
	private mlkem: { publicKey: Bytes; secretKey: Bytes } | null;
	private keyHolderPublic: Bytes | null = null;

	private constructor(
		session: CeremonySession,
		commitment: Bytes,
		ephemeral: CryptoKeyPair,
		ownPublic: Bytes,
		mlkem: { publicKey: Bytes; secretKey: Bytes },
	) {
		super(session, 'joiner');
		this.commitment = commitment;
		this.ephemeral = ephemeral;
		this.ownPublic = ownPublic;
		this.mlkem = mlkem;
	}

	static async start(session: CeremonySession): Promise<{ ceremony: JoinerCeremony; message: CommitMessage }> {
		const ephemeral = await generateX25519(false);
		const ownPublic = await exportX25519Public(ephemeral.publicKey);
		const mlkem = ml_kem768.keygen();
		const commitment = await commitmentOf(session, ownPublic, mlkem.publicKey);
		const ceremony = new JoinerCeremony(session, commitment, ephemeral, ownPublic, mlkem);
		return { ceremony, message: { commitment } };
	}

	protected wipeEphemeral(): void {
		this.ephemeral = null;
		if (this.mlkem) wipe(this.mlkem.secretKey);
		this.mlkem = null;
	}

	/** A's key arrived; reveal ours (A can now check it against the commitment). */
	receiveKey(message: KeyMessage): Promise<RevealMessage> {
		return this.step(async () => {
			if (this.keyHolderPublic || !this.mlkem) throw new CeremonyError('out-of-order', 'not waiting for their key');
			expectLength(message.x25519, X25519_PUBLIC_LENGTH, 'X25519 key');
			this.keyHolderPublic = concatBytes(message.x25519);
			return { x25519: this.ownPublic, mlkem: this.mlkem.publicKey };
		});
	}

	/** A's ML-KEM ciphertext arrived; returns the pictures to show. */
	receiveEncapsulation(message: EncapsulationMessage): Promise<{ pictures: number[] }> {
		return this.step(async () => {
			if (!this.keyHolderPublic || !this.ephemeral || !this.mlkem || this.keys) {
				throw new CeremonyError('out-of-order', 'not waiting for the encapsulation');
			}
			expectLength(message.mlkemCiphertext, MLKEM768_CIPHERTEXT_LENGTH, 'ML-KEM ciphertext');
			const x25519Secret = await x25519(this.ephemeral.privateKey, await importX25519Public(this.keyHolderPublic));
			const sharedSecret = ml_kem768.decapsulate(message.mlkemCiphertext, this.mlkem.secretKey);
			try {
				const base = baseTranscript(this.session, this.commitment, this.keyHolderPublic, this.ownPublic, this.mlkem.publicKey);
				const pictures = await derivePictures(x25519Secret, base);
				this.keys = await deriveSessionKeys(sharedSecret, x25519Secret, base, message.mlkemCiphertext);
				this.wipeEphemeral();
				return { pictures };
			} finally {
				wipe(x25519Secret);
				wipe(sharedSecret);
			}
		});
	}
}
