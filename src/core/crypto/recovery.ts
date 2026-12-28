// The recovery passphrase (plan section 7 and decision 21: one per person). Safari deletes a
// site's storage after seven days unused, device keys included, so without this a person whose
// only device was an iPhone could lose an encrypted workspace for good, and the server couldn't
// help, by design.
//
// Two layers:
//   passphrase --Argon2id--> passphrase key --wraps--> recovery master key (random, 256 bits)
//   recovery master key --wraps--> each workspace key, and the identity key
// So changing the passphrase rewraps one key instead of every workspace, and Argon2id (the slow
// part) runs once per unlock, not once per workspace.
//
// Argon2id rather than PBKDF2: whoever holds a copy of the database can guess passphrases
// offline as fast as their hardware allows, and Argon2id's memory cost is what makes graphics
// cards bad at that; PBKDF2 has none. It comes from @noble/hashes in plain JavaScript (no
// WebAssembly, so the page's Content-Security-Policy needs no new allowance). Settings: RFC
// 9106's second recommendation, 64 MiB and 3 passes over 4 lanes. Measured 0.4 s on a desktop
// in Node; expect a second or two on a phone, off the main thread: the app registers a worker
// (setPassphraseKdfRunner, from main.tsx; argon2OffThread.ts) so the page keeps moving meanwhile.
// Without one (tests, Node) it runs here, yielding every 10 ms. This is still the weakest link by design: a weak passphrase falls to an offline guess
// however slow each guess is, so phase 3 has to insist on a strong one.

import { argon2idAsync } from '@noble/hashes/argon2.js';
import { ALG, expectHeader, header, label } from './algorithms';
import { type Bytes, concatBytes, randomBytes, readU32be, u32be, utf8 } from './bytes';
import { type KeyDescriptor, unwrapSecret, wrapSecret } from './contentKeys';
import { CryptoFormatError } from './errors';
import { AES_KEY_LENGTH } from './primitives';

export interface PassphraseKdfParams {
	/** Passes over memory. */
	t: number;
	/** Memory in KiB. */
	m: number;
	/** Lanes. */
	p: number;
}

export const DEFAULT_KDF_PARAMS: PassphraseKdfParams = { t: 3, m: 64 * 1024, p: 4 };

// What a stored kit may ask for. The floor is OWASP's minimum (19 MiB, 2 passes). The ceiling
// stops a forged kit from making a phone try to allocate gigabytes (the library's own default,
// left unset, is 1 GiB).
const LIMITS = { t: [2, 10], m: [19 * 1024, 256 * 1024], p: [1, 8] } as const;
const SALT_LENGTH = 16;
const KIT_HEADER_LENGTH = 2 + 12 + SALT_LENGTH;

function checkParams(params: PassphraseKdfParams): void {
	for (const name of ['t', 'm', 'p'] as const) {
		const value = params[name];
		const [low, high] = LIMITS[name];
		if (!Number.isInteger(value) || value < low || value > high) throw new CryptoFormatError(`recovery: ${name}=${value} out of range`);
	}
}

/**
 * The same passphrase typed on two keyboards should give the same key: NFKC folds look-alike
 * Unicode forms together. Leading and trailing spaces go too, because phone keyboards add them
 * after autocomplete and nobody remembers typing them.
 */
export function normalizePassphrase(passphrase: string): string {
	return passphrase.normalize('NFKC').trim();
}

/** Exactly what Argon2id is run with: every input, already checked. */
export type PassphraseKdfInput = {
	password: Uint8Array;
	salt: Uint8Array;
	t: number;
	m: number;
	p: number;
	dkLen: number;
	personalization: Uint8Array;
	maxmem: number;
};

/** Where Argon2id runs. The default is this thread; the app puts it in a worker. */
export type PassphraseKdfRunner = (input: PassphraseKdfInput, onProgress?: (fraction: number) => void) => Promise<Bytes>;

/** In this thread, yielding to the event loop every 10 ms so a page that runs it isn't frozen solid. */
export const runPassphraseKdfHere: PassphraseKdfRunner = (input, onProgress) =>
	argon2idAsync(input.password, input.salt, { t: input.t, m: input.m, p: input.p, dkLen: input.dkLen, personalization: input.personalization, maxmem: input.maxmem, asyncTick: 10, onProgress });

let kdfRunner: PassphraseKdfRunner = runPassphraseKdfHere;

/** The app's worker (argon2OffThread.ts), or null to run it here again. */
export function setPassphraseKdfRunner(runner: PassphraseKdfRunner | null): void {
	kdfRunner = runner ?? runPassphraseKdfHere;
}

export async function derivePassphraseKey(
	passphrase: string,
	salt: Uint8Array,
	params: PassphraseKdfParams,
	onProgress?: (fraction: number) => void,
): Promise<Bytes> {
	// Checked here, whatever runs it: a forged kit's settings never reach a worker either.
	checkParams(params);
	if (salt.length !== SALT_LENGTH) throw new CryptoFormatError('recovery: salt must be 16 bytes');
	const normalized = normalizePassphrase(passphrase);
	if (!normalized) throw new CryptoFormatError('recovery: empty passphrase');
	const password = utf8(normalized);
	try {
		const key = await kdfRunner({ password, salt, t: params.t, m: params.m, p: params.p, dkLen: AES_KEY_LENGTH, personalization: label('recovery'), maxmem: LIMITS.m[1] * 1024 + 1024 * 1024 }, onProgress);
		if (key.length !== AES_KEY_LENGTH) throw new CryptoFormatError('recovery: the passphrase key came back the wrong length');
		return key;
	} finally {
		password.fill(0);
	}
}

/** A fresh recovery master key. Kept in memory only while needed; at rest it is always wrapped. */
export function createRecoveryMasterKey(): Bytes {
	return randomBytes(AES_KEY_LENGTH);
}

function masterKeyDescriptor(userId: string): KeyDescriptor {
	return { purpose: 'recovery-master-key', scopeId: userId, epoch: 0 };
}

/**
 * The kit the server stores for a person: the Argon2id settings and salt in the clear (they have
 * to be, to recompute the key) and the master key wrapped under the passphrase key. The settings
 * and salt are inputs to the key, so changing either makes the kit fail to open rather than open
 * weaker.
 *
 * Layout: version, algorithm, t, m, p (4 bytes each), 16-byte salt, wrapped master key.
 */
export async function wrapRecoveryMasterKey(args: {
	masterKey: Uint8Array;
	passphrase: string;
	userId: string;
	params?: PassphraseKdfParams;
	onProgress?: (fraction: number) => void;
}): Promise<Bytes> {
	const params = args.params ?? DEFAULT_KDF_PARAMS;
	const salt = randomBytes(SALT_LENGTH);
	const head = concatBytes(header(ALG.KDF_ARGON2ID), u32be(params.t), u32be(params.m), u32be(params.p), salt);
	const passphraseKey = await derivePassphraseKey(args.passphrase, salt, params, args.onProgress);
	try {
		return concatBytes(head, await wrapSecret(passphraseKey, args.masterKey, masterKeyDescriptor(args.userId)));
	} finally {
		passphraseKey.fill(0);
	}
}

/** Throws DecryptionError for a wrong passphrase (or a kit that was tampered with: they look the same). */
export async function openRecoveryKit(args: {
	kit: Uint8Array;
	passphrase: string;
	userId: string;
	onProgress?: (fraction: number) => void;
}): Promise<Bytes> {
	const { kit } = args;
	expectHeader(kit, ALG.KDF_ARGON2ID, 'recovery kit');
	if (kit.length <= KIT_HEADER_LENGTH) throw new CryptoFormatError('recovery kit: too short');
	const params: PassphraseKdfParams = { t: readU32be(kit, 2), m: readU32be(kit, 6), p: readU32be(kit, 10) };
	checkParams(params);
	const salt = kit.subarray(14, KIT_HEADER_LENGTH);
	const passphraseKey = await derivePassphraseKey(args.passphrase, salt, params, args.onProgress);
	try {
		return await unwrapSecret(passphraseKey, kit.subarray(KIT_HEADER_LENGTH), masterKeyDescriptor(args.userId));
	} finally {
		passphraseKey.fill(0);
	}
}
