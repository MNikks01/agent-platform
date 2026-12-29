-- Holds the audit log of accounts: sign-ins, second factors, deletions. It has no members, so no request
-- can reach it. As a workspace it is sealed, signed and copied like every other audit log.
INSERT INTO "workspace" ("id", "name") VALUES ('00000000-0000-0000-0000-000000000000', 'Accounts of this platform');
