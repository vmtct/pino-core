# PAP-1020 — PINO Cần Thơ administrative Learner Center

## Intended behavior
Center for administrative ownership is distinct from Enrollment (actual Running Class placement). Founder directed PINO Cần Thơ for legacy ACTIVE Learners. Production Center identity was read-only verified: key `can-tho`, ID `01a0b0ce-6e54-76e5-b4a4-fc9729166123`. The test-only `e2e-comparator` Center must not receive any of these mappings.

Migration `0142_student_center_affiliations.sql` creates one administrative owner per learner, with source, provenance and actor. No rows are inserted by the migration. The BO Core read service accepts authorized Center affiliation OR genuine class Enrollment for Learner Directory, Subscription Directory, active Path summaries and Lifecycle. Existing transport authorization still intersects `student.profile.view` and `membership.subscription.view` Center grants. Missing/empty grants never fall back to GLOBAL.

## Protection of historical entitlement
Never create synthetic Enrollment, change a Subscription's lifecycle or service units, or modify parent login/credentials, role grants, Staff and Center identities in this work. Production currently had 121 ACTIVE Learners, 21 ACTIVE Subscriptions, 399 net service units, and zero Enrollments at the observed checkpoint. All 21 ACTIVE Subscriptions have positive recorded ledger units, so they are not legacy trash.

## Admission order: not executable at merge
1. Require exact Core source SHA and PR review, CI, and automated negative-scope tests.
2. Admit migrations `0141` then `0142` on shared Staging with isolated writer lease, correct migration ledger, verified Time Travel recovery, then activate corresponding Core Worker version. Verify Center and Subscription Directory on authenticated accounts; distinguish `401`, `403`, empty scope, other Center and valid global rights.
3. For Production, require PAP-185 exact Founder release permit, exclusive D1 writer lease, verified recovery and immutable identity snapshots. After Producer Core migrations `0137–0142` and before serving code that requires affiliation table, run the separately approved legacy backfill candidate in `ops/pap1020-cantho-prod-backfill.sql` **only after live exact-count admission**. This SQL is in ops/, not the migration directory, and never runs automatically.
4. Backfill gate expects unchanged 121 ACTIVE learners, 0 existing affiliations, 0 enrollments, 21 ACTIVE Subscriptions, 17 access users, 7 roles, 30 grants, and exact active PINO Cần Thơ Center ID. If the source data differs, do not weaken or silently rerun the gate: reconcile and reapprove.
5. Require exactly 121 matching mappings to `can-tho`, zero affiliation to `e2e-comparator`, zero missing ACTIVE mappings; protect 21 Subscriptions, service-unit ledger, all user/role/parent/Staff/Center rows, audit and billing. Check FK=0, same exact type/name for migration schema and deployment readback.

## Deferred, not faked
New Student Intake still needs an independently authorized Center-affiliation create action. Current backfill covers existing ACTIVE Production Learners as explicitly authorized; it is NOT a blanket permission to attach every future learner to Cần Thơ. Real Enrollment stays governed by staff scheduling, policy and capacity.

## Verification
`npm run types && npm run typecheck` and `npx vitest run test/pap1020-learner-center-affiliation.test.ts`.
Tests cover Center A positive read, Center B and empty-scope denial, global-reader behavior, subscription unit preservation and zero fabricated Enrollment. Local tests do not replace the Staging/Production authenticated access smoke.

**No Production writes or Worker deployment are part of this PR.**