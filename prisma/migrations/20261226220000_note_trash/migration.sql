-- When an ordinary note went into the trash, by the server's clock, and whose connection put it there
-- (server/noteTrashRecords.js). The trash auto-delete (server/trashCleanup.js) goes by this row, not
-- by the trashed date inside the note, which is whatever the last device to write it said (a phone
-- with its clock wrong, a copy that was offline for a month). A row exists while the note is in the
-- trash.
--
-- trashed_by_user_id is null when the note was already in the trash the first time the server looked.
-- It is deliberately not a foreign key to "user", so a deleted person's trash can't turn into an
-- unknown one, and doc_id is not a foreign key to "document", because a note can be trashed before
-- its row is first saved. Rows go with their workspace.

CREATE TABLE "note_trash" (
    "doc_id" TEXT NOT NULL,
    "workspace_id" UUID NOT NULL,
    "trashed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "trashed_by_user_id" UUID,

    CONSTRAINT "note_trash_pkey" PRIMARY KEY ("doc_id")
);

CREATE INDEX "note_trash_workspace_id_idx" ON "note_trash"("workspace_id");

ALTER TABLE "note_trash" ADD CONSTRAINT "note_trash_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
