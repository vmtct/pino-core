# Migrations

Migrations are numbered, forward-only SQL files in `migrations/`. Wrangler records applied files in `d1_migrations`.

Rules:

1. Never edit a migration after it has reached a shared environment.
2. Apply and test the complete history against a blank local D1.
3. Promote the same reviewed files through development, staging, and production.
4. Name the target environment explicitly for every remote command.
5. Export or otherwise verify an approved recovery point before a production migration.
6. Production migration execution requires separate Founder approval.
`0002_identity_foundation.sql` adds pre-canonical public registrations, canonical Parents and Students, guardian relationships, promotion provenance, hashed parent sessions, and immutable lifetime trial state. Apply migrations in numeric order. The upgrade path is validated from a database containing `0001`; the blank path applies both migrations. Development remote migration is permitted only after local validation and publication of the matching commit.
