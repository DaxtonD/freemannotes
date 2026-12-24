-- Sign-in cookies made before `sessions_valid_after` stop working: set on a password reset, an admin
-- setting a new password, and "Sign out other devices". The reason is shown to whoever got signed out.
-- Both empty means every cookie the account already has keeps working, so nobody is signed out by
-- this migration itself.
ALTER TABLE "user" ADD COLUMN "sessions_valid_after" TIMESTAMP(3);
ALTER TABLE "user" ADD COLUMN "sessions_ended_reason" TEXT;
