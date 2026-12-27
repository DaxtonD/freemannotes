-- Workspace names were unique across the whole server, so two people on one server couldn't both
-- have a "Groceries". Now they're unique per owner. Every name stored so far was unique on its own,
-- so no existing row can break this.
-- (Case-insensitive uniqueness per owner is the server's check, in server/workspaceRouter.js.)

DROP INDEX IF EXISTS "workspace_name_key";

CREATE UNIQUE INDEX IF NOT EXISTS "workspace_owner_user_id_name_key"
    ON "workspace"("owner_user_id", "name");
