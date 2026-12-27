-- Removing one of your devices signs that device out (encrypted-workspaces-plan.md, decision 49a).
-- Sign-ins carry the browser's id (server/knownDevice.js) in the session cookie; the device that
-- holds encrypted-workspace keys records which browser it is, from the cookie, never from what a
-- client says; and removing it writes that browser here, so its sessions made before then end.
ALTER TABLE "e2ee_device" ADD COLUMN IF NOT EXISTS "known_device_id" TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS "browser_sign_out" (
    "user_id" UUID NOT NULL,
    "known_device_id" TEXT NOT NULL,
    "signed_out_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "browser_sign_out_pkey" PRIMARY KEY ("user_id", "known_device_id"),
    CONSTRAINT "browser_sign_out_known_device_id_check" CHECK (char_length("known_device_id") BETWEEN 1 AND 64)
);
ALTER TABLE "browser_sign_out" ADD CONSTRAINT "browser_sign_out_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
