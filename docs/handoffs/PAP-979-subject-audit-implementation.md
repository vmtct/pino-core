# PAP-979 Core implementation handoff

Feature-Code: PLT-BO; Feature-Id: bo-operational-read-plane; Project-Code: PRJ-PLT.

Scope and contract: [registered amendment](../features/approved/bo-operational-read-plane-subject-audit-pap979.md). Base current main 2c782c20f2d30bc737dbbe886946b46a2020969d. New isolated branch feat/pap979-subject-audit-api; sole writer Codex Local i5, claimed PAP-979 comment 16095 after FC1 receipt 16091. Existing Core #1836 is still documentation only; this PR implements a separate private BO route.

Security evidence: exact type+ID+environment SQL, entity-derived Class resource, canonical current actor/BO/domain ACL before and after query, no caller-selected tenant/resource, no raw payload projection/search, generic actor labels, all values redacted, encrypted actor/query/resource/version-bound keyset cursor, limit 1..50. SQL statements are parameterized; the action CASE is generated from compile-time labels only.

UNIT / CONTRACT: local 54/54 passed across new audit contract, existing BO learner/delivery and Access security tests. Scope tests include PATH/Class-only denial, mixed-grant bypass and revocation during query. Exact final results/commit and CI are recorded in Jira/PR, not inferred from this prose. Tests use isolated local D1 only. No real staging API PASS, integrated E2E or new visual claim belongs to this Core PR.

Remaining functional limits: Center-only Student history is denied because historical Student Center provenance does not exist. Scoped Class history returns 409 if any event lacks matching historical Center proof. Existing global authorized domain readers can use redacted history. No mutation/backfill is authorized to hide these limitations. DB tenancy is single PINO tenant per binding, not a new multi-tenant model. FC1 must validate actual staging bindings/actors/denials and decide whether the scoped-history limitation meets acceptance or needs a separately admitted domain follow-up.

Dependency order: FC1 source review/admission -> Core merge and exact serving promotion under separate authority -> Team History PR based on #848 (which depends on #845) -> FC1 combined exact-head admission and staging serving. Reconcile #847 React independently; do not overwrite #848 static renderer. No #847 branch/worktree edits here.

INDIE_WAIVED_BY_FOUNDER (PAP-507), never independent PASS. Stop at DEV_HANDOFF_READY only when immutable PR head and required CI are proven; known limitations remain explicit. No merge/deploy/migration/Production/outbound action.
