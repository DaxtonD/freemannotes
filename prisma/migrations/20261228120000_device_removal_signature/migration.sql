-- Removing a device needs the person's identity signature (encrypted-workspaces-plan.md, decision 55).
--
-- A stolen sign-in alone used to be enough to mark every device removed, and each device wiped its
-- keys on seeing that, leaving only the recovery phrase. Now the device doing the removing signs it
-- with the identity key, the server checks the signature before marking anything, and keeps it here
-- so every device can check it too before acting on it. Nullable: a device that was never removed
-- has none. The branch has never run on a real database, so no removed device is without one.
ALTER TABLE "e2ee_device" ADD COLUMN "revocation_signature" BYTEA;
