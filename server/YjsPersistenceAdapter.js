'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// YjsPersistenceAdapter – server-side Yjs document persistence via PostgreSQL.
//
// Phase 10: PostgreSQL is the canonical source of truth for all document state.
// Yjs in-memory docs are ephemeral runtime state only. Redis remains a cache.
//
// This adapter plugs into y-websocket's `setupWSConnection` persistence
// callback interface. It provides two main operations:
//
//   1. **bindState(docName, yDoc)** — called when a Yjs room is first opened
//      by a WebSocket client. It loads the stored binary state from PostgreSQL
//      (or Redis cache, if available) and applies it to the in-memory Y.Doc.
//
//   2. **writeState(docName, yDoc)** — called when the last client disconnects
//      from a room. It serializes the full doc state and writes it to PostgreSQL
//      (and refreshes the Redis cache).
//
// Additionally, a **debounced auto-save** runs every DEBOUNCE_MS milliseconds
// while a doc is actively being edited, ensuring periodic durable writes even
// before the last client disconnects.
//
// All operations are workspace-scoped. The workspace ID is resolved once at
// adapter construction time (or lazily on first use) and used for all
// subsequent reads/writes.
//
// Dependencies:
//   - @prisma/client (PostgreSQL ORM)
//   - yjs (Y.Doc, Y.encodeStateAsUpdate, Y.applyUpdate, etc.)
//   - ioredis (optional — only instantiated when REDIS_URL is set)
// ─────────────────────────────────────────────────────────────────────────────

const Y = require('yjs');
const { logEvent, getRoomDebugContext } = require('./debugLogger');
const { extractEntityReferences } = require('./extractEntityReferences.cjs');
const { emitActivity } = require('./activityEmitter');

/** XmlFragment key for rich-text note content. Must match richText.ts TEXT_NOTE_RICH_FIELD. */
const RICH_TEXT_FRAGMENT_KEY = 'contentRich';
/** Yjs room suffix for registry docs — skip reference extraction for these. */
const REGISTRY_SUFFIX_RE = /^__|__$/;
// PDF markup rooms ("markup:<versionId>") are saved in their own table, not the `document` table.
const { isMarkupRoomName, parseMarkupRoomName, loadMarkupState, saveMarkupState } = require('./markupRooms');
const { assertRoomNotEncrypted, isRoomEncrypted } = require('./encryptedWorkspaces');

/**
 * An empty Yjs document encodes to 2 bytes. Anything at or below this held nothing at all.
 *
 * NOT a size heuristic: Yjs keeps deletions as tombstones, so a note whose content the user
 * deleted still encodes large. 2 bytes means "never had anything", which is what makes it safe to
 * refuse such a write over stored content. `_persistMarkupDoc` has used the same test for a while;
 * the note path now does too.
 */
const EMPTY_DOC_STATE_MAX_BYTES = 2;

// ─── Configuration constants ────────────────────────────────────────────────

/** How often (ms) to auto-persist dirty docs while clients are connected. */
const DEBOUNCE_MS = 5000;

/** Default workspace name created on first boot if none exists. */
const DEFAULT_WORKSPACE_NAME = 'default';

/**
 * Maximum time (ms) to wait for a Redis operation before giving up.
 * Since maxRetriesPerRequest is null (commands queue forever), we apply our
 * own timeout so persistence is never blocked by an unreachable Redis.
 */
const REDIS_TIMEOUT_MS = 3000;

// ─── XML fragment walker (reference extraction) ─────────────────────────────

/**
 * Walks a Y.XmlFragment and returns all Reference nodes (atom inline elements
 * stored by y-prosemirror for the TipTap `reference` node type).
 *
 * y-prosemirror serializes ProseMirror nodes as Y.XmlElement with the node's
 * type name as the tag name and ProseMirror attrs as XML attributes.
 *
 * @param {import('yjs').XmlFragment} fragment
 * @returns {{ nodeId: string, targetType: string, targetId: string, label: string }[]}
 */
/**
 * Walks a Y.XmlFragment collecting reference nodes.
 * Each result includes a `listContext` field indicating whether the reference
 * sits inside a task/list item — used to distinguish assignments from mentions.
 *
 * @param {import('yjs').XmlFragment} fragment
 * @returns {{ nodeId: string, targetType: string, targetId: string, label: string, listContext: 'taskItem'|'listItem'|null }[]}
 */
const _BLOCK_NODE_NAMES = new Set(['paragraph', 'heading', 'taskItem', 'listItem', 'blockquote']);

/**
 * Extract plain text from a Yjs node, substituting reference atoms with "@label".
 * Uses toDelta() on XmlText to avoid mark-formatting artifacts (e.g. <strike>).
 */
function _getPlainText(node) {
	if (node instanceof Y.XmlText) {
		try {
			return node.toDelta().reduce((acc, op) => {
				return acc + (typeof op.insert === 'string' ? op.insert : '');
			}, '');
		} catch {
			return node.toString();
		}
	}
	if (node instanceof Y.XmlElement) {
		if (node.nodeName === 'reference') return `@${node.getAttribute('label') || ''}`;
		if (node.nodeName === 'hardBreak') return '\n';
		return node.toArray().map(_getPlainText).join('');
	}
	return '';
}

/**
 * The Yjs clients that wrote a reference: the one that created the element, and the ones that set
 * what it points at. y-prosemirror writes all of them in one transaction, so a chip somebody placed
 * normally has a single client here. One whose target was later rewritten by someone else has two,
 * and isn't credited to anybody (YjsPersistenceAdapter._authorOfReference).
 *
 * `_item` and `_map` are Yjs internals, but they are how Yjs itself records authorship: every
 * struct's id is (client, clock), and the client is fixed by whoever made it.
 *
 * @param {import('yjs').XmlElement} element
 * @returns {number[] | null}
 */
function _referenceAuthorClients(element) {
	const created = element && element._item && element._item.id ? element._item.id.client : null;
	if (created == null) return null;
	const clients = new Set([created]);
	for (const key of ['id', 'type', 'nodeId', 'nodeid']) {
		const attr = element._map ? element._map.get(key) : null;
		if (attr && attr.id) clients.add(attr.id.client);
	}
	return Array.from(clients);
}

/**
 * Walk a Y.XmlFragment and return all reference nodes found.
 * Each result includes nodeId, targetType, targetId, label, listContext, editRole, and excerpt.
 * The excerpt uses the text immediately BEFORE the reference within the same block,
 * so long paragraphs with mentions at the end show useful context rather than the start.
 */
function _walkXmlFragmentForReferences(fragment) {
	const refs = [];

	function walk(node, context) {
		if (!(node instanceof Y.XmlElement)) return;
		const name = node.nodeName;

		let childContext = context;
		if (name === 'taskItem') childContext = 'taskItem';
		else if (name === 'listItem') childContext = 'listItem';

		if (_BLOCK_NODE_NAMES.has(name)) {
			// Walk this block's inline children in order, accumulating text before each reference.
			let textBefore = '';
			for (const child of node.toArray()) {
				if (child instanceof Y.XmlElement && child.nodeName === 'reference') {
					const nodeId = child.getAttribute('nodeId') || child.getAttribute('nodeid') || '';
					const targetType = child.getAttribute('type') || '';
					const targetId = child.getAttribute('id') || '';
					const label = child.getAttribute('label') || '';
					const editRole = child.getAttribute('editRole') || child.getAttribute('editrole') || 'EDITOR';
					// Excerpt = last ≤200 chars of block text before this reference
					const trimmed = textBefore.trim();
					const excerpt = trimmed.length > 0 ? trimmed.slice(-200) : null;
					if (nodeId && targetId && (targetType === 'note' || targetType === 'user')) {
						refs.push({ nodeId, targetType, targetId, label, listContext: childContext, editRole, excerpt, authorClients: _referenceAuthorClients(child) });
					}
					textBefore += `@${label}`;
				} else if (child instanceof Y.XmlElement && _BLOCK_NODE_NAMES.has(child.nodeName)) {
					// Nested block (e.g. listItem inside a blockquote)
					walk(child, childContext);
				} else {
					textBefore += _getPlainText(child);
				}
			}
		} else {
			// Non-block container (doc, bulletList, orderedList, etc.): recurse into children.
			for (const child of node.toArray()) walk(child, childContext);
		}
	}

	for (const child of fragment.toArray()) walk(child, null);
	return refs;
}

/**
 * Walk all checklist item rich-content fragments in the doc and collect references.
 * Checklist items are stored as Y.Map inside a Y.Array at key 'checklist'.
 * Each item's rich content is a Y.XmlFragment at key 'contentRich'.
 */
function _walkChecklistForReferences(yDoc) {
	const refs = [];
	try {
		const items = yDoc.getArray('checklist');
		if (!items || items.length === 0) return refs;
		for (const item of items.toArray()) {
			if (!item || typeof item.get !== 'function') continue;
			const fragment = item.get('contentRich');
			if (!(fragment instanceof Y.XmlFragment)) continue;
			const itemRefs = _walkXmlFragmentForReferences(fragment);
			// Fall back to the plain-text 'text' field as the excerpt if the rich
			// walker did not capture block context (top-level fragment nodes)
			const itemText = String(item.get('text') || '').trim().slice(0, 200) || null;
			for (const ref of itemRefs) {
				refs.push({ ...ref, excerpt: ref.excerpt || itemText, listContext: 'taskItem' });
			}
		}
	} catch {
		// non-fatal — continue without checklist refs
	}
	return refs;
}

// ─── Adapter class ──────────────────────────────────────────────────────────

/**
 * Wraps a Redis promise with a timeout. If the operation doesn't complete
 * within `ms` milliseconds, the returned promise rejects with a timeout error.
 * This prevents the server from hanging when Redis is unreachable and commands
 * are queued indefinitely in the ioredis offline queue.
 *
 * @template T
 * @param {Promise<T>} promise — Redis command promise.
 * @param {number} ms — Timeout in milliseconds.
 * @returns {Promise<T>}
 */
function withTimeout(promise, ms) {
	let timer;
	const timeout = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error('Redis operation timed out')), ms);
	});
	return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

class YjsPersistenceAdapter {
	/**
	 * @param {import('@prisma/client').PrismaClient} prisma — Prisma client instance.
	 * @param {object} [options]
	 * @param {import('ioredis').Redis | null} [options.redis] — Optional ioredis instance.
	 * @param {string} [options.workspaceName] — Workspace name (default: "default").
	 * @param {number} [options.debounceMs] — Auto-save interval in ms (default: 2000).
	 */
	constructor(prisma, options = {}) {
		/** @type {import('@prisma/client').PrismaClient} */
		this._prisma = prisma;

		/** @type {import('ioredis').Redis | null} */
		this._redis = options.redis || null;

		/** @type {string} */
		this._workspaceName = options.workspaceName || DEFAULT_WORKSPACE_NAME;
		/** @type {Promise<string> | null} the lookup in _ensureWorkspace, while it runs */
		this._ensureWorkspacePromise = null;

		/** @type {number} */
		this._debounceMs = options.debounceMs ?? DEBOUNCE_MS;

		/**
		 * Cached workspace ID (UUID). Resolved lazily on first use via
		 * _ensureWorkspace(). Once resolved, all subsequent calls skip the DB lookup.
		 * @type {string | null}
		 */
		this._workspaceId = null;
		/**
		 * Per-room workspace mapping. Populated by the WebSocket auth layer
		 * before calling setupWSConnection so persistence always writes into
		 * the correct tenant.
		 * @type {Map<string, string>}
		 */
		this._docWorkspaceId = new Map();

		/**
		 * Debounce timers for auto-persistence. Keyed by Yjs room name (docName).
		 * Each timer flushes the current doc state to PostgreSQL after DEBOUNCE_MS
		 * of inactivity (reset on every incoming update).
		 * @type {Map<string, ReturnType<typeof setTimeout>>}
		 */
		this._debounceTimers = new Map();

		/**
		 * Tracks Y.Doc instances that have been bound (loaded from DB) and are
		 * currently active in memory. Used by the debounce-flush logic to access
		 * the doc when the timer fires.
		 * @type {Map<string, import('yjs').Doc>}
		 */
		this._activeDocs = new Map();

		/**
		 * Last persisted state vector per room. Used to skip no-op writes when
		 * open/close lifecycle hooks fire without semantic document changes.
		 * @type {Map<string, Buffer>}
		 */
		this._lastPersistedStateVector = new Map();

		/**
		 * How each room's bindState went: { startedAt, source, bytes, error }.
		 *
		 * Exists so the empty-document guard in _persistDoc can say whether a doc was emptied
		 * AFTER loading or never loaded at all. Those are different bugs with no overlap in where
		 * you would look, and the refusal could not previously tell them apart.
		 * @type {Map<string, { startedAt: number, source: string, bytes: number, error: string|null }>}
		 */
		this._bindOutcome = new Map();

		/** Empty writes refused per room, so a loop reads as a loop rather than a one-off. */
		this._emptyRefusalCounts = new Map();

		/**
		 * Who each Yjs client in a room belongs to, learned from the signed-in connection that
		 * delivered that client's changes (_recordUpdateAuthor). null means two different people's
		 * connections sent changes under the same client id, so it can't be credited to either.
		 *
		 * This replaced "the last person to send any change before the save", which credited one
		 * person with another's @mention whenever two people were in a note. That mattered once a
		 * mention could only invite someone if its author was allowed to share the note.
		 * @type {Map<string, Map<number, string | null>>}
		 */
		this._docClientOwners = new Map();

		/**
		 * The userId behind a transaction origin, which for changes from a client is its WebSocket.
		 * Supplied by server.js, which knows who each socket signed in as.
		 * @type {((origin: unknown) => string | null) | null}
		 */
		this._connectionUserId = typeof options.connectionUserId === 'function' ? options.connectionUserId : null;

		/**
		 * Whether a user may share a note (the same check as the Share box). Supplied by server.js.
		 * Without it, no mention ever invites anybody.
		 * @type {((userId: string, docName: string) => Promise<boolean>) | null}
		 */
		this._canShareNote = typeof options.canShareNote === 'function' ? options.canShareNote : null;

		/**
		 * Mention notifications deferred until the last client disconnects from the
		 * room. Keyed by docName → nodeId → mention payload. Mentions that are added
		 * and then removed before the editor closes never leave this map and therefore
		 * never produce an activity, inbox card, or push notification.
		 * @type {Map<string, Map<string, object>>}
		 */
		this._pendingMentionNotifications = new Map();

		/**
		 * Optional callback fired after an activity is successfully emitted. Receives
		 * the list of target user IDs so the caller can push a real-time notification
		 * (e.g. via the workspace metadata WS channel).
		 * @type {((payload: { targetUserIds: string[] }) => void) | null}
		 */
		this._onActivityEmitted = typeof options.onActivityEmitted === 'function'
			? options.onActivityEmitted
			: null;

		/**
		 * Optional async callback fired after a mention invitation is created
		 * (non-access users only). Kept for legacy compatibility.
		 * @type {((payload: { targetUserId: string; actorId: string | null; docId: string; noteTitle: string | null; mentionExcerpt: string | null; editRole: string }) => Promise<void>) | null}
		 */
		this._onMentionInvitationCreated = typeof options.onMentionInvitationCreated === 'function'
			? options.onMentionInvitationCreated
			: null;
		/**
		 * Optional async callback fired after any mention activity is emitted,
		 * regardless of whether the target already has access. Used to send push
		 * notifications to all mentioned users (including existing collaborators).
		 * @type {((payload: { targetUserId: string; actorId: string | null; docId: string; noteTitle: string | null; mentionExcerpt: string | null; editRole: string }) => Promise<void>) | null}
		 */
		this._onMentionNotification = typeof options.onMentionNotification === 'function'
			? options.onMentionNotification
			: null;
		/** @type {((payload: { revokedUserIds: string[] }) => void) | null} */
		this._onMentionRevoked = typeof options.onMentionRevoked === 'function'
			? options.onMentionRevoked
			: null;
	}

	/**
	 * Note which person each Yjs client in this update belongs to, from the connection it came in
	 * on. A client id claimed by two different people is marked null and credited to nobody, so a
	 * crafted update can't borrow somebody else's id to pass a mention off as theirs.
	 *
	 * @param {string} docName
	 * @param {Uint8Array} update
	 * @param {unknown} origin
	 */
	_recordUpdateAuthor(docName, update, origin) {
		if (!this._connectionUserId || origin == null) return;
		const userId = this._connectionUserId(origin);
		if (!userId) return;
		let meta;
		try {
			meta = Y.parseUpdateMeta(update);
		} catch {
			return;
		}
		let owners = this._docClientOwners.get(docName);
		if (!owners) {
			owners = new Map();
			this._docClientOwners.set(docName, owners);
		}
		for (const client of meta.to.keys()) {
			const known = owners.get(client);
			if (known === undefined) owners.set(client, userId);
			else if (known !== null && known !== userId) owners.set(client, null);
		}
	}

	/**
	 * The person who placed a reference, or null when nobody can be credited with it: its clients
	 * were never seen on a signed-in connection (an import, or changes from before a restart), or
	 * they belong to different people (a chip whose target someone else rewrote).
	 *
	 * @param {string} docName
	 * @param {{ authorClients?: number[] | null }} ref
	 * @returns {string | null}
	 */
	_authorOfReference(docName, ref) {
		const owners = this._docClientOwners.get(docName);
		if (!owners || !Array.isArray(ref.authorClients) || ref.authorClients.length === 0) return null;
		let author = null;
		for (const client of ref.authorClients) {
			const userId = owners.get(client);
			if (!userId) return null;
			if (author && author !== userId) return null;
			author = userId;
		}
		return author;
	}

	// ─── Public API (y-websocket persistence interface) ───────────────────────

	/**
	 * Called by y-websocket when the first client connects to a room.
	 * Loads the persisted binary state from PostgreSQL (or Redis cache) and
	 * applies it to the provided Y.Doc. Also registers a debounced update
	 * listener for automatic periodic persistence.
	 *
	 * @param {string} docName — Yjs room name (e.g. noteId or "__notes_registry__").
	 * @param {import('yjs').Doc} yDoc — The in-memory Yjs document to hydrate.
	 * @returns {Promise<void>}
	 */
	async bindState(docName, yDoc) {
		// Markup rooms have no workspace; resolving one here would fall back to the legacy default workspace.
		if (isMarkupRoomName(docName)) return this._bindMarkupState(docName, yDoc);
		// An encrypted room is never a Yjs document on the server (plan decision 14): its document row is
		// an empty anchor and its content lives in encrypted_room. The /yjs upgrade already refuses these;
		// this is the lock behind that door. Throwing marks the room failed in server.js, which then
		// neither serves it nor saves it.
		await assertRoomNotEncrypted(this._prisma, docName, 'open this note as a plain document');
		const workspaceId = await this._workspaceIdForDocName(docName);

		// Track the active doc for debounced writes.
		this._activeDocs.set(docName, yDoc);

		/**
		 * How this room's load went, kept for the empty-document guard further down.
		 *
		 * If that guard ever fires, the only question worth answering is whether the document was
		 * emptied AFTER loading or never loaded at all - completely different bugs, and there is a
		 * live path to the second one a few lines below, where a failed PostgreSQL read
		 * deliberately does not throw and leaves the doc empty. Without this the refusal can say
		 * what it stopped but not what caused it.
		 */
		this._bindOutcome.set(docName, { startedAt: Date.now(), source: 'pending', bytes: 0, error: null });

		// ── Attempt Redis cache load first (fast path) ───────────────────────
		logEvent('YJS_BIND_STATE', { ...getRoomDebugContext(docName), event: 'bind-start' });

		let loaded = false;
		if (this._redis) {
			try {
				const cached = await withTimeout(
					this._redis.getBuffer(this._redisKey(docName, workspaceId)),
					REDIS_TIMEOUT_MS
				);
				if (cached && cached.length > 0) {
					Y.applyUpdate(yDoc, new Uint8Array(cached));
					loaded = true;
					this._bindOutcome.set(docName, { startedAt: Date.now(), source: 'redis', bytes: cached.length, error: null });
					logEvent('YJS_BIND_STATE', { ...getRoomDebugContext(docName), event: 'redis-cache-hit', bytes: cached.length });
					console.info(`[persist] loaded from Redis cache: room=${docName}`);
				}
			} catch (err) {
				// Redis failure is non-fatal — fall through to PostgreSQL.
				console.warn(`[persist] Redis read failed for room=${docName}:`, err.message);
			}
		}

		// ── PostgreSQL load (authoritative source) ───────────────────────────
		if (!loaded) {
			try {
				// PostgreSQL is the authoritative source of truth; Redis is just a cache.
				// Multi-tenant: always scope reads to the authenticated workspace.
				let row = await this._prisma.document.findFirst({
					where: { docId: docName, workspaceId },
					select: { id: true, state: true, stateVector: true, docId: true },
				});

				// Backward-compat: legacy installs stored un-namespaced docIds.
				// If the current docName looks like "<workspaceId>:<rawDocId>" and no
				// row exists yet, attempt to load the rawDocId and migrate it in-place.
				if (!row) {
					const idx = docName.indexOf(':');
					if (idx > 0) {
						// Backward-compat: earlier builds accidentally double-namespaced room IDs
						// ("<ws>:<ws>:<docId>"). If a row exists under the double-id, migrate it
						// to the canonical single-namespaced id.
						const doubleDocId = `${workspaceId}:${docName}`;
						const double = await this._prisma.document.findFirst({
							where: { docId: doubleDocId, workspaceId },
							select: { id: true, state: true, stateVector: true },
						});
						if (double && double.state && double.state.length > 0) {
							try {
								await this._prisma.document.update({
									where: { id: double.id },
									data: { docId: docName },
								});
								row = { id: double.id, state: double.state, stateVector: double.stateVector, docId: docName };
								console.info(`[persist] migrated double docId: ${doubleDocId} -> ${docName}`);
							} catch {
								// If it can't be migrated (unique constraint), ignore and fall through.
							}
						}

						const legacyDocId = docName.slice(idx + 1);
						if (legacyDocId) {
							const legacy = await this._prisma.document.findFirst({
								where: { docId: legacyDocId, workspaceId },
								select: { id: true, state: true, stateVector: true },
							});
							if (legacy && legacy.state && legacy.state.length > 0) {
								// Migrate by renaming docId to the namespaced value.
								await this._prisma.document.update({
									where: { id: legacy.id },
									data: { docId: docName },
								});
								row = { id: legacy.id, state: legacy.state, stateVector: legacy.stateVector, docId: docName };
								console.info(`[persist] migrated legacy docId: ${legacyDocId} -> ${docName}`);
							}
						}
					}
				}
				if (row && row.state && row.state.length > 0) {
					Y.applyUpdate(yDoc, new Uint8Array(row.state));
					if (row.stateVector && row.stateVector.length > 0) {
						this._lastPersistedStateVector.set(docName, Buffer.from(row.stateVector));
					}
					loaded = true;
					this._bindOutcome.set(docName, { startedAt: Date.now(), source: 'postgres', bytes: row.state.length, error: null });
					logEvent('YJS_BIND_STATE', { ...getRoomDebugContext(docName), event: 'db-read', bytes: row.state.length });
					console.info(`[persist] loaded from PostgreSQL: room=${docName} bytes=${row.state.length}`);

					// Warm the Redis cache so subsequent loads are faster.
					if (this._redis) {
						this._cacheToRedis(docName, workspaceId, row.state).catch(() => {});
					}
				}
			} catch (err) {
				console.error(`[persist] PostgreSQL read failed for room=${docName}:`, err.message);
				/**
				 * THROW. This used to carry on - "let the doc start empty and sync from clients" -
				 * which leaves an empty in-memory document while the real content sits in the row.
				 * That is the exact state behind 23 notes being blanked, and one dropped
				 * connection is enough to produce it.
				 *
				 * The empty-document guard catches the fully-empty write. It cannot catch the
				 * worse version: clients connect to the empty room, sync their own partial state
				 * into it, and the result is a plausible-looking document that no byte test will
				 * ever refuse.
				 *
				 * A room that will not open is a visible, recoverable failure - the client
				 * reconnects with backoff and the user waits a moment longer. Silent divergence is
				 * neither visible nor recoverable.
				 */
				this._bindOutcome.set(docName, {
					startedAt: Date.now(),
					source: 'read-failed',
					bytes: 0,
					error: err && err.message ? String(err.message).slice(0, 200) : 'unknown',
				});
				throw err;
			}
		}

		if (!loaded) {
			const outcome = this._bindOutcome.get(docName);
			// Only downgrade to 'empty' if nothing already explained the miss. A read that FAILED
			// is a different story from a room that genuinely had nothing stored, and conflating
			// them would throw away the more interesting of the two.
			if (!outcome || outcome.source === 'pending') {
				this._bindOutcome.set(docName, { startedAt: Date.now(), source: 'empty', bytes: 0, error: null });
			}
			logEvent('YJS_BIND_STATE', { ...getRoomDebugContext(docName), event: 'hydrate-miss' });
			console.info(`[persist] no stored state for room=${docName} workspaceId=${workspaceId} — starting fresh`);
		}

		logEvent('YJS_BIND_STATE', { ...getRoomDebugContext(docName), event: 'bind-end', loaded });

		// ── Register debounced update listener ───────────────────────────────
		// Every time the doc is modified, reset the debounce timer. When it
		// fires, the current state is flushed to PostgreSQL + Redis.
		const onUpdate = (_update, _origin) => {
			logEvent('YJS_UPDATE', {
				...getRoomDebugContext(docName),
				event: 'server-doc-update',
				updateBytes: _update ? _update.length ?? _update.byteLength ?? 0 : 0,
				origin: _origin != null ? String(_origin) : null,
			});
			this._recordUpdateAuthor(docName, _update, _origin);
			this._scheduleDebouncedWrite(docName);
		};
		yDoc.on('update', onUpdate);

		// Store cleanup reference so writeState can detach the listener.
		yDoc.__fnPersistCleanup = () => {
			yDoc.off('update', onUpdate);
		};
	}

	/**
	 * Called by y-websocket when the last client disconnects from a room.
	 * Performs a final flush of the doc state to PostgreSQL + Redis, cancels
	 * any pending debounce timer, and removes the doc from the active set.
	 *
	 * @param {string} docName — Yjs room name.
	 * @param {import('yjs').Doc} yDoc — The in-memory Yjs document to persist.
	 * @returns {Promise<void>}
	 */
	async writeState(docName, yDoc) {
		// Cancel any pending debounce — we'll write immediately.
		this._clearDebounce(docName);

		// Detach the update listener registered in bindState.
		if (typeof yDoc.__fnPersistCleanup === 'function') {
			yDoc.__fnPersistCleanup();
			delete yDoc.__fnPersistCleanup;
		}

		// Flush to durable storage.
		await this._persistDoc(docName, yDoc);

		// Markup rooms have no mentions, references or workspace to clean up after.
		if (isMarkupRoomName(docName)) {
			this._activeDocs.delete(docName);
			this._lastPersistedStateVector.delete(docName);
			this._bindOutcome.delete(docName);
			this._docClientOwners.delete(docName);
			if (this._markupLoadFailed) this._markupLoadFailed.delete(docName);
			return;
		}

		// _persistDoc fires _syncEntityReferences fire-and-forget so it never
		// delays document saves. For the final disconnect write we need the ref
		// sync fully committed before flushing notifications, so we await it
		// explicitly here. The call is idempotent — if the debounced write already
		// ran, added/removed sets are both empty and it returns immediately.
		const _finalWorkspaceId = this._docWorkspaceId.get(docName);
		if (_finalWorkspaceId) {
			await this._syncEntityReferences(docName, yDoc, _finalWorkspaceId).catch((err) => {
				console.warn('[references] final ref sync failed:', err.message);
			});
		}

		// Fire all mention notifications that were deferred during this editing
		// session. Must run before _docWorkspaceId is cleaned up.
		await this._flushPendingMentionNotifications(docName, yDoc).catch((err) => {
			console.warn('[references] flush pending notifications failed:', err.message);
		});

		// Remove from active tracking. Authorship goes too: the next copy of this room starts from
		// the saved state, and every reference in it was synced (and flushed) just above.
		this._activeDocs.delete(docName);
		this._docWorkspaceId.delete(docName);
		this._lastPersistedStateVector.delete(docName);
		this._bindOutcome.delete(docName);
		this._docClientOwners.delete(docName);
	}

	/**
	 * bindState for a PDF markup room ("markup:<versionId>"). Markup lives in its own table keyed by
	 * document version: no workspace scoping (the WebSocket layer already checked access through the
	 * document's note) and no Redis cache (markup rooms open far less often than notes).
	 *
	 * If the saved state can't be read, the room is never written back. Otherwise the first client to
	 * connect would sync its own (possibly partial) copy into an empty server doc, and the next save
	 * would overwrite everyone's markup with it.
	 *
	 * @param {string} docName
	 * @param {import('yjs').Doc} yDoc
	 */
	async _bindMarkupState(docName, yDoc) {
		this._activeDocs.set(docName, yDoc);
		const versionId = parseMarkupRoomName(docName);
		if (versionId) {
			try {
				const saved = await loadMarkupState(this._prisma, versionId);
				if (saved) {
					Y.applyUpdate(yDoc, new Uint8Array(saved.state));
					if (saved.stateVector) this._lastPersistedStateVector.set(docName, Buffer.from(saved.stateVector));
					console.info(`[persist] loaded markup: room=${docName} bytes=${saved.state.length}`);
				}
			} catch (err) {
				if (!this._markupLoadFailed) this._markupLoadFailed = new Set();
				this._markupLoadFailed.add(docName);
				console.error(`[persist] markup read failed for room=${docName}; not saving this room until it reopens:`, err.message);
			}
		}
		const onUpdate = () => this._scheduleDebouncedWrite(docName);
		yDoc.on('update', onUpdate);
		yDoc.__fnPersistCleanup = () => {
			yDoc.off('update', onUpdate);
		};
	}

	/**
	 * _persistDoc for a PDF markup room: upsert into note_document_markup.
	 *
	 * @param {string} docName
	 * @param {import('yjs').Doc} yDoc
	 */
	async _persistMarkupDoc(docName, yDoc) {
		const versionId = parseMarkupRoomName(docName);
		if (!versionId || (this._markupLoadFailed && this._markupLoadFailed.has(docName))) return;
		const state = Buffer.from(Y.encodeStateAsUpdate(yDoc));
		const stateVector = Buffer.from(Y.encodeStateVector(yDoc));
		const previousStateVector = this._lastPersistedStateVector.get(docName);
		if (previousStateVector && previousStateVector.equals(stateVector)) return;
		// Someone opened a document and nobody drew anything: no row for an empty doc.
		if (!previousStateVector && state.length <= 2) return;
		try {
			await saveMarkupState(this._prisma, versionId, state, stateVector);
			this._lastPersistedStateVector.set(docName, stateVector);
			console.info(`[persist] saved markup: room=${docName} bytes=${state.length}`);
		} catch (err) {
			// Most likely the version was deleted while the room was open, taking its markup with it.
			console.error(`[persist] markup write failed for room=${docName}:`, err.message);
		}
	}

	/**
	 * Registers a workspaceId for a given Yjs room name.
	 * Call this before setupWSConnection so bindState/writeState are scoped.
	 *
	 * @param {string} docName
	 * @param {string} workspaceId
	 */
	registerDocWorkspace(docName, workspaceId) {
		if (!docName || !workspaceId) return;
		this._docWorkspaceId.set(docName, workspaceId);
	}

	// ─── Workspace management ─────────────────────────────────────────────────

	/**
	 * Ensures the target workspace exists in PostgreSQL and returns its UUID.
	 * On first call, creates the workspace row if it doesn't exist yet
	 * (idempotent upsert). Subsequent calls return the cached ID immediately.
	 *
	 * @returns {Promise<string>} Workspace UUID.
	 */
	async _ensureWorkspace() {
		if (this._workspaceId) return this._workspaceId;
		// One lookup at a time: several rooms can ask at start-up, and with no unique name to upsert
		// on (names are unique per owner, and this one has no owner) two could each make one.
		if (!this._ensureWorkspacePromise) {
			this._ensureWorkspacePromise = (async () => {
				// The server's own workspace has no owner. Look for exactly that: a person's workspace
				// that happens to share its name must never be taken for it.
				const existing = await this._prisma.workspace.findFirst({
					where: { name: this._workspaceName, ownerUserId: null },
					orderBy: { createdAt: 'asc' },
					select: { id: true },
				});
				const workspace = existing || await this._prisma.workspace.create({
					data: { name: this._workspaceName },
					select: { id: true },
				});
				this._workspaceId = workspace.id;
				console.info(`[persist] workspace="${this._workspaceName}" id=${this._workspaceId}`);
				return this._workspaceId;
			})().catch((err) => {
				this._ensureWorkspacePromise = null;
				throw err;
			});
		}
		return this._ensureWorkspacePromise;
	}

	/**
	 * Resolves workspaceId for a given docName.
	 *
	 * Multi-tenant mode: the WebSocket auth layer registers a workspaceId.
	 * Legacy mode: falls back to the adapter's single configured workspace.
	 *
	 * @param {string} docName
	 */
	async _workspaceIdForDocName(docName) {
		const mapped = this._docWorkspaceId.get(docName);
		if (mapped) return mapped;
		return this._ensureWorkspace();
	}

	/**
	 * Returns the resolved workspace ID (or null if not yet resolved).
	 * Useful for REST endpoints that need the workspace UUID.
	 *
	 * @returns {string | null}
	 */
	getWorkspaceId() {
		return this._workspaceId;
	}

	// ─── Core persistence logic ───────────────────────────────────────────────

	/**
	 * Serializes the Y.Doc to binary and writes it to PostgreSQL (upsert).
	 * Also refreshes the Redis cache if available.
	 *
	 * @param {string} docName — Yjs room name.
	 * @param {import('yjs').Doc} yDoc — The document to persist.
	 * @returns {Promise<void>}
	 */
	async _persistDoc(docName, yDoc) {
		if (isMarkupRoomName(docName)) return this._persistMarkupDoc(docName, yDoc);
		// Every save comes through here (debounce, last disconnect, shutdown sweep). An encrypted room
		// can't be bound in the first place (bindState), so reaching this is a bug: refuse loudly
		// rather than write plaintext (the database trigger would refuse it too).
		if (await isRoomEncrypted(this._prisma, docName)) {
			console.error(`[persist] refused to save encrypted room ${docName} as plaintext`);
			return;
		}
		const workspaceId = await this._workspaceIdForDocName(docName);

		/**
		 * Never write back a document whose saved copy failed to load.
		 *
		 * The guarantee lives here rather than only at the connection layer, because this is where
		 * data actually becomes permanent - a debounced write, a last-disconnect flush or a
		 * shutdown sweep all arrive through this one function. Whatever is in memory for a
		 * poisoned room is at best incomplete, and overwriting good stored content with it is the
		 * whole failure mode being closed off.
		 */
		const bindOutcome = this._bindOutcome.get(docName);
		if (bindOutcome && bindOutcome.source === 'read-failed') {
			console.error(
				`[persist] REFUSED to write room=${docName} — its stored copy never loaded`
				+ ` (${bindOutcome.error}). Whatever is in memory is incomplete; the row is left alone.`
			);
			logEvent('YJS_PERSIST_REFUSED_UNLOADED', {
				...getRoomDebugContext(docName),
				event: 'refused-unloaded-write',
				bindError: bindOutcome.error,
			});
			return;
		}

		// Encode the full document state as a single binary blob.
		const state = Buffer.from(Y.encodeStateAsUpdate(yDoc));
		const stateVector = Buffer.from(Y.encodeStateVector(yDoc));
		const previousStateVector = this._lastPersistedStateVector.get(docName);
		if (previousStateVector && previousStateVector.equals(stateVector)) {
			logEvent('YJS_PERSIST', { ...getRoomDebugContext(docName), event: 'skip-noop', bytes: state.length });
			return;
		}

		// ─── An EMPTY document must never overwrite stored content ───────────────────────
		//
		// This is a data-loss guard, added after 23 notes in one workspace were blanked inside a
		// 27-second window: `state` went to 2 bytes and `stateVector` with it, while the registry
		// still held their titles. Confirmed by audit; every other workspace was untouched.
		//
		// Whatever leaves an empty doc in memory (still unknown — see below), THIS is the line
		// that made it permanent, because the upsert below faithfully writes it over the real
		// bytes. `_persistMarkupDoc` already refuses exactly this case; the note path never did.
		//
		// **Why 2 bytes is a safe test, and not merely a heuristic:** Yjs keeps deletions as
		// tombstones, so a note the user emptied by hand still encodes to a LARGE state. A
		// 2-byte state is not "a note whose content was deleted", it is "a document that never
		// held anything". So this cannot refuse a legitimate write — an emptied note, a new note,
		// and a never-used room are all distinguishable from it.
		//
		// A permanent delete removes the row (see the delete tombstones in server.js); it does
		// not come through here as an empty write.
		if (state.length <= EMPTY_DOC_STATE_MAX_BYTES) {
			const existing = await this._prisma.document
				.findUnique({ where: { docId: docName }, select: { state: true } })
				.catch(() => null);
			const storedBytes = existing && existing.state ? existing.state.length : 0;
			if (storedBytes > EMPTY_DOC_STATE_MAX_BYTES) {
				const bind = this._bindOutcome.get(docName) || null;
				const refusals = (this._emptyRefusalCounts.get(docName) || 0) + 1;
				this._emptyRefusalCounts.set(docName, refusals);
				// A read-failed room never reaches here - the unloaded-write guard above returns
				// first - so that case is deliberately absent rather than listed and unreachable.
				const diagnosis = !bind
					? 'NEVER BOUND — this doc was never loaded by this adapter, so something is persisting a document it never hydrated'
					: bind.source === 'empty'
						? 'LOADED EMPTY — bindState found no stored state, yet the row has content now, so the row was written between bind and here'
						: `LOADED OK from ${bind.source} (${bind.bytes} bytes) — the doc HAD content and lost it afterwards; look at what clears root types`;
				// Loud on purpose. This is the trap that turns an unreproducible mystery into a
				// caught event — and the line below is the whole point of it: it says whether the
				// document was emptied AFTER loading or never loaded at all, which are completely
				// different bugs with no overlap in where you would look.
				console.error(
					`[persist] REFUSED to overwrite ${storedBytes} stored bytes with an EMPTY document`
					+ ` — room=${docName}`
					+ `\n  diagnosis   : ${diagnosis}`
					+ `\n  bind        : ${bind ? `${bind.source} ${bind.bytes}B, ${Date.now() - bind.startedAt}ms ago` : 'no record'}`
					+ `\n  connections : ${yDoc && yDoc.conns ? yDoc.conns.size : 'unknown'}`
					+ `\n  clientID    : ${yDoc ? yDoc.clientID : 'unknown'}`
					+ `\n  refusals    : ${refusals} for this room`
					+ `\n  Stored content preserved. Please report this whole block.`
				);
				logEvent('YJS_PERSIST_REFUSED_EMPTY', {
					...getRoomDebugContext(docName),
					event: 'refused-empty-overwrite',
					storedBytes,
					incomingBytes: state.length,
					bindSource: bind ? bind.source : 'none',
					bindBytes: bind ? bind.bytes : 0,
					bindError: bind ? bind.error : null,
					msSinceBind: bind ? Date.now() - bind.startedAt : null,
					connections: yDoc && yDoc.conns ? yDoc.conns.size : null,
					refusals,
				});
				return;
			}
		}

		try {
			// Single upsert eliminates the separate findUnique pre-check.
			// The unique constraint on docId prevents duplicates. The update
			// path only touches state/stateVector. If the document belongs to
			// a different workspace (shouldn't happen in normal usage), the
			// workspaceId column keeps its original value and the state is
			// still safely updated — the cross-workspace scenario is a bug
			// in room registration, not a security boundary.
			await this._prisma.document.upsert({
				where: { docId: docName },
				update: { state, stateVector },
				create: { workspaceId, docId: docName, state, stateVector },
			});
			logEvent('YJS_PERSIST', { ...getRoomDebugContext(docName), event: 'db-upsert', bytes: state.length });
			this._lastPersistedStateVector.set(docName, Buffer.from(stateVector));
			console.info(`[persist] saved to PostgreSQL: room=${docName} bytes=${state.length}`);

			// Best-effort entity reference sync (mention detection). Runs after the
			// primary persist so it never blocks or rolls back document saves.
			this._syncEntityReferences(docName, yDoc, workspaceId).catch(() => {});
		} catch (err) {
			console.error(`[persist] PostgreSQL write failed for room=${docName}:`, err.message);
			// Non-fatal: the doc is still in memory and will be retried on next debounce.
		}

		// Refresh Redis cache (best-effort, non-blocking).
		if (this._redis) {
			this._cacheToRedis(docName, workspaceId, state).catch(() => {});
		}
	}

	// ─── Redis helpers ────────────────────────────────────────────────────────

	/**
	 * Constructs the Redis key for a given doc room name.
	 * Namespaced under `fn:yjs:<workspaceName>:<docName>`.
	 *
	 * **This key says nothing about WHICH INSTANCE wrote it, and that is a trap worth
	 * knowing about before you point two deployments at one Redis.** Clone a production
	 * database into a staging one — the obvious thing to do, since you want real data to
	 * test against — and both environments now have identical workspace and document ids,
	 * so these keys collide exactly. Staging's writes come back out of the cache as
	 * authoritative in production, with a 24-hour TTL to think about it. That is live note
	 * content, silently replaced.
	 *
	 * Selecting a different Redis *database number* does not save you either: it isolates
	 * keys, but pub/sub is instance-wide regardless, so `freemannotes:workspace:metadata`
	 * (server/workspaceMetadataEvents.js) still cross-broadcasts between the two.
	 *
	 * Until this grows a configurable prefix, the answer is a separate Redis per instance,
	 * or no Redis on the second one — it is only a cache, Postgres is the truth. Written up
	 * in CONTRIBUTING.md under "Running a staging container alongside production".
	 *
	 * @param {string} docName — Yjs room name.
	 * @param {string} [workspaceId] — Owning workspace; falls back to the adapter's own.
	 * @returns {string} Redis key string.
	 */
	_redisKey(docName, workspaceId) {
		return `fn:yjs:${workspaceId || this._workspaceName}:${docName}`;
	}

	/**
	 * Writes doc state to Redis with a 24-hour TTL.
	 * This is a best-effort cache — failure is logged but does not propagate.
	 *
	 * @param {string} docName — Yjs room name.
	 * @param {Buffer | Uint8Array} state — Binary doc state.
	 * @returns {Promise<void>}
	 */
	async _cacheToRedis(docName, workspaceId, state) {
		try {
			const key = this._redisKey(docName, workspaceId);
			// Store with 24-hour TTL. The TTL is a safety net — active docs are
			// refreshed on every debounced write, so the cache stays warm.
			await withTimeout(
				this._redis.set(key, Buffer.from(state), 'EX', 86400),
				REDIS_TIMEOUT_MS
			);
		} catch (err) {
			console.warn(`[persist] Redis write failed for room=${docName}:`, err.message);
		}
	}

	// ─── Entity reference sync ───────────────────────────────────────────────

	/**
	 * Extracts Reference nodes from the Yjs doc's XmlFragment, diffs against the
	 * EntityReference table, and emits mention activities for newly-added user
	 * references. Best-effort: exceptions are caught and logged, never propagated.
	 *
	 * Only runs for note docs (docName = "<workspaceId>:<noteId>"). Registry docs
	 * and docs whose noteId starts/ends with "__" are skipped.
	 *
	 * @param {string} docName
	 * @param {import('yjs').Doc} yDoc
	 * @param {string} workspaceId
	 */
	async _syncEntityReferences(docName, yDoc, workspaceId) {
		// "markup:<id>" has a colon like a note room; it isn't one.
		if (isMarkupRoomName(docName)) return;
		try {
			// Only process note docs, not registry docs.
			const colonIdx = docName.indexOf(':');
			if (colonIdx < 1) return;
			const noteId = docName.slice(colonIdx + 1);
			if (REGISTRY_SUFFIX_RE.test(noteId)) return;

			// Skip activity emission for pending-new drafts. The flag is cleared when
			// the user saves the note, at which point this handler will run again and
			// process any mentions that were added during the draft session.
			if (yDoc.getMap('metadata').get('pendingNew') === true) return;

			// Collect references from both the rich-text fragment and checklist items.
			const fragment = yDoc.getXmlFragment(RICH_TEXT_FRAGMENT_KEY);
			const richRefs = _walkXmlFragmentForReferences(fragment);
			const checklistRefs = _walkChecklistForReferences(yDoc);
			const freshRefs = [...richRefs, ...checklistRefs];

			// Load previously stored references for this doc.
			const stored = await this._prisma.entityReference.findMany({
				where: { sourceDocId: docName },
				select: { nodeId: true, targetType: true, targetId: true },
			});
			const storedByNodeId = new Map(stored.map((r) => [r.nodeId, r]));
			const freshByNodeId = new Map(freshRefs.map((r) => [r.nodeId, r]));

			// Compute added and removed sets.
			const added = freshRefs.filter((r) => !storedByNodeId.has(r.nodeId));
			const removedRefs = stored.filter((r) => !freshByNodeId.has(r.nodeId));
			const removedNodeIds = removedRefs.map((r) => r.nodeId);
			const removedUserRefs = removedRefs.filter((r) => r.targetType === 'user');

			// Nothing changed — skip all DB writes.
			if (added.length === 0 && removedNodeIds.length === 0) return;

			// Delete removed references.
			if (removedNodeIds.length > 0) {
				await this._prisma.entityReference.deleteMany({
					where: { sourceDocId: docName, nodeId: { in: removedNodeIds } },
				});

				if (removedUserRefs.length > 0) {
					// Cancel any pending (un-emitted) notifications for the removed refs.
					// These were added and then removed within the same editing session, so
					// no activity was ever emitted — nothing to revoke or archive.
					const pendingForDoc = this._pendingMentionNotifications.get(docName);
					const cancelledNodeIds = new Set();
					if (pendingForDoc) {
						for (const r of removedUserRefs) {
							if (pendingForDoc.has(r.nodeId)) {
								pendingForDoc.delete(r.nodeId);
								cancelledNodeIds.add(r.nodeId);
							}
						}
					}

					// Only revoke invitations and archive activities for mentions that were
					// already emitted in a prior editing session (not pending in this one).
					const emittedRemovedUserTargetIds = removedUserRefs
						.filter((r) => !cancelledNodeIds.has(r.nodeId))
						.map((r) => r.targetId);

					if (emittedRemovedUserTargetIds.length > 0) {
						await this._prisma.noteShareInvitation.updateMany({
							where: {
								docId: docName,
								inviteeUserId: { in: emittedRemovedUserTargetIds },
								source: 'mention',
								status: 'PENDING',
							},
							data: { status: 'REVOKED', revokedAt: new Date() },
						}).catch((err) => {
							console.warn(`[references] mention invitation revoke failed for ${docName}:`, err.message);
						});

						// Deleting the @mention chip revokes the invitation (above) but does NOT
						// touch the recipient's inbox card. It used to archive it, so an author
						// tidying up their own note silently deleted a notification out of
						// someone else's inbox — the one thing the inbox is not allowed to do.
						// "Alice mentioned you on Tuesday" stays true after Alice edits the
						// sentence; the card is a record of what happened, not a live mirror of
						// the note's current text.
						//
						// Note this only ever affected cards that were actually on screen. A
						// mention whose invitation is still unanswered is held at
						// visible: false anyway (see activityEmitter), so revoking it removes
						// nothing the recipient could see. The cards this used to delete were
						// precisely the ones belonging to people who already had access — the
						// ones with the strongest claim to keep them. And since the revoke above
						// only touches PENDING invitations, a recipient who already accepted
						// keeps their access, so their card still opens the note perfectly well.
						//
						// The refresh nudge below stays: the revoke can change what the
						// recipient may open, so their client should re-check.
						this._onMentionRevoked?.({ revokedUserIds: emittedRemovedUserTargetIds });
					}
				}
			}

			// Upsert added references into EntityReference for deduplication tracking.
			if (added.length > 0) {
				await this._prisma.entityReference.createMany({
					data: added.map((r) => ({
						sourceDocId: docName,
						sourceWorkspaceId: workspaceId,
						sourceNoteId: noteId,
						targetType: r.targetType,
						targetId: r.targetId,
						nodeId: r.nodeId,
					})),
					skipDuplicates: true,
				});
			}

			// Queue newly-added user references into the pending map. Activities,
			// invitations, and push notifications are deferred until the last client
			// disconnects (writeState) so that mentions typed and immediately removed
			// within the same editing session never produce a notification.
			const newUserRefs = added.filter((r) => r.targetType === 'user');
			if (newUserRefs.length === 0) return;

			// Determine which new mentions belong to users who already have access
			// to THIS note (workspace members or direct note collaborators).
			const targetUserIds = newUserRefs.map((r) => r.targetId);
			const [members, directCollaborators] = await Promise.all([
				this._prisma.workspaceMember.findMany({
					where: { workspaceId, userId: { in: targetUserIds } },
					select: { userId: true },
				}),
				this._prisma.noteCollaborator.findMany({
					where: { docId: docName, userId: { in: targetUserIds }, revokedAt: null },
					select: { userId: true },
				}),
			]);
			const hasAccessSet = new Set([
				...members.map((m) => m.userId),
				...directCollaborators.map((c) => c.userId),
			]);

			if (!this._pendingMentionNotifications.has(docName)) {
				this._pendingMentionNotifications.set(docName, new Map());
			}
			const pendingForDoc = this._pendingMentionNotifications.get(docName);

			for (const ref of newUserRefs) {
				// Don't overwrite a pending entry — the first actor attribution wins.
				if (pendingForDoc.has(ref.nodeId)) continue;
				pendingForDoc.set(ref.nodeId, {
					ref,
					actorId: this._authorOfReference(docName, ref),
					hasAccess: hasAccessSet.has(ref.targetId),
				});
			}
		} catch (err) {
			console.warn(`[references] _syncEntityReferences failed for ${docName}:`, err.message);
		}
	}

	/**
	 * Runs when the last WS client disconnects from a note room. Fires all
	 * deferred mention/assignment activities and creates implicit share
	 * invitations for users who don't already have access.
	 *
	 * @param {string} docName
	 * @param {import('yjs').Doc} yDoc
	 */
	async _flushPendingMentionNotifications(docName, yDoc) {
		const pendingForDoc = this._pendingMentionNotifications.get(docName);
		if (!pendingForDoc || pendingForDoc.size === 0) {
			this._pendingMentionNotifications.delete(docName);
			return;
		}
		this._pendingMentionNotifications.delete(docName);

		const workspaceId = this._docWorkspaceId.get(docName);
		if (!workspaceId) return;

		const colonIdx = docName.indexOf(':');
		const noteId = colonIdx >= 0 ? docName.slice(colonIdx + 1) : docName;
		const noteTitle = yDoc.getText('title').toString().trim() || null;

		for (const [, { ref, actorId, hasAccess }] of pendingForDoc) {
			// A mention nobody can be credited with tells nobody anything (_authorOfReference).
			if (!actorId) continue;
			const isAssignment = ref.listContext === 'taskItem' || ref.listContext === 'listItem';
			let invitationId = null;

			if (!hasAccess) {
				// Mentioning someone who can't see the note invites them, but only when the person
				// mentioning could have shared it from the Share box anyway. Before, anyone who could
				// type in the note could, including someone it had been shared with, which the Share
				// box would have refused. Anyone else's mention grants nothing and notifies nobody:
				// telling them would show them the title of a note they can't open.
				const mayShare = this._canShareNote
					? await this._canShareNote(actorId, docName).catch(() => false)
					: false;
				if (!mayShare) continue;
				try {
					// Any invitation still waiting, however it was made, so a mention of someone
					// already invited from the Share box doesn't send them a second one.
					const existingPending = await this._prisma.noteShareInvitation.findFirst({
						where: {
							docId: docName,
							inviteeUserId: ref.targetId,
							status: 'PENDING',
							revokedAt: null,
						},
						select: { id: true },
					});

					if (!existingPending) {
						const invitee = await this._prisma.user.findUnique({
							where: { id: ref.targetId },
							select: { email: true, name: true, disabled: true },
						});
						if (invitee && !invitee.disabled) {
							const invitation = await this._prisma.noteShareInvitation.create({
								data: {
									docId: docName,
									sourceWorkspaceId: workspaceId,
									sourceNoteId: noteId,
									inviterUserId: actorId,
									inviteeUserId: ref.targetId,
									inviteeEmail: invitee.email,
									inviteeName: invitee.name,
									role: ref.editRole === 'VIEWER' ? 'VIEWER' : 'EDITOR',
									source: 'mention',
									mentionExcerpt: ref.excerpt,
									status: 'PENDING',
								},
							});
							invitationId = invitation.id;

							this._onMentionInvitationCreated?.({
								targetUserId: ref.targetId,
								actorId,
								docId: docName,
								noteTitle,
								mentionExcerpt: ref.excerpt,
								editRole: ref.editRole || 'EDITOR',
							}).catch((err) => {
								console.warn(`[references] mention push failed for ${docName}:`, err?.message);
							});
						}
					} else {
						invitationId = existingPending.id;
					}
				} catch (err) {
					console.warn(`[references] mention invitation create failed for ${docName}:`, err.message);
				}
				// No invitation, no card: an unanswerable mention of a note they can't open.
				if (!invitationId) continue;
			}

			await emitActivity(this._prisma, {
				kind: isAssignment ? 'assignment_created' : 'mention',
				actorId,
				sourceDocId: docName,
				sourceWorkspaceId: workspaceId,
				sourceNoteId: noteId,
				subjectType: isAssignment ? 'checklist_item' : 'note',
				subjectId: noteId,
				deepLink: { kind: 'prosemirror_node', nodeId: ref.nodeId },
				snapshot: {
					noteTitle,
					mentionExcerpt: ref.excerpt,
					assigneeLabel: ref.label,
					invitationId,
				},
				// A mention of someone who already has access is just a mention: it lands in
				// their inbox immediately, nothing to accept. A mention that had to invent an
				// invitation to grant access is a request first — that lives in their
				// notification bell until they answer it, and the card is held back until
				// then so the same event doesn't show up as two notifications at once. The
				// nodeId in the deep link above is why the row is written now rather than on
				// acceptance: it's the only moment we know which chip to scroll to.
				targetUserIds: invitationId ? [] : [ref.targetId],
				hiddenTargetUserIds: invitationId ? [ref.targetId] : [],
			}).then(() => {
				this._onActivityEmitted?.({ targetUserIds: [ref.targetId] });
				if (actorId) {
					this._onMentionNotification?.({
						targetUserId: ref.targetId,
						actorId,
						docId: docName,
						noteTitle,
						mentionExcerpt: ref.excerpt,
						editRole: ref.editRole || 'EDITOR',
					}).catch((err) => {
						console.warn(`[references] mention push failed for ${docName}:`, err?.message);
					});
				}
			}).catch((err) => {
				console.warn(`[references] activity emit failed for ${docName}:`, err.message);
			});
		}
	}

	/**
	 * For the REST endpoint called when the client closes a note editor
	 * (server/mentionFlush.js). The live rooms holding this note (room names are `<workspaceId>:<noteId>`). Who may flush
	 * which of them is server/mentionFlush.js's business, not this adapter's.
	 */
	activeRoomsForNote(noteId) {
		const rooms = [];
		for (const docName of this._activeDocs.keys()) {
			const colonIdx = docName.indexOf(':');
			if (colonIdx >= 0 && docName.slice(colonIdx + 1) === noteId) rooms.push(docName);
		}
		return rooms;
	}

	/** Sends a live room's pending @mention notifications now, instead of on the last disconnect. */
	async flushMentionsForRoom(docName) {
		const yDoc = this._activeDocs.get(docName);
		const workspaceId = this._docWorkspaceId.get(docName);
		if (!yDoc || !workspaceId) return;

		// Ensure refs from any recent edits are in the pending map before flush.
		await this._syncEntityReferences(docName, yDoc, workspaceId).catch((err) => {
			console.warn('[refs] flush-on-close sync failed:', err.message);
		});
		await this._flushPendingMentionNotifications(docName, yDoc).catch((err) => {
			console.warn('[refs] flush-on-close notifications failed:', err.message);
		});
	}

	// ─── Debounced auto-save ──────────────────────────────────────────────────

	/**
	 * Schedules (or resets) a debounced persistence write for the given room.
	 * Called from the Y.Doc 'update' listener registered in bindState.
	 *
	 * @param {string} docName — Yjs room name.
	 */
	_scheduleDebouncedWrite(docName) {
		// Clear any existing timer for this room.
		this._clearDebounce(docName);

		const timer = setTimeout(async () => {
			this._debounceTimers.delete(docName);
			const yDoc = this._activeDocs.get(docName);
			if (!yDoc) return; // Doc was already written and removed (race condition guard).
			try {
				await this._persistDoc(docName, yDoc);
			} catch (err) {
				console.error(`[persist] debounced write failed for room=${docName}:`, err.message);
			}
		}, this._debounceMs);

		this._debounceTimers.set(docName, timer);
	}

	/**
	 * Apply a Yjs binary update to the in-memory doc for docName, if it is
	 * currently active (i.e. has at least one connected WebSocket client).
	 *
	 * Used by the import router to push imported notes into the live Yjs room so
	 * connected clients see the new content immediately without reconnecting.
	 * The existing 'update' listener fires, scheduling the normal debounced DB
	 * write that will persist the change.
	 *
	 * @param {string} docName — Yjs room name (e.g. "workspaceId:__notes_registry__").
	 * @param {Uint8Array} updateBytes — Yjs binary update (delta, not full state).
	 * @returns {boolean} true if the update was applied to an active in-memory doc.
	 */
	applyExternalUpdate(docName, updateBytes) {
		const doc = this._activeDocs.get(docName);
		if (!doc) return false;
		try {
			Y.applyUpdate(doc, updateBytes, 'import');
		} catch (err) {
			console.warn(`[persist] applyExternalUpdate failed for ${docName}:`, err?.message);
			return false;
		}
		return true;
	}

	/**
	 * Notice the links in a note that was saved without going through a room (an import), so they
	 * show up under "mentioned in" like any other. Best effort, as it is on a normal save.
	 *
	 * @param {string} docName — Yjs room name.
	 * @param {import('yjs').Doc} yDoc
	 * @param {string} workspaceId
	 */
	async recordReferences(docName, yDoc, workspaceId) {
		await this._syncEntityReferences(docName, yDoc, workspaceId).catch((err) => {
			console.warn(`[references] ${docName}:`, err?.message);
		});
	}

	/**
	 * The current state of a room somebody has open, or null when nobody does.
	 *
	 * PostgreSQL runs up to one debounce behind the live copy, so an export read from there alone
	 * would miss the last few seconds of typing. The reverse is just as incomplete: a room is
	 * registered before its saved copy has loaded, so a live copy can be empty for a moment. Merge
	 * this with the saved state (Y.mergeUpdates) rather than choosing between them.
	 *
	 * @param {string} docName — Yjs room name.
	 * @returns {Uint8Array | null}
	 */
	readLiveDocState(docName) {
		const doc = this._activeDocs.get(docName);
		return doc ? Y.encodeStateAsUpdate(doc) : null;
	}

	/**
	 * Write a doc state blob directly to the Redis cache for a given room.
	 * Used by the import router to keep the cache consistent after writing
	 * directly to PostgreSQL, so the next WS bindState serves fresh data
	 * instead of a stale entry.
	 *
	 * No-op when Redis is not configured.
	 *
	 * @param {string} docName — Yjs room name.
	 * @param {string} workspaceId — Workspace that owns this room.
	 * @param {Buffer | Uint8Array} state — Full Yjs state blob (encodeStateAsUpdate).
	 * @returns {Promise<void>}
	 */
	async writeDocToCache(docName, workspaceId, state) {
		if (!this._redis) return;
		await this._cacheToRedis(docName, workspaceId, state);
	}

	/**
	 * Cancels a pending debounce timer for the given room, if any.
	 *
	 * @param {string} docName — Yjs room name.
	 */
	_clearDebounce(docName) {
		const existing = this._debounceTimers.get(docName);
		if (existing) {
			clearTimeout(existing);
			this._debounceTimers.delete(docName);
		}
	}

	// ─── Cleanup ──────────────────────────────────────────────────────────────

	/**
	 * Flushes all active docs to PostgreSQL immmediately and tears down
	 * all debounce timers. Call this on graceful server shutdown.
	 *
	 * @returns {Promise<void>}
	 */
	async flushAll() {
		// Cancel all pending debounce timers.
		for (const [docName, timer] of this._debounceTimers) {
			clearTimeout(timer);
			this._debounceTimers.delete(docName);
		}

		// Flush each active doc to durable storage.
		const entries = Array.from(this._activeDocs.entries());
		const results = await Promise.allSettled(
			entries.map(([docName, yDoc]) => this._persistDoc(docName, yDoc))
		);

		// Log any failures.
		results.forEach((result, i) => {
			if (result.status === 'rejected') {
				console.error(`[persist] flushAll failed for room=${entries[i][0]}:`, result.reason);
			}
		});

		console.info(`[persist] flushAll complete: ${entries.length} docs processed`);
	}

	/**
	 * Full teardown: flush all docs, disconnect Redis if connected.
	 * Call this when the server is shutting down.
	 *
	 * @returns {Promise<void>}
	 */
	async destroy() {
		await this.flushAll();
		if (this._redis) {
			try {
				this._redis.disconnect();
			} catch {
				// ignore
			}
		}
	}
}

module.exports = { YjsPersistenceAdapter };
