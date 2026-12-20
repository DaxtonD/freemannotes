-- What was imported, from where, so an import can be undone and running it twice doesn't give you
-- everything twice.
--
-- `source_key` is the note's identity in the app it came from (a file's path, a creation time), not
-- in ours. Looking a file's notes up by it is what makes importing the same export again skip what
-- arrived and carry on with what didn't, which is also how an import cut off half way gets finished.
--
-- `files_pending` is true until the browser has the note's photos and documents safely in its own
-- upload queue. If the tab dies between the two, the next run sees the flag and queues them, rather
-- than skipping the note as "already here" and losing its photos for good.
--
-- An item goes away with its note: a note that has been deleted for good isn't "already here".

CREATE TABLE "note_import" (
	"id" UUID NOT NULL,
	"user_id" UUID NOT NULL,
	"workspace_id" UUID NOT NULL,
	"source" TEXT NOT NULL,
	"created_label_ids" JSONB NOT NULL DEFAULT '[]',
	"created_collection_ids" JSONB NOT NULL DEFAULT '[]',
	"undone_count" INTEGER NOT NULL DEFAULT 0,
	"undone_at" TIMESTAMP(3),
	"created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

	CONSTRAINT "note_import_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "note_import_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE,
	CONSTRAINT "note_import_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "note_import_user_id_created_at_idx" ON "note_import"("user_id", "created_at");
CREATE INDEX "note_import_workspace_id_idx" ON "note_import"("workspace_id");

CREATE TABLE "note_import_item" (
	"import_id" UUID NOT NULL,
	"doc_id" TEXT NOT NULL,
	"source_key" TEXT NOT NULL,
	"files_pending" BOOLEAN NOT NULL DEFAULT false,

	CONSTRAINT "note_import_item_pkey" PRIMARY KEY ("import_id", "doc_id"),
	CONSTRAINT "note_import_item_import_id_fkey" FOREIGN KEY ("import_id") REFERENCES "note_import"("id") ON DELETE CASCADE ON UPDATE CASCADE,
	CONSTRAINT "note_import_item_doc_id_fkey" FOREIGN KEY ("doc_id") REFERENCES "document"("doc_id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "note_import_item_doc_id_idx" ON "note_import_item"("doc_id");
CREATE INDEX "note_import_item_source_key_idx" ON "note_import_item"("source_key");
