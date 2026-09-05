-- Greenfield staff authentication no longer uses external identity providers.
-- Historical migrations remain immutable; this migration removes the retired runtime table.
PRAGMA foreign_keys = ON;

DROP TABLE access_user_external_identities;
