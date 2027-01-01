-- Encrypted workspaces, phase 6: other people in an encrypted workspace (encrypted-workspaces-plan.md,
-- decisions 64-66). Someone invited into one can't read it until a member who holds its key has checked
-- them in with the pictures. The check sets up trust between the two PEOPLE (e2ee_person_trust, both
-- ways); letting them into one workspace is a separate, smaller thing (e2ee_admission), so a person
-- checked once is let into the next workspace without the pictures again.

-- 1. A check between two people runs through the same session table as a check between your own
--    devices. It also says which workspace it's for and who answered. For 'person', user_id is the
--    person being checked in.
ALTER TABLE "e2ee_pairing_session" ADD COLUMN "workspace_id" UUID;
ALTER TABLE "e2ee_pairing_session" ADD COLUMN "holder_user_id" UUID;

ALTER TABLE "e2ee_pairing_session" DROP CONSTRAINT "e2ee_pairing_session_purpose_check";
ALTER TABLE "e2ee_pairing_session" ADD CONSTRAINT "e2ee_pairing_session_purpose_check" CHECK (
    ("purpose" = 'own-device' AND "workspace_id" IS NULL AND "holder_user_id" IS NULL)
    OR ("purpose" = 'person' AND "workspace_id" IS NOT NULL
        AND ("holder_user_id" IS NULL OR "holder_user_id" <> "user_id")
        AND ("status" NOT IN ('answering', 'done') OR "holder_user_id" IS NOT NULL))
);

-- access-changed: one of the two was taken out of the workspace, or the one checking stopped being
-- allowed to let people in, while the check was running.
ALTER TABLE "e2ee_pairing_session" DROP CONSTRAINT "e2ee_pairing_session_abort_reason_check";
ALTER TABLE "e2ee_pairing_session" ADD CONSTRAINT "e2ee_pairing_session_abort_reason_check"
    CHECK ("abort_reason" IS NULL OR "abort_reason" IN ('cancelled', 'mismatch', 'not-me', 'access-changed'));

CREATE INDEX "e2ee_pairing_session_workspace_id_user_id_idx" ON "e2ee_pairing_session"("workspace_id", "user_id");

ALTER TABLE "e2ee_pairing_session" ADD CONSTRAINT "e2ee_pairing_session_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "e2ee_pairing_session" ADD CONSTRAINT "e2ee_pairing_session_holder_user_id_fkey" FOREIGN KEY ("holder_user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 2. "I checked this person, and this is their identity key." Written by the truster's own device and
--    signed by the truster's identity, so the server can't add one; each device checks the signature
--    against its own person's identity before believing it. Never removed when someone leaves a
--    workspace: it's about the person, not the workspace. A new identity (Start over) needs a new check.
CREATE TABLE "e2ee_person_trust" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "subject_user_id" UUID NOT NULL,
    "subject_identity_key" BYTEA NOT NULL,
    "signature" BYTEA NOT NULL,
    "via_workspace_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "e2ee_person_trust_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "e2ee_person_trust_not_self" CHECK ("user_id" <> "subject_user_id"),
    CONSTRAINT "e2ee_person_trust_key_length" CHECK (octet_length("subject_identity_key") = 32),
    CONSTRAINT "e2ee_person_trust_signature_length" CHECK (octet_length("signature") = 66)
);

CREATE UNIQUE INDEX "e2ee_person_trust_subject_key_key" ON "e2ee_person_trust"("user_id", "subject_user_id", "subject_identity_key");
CREATE INDEX "e2ee_person_trust_subject_user_id_idx" ON "e2ee_person_trust"("subject_user_id");

ALTER TABLE "e2ee_person_trust" ADD CONSTRAINT "e2ee_person_trust_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "e2ee_person_trust" ADD CONSTRAINT "e2ee_person_trust_subject_user_id_fkey" FOREIGN KEY ("subject_user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "e2ee_person_trust" ADD CONSTRAINT "e2ee_person_trust_via_workspace_id_fkey" FOREIGN KEY ("via_workspace_id") REFERENCES "workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 3. "This member was checked in to this workspace, with this identity key, by this person." Signed by
--    whoever let them in. It hangs off the membership itself, so taking someone out of the workspace
--    takes it away with no code path able to forget (decision 36).
CREATE TABLE "e2ee_admission" (
    "workspace_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "identity_key" BYTEA NOT NULL,
    "admitted_by_user_id" UUID,
    "signature" BYTEA NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "e2ee_admission_pkey" PRIMARY KEY ("workspace_id", "user_id"),
    CONSTRAINT "e2ee_admission_not_self" CHECK ("admitted_by_user_id" IS NULL OR "admitted_by_user_id" <> "user_id"),
    CONSTRAINT "e2ee_admission_key_length" CHECK (octet_length("identity_key") = 32),
    CONSTRAINT "e2ee_admission_signature_length" CHECK (octet_length("signature") = 66)
);

CREATE INDEX "e2ee_admission_user_id_idx" ON "e2ee_admission"("user_id");

ALTER TABLE "e2ee_admission" ADD CONSTRAINT "e2ee_admission_membership_fkey" FOREIGN KEY ("user_id", "workspace_id") REFERENCES "workspace_member"("user_id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "e2ee_admission" ADD CONSTRAINT "e2ee_admission_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "e2ee_admission" ADD CONSTRAINT "e2ee_admission_admitted_by_user_id_fkey" FOREIGN KEY ("admitted_by_user_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Only an encrypted workspace has anyone to check in.
CREATE FUNCTION "e2ee_admission_only_when_encrypted"() RETURNS trigger AS $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM "workspace" w WHERE w."id" = NEW."workspace_id" AND w."encrypted") THEN
		RAISE EXCEPTION 'workspace %: it is not encrypted, so nobody is checked in to it', NEW."workspace_id"
			USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER "e2ee_admission_only_when_encrypted"
	BEFORE INSERT OR UPDATE OF "workspace_id" ON "e2ee_admission"
	FOR EACH ROW EXECUTE FUNCTION "e2ee_admission_only_when_encrypted"();

-- 4. How an account was made, for the check screen ("Account made Jan 2, 2027, by the server's admin").
--    Every account-making path sets it from now on. Before now nothing was recorded, so the only thing
--    filled in is what can be proved: an account whose email used a registration invitation. The rest
--    stay empty, and the check screen then gives the date alone rather than a guess.
ALTER TABLE "user" ADD COLUMN "created_via" TEXT;
ALTER TABLE "user" ADD CONSTRAINT "user_created_via_check"
    CHECK ("created_via" IS NULL OR "created_via" IN ('first-account', 'invitation', 'sign-up', 'admin'));

UPDATE "user" u SET "created_via" = 'invitation'
WHERE EXISTS (
    SELECT 1 FROM "user_registration_invite_token" t
    WHERE lower(t."email") = lower(u."email") AND t."used_at" IS NOT NULL
);

-- 5. When someone joined a workspace, so the check screen can say how long two people have shared one
--    ("You've shared with this account since March 2026"). Memberships made before now stay empty
--    rather than get a made-up date: the column is added first and given its default after.
ALTER TABLE "workspace_member" ADD COLUMN "created_at" TIMESTAMP(3);
ALTER TABLE "workspace_member" ALTER COLUMN "created_at" SET DEFAULT CURRENT_TIMESTAMP;
