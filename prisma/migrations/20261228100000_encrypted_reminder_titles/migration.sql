-- Encrypted workspaces: a reminder says when, not what.
--
-- Setting a reminder on a note sent the note's title along, and the server kept it in note_reminder
-- for the push notification and the email subject. In an encrypted workspace the title is part of
-- what's encrypted, so the app no longer sends it and the server keeps none even if it's sent
-- (server/pushRouter.js). The titles already stored for such notes go here.
--
-- Matched by the note's own room (doc_id is "<workspaceId>:<noteId>"), not note_reminder's
-- workspace_id, which is whatever the app sent.

UPDATE "note_reminder"
SET "note_title" = NULL
WHERE "note_title" IS NOT NULL
	AND lower(split_part("doc_id", ':', 1)) IN (
		SELECT lower("id"::text) FROM "workspace" WHERE "encrypted" = true
	);
