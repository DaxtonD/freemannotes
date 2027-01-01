-- Encrypted workspaces: when a note went into the trash, by the server's clock
-- (encrypted-workspaces-plan.md, decisions 15 and 45b).
--
-- An encrypted note's "trashed" flag lives inside the note, where the server can't read it. The
-- device that trashes or restores one says so, and the server keeps the time HERE, from its own
-- clock: a time sent by a device could be set in the past to make the auto-delete remove a note at
-- once. A row exists only while the note is in the trash.

CREATE TABLE "encrypted_note_trash" (
    "doc_id" TEXT NOT NULL,
    "workspace_id" UUID NOT NULL,
    "trashed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "encrypted_note_trash_pkey" PRIMARY KEY ("doc_id")
);

CREATE INDEX "encrypted_note_trash_workspace_id_trashed_at_idx" ON "encrypted_note_trash"("workspace_id", "trashed_at");

-- Gone with the note, and with its workspace.
ALTER TABLE "encrypted_note_trash" ADD CONSTRAINT "encrypted_note_trash_doc_id_fkey" FOREIGN KEY ("doc_id") REFERENCES "document"("doc_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "encrypted_note_trash" ADD CONSTRAINT "encrypted_note_trash_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
