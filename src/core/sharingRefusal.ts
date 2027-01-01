/**
 * When the server won't make a sharing change: what to say, and what to do with one that was made
 * offline.
 *
 * Only a workspace's owner and admins decide who gets into its notes. The app doesn't offer it to
 * anybody else, but it can be out of date: somebody can stop being an admin while their phone is in
 * a tunnel, with changes waiting to be sent. "Forbidden" doesn't help them, and saying nothing is
 * worse, because then they believe the change went through.
 */
import { isEncryptedDocHere, isEncryptedWorkspaceHere } from './e2ee/encryptedWorkspaceSet';

export type DroppedSharingChange =
	| { reason: 'not-allowed' }
	| { reason: 'person-not-found'; name: string }
	| { reason: 'person-ambiguous'; name: string }
	| { reason: 'encrypted' };

const DROPPED_EVENT = 'freemannotes:sharing-change-dropped';

function codeOf(error: unknown): string {
	const code = (error as { code?: unknown } | null | undefined)?.code;
	return typeof code === 'string' ? code : '';
}

/** A definite "you can't decide who gets in" (CANNOT_MANAGE_SHARING in server/workspaceRoles.js). */
export function isSharingRefusal(error: unknown): boolean {
	return codeOf(error) === 'CANNOT_MANAGE_SHARING';
}

/** Nobody you know has that name (server/knownPeople.js), so an invitation to them can't go out. */
export function isPersonNotFound(error: unknown): boolean {
	return codeOf(error) === 'PERSON_NOT_FOUND';
}

/** More than one person you know has that name: it needs their email address instead. */
export function isPersonAmbiguous(error: unknown): boolean {
	return codeOf(error) === 'PERSON_AMBIGUOUS';
}

/**
 * An end-to-end encrypted workspace: no share links into it or to its notes, and no inviting people
 * into it, until its keys can be given to people other than its owner (plan phase 6). The server
 * answers WORKSPACE_ENCRYPTED (server/shareRouter.js, server/inviteRouter.js). The device doesn't
 * even ask when it already knows the workspace is encrypted (refuseSharingIfEncrypted), so nothing
 * is queued that could only ever be refused.
 */
export function isEncryptedSharingRefusal(error: unknown): boolean {
	return codeOf(error) === 'WORKSPACE_ENCRYPTED';
}

export class EncryptedSharingError extends Error {
	readonly code = 'WORKSPACE_ENCRYPTED';
	constructor(public readonly entityId: string) {
		super('This workspace is end-to-end encrypted, so it can\u2019t be shared by link or invitation yet.');
		this.name = 'EncryptedSharingError';
	}
}

/** `id` is a workspace id, or a note's docId ("<workspaceId>:<noteId>") when `kind` is 'note'. */
export function isEncryptedSharingTarget(kind: 'note' | 'workspace', id: string | null | undefined): boolean {
	return kind === 'note' ? isEncryptedDocHere(id) : isEncryptedWorkspaceHere(id);
}

export function refuseSharingIfEncrypted(kind: 'note' | 'workspace', id: string | null | undefined): void {
	if (isEncryptedSharingTarget(kind, id)) throw new EncryptedSharingError(String(id ?? ''));
}

/** The copy for a refusal we have our own words for, or null. */
export function sharingRefusalMessageKey(error: unknown): string | null {
	if (isSharingRefusal(error)) return 'share.cannotManage';
	if (isEncryptedSharingRefusal(error)) return 'share.encryptedNotYet';
	if (isPersonNotFound(error)) return 'share.personNotFound';
	if (isPersonAmbiguous(error)) return 'share.personAmbiguous';
	return null;
}

/** A change made offline has been turned down for good. Whoever made it is told (App listens). */
export function announceDroppedSharingChange(change: DroppedSharingChange): void {
	if (typeof window === 'undefined') return;
	window.dispatchEvent(new CustomEvent(DROPPED_EVENT, { detail: change }));
}

export function onDroppedSharingChange(listener: (change: DroppedSharingChange) => void): () => void {
	if (typeof window === 'undefined') return () => undefined;
	const handle = (event: Event): void => listener((event as CustomEvent<DroppedSharingChange>).detail);
	window.addEventListener(DROPPED_EVENT, handle);
	return () => window.removeEventListener(DROPPED_EVENT, handle);
}

export function describeDroppedSharingChange(change: DroppedSharingChange, t: (key: string) => string): string {
	if (change.reason === 'not-allowed') return t('share.queuedNotAllowed');
	if (change.reason === 'encrypted') return t('share.queuedEncrypted');
	// A function, so a `$&` in what they typed isn't read as an instruction.
	if (change.reason === 'person-ambiguous') return t('share.queuedPersonAmbiguous').replace('{name}', () => change.name);
	return t('share.queuedPersonNotFound').replace('{name}', () => change.name);
}
