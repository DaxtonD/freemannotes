-- Access keys: a person lets a program (a script on their computer, say) read and write the notes in
-- ONE of their workspaces, as them, without handing over their password (server/accessKeys.js).
--
-- Only a SHA-256 hash of each key is kept, so a copy of this table can't be used to get in. The
-- prefix is the first few characters, there so the person can tell their keys apart in the list.
-- A key goes away with its account or its workspace.

CREATE TABLE "access_key" (
	"id" UUID NOT NULL,
	"user_id" UUID NOT NULL,
	"workspace_id" UUID NOT NULL,
	"name" TEXT NOT NULL,
	"prefix" TEXT NOT NULL,
	"key_hash" TEXT NOT NULL,
	"created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
	"last_used_at" TIMESTAMP(3),
	"revoked_at" TIMESTAMP(3),
	"revoked_reason" TEXT,

	CONSTRAINT "access_key_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "access_key_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE,
	CONSTRAINT "access_key_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "access_key_key_hash_key" ON "access_key"("key_hash");
CREATE INDEX "access_key_user_id_created_at_idx" ON "access_key"("user_id", "created_at");
CREATE INDEX "access_key_workspace_id_idx" ON "access_key"("workspace_id");
