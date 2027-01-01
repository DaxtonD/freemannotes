-- Phase 5 of encrypted workspaces: getting back in (encrypted-workspaces-plan.md, decision 52).
--
-- recovery_generation counts the times a person has made a new recovery phrase. A new phrase
-- replaces the recovery master key, and anything still sealed under an older one is refused, so a
-- device that missed the change can't quietly keep the old phrase working.
--
-- e2ee_passkey_wrap: the recovery master key sealed for one passkey, so the fingerprint opens the
-- keys after a cleared browser. Only that passkey can open it (WebAuthn PRF); the server can't. It
-- goes with the passkey: removing the passkey from the lock deletes it, by the foreign key.
--
-- e2ee_recovery_delivery: after a new phrase, the new recovery master key sealed to each of the
-- person's other devices, waiting for them to pick it up. Only the latest is kept per device.
ALTER TABLE "e2ee_identity" ADD COLUMN IF NOT EXISTS "recovery_generation" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "e2ee_identity" ADD CONSTRAINT "e2ee_identity_recovery_generation_check" CHECK ("recovery_generation" >= 0);

CREATE TABLE IF NOT EXISTS "e2ee_passkey_wrap" (
    "user_id" UUID NOT NULL,
    "credential_id" TEXT NOT NULL,
    "generation" INTEGER NOT NULL,
    "wrapped" BYTEA NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "e2ee_passkey_wrap_pkey" PRIMARY KEY ("user_id", "credential_id"),
    CONSTRAINT "e2ee_passkey_wrap_generation_check" CHECK ("generation" >= 0),
    CONSTRAINT "e2ee_passkey_wrap_wrapped_check" CHECK (octet_length("wrapped") BETWEEN 32 AND 4096)
);
ALTER TABLE "e2ee_passkey_wrap" ADD CONSTRAINT "e2ee_passkey_wrap_passkey_fkey" FOREIGN KEY ("user_id", "credential_id") REFERENCES "user_passkey"("user_id", "credential_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "e2ee_passkey_wrap" ADD CONSTRAINT "e2ee_passkey_wrap_identity_fkey" FOREIGN KEY ("user_id") REFERENCES "e2ee_identity"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "e2ee_recovery_delivery" (
    "user_id" UUID NOT NULL,
    "device_key_id" TEXT NOT NULL,
    "generation" INTEGER NOT NULL,
    "sealed" BYTEA NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "e2ee_recovery_delivery_pkey" PRIMARY KEY ("user_id", "device_key_id"),
    CONSTRAINT "e2ee_recovery_delivery_generation_check" CHECK ("generation" >= 1),
    CONSTRAINT "e2ee_recovery_delivery_device_key_id_check" CHECK ("device_key_id" ~ '^[0-9a-f]{32}$'),
    CONSTRAINT "e2ee_recovery_delivery_sealed_check" CHECK (octet_length("sealed") BETWEEN 32 AND 8192)
);
ALTER TABLE "e2ee_recovery_delivery" ADD CONSTRAINT "e2ee_recovery_delivery_identity_fkey" FOREIGN KEY ("user_id") REFERENCES "e2ee_identity"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;
