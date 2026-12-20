'use strict';

// The record of what was imported (prisma/migrations/20261220090000_note_imports explains the two
// tables). Plain SQL rather than Prisma's generated models, for the same reason as markupRooms.js:
// regenerating the client on Windows fails while any server is running. The models are still in
// schema.prisma.

function createImportRecords(prisma) {
	const mapImport = (row) => ({
		id: row.id,
		userId: row.user_id,
		workspaceId: row.workspace_id,
		source: row.source,
		createdLabelIds: Array.isArray(row.created_label_ids) ? row.created_label_ids.map(String) : [],
		createdCollectionIds: Array.isArray(row.created_collection_ids) ? row.created_collection_ids.map(String) : [],
		undoneCount: Number(row.undone_count || 0),
		undoneAt: row.undone_at || null,
		createdAt: row.created_at,
	});

	return {
		async read(importId) {
			const rows = await prisma.$queryRaw`SELECT * FROM "note_import" WHERE "id" = ${importId}::uuid LIMIT 1`;
			return rows[0] ? mapImport(rows[0]) : null;
		},

		async create({ id, userId, workspaceId, source }) {
			await prisma.$executeRaw`
				INSERT INTO "note_import" ("id", "user_id", "workspace_id", "source")
				VALUES (${id}::uuid, ${userId}::uuid, ${workspaceId}::uuid, ${source})
				ON CONFLICT ("id") DO NOTHING
			`;
		},

		/** Adds to what's already recorded: a retried request mustn't forget what the first one made. */
		async addCreated(importId, { labelIds, collectionIds }) {
			if (labelIds.length === 0 && collectionIds.length === 0) return;
			await prisma.$executeRaw`
				UPDATE "note_import" SET
					"created_label_ids" = "created_label_ids" || ${JSON.stringify(labelIds)}::jsonb,
					"created_collection_ids" = "created_collection_ids" || ${JSON.stringify(collectionIds)}::jsonb
				WHERE "id" = ${importId}::uuid
			`;
		},

		async addItem({ importId, docId, sourceKey, filesPending }) {
			await prisma.$executeRaw`
				INSERT INTO "note_import_item" ("import_id", "doc_id", "source_key", "files_pending")
				VALUES (${importId}::uuid, ${docId}, ${sourceKey}, ${filesPending})
				ON CONFLICT ("import_id", "doc_id") DO NOTHING
			`;
		},

		/** Notes in this workspace that came from any of these places, newest import first. */
		async findBySource(workspaceId, sourceKeys) {
			if (sourceKeys.length === 0) return [];
			const rows = await prisma.$queryRaw`
				SELECT item."doc_id", item."source_key", item."files_pending"
				FROM "note_import_item" item
				JOIN "note_import" batch ON batch."id" = item."import_id"
				WHERE batch."workspace_id" = ${workspaceId}::uuid
					AND item."source_key" = ANY(${sourceKeys}::text[])
				ORDER BY batch."created_at" DESC
			`;
			return rows.map((row) => ({ docId: row.doc_id, sourceKey: row.source_key, filesPending: row.files_pending === true }));
		},

		async markFilesQueued(userId, docIds) {
			if (docIds.length === 0) return;
			await prisma.$executeRaw`
				UPDATE "note_import_item" item SET "files_pending" = false
				FROM "note_import" batch
				WHERE batch."id" = item."import_id"
					AND batch."user_id" = ${userId}::uuid
					AND item."doc_id" = ANY(${docIds}::text[])
			`;
		},

		async listForUser(userId, limit) {
			const rows = await prisma.$queryRaw`
				SELECT batch.*, workspace."name" AS "workspace_name",
					(SELECT COUNT(*) FROM "note_import_item" item WHERE item."import_id" = batch."id")::int AS "note_count"
				FROM "note_import" batch
				JOIN "workspace" ON workspace."id" = batch."workspace_id"
				WHERE batch."user_id" = ${userId}::uuid AND workspace."deleted_at" IS NULL
				ORDER BY batch."created_at" DESC
				LIMIT ${limit}
			`;
			return rows.map((row) => ({ ...mapImport(row), workspaceName: row.workspace_name, noteCount: Number(row.note_count) }));
		},

		async takeItems(importId, limit) {
			const rows = await prisma.$queryRaw`
				SELECT "doc_id" FROM "note_import_item" WHERE "import_id" = ${importId}::uuid ORDER BY "doc_id" LIMIT ${limit}
			`;
			return rows.map((row) => row.doc_id);
		},

		async countItems(importId) {
			const rows = await prisma.$queryRaw`SELECT COUNT(*)::int AS "count" FROM "note_import_item" WHERE "import_id" = ${importId}::uuid`;
			return Number(rows[0]?.count || 0);
		},

		/** One note dealt with. The item goes, so an undo that gets cut off carries on where it stopped. */
		async finishItem(importId, docId) {
			await prisma.$transaction([
				prisma.$executeRaw`DELETE FROM "note_import_item" WHERE "import_id" = ${importId}::uuid AND "doc_id" = ${docId}`,
				prisma.$executeRaw`UPDATE "note_import" SET "undone_count" = "undone_count" + 1 WHERE "id" = ${importId}::uuid`,
			]);
		},

		async markUndone(importId) {
			await prisma.$executeRaw`UPDATE "note_import" SET "undone_at" = NOW() WHERE "id" = ${importId}::uuid AND "undone_at" IS NULL`;
		},
	};
}

module.exports = { createImportRecords };
