-- Encrypted workspaces, phase 2: where an encrypted workspace's notes are stored
-- (encrypted-workspaces-plan.md, server/encryptedRelay.js).
--
-- The server stores these notes but can't read them. Each room keeps its document row, because the
-- sharing and attachment tables point at it, but that row's state stays EMPTY: the encrypted
-- checkpoint and the updates since live in encrypted_room and encrypted_room_update.
--
-- The checks and triggers at the end are a backstop, not the main defence: every server path that
-- reads or writes note content also refuses encrypted workspaces itself, with a proper message
-- (tests/encrypted-content-readers.test.js lists them). These make sure that even a path nobody
-- guarded can't store plaintext in an encrypted workspace. Prisma doesn't know about them, so
-- `db push` (DB_SCHEMA_SYNC=push) won't create them; deploy, the default, does.

ALTER TABLE "workspace" ADD COLUMN "encrypted" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "encrypted_room" (
	"doc_id" TEXT NOT NULL,
	"last_seq" BIGINT NOT NULL DEFAULT 0,
	"checkpoint" BYTEA,
	"checkpoint_generation" INTEGER NOT NULL DEFAULT 0,
	"checkpoint_covers_seq" BIGINT NOT NULL DEFAULT 0,
	"created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
	"updated_at" TIMESTAMP(3) NOT NULL,

	CONSTRAINT "encrypted_room_pkey" PRIMARY KEY ("doc_id"),
	CONSTRAINT "encrypted_room_doc_id_fkey" FOREIGN KEY ("doc_id") REFERENCES "document"("doc_id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "encrypted_room_update" (
	"doc_id" TEXT NOT NULL,
	"seq" BIGINT NOT NULL,
	"epoch" INTEGER NOT NULL,
	"writer_key_id" BYTEA NOT NULL,
	"content" BOOLEAN NOT NULL,
	"author_user_id" UUID,
	"frame" BYTEA NOT NULL,
	"created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

	CONSTRAINT "encrypted_room_update_pkey" PRIMARY KEY ("doc_id", "seq"),
	CONSTRAINT "encrypted_room_update_doc_id_fkey" FOREIGN KEY ("doc_id") REFERENCES "encrypted_room"("doc_id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Personal and Shared With Me can never be encrypted (plan decision 7).
ALTER TABLE "workspace" ADD CONSTRAINT "workspace_encrypted_not_system" CHECK (NOT "encrypted" OR "system_kind" IS NULL);

-- Encrypted is decided when a workspace is made and never changes: turning it on would leave the
-- plaintext history behind, turning it off would hand the server everything.
CREATE FUNCTION "workspace_encrypted_is_permanent"() RETURNS trigger AS $$
BEGIN
	IF NEW."encrypted" IS DISTINCT FROM OLD."encrypted" THEN
		RAISE EXCEPTION 'workspace %: whether it is encrypted cannot change after it is made', OLD."id"
			USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER "workspace_encrypted_is_permanent"
	BEFORE UPDATE OF "encrypted" ON "workspace"
	FOR EACH ROW EXECUTE FUNCTION "workspace_encrypted_is_permanent"();

-- A document row in an encrypted workspace is only an anchor: nothing readable may be stored in it.
CREATE FUNCTION "document_refuse_plaintext_when_encrypted"() RETURNS trigger AS $$
BEGIN
	IF (octet_length(NEW."state") > 0 OR octet_length(NEW."state_vector") > 0)
		AND EXISTS (SELECT 1 FROM "workspace" WHERE "id" = NEW."workspace_id" AND "encrypted") THEN
		RAISE EXCEPTION 'document %: its workspace is encrypted, so its content can only be stored encrypted', NEW."doc_id"
			USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER "document_refuse_plaintext_when_encrypted"
	BEFORE INSERT OR UPDATE OF "state", "state_vector", "workspace_id" ON "document"
	FOR EACH ROW EXECUTE FUNCTION "document_refuse_plaintext_when_encrypted"();

-- And the other way round: an encrypted room only ever belongs to an encrypted workspace.
CREATE FUNCTION "encrypted_room_only_in_encrypted_workspace"() RETURNS trigger AS $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM "document" d JOIN "workspace" w ON w."id" = d."workspace_id"
		WHERE d."doc_id" = NEW."doc_id" AND w."encrypted"
	) THEN
		RAISE EXCEPTION 'encrypted room %: its workspace is not encrypted', NEW."doc_id"
			USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER "encrypted_room_only_in_encrypted_workspace"
	BEFORE INSERT OR UPDATE OF "doc_id" ON "encrypted_room"
	FOR EACH ROW EXECUTE FUNCTION "encrypted_room_only_in_encrypted_workspace"();
