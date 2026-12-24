-- Settings the server makes for itself. The first is the secret sign-in cookies are signed with,
-- made on first start when AUTH_JWT_SECRET is unset or one of the example placeholders
-- (server/signingSecret.js). A usable AUTH_JWT_SECRET always wins, and nothing is written then.
CREATE TABLE "server_setting" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "server_setting_pkey" PRIMARY KEY ("key")
);
