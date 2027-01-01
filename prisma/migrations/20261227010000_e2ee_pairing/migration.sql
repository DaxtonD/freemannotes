-- Encrypted workspaces, phase 4: checking two devices before the keys change hands
-- (encrypted-workspaces-plan.md, decisions 46-47). One of a person's devices asks, another answers,
-- and the server passes the check's messages between them without being able to use any of them.
-- A session lives 10 minutes and is single use; its messages are deleted when it ends.

CREATE TABLE "e2ee_pairing_session" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT 'own-device',
    "joiner_app_device_id" TEXT NOT NULL DEFAULT '',
    "joiner_label" TEXT NOT NULL DEFAULT '',
    "joiner_token_hash" BYTEA NOT NULL,
    "holder_token_hash" BYTEA,
    "holder_device_key_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'waiting',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "e2ee_pairing_session_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "e2ee_pairing_session_purpose_check" CHECK ("purpose" IN ('own-device')),
    CONSTRAINT "e2ee_pairing_session_status_check" CHECK ("status" IN ('waiting', 'answering', 'done', 'aborted')),
    CONSTRAINT "e2ee_pairing_session_token_check" CHECK (octet_length("joiner_token_hash") = 32 AND ("holder_token_hash" IS NULL OR octet_length("holder_token_hash") = 32)),
    CONSTRAINT "e2ee_pairing_session_label_check" CHECK (char_length("joiner_label") <= 120 AND char_length("joiner_app_device_id") <= 200)
);

CREATE TABLE "e2ee_pairing_message" (
    "session_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "side" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "body" BYTEA NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "e2ee_pairing_message_pkey" PRIMARY KEY ("session_id","seq"),
    CONSTRAINT "e2ee_pairing_message_side_check" CHECK ("side" IN ('joiner', 'holder')),
    CONSTRAINT "e2ee_pairing_message_type_check" CHECK ("type" IN ('commit', 'key', 'reveal', 'encapsulation', 'confirm', 'handover', 'done')),
    CONSTRAINT "e2ee_pairing_message_body_check" CHECK (octet_length("body") <= 4096)
);

CREATE INDEX "e2ee_pairing_session_user_id_expires_at_idx" ON "e2ee_pairing_session"("user_id", "expires_at");
CREATE INDEX "e2ee_pairing_session_expires_at_idx" ON "e2ee_pairing_session"("expires_at");

ALTER TABLE "e2ee_pairing_session" ADD CONSTRAINT "e2ee_pairing_session_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "e2ee_pairing_message" ADD CONSTRAINT "e2ee_pairing_message_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "e2ee_pairing_session"("id") ON DELETE CASCADE ON UPDATE CASCADE;
