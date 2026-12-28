/**
 * Why a share link didn't work, in words that say what to do next.
 *
 * The server answers a dead link with a code (LINK_REFUSALS in server/shareRouter.js). Somebody
 * holding a dead link has no way of finding out by themselves what happened to it, so every reason
 * has its own explanation here, and each one ends with how to get a link that works.
 */
export type ShareLinkFailure = {
	/** What the server or the browser said. Shown when there's no copy of ours for it. */
	message: string | null;
	/** Our own copy, translated where it's shown. */
	messageKey: string | null;
	/** Whether asking again could possibly help. It can't for a link that's gone for good. */
	canRetry: boolean;
	entityType: 'note' | 'workspace' | null;
};

const EXPLANATIONS: Record<string, string> = {
	LINK_NOT_FOUND: 'share.linkNotFound',
	LINK_MAKER_GONE: 'share.linkMakerGone',
	LINK_EXPIRED: 'share.linkExpired',
	LINK_TARGET_GONE: 'share.linkTargetGone',
	ACCESS_ENDED: 'share.linkAccessEnded',
	LINK_ENCRYPTED: 'share.linkEncrypted',
};

function explanationFor(code: string, entityType: ShareLinkFailure['entityType']): string | null {
	// The one reason that differs: a workspace's links go off when somebody is removed from it, a
	// note's only when the person who made one turns it off.
	if (code === 'LINK_TURNED_OFF') return entityType === 'workspace' ? 'share.linkTurnedOffWorkspace' : 'share.linkTurnedOffNote';
	return EXPLANATIONS[code] ?? null;
}

export function explainShareLinkFailure(error: unknown): ShareLinkFailure {
	const details = (error ?? {}) as { code?: unknown; entityType?: unknown };
	const entityType = details.entityType === 'workspace' || details.entityType === 'note' ? details.entityType : null;
	const messageKey = explanationFor(typeof details.code === 'string' ? details.code : '', entityType);
	// An unknown link is the one reason we can't be sure about, so that one can be tried again.
	if (messageKey) return { message: null, messageKey, canRetry: details.code === 'LINK_NOT_FOUND', entityType };
	const message = error instanceof Error && error.message ? error.message : null;
	return { message, messageKey: message ? null : 'share.unableToOpen', canRetry: true, entityType };
}
