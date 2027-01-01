'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Whether this server lets people make NEW encrypted workspaces: ENCRYPTED_WORKSPACES, off unless set
// to 1/true/on/yes.
//
// Encryption isn't finished yet (encrypted-workspaces-plan.md, phases 6 to 8: sharing with other
// people, encrypted photos and documents, key rotation and an outside review), so it stays off on a
// production server and is switched on for a test server. That lets the rest of the app keep being
// released while encryption is tested.
//
// Off never takes anything away. Encrypted workspaces made while it was on keep working, with their
// devices, recovery phrase, Start over and sign-out. Only making a new one is refused (server/
// workspaceRouter.js), and /api/config tells the app so it doesn't offer the switch at all. A replay of
// a create that already went through finds its own workspace and isn't refused either.
//
// Read on every call: changing the setting takes a restart and nothing else.
// ─────────────────────────────────────────────────────────────────────────────

function isEncryptedCreationEnabled(env = process.env) {
	return /^(1|true|on|yes)$/i.test(String(env.ENCRYPTED_WORKSPACES || '').trim());
}

module.exports = { isEncryptedCreationEnabled };
