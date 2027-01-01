-- Encrypted workspaces, phase 3: where the keys live (encrypted-workspaces-plan.md, decisions 30-37,
-- and server/e2eeKeys.js).
--
-- Every key in here is bytes the server can't open. A person's identity key travels wrapped under
-- their recovery master key, which itself is wrapped under their recovery phrase (the kit). Each
-- device's PUBLIC keys are kept, signed by the person's identity. A workspace's key is kept wrapped,
-- once for each of a member's devices and once under their recovery master key.

-- One row per person, written with their first encrypted workspace.
CREATE TABLE "e2ee_identity" (
    "user_id" UUID NOT NULL,
    "identity_public_key" BYTEA NOT NULL,
    "identity_wrapped" BYTEA NOT NULL,
    "recovery_kit" BYTEA NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "e2ee_identity_pkey" PRIMARY KEY ("user_id"),
    -- Backstops for server/e2eeKeys.js's own checks: sizes the formats can actually have.
    CONSTRAINT "e2ee_identity_public_key_length" CHECK (octet_length("identity_public_key") = 32),
    CONSTRAINT "e2ee_identity_wrapped_length" CHECK (octet_length("identity_wrapped") BETWEEN 32 AND 4096),
    CONSTRAINT "e2ee_identity_recovery_kit_length" CHECK (octet_length("recovery_kit") BETWEEN 32 AND 4096)
);

CREATE TABLE "e2ee_device" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "key_id" TEXT NOT NULL,
    "app_device_id" TEXT NOT NULL DEFAULT '',
    "encoded_public_keys" BYTEA NOT NULL,
    "signature" BYTEA NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "e2ee_device_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "e2ee_device_key_id_format" CHECK ("key_id" ~ '^[0-9a-f]{32}$'),
    CONSTRAINT "e2ee_device_public_keys_length" CHECK (octet_length("encoded_public_keys") = 1218),
    CONSTRAINT "e2ee_device_signature_length" CHECK (octet_length("signature") = 66),
    CONSTRAINT "e2ee_device_app_device_id_length" CHECK (char_length("app_device_id") <= 200)
);

CREATE TABLE "e2ee_workspace_key" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "recipient" TEXT NOT NULL,
    "epoch" INTEGER NOT NULL DEFAULT 0,
    "wrapped" BYTEA NOT NULL,
    "sender_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "e2ee_workspace_key_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "e2ee_workspace_key_recipient_format" CHECK ("recipient" = 'recovery' OR "recipient" ~ '^[0-9a-f]{32}$'),
    CONSTRAINT "e2ee_workspace_key_epoch_range" CHECK ("epoch" >= 0),
    CONSTRAINT "e2ee_workspace_key_wrapped_length" CHECK (octet_length("wrapped") BETWEEN 32 AND 8192)
);

CREATE UNIQUE INDEX "e2ee_device_user_id_key_id_key" ON "e2ee_device"("user_id", "key_id");

CREATE INDEX "e2ee_workspace_key_user_id_idx" ON "e2ee_workspace_key"("user_id");

CREATE UNIQUE INDEX "e2ee_workspace_key_workspace_id_user_id_recipient_epoch_key" ON "e2ee_workspace_key"("workspace_id", "user_id", "recipient", "epoch");

ALTER TABLE "e2ee_identity" ADD CONSTRAINT "e2ee_identity_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "e2ee_device" ADD CONSTRAINT "e2ee_device_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "e2ee_workspace_key" ADD CONSTRAINT "e2ee_workspace_key_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "e2ee_workspace_key" ADD CONSTRAINT "e2ee_workspace_key_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A wrapped workspace key only ever belongs to an encrypted workspace. An ordinary one has no key,
-- and a row claiming otherwise would mean something went badly wrong upstream.
CREATE FUNCTION "e2ee_workspace_key_only_when_encrypted"() RETURNS trigger AS $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM "workspace" w WHERE w."id" = NEW."workspace_id" AND w."encrypted") THEN
		RAISE EXCEPTION 'workspace %: it is not encrypted, so it has no key to keep', NEW."workspace_id"
			USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER "e2ee_workspace_key_only_when_encrypted"
	BEFORE INSERT OR UPDATE OF "workspace_id" ON "e2ee_workspace_key"
	FOR EACH ROW EXECUTE FUNCTION "e2ee_workspace_key_only_when_encrypted"();
