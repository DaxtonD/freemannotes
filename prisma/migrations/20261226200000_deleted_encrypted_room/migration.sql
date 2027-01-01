-- Encrypted workspaces: deleted notes stay deleted (encrypted-workspaces-plan.md, decision 45a).
--
-- Deleting an encrypted note removes its rows, and the relay used to rebuild them on the next write
-- from any copy still open (another tab, another device): the note came back. Ordinary notes are
-- protected by the persistence adapter's tombstone; the relay checks this table instead, when a
-- device says hello and whenever a write would recreate a room that isn't there.

CREATE TABLE "deleted_encrypted_room" (
    "doc_id" TEXT NOT NULL,
    "workspace_id" UUID NOT NULL,
    "deleted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "deleted_encrypted_room_pkey" PRIMARY KEY ("doc_id")
);

CREATE INDEX "deleted_encrypted_room_workspace_id_idx" ON "deleted_encrypted_room"("workspace_id");

-- Deleting the workspace takes its tombstones with it: nobody can open its rooms any more anyway.
ALTER TABLE "deleted_encrypted_room" ADD CONSTRAINT "deleted_encrypted_room_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
