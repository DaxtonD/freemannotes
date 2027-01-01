// ─────────────────────────────────────────────────────────────────────────────
// The fingerprint lock, app side (server/appLockRouter.js has the other side).
//
// A privacy lock: when it's on, Freeman asks for the fingerprint (or the device's screen lock)
// before showing anything. The check is WebAuthn with user verification required, done entirely on
// the device: the browser hands the fingerprint to the phone or Windows Hello and only says yes or
// no. Nothing here encrypts the notes stored on the device; it keeps out someone who picks up the
// unlocked phone. Encrypted workspaces use the same passkeys to open their keys: every passkey is
// created with the PRF extension switched on, and every fingerprint check asks it for its secret
// (verifyFingerprintWithSecret, src/core/e2ee/passkeyCopy.ts has what the secret is for).
//
// The setting is per person (every device they sign in on) and cached here per user, so the lock
// still works with no connection, including on a cold start.
// ─────────────────────────────────────────────────────────────────────────────

import { label } from './crypto/algorithms';

export type AppLockAfter = 'open' | '5m' | '1h';

export type AppLockPasskey = {
	id: string;
	credentialId: string;
	transports: string[];
	prfEnabled: boolean;
	label: string;
	createdAt: string;
};

export type AppLockSettings = {
	enabled: boolean;
	after: AppLockAfter;
	passkeys: AppLockPasskey[];
};

export const APP_LOCK_OFF: AppLockSettings = { enabled: false, after: 'open', passkeys: [] };

/**
 * "Every time Freeman opens" still lets you glance away. A notification, the share sheet, a file
 * picker or the camera app all hide the page for a few seconds, and none of them is opening Freeman.
 * Human-scale on purpose, not network-dependent: it's how long a person takes to look at something
 * else and come straight back.
 */
export const OPEN_GRACE_MS = 30_000;

const AWAY_MS: Record<AppLockAfter, number> = {
	open: OPEN_GRACE_MS,
	'5m': 5 * 60_000,
	'1h': 60 * 60_000,
};

function isOn(settings: AppLockSettings): boolean {
	return settings.enabled && settings.passkeys.length > 0;
}

/** On a cold start: locked, unless you've just signed in with your password in this page. */
export function shouldLockOnStart(settings: AppLockSettings, freshSignIn: boolean): boolean {
	return isOn(settings) && !freshSignIn;
}

/**
 * A moment, by two clocks. The wall clock is the one a person can change in their phone's settings:
 * by itself, setting it back after picking up somebody's phone made a long time away look short, and
 * the lock stayed open (found by the client review). The page's own clock (performance.now) can't be
 * set, but on some phones it stops while the phone sleeps, so it can make a long time away look short
 * too. Each covers the other's gap: away counts as the longer of the two, and a wall clock that went
 * backwards locks outright, since that only happens when somebody changed it (or, rarely, a time
 * correction, which costs one extra fingerprint: the safe direction).
 *
 * What's left: a phone with no screen lock of its own, asleep while it was away, and its clock set
 * back by about that long. Changing the clock needs the phone unlocked; this lock can't stand in for
 * the phone's own.
 */
export type AwayMark = { wall: number; mono: number };

function monotonicNow(): number {
	return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}

/** Now, by both clocks: when the page is hidden, and again when it comes back. */
export function markNow(): AwayMark {
	return { wall: Date.now(), mono: monotonicNow() };
}

/** Coming back to the page: locked if it was away longer than the setting allows. */
export function shouldLockOnReturn(settings: AppLockSettings, hiddenAt: AwayMark | null, now: AwayMark): boolean {
	if (!isOn(settings) || hiddenAt === null) return false;
	if (now.wall < hiddenAt.wall) return true;
	const away = Math.max(now.wall - hiddenAt.wall, now.mono - hiddenAt.mono);
	return away > AWAY_MS[settings.after];
}

// A password sign-in in this page just proved who you are; locking straight after would ask twice.
let freshSignIn = false;

export function markFreshSignIn(): void {
	freshSignIn = true;
}

export function isFreshSignIn(): boolean {
	return freshSignIn;
}

/**
 * Good for one lock screen only: the gate reads it as it mounts and clears it straight after, so a
 * later remount in the same page (another sign-in, a different person) can't inherit the pass.
 */
export function clearFreshSignIn(): void {
	freshSignIn = false;
}

// ── The cached setting, per user ─────────────────────────────────────────────

const CHANGED_EVENT = 'freemannotes:app-lock-changed';

function cacheKey(userId: string): string {
	return `freemannotes.appLock.v1:${userId}`;
}

function normalizeSettings(value: unknown): AppLockSettings | null {
	if (!value || typeof value !== 'object') return null;
	const raw = value as Partial<AppLockSettings>;
	const after: AppLockAfter = raw.after === '5m' || raw.after === '1h' ? raw.after : 'open';
	const passkeys = Array.isArray(raw.passkeys)
		? raw.passkeys.filter((p): p is AppLockPasskey => Boolean(p) && typeof p.id === 'string' && typeof p.credentialId === 'string')
		: [];
	return {
		enabled: raw.enabled === true,
		after,
		passkeys: passkeys.map((p) => ({
			id: p.id,
			credentialId: p.credentialId,
			transports: Array.isArray(p.transports) ? p.transports.filter((t) => typeof t === 'string') : [],
			prfEnabled: p.prfEnabled === true,
			label: typeof p.label === 'string' ? p.label : '',
			createdAt: typeof p.createdAt === 'string' ? p.createdAt : '',
		})),
	};
}

/**
 * Whether this device has any copy of this person's setting. "None" is not "off": it's a first visit,
 * or storage that was cleared, and the lock shows a cover until the server says which.
 */
export function hasCachedAppLock(userId: string): boolean {
	try {
		return window.localStorage.getItem(cacheKey(userId)) !== null;
	} catch {
		return false;
	}
}

export function readCachedAppLock(userId: string): AppLockSettings {
	try {
		return normalizeSettings(JSON.parse(window.localStorage.getItem(cacheKey(userId)) || 'null')) ?? APP_LOCK_OFF;
	} catch {
		return APP_LOCK_OFF;
	}
}

/** Saves the setting and tells the lock (and Preferences) it changed. */
export function writeCachedAppLock(userId: string, settings: AppLockSettings): void {
	try {
		window.localStorage.setItem(cacheKey(userId), JSON.stringify(settings));
	} catch {
		// Storage full or blocked: the server still has it, and the next start fetches it.
	}
	window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: { userId } }));
}

export function clearCachedAppLock(userId: string): void {
	try {
		window.localStorage.removeItem(cacheKey(userId));
		window.localStorage.removeItem(thisDeviceKey(userId));
	} catch {
		// Nothing to clear.
	}
}

// ── Which passkey this device uses ───────────────────────────────────────────
//
// Browsers won't say which device holds which passkey, on purpose. So each device remembers the one
// that answered here: made here, or synced here by a password manager (Bitwarden, Google, Apple), in
// which case one passkey made on the phone also opens the computer. A hint for the screen, never a
// check: losing it (a cleared browser) only means the next unlock waits for a tap.

function thisDeviceKey(userId: string): string {
	return `freemannotes.appLock.thisDevice.v1:${userId}`;
}

/** Saves it and tells the lock and Preferences, which both say what's known about this device. */
export function rememberThisDevicePasskey(userId: string, credentialId: string): void {
	try {
		window.localStorage.setItem(thisDeviceKey(userId), credentialId);
	} catch {
		// Storage full or blocked: the lock waits for a tap instead of asking straight away.
	}
	window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: { userId } }));
}

export function readThisDeviceCredentialId(userId: string): string | null {
	try {
		return window.localStorage.getItem(thisDeviceKey(userId));
	} catch {
		return null;
	}
}

/** The passkey this device last unlocked with, if it's still one of this person's. */
export function thisDevicePasskey(settings: AppLockSettings, credentialId: string | null): AppLockPasskey | null {
	if (!credentialId) return null;
	return settings.passkeys.find((passkey) => passkey.credentialId === credentialId) ?? null;
}

/**
 * Whether the lock screen asks for the fingerprint as it appears, without a tap. Only on a device
 * known to have one of the passkeys: anywhere else the browser would open its "no passkeys here, use
 * a phone?" window every single time Freeman opens.
 */
export function shouldAskStraightAway(settings: AppLockSettings, thisDeviceCredentialId: string | null): boolean {
	return isOn(settings) && thisDevicePasskey(settings, thisDeviceCredentialId) !== null;
}

export function onAppLockChanged(listener: (userId: string) => void): () => void {
	const handler = (event: Event) => listener(String((event as CustomEvent<{ userId: string }>).detail?.userId ?? ''));
	window.addEventListener(CHANGED_EVENT, handler);
	return () => window.removeEventListener(CHANGED_EVENT, handler);
}

// ── The server ───────────────────────────────────────────────────────────────

/** A refusal from the server, with its code for the screen to pick words by. */
export class AppLockRequestError extends Error {
	readonly status: number;
	readonly code: string;

	constructor(status: number, code: string, message: string) {
		super(message);
		this.status = status;
		this.code = code;
	}
}

async function send<T>(path: string, init?: RequestInit): Promise<T> {
	let response: Response;
	try {
		response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init });
	} catch {
		throw new AppLockRequestError(0, 'OFFLINE', 'Could not reach the server');
	}
	const body = (await response.json().catch(() => null)) as (T & { error?: string; code?: string }) | null;
	if (!response.ok || !body) {
		throw new AppLockRequestError(response.status, String(body?.code || (response.status === 429 ? 'TOO_MANY_REQUESTS' : 'FAILED')), String(body?.error || response.statusText));
	}
	return body;
}

function jsonInit(method: string, body: unknown): RequestInit {
	return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

export async function fetchAppLock(): Promise<AppLockSettings> {
	return normalizeSettings(await send<AppLockSettings>('/api/app-lock')) ?? APP_LOCK_OFF;
}

export async function updateAppLock(patch: { enabled?: boolean; after?: AppLockAfter }): Promise<AppLockSettings> {
	return normalizeSettings(await send<AppLockSettings>('/api/app-lock', jsonInit('PATCH', patch))) ?? APP_LOCK_OFF;
}

export async function addAppLockPasskey(input: { credentialId: string; transports: string[]; prfEnabled: boolean; label: string }): Promise<AppLockSettings> {
	const result = await send<{ settings: AppLockSettings }>('/api/app-lock/passkeys', jsonInit('POST', input));
	return normalizeSettings(result.settings) ?? APP_LOCK_OFF;
}

/**
 * A passkey holding a sealed copy of the encryption keys needs the password too (decision 55): the
 * server answers PASSWORD_NEEDED without it, and PASSWORD_WRONG for the wrong one.
 */
export async function removeAppLockPasskey(id: string, password?: string): Promise<AppLockSettings> {
	const init: RequestInit = password ? jsonInit('DELETE', { password }) : { method: 'DELETE' };
	return normalizeSettings(await send<AppLockSettings>(`/api/app-lock/passkeys/${encodeURIComponent(id)}`, init)) ?? APP_LOCK_OFF;
}

export async function checkAppLockPassword(password: string): Promise<void> {
	await send<{ ok: true }>('/api/app-lock/check-password', jsonInit('POST', { password }));
}

// ── The fingerprint itself (WebAuthn) ─────────────────────────────────────────

export type FingerprintAvailability = 'available' | 'insecure' | 'unsupported' | 'no-authenticator';

/**
 * Whether this device can do it: a secure page (https, or localhost while developing), WebAuthn,
 * and a built-in authenticator that checks who you are (a fingerprint reader, face, or the screen
 * lock).
 */
export async function fingerprintAvailability(): Promise<FingerprintAvailability> {
	if (typeof window === 'undefined' || !window.isSecureContext) return 'insecure';
	if (typeof PublicKeyCredential === 'undefined' || !navigator.credentials) return 'unsupported';
	try {
		return (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()) ? 'available' : 'no-authenticator';
	} catch {
		return 'unsupported';
	}
}

export function toBase64Url(buffer: ArrayBuffer | Uint8Array): string {
	const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
	const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
	const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
	const out = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
	return out;
}

function randomChallenge(): Uint8Array<ArrayBuffer> {
	return crypto.getRandomValues(new Uint8Array(32));
}

// How long the phone's own prompt may stay open: a person's time to find their finger, not a network
// guess. The browser's prompt has its own limit as well.
const PROMPT_TIMEOUT_MS = 120_000;

// The device's own prompt can hide the page on some phones, and that isn't somebody leaving Freeman.
// A fingerprint that worked restarts the clock on time away (onFingerprintVerified): otherwise a
// slow finger could unlock and then be locked straight back out.
const VERIFIED_EVENT = 'freemannotes:app-lock-verified';

export function onFingerprintVerified(listener: () => void): () => void {
	window.addEventListener(VERIFIED_EVENT, listener);
	return () => window.removeEventListener(VERIFIED_EVENT, listener);
}

// Whether the lock (or its cover, while the page is away) is over the app. The notes stay in the page
// under it, covered and inert, so unlocking returns exactly where you were. Recovery words don't:
// "Save page as" would capture them (decision 61), so the screens that show or take them leave them
// out while this is true and put them back after (useAppLockShowing in
// Encryption/recoveryPhraseParts.tsx). Only AppLockGate sets it.
let lockShowing = false;
const showingListeners = new Set<() => void>();

export function setAppLockShowing(showing: boolean): void {
	if (lockShowing === showing) return;
	lockShowing = showing;
	for (const listener of [...showingListeners]) listener();
}

export function isAppLockShowing(): boolean {
	return lockShowing;
}

export function subscribeAppLockShowing(listener: () => void): () => void {
	showingListeners.add(listener);
	return () => {
		showingListeners.delete(listener);
	};
}

/**
 * Makes a passkey for this person on this device; the device asks for the fingerprint to do it.
 * Throws a DOMException named NotAllowedError when the person cancels, and InvalidStateError when
 * the device (or its password manager) already holds one of `existing`: a passkey synced from the
 * phone opens this device already, and saving a new one over it would break the phone's.
 */
export async function createFingerprintPasskey(
	user: { id: string; name: string; displayName: string },
	existing: AppLockPasskey[] = [],
): Promise<{ credentialId: string; transports: string[]; prfEnabled: boolean }> {
	const credential = (await navigator.credentials.create({
		publicKey: {
			rp: { id: window.location.hostname, name: 'Freeman Notes' },
			// The user id, not a random handle: setting up again on the same phone replaces the old
			// passkey instead of piling up copies.
			user: { id: new TextEncoder().encode(user.id), name: user.name, displayName: user.displayName },
			challenge: randomChallenge(),
			pubKeyCredParams: [
				{ type: 'public-key', alg: -8 },
				{ type: 'public-key', alg: -7 },
				{ type: 'public-key', alg: -257 },
			],
			authenticatorSelection: {
				authenticatorAttachment: 'platform',
				// Findable without being named, so encrypted workspaces can find it after a cleared browser.
				residentKey: 'required',
				requireResidentKey: true,
				userVerification: 'required',
			},
			attestation: 'none',
			timeout: PROMPT_TIMEOUT_MS,
			excludeCredentials: existing.map((p) => ({
				type: 'public-key' as const,
				id: fromBase64Url(p.credentialId),
				transports: p.transports as AuthenticatorTransport[],
			})),
			// Asked for now so the same passkey can unlock encrypted workspaces' keys later.
			extensions: { prf: {} } as AuthenticationExtensionsClientInputs,
		},
	})) as PublicKeyCredential | null;
	if (!credential) throw new DOMException('No passkey was made', 'NotAllowedError');
	const response = credential.response as AuthenticatorAttestationResponse;
	const transports = typeof response.getTransports === 'function' ? response.getTransports() : [];
	const extensions = credential.getClientExtensionResults() as { prf?: { enabled?: boolean } };
	return { credentialId: toBase64Url(credential.rawId), transports, prfEnabled: extensions.prf?.enabled === true };
}

/**
 * What every passkey is asked to evaluate with its PRF. The browser hashes it with a context of its
 * own before the authenticator sees it, so it can be any fixed bytes; what matters is that it never
 * changes. The same passkey and input give the same secret every time (on every device a password
 * manager syncs the passkey to), and a copy of the keys sealed under one secret opens only with that
 * secret again. Change this and every passkey's copy stops opening.
 */
export const PASSKEY_PRF_INPUT = label('passkey-prf');
const PRF_SECRET_LENGTH = 32;

export type FingerprintAnswer = {
	credentialId: string;
	/** The passkey's PRF secret, or null when it can't give one. The caller wipes it when done. */
	prfSecret: Uint8Array | null;
};

type SecretListener = (credentialId: string, prfSecret: Uint8Array) => void;
let secretListener: SecretListener | null = null;

/**
 * Who hears every passkey secret a fingerprint check gets, whichever screen asked for the check: the
 * lock, Preferences, or the encrypted workspace panel. One listener, the signed-in person's (it makes
 * their passkeys' copies of the keys, src/core/e2ee/passkeyCopiesHere.ts). It's handed its own copy
 * of the secret and must wipe it. Returns the way to stop, which leaves a later listener alone.
 */
export function setFingerprintSecretListener(listener: SecretListener): () => void {
	secretListener = listener;
	return () => {
		if (secretListener === listener) secretListener = null;
	};
}

/**
 * Asks the device for the fingerprint against these passkeys, and the answering passkey for its PRF
 * secret. Gives back an answer only if the device checked who it was (the user-verified flag in its
 * answer); null for a cancel, a failure, or a device that has none of these passkeys: the three look
 * the same from here, on purpose. The secret never leaves this function for an unverified answer.
 */
export async function verifyFingerprintWithSecret(passkeys: ReadonlyArray<Pick<AppLockPasskey, 'credentialId' | 'transports'>>): Promise<FingerprintAnswer | null> {
	if (passkeys.length === 0) return null;
	try {
		const credential = (await navigator.credentials.get({
			publicKey: {
				challenge: randomChallenge(),
				rpId: window.location.hostname,
				allowCredentials: passkeys.map((p) => ({
					type: 'public-key' as const,
					id: fromBase64Url(p.credentialId),
					transports: p.transports as AuthenticatorTransport[],
				})),
				userVerification: 'required',
				timeout: PROMPT_TIMEOUT_MS,
				// Nothing awaited before this call: some browsers refuse a prompt that isn't straight after the tap.
				extensions: { prf: { eval: { first: PASSKEY_PRF_INPUT } } } as AuthenticationExtensionsClientInputs,
			},
		})) as PublicKeyCredential | null;
		if (!credential) return null;
		const authenticatorData = new Uint8Array((credential.response as AuthenticatorAssertionResponse).authenticatorData);
		// Byte 32 holds the flags; 0x04 means the device verified the person, not just their presence.
		if (!(authenticatorData.length > 32 && (authenticatorData[32] & 0x04) !== 0)) return null;
		const results = credential.getClientExtensionResults() as { prf?: { results?: { first?: BufferSource } } };
		const first = results.prf?.results?.first;
		const raw = first ? new Uint8Array(ArrayBuffer.isView(first) ? first.buffer.slice(first.byteOffset, first.byteOffset + first.byteLength) : first.slice(0)) : null;
		const prfSecret = raw && raw.length === PRF_SECRET_LENGTH ? raw : null;
		if (raw && !prfSecret) raw.fill(0);
		const credentialId = toBase64Url(credential.rawId);
		window.dispatchEvent(new CustomEvent(VERIFIED_EVENT));
		if (prfSecret && secretListener) {
			try {
				secretListener(credentialId, new Uint8Array(prfSecret));
			} catch (error) {
				console.warn('[app-lock] the passkey secret listener failed', error);
			}
		}
		return { credentialId, prfSecret };
	} catch {
		return null;
	}
}

/** The lock's own check: just which passkey answered. Its secret still reaches the listener. */
export async function verifyFingerprint(passkeys: AppLockPasskey[]): Promise<string | null> {
	const answer = await verifyFingerprintWithSecret(passkeys);
	if (!answer) return null;
	answer.prfSecret?.fill(0);
	return answer.credentialId;
}

/** A name for the passkey list, from what kind of device this is. */
export function guessDeviceKind(userAgent: string): 'android' | 'iphone' | 'ipad' | 'windows' | 'mac' | 'other' {
	if (/Android/i.test(userAgent)) return 'android';
	if (/iPhone/i.test(userAgent)) return 'iphone';
	if (/iPad/i.test(userAgent)) return 'ipad';
	if (/Windows/i.test(userAgent)) return 'windows';
	if (/Macintosh|Mac OS X/i.test(userAgent)) return 'mac';
	return 'other';
}
