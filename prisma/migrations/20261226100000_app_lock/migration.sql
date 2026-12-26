-- The fingerprint lock (server/appLockRouter.js): a person can ask for their fingerprint, or their
-- device's screen lock, before the app shows anything. The check happens on the device; the server
-- only remembers that the lock is on, when to ask again, and which passkeys exist so every device
-- can ask for the right one. No public keys are kept: nothing here can sign anyone in.

ALTER TABLE "user_preference"
	ADD COLUMN "app_lock_enabled" BOOLEAN NOT NULL DEFAULT false,
	ADD COLUMN "app_lock_after" TEXT NOT NULL DEFAULT 'open';

CREATE TABLE "user_passkey" (
	"id" UUID NOT NULL,
	"user_id" UUID NOT NULL,
	"credential_id" TEXT NOT NULL,
	"transports" TEXT[] DEFAULT ARRAY[]::TEXT[],
	"prf_enabled" BOOLEAN NOT NULL DEFAULT false,
	"label" TEXT NOT NULL DEFAULT '',
	"created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
	"last_used_at" TIMESTAMP(3),

	CONSTRAINT "user_passkey_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "user_passkey_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "user_passkey_user_id_credential_id_key" ON "user_passkey"("user_id", "credential_id");
