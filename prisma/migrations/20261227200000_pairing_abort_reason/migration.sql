-- Why a check between two of your devices stopped, so the asking device can say which ("a picture
-- didn't match", "your other device said it wasn't yours") instead of only "it stopped", and the
-- inbox can keep a line for "Not me". Empty for a check that didn't stop early.
ALTER TABLE "e2ee_pairing_session" ADD COLUMN IF NOT EXISTS "abort_reason" TEXT;
ALTER TABLE "e2ee_pairing_session" ADD CONSTRAINT "e2ee_pairing_session_abort_reason_check"
    CHECK ("abort_reason" IS NULL OR "abort_reason" IN ('cancelled', 'mismatch', 'not-me'));
