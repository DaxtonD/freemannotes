-- Start over keeps the old encrypted workspaces, locked (encrypted-workspaces-plan.md, decision 63).
--
-- For someone who lost their recovery phrase and every device with their keys. Their identity is
-- copied here and removed, so encryption can be set up afresh, and every encrypted workspace they own
-- is marked locked under the copy instead of deleted. The copy holds only what the server held already
-- and can't open (the identity key wrapped under the old recovery master key, and the kit that wraps
-- that key under the old phrase), plus the devices it had, so finding the old phrase brings it all back.
-- A locked workspace keeps its recovery copies; its rooms are read-only until it's opened again.

CREATE TABLE "e2ee_identity_archive" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "identity_public_key" BYTEA NOT NULL,
    "identity_wrapped" BYTEA NOT NULL,
    "recovery_kit" BYTEA NOT NULL,
    "recovery_generation" INTEGER NOT NULL,
    -- The devices that weren't removed, as e2ee_device had them. Removed ones stay in e2ee_device.
    "devices" JSONB NOT NULL DEFAULT '[]',
    "archived_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "e2ee_identity_archive_pkey" PRIMARY KEY ("id"),
    -- The same bounds as e2ee_identity: they are its rows.
    CONSTRAINT "e2ee_identity_archive_public_key_length" CHECK (octet_length("identity_public_key") = 32),
    CONSTRAINT "e2ee_identity_archive_wrapped_length" CHECK (octet_length("identity_wrapped") BETWEEN 32 AND 4096),
    CONSTRAINT "e2ee_identity_archive_recovery_kit_length" CHECK (octet_length("recovery_kit") BETWEEN 32 AND 4096),
    CONSTRAINT "e2ee_identity_archive_recovery_generation_check" CHECK ("recovery_generation" >= 0),
    CONSTRAINT "e2ee_identity_archive_devices_is_list" CHECK (jsonb_typeof("devices") = 'array')
);

CREATE INDEX "e2ee_identity_archive_user_id_idx" ON "e2ee_identity_archive"("user_id");

ALTER TABLE "e2ee_identity_archive" ADD CONSTRAINT "e2ee_identity_archive_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Which copy a locked workspace waits for. SET NULL only so deleting a person still works; the server
-- never removes a copy a live workspace still points at.
ALTER TABLE "workspace" ADD COLUMN "e2ee_locked_archive_id" UUID;
ALTER TABLE "workspace" ADD CONSTRAINT "workspace_e2ee_locked_archive_id_fkey" FOREIGN KEY ("e2ee_locked_archive_id") REFERENCES "e2ee_identity_archive"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "workspace_e2ee_locked_archive_id_idx" ON "workspace"("e2ee_locked_archive_id");

-- Only an encrypted workspace has keys to be locked away from.
ALTER TABLE "workspace" ADD CONSTRAINT "workspace_locked_only_when_encrypted" CHECK ("e2ee_locked_archive_id" IS NULL OR "encrypted");
