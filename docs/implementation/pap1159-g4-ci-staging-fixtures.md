# PAP-1159 — Staging-only G4 fixture contract

Authority: PAP-1159 / PAP-1074, approved Core Access Control (tos-access-control). No Production enablement.

**Entry:** authenticated private Core BO command PROVISION_PAP1159_G4_STAGING_FIXTURES, two different 24–128 character password arguments, Idempotency-Key, and active GLOBAL Founder actor with staff.record.create, access.user.manage and access.role.assign. APP_ENV must be staging; STAFF_PASSWORD_PEPPER must exist.

**Fixed identities:** pap1159-g4-founder@pino.invalid and pap1159-g4-manager@pino.invalid. Two separate canonical Users linked to synthetic StaffMembers. Global-read custom role contains only team.bo.access, bo.operations.view, staff.record.view, student.profile.view and membership.subscription.view. Center manager custom role contains only team.bo.access at can-tho. Neither fixture receives built-in Founder system role or mutation permissions. Both role assignments expire after seven days. No applicant identity documents, notification or other outbound data.

**Mutation safety:** fixed role keys/email/permissions; deny role/email collisions rather than overwrite; atomic D1 accounts/credential/assignment/audit writes; use Core password hashing; return only role, email, canonical User ID, expiry and scope. Never log, audit, store or return raw passwords. Independent Core server permission checks remain mandatory for all routes. No automatic cleanup after each E2E run; future rotation/revocation is explicitly controlled.

**Separate HO gate:** only exact global-read fixture user ID may be admitted to Team Staging HO_PILOT_FOUNDER_USER_IDS via approved config change and deployment; Manager is not allowed. HO allowlist itself grants no permission. Do not change Production or use wildcard access.

**Separate GitHub gate:** install four secrets under protected GitHub g4-staging environment only (TDD_G4_FOUNDER_EMAIL, TDD_G4_FOUNDER_PASSWORD, TDD_G4_MANAGER_EMAIL, TDD_G4_MANAGER_PASSWORD), never use existing Founder Chrome cookies, passwords or storageState. After exact Main CI + guarded Staging CD + Worker serving 100% same SHA, manual G4 workflow must actually PASS all ten real read-only tests. Secrets/account creation alone do not close G4.

## Platform foundations review

- Canonical identity and authority: Core Access Users, scoped custom read-only roles; StaffMember distinct; no system Founder grant.
- Actor and trust: authenticated GLOBAL Founder, established AccessService auth checks, staging-only command, no generic body-defined roles.
- Lifecycle: role assignments automatically expire after seven days; future rotation/revocation separately governed.
- Safety: fixed fixture configuration, preflight collision denial, D1 atomic commit, strong distinct passwords, private command and mandatory idempotency key.
- Audit: normal ACCESS_USER_CREATED and ACCESS_ROLE_ASSIGNED events with user ID, scope, actor, expiry and no secret.
- Policy: no new permission definition or configurable business policy; HO pilot admission is a distinct deployment setting.
- Fail closed: Production, absent Core rights, weak/shared passwords, missing Center/pepper/permissions or duplicate actors/roles are rejected without writes.

Tests: test/pap1159-g4-staging-fixture-provisioning.test.ts.
