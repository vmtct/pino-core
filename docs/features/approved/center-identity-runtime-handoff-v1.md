---
title: Center Identity Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: center-identity
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to approved Center Identity Foundation
related_specs:
  - docs/features/approved/center-identity.md
  - docs/features/approved/tos-access-control.md
  - docs/features/approved/policy-center.md
related_adrs:
  - docs/adr/0018-center-identity-and-local-time.md
---

# Center Identity Runtime Handoff v1

## Implementation checkpoint — 2026-08-20

The narrow Center Identity v1 slice is `IMPLEMENTED` and `LOCAL_INTEGRATED`.

Evidence:

- migration `0008_center_identity.sql` adds exactly one canonical `centers` table;
- Cần Thơ bootstrap is UUIDv7-based, idempotent, concurrency-tested, and fails closed on conflicting canonical meaning;
- IANA timezone validation and stable Center errors are implemented;
- `getCenter`, `requireActiveCenter`, and `listActiveCenters` are implemented and tested for ACTIVE, INACTIVE, and missing state;
- the complete migration chain applies on a fresh isolated local D1 state;
- repository validation and CI pass;
- independent PRE-MAIN audit found no unresolved runtime P0/P1 drift.

This classification applies only to the Center reference runtime. It does not claim downstream Access Control, Workforce, or Policy Center integration, staging/production readiness, or any production data mutation.

## Goal

Implement the smallest canonical Center runtime required by Access Control, Policy Center, and Workforce without expanding scope into Room/facility management or generic Center administration.

This handoff is implementation-ready once the implementation agent has inspected current repository conventions. It does not authorize production deployment.

## Required module boundary

Add one narrow business/reference module:

```text
src/modules/center/
  domain/
  application/
  infrastructure/   # only if current repository convention requires it
```

The Center module owns:

- `Center` entity/value contracts;
- Center repository interface;
- controlled seed/bootstrap use case;
- internal read use cases;
- Center-specific validation/error mapping.

It must not own:

- Room/facility;
- address/contact profile;
- opening hours;
- staffing policy;
- Access role assignments;
- Policy Center lifecycle;
- generic organization hierarchy.

Other modules consume Center contracts/use cases and must not query the `centers` table through a foreign persistence adapter.

## Canonical type

Implementation should align with existing Core ID style conceptually:

```ts
type CenterId = CanonicalId<"center">;

type CenterStatus = "ACTIVE" | "INACTIVE"; // casing may follow repository convention

interface Center {
  id: CenterId;
  key: string;
  displayName: string;
  timeZone: string;
  status: CenterStatus;
  createdAt: string;
  updatedAt: string;
}
```

Do not introduce numeric IDs, slugs-as-IDs, or name-derived IDs.

## Persistence slice

Add one migration after the current latest migration number in the implementation branch.

Conceptual SQL:

```sql
CREATE TABLE centers (
  id TEXT PRIMARY KEY,
  center_key TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  time_zone TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'INACTIVE')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

Adapt exact status casing and timestamp convention to existing schema conventions rather than creating a local exception.

Do not add speculative indexes, JSON settings columns, address fields, Room fields, or generic metadata blobs.

## Initial seed/bootstrap

Exactly one initial Center meaning is approved:

```text
key         = can-tho
displayName = Cần Thơ
timeZone    = Asia/Ho_Chi_Minh
status      = ACTIVE
```

Requirements:

- idempotent per environment;
- canonical UUIDv7 ID is generated/assigned by Core mechanics and is not derived from key/name;
- retry cannot create a duplicate `can-tho` Center;
- conflicting existing row with the same key but materially different bootstrap meaning must fail explicitly rather than silently overwrite canonical state;
- no production seed is run merely by creating the implementation branch.

The implementation agent may use the repository's migration/bootstrap convention after inspection. Do not create a generic seed framework unless current infrastructure already has one or the Center slice concretely needs it.

## Timezone validation

`timeZone` must be validated as a usable IANA timezone before controlled creation.

A minimal runtime validation compatible with the Worker/Node target is acceptable, for example proving that `Intl.DateTimeFormat` accepts the timezone. Do not add a large timezone dependency solely for this foundation.

V1 has no ordinary timezone update command.

## Internal application contract

Implement the equivalent of:

```ts
getCenter(centerId): Promise<Center | null>
requireActiveCenter(centerId): Promise<Center>
listActiveCenters(): Promise<Center[]>
```

Semantics:

- `getCenter` returns historical INACTIVE state if the ID exists;
- `requireActiveCenter` returns stable `CENTER_NOT_FOUND` or `CENTER_INACTIVE` outcomes;
- `listActiveCenters` only returns active reference rows;
- none of these APIs infer Center from labels, current hostname, Access email, or environment name.

Do not expose generic public HTTP mutation routes.

## Existing time helper compatibility

Current Core has a global `PINO_TIME_ZONE = "Asia/Ho_Chi_Minh"` helper.

For this slice:

- do not perform a broad rewrite of existing booking/calendar behavior;
- keep current behavior intact;
- add no new Center-targeted code that depends on the global constant;
- when the first `PA_EVENING_SHIFT @ CENTER` adapter is implemented, resolve the target Center and use `Center.timeZone` for local-clock interpretation.

If implementation discovers an existing Center-targeted flow that cannot be correct without immediate conversion, stop and report it rather than silently widening this slice.

## Access Control integration boundary

This slice does not implement Access Control runtime.

It only provides the canonical target identity that Access will later use for `CENTER` assignments/resource context.

Rules:

- `scopeId` for `CENTER` is a canonical `CenterId`;
- Access must not authorize from Center key/display name;
- no implicit `GLOBAL > CENTER > PATH` hierarchy is added by Center.

Center runtime may be implemented before or after Access runtime, but Policy Center protected use must not ship until Access runtime exists.

## Policy Center integration boundary

This slice does not implement Policy Center runtime.

It enables a domain policy definition such as:

```text
WORKFORCE / PA_EVENING_SHIFT / CENTER:<centerId>
```

to validate a canonical target and obtain timezone.

Policy Center must consume a Center contract, not query Center persistence directly.

## Errors

Add stable codes consistent with the existing structured error foundation:

```text
CENTER_NOT_FOUND
CENTER_INACTIVE
CENTER_TIME_ZONE_INVALID
CENTER_BOOTSTRAP_CONFLICT
```

If the repository convention prefers one shared `PLATFORM_CONFLICT` mapping with internal domain reason, preserve the public structured-error doctrine while still making tests/domain behavior unambiguous. Do not leak D1 error strings.

## Audit

No user-facing Center mutation exists in v1.

Initial controlled bootstrap/seed does not require a new generic privileged audit workflow beyond repository migration/bootstrap provenance.

If an implementation agent adds any runtime user-triggered Center mutation, that is scope expansion: stop and request architecture review because Access Control + audit + concurrency semantics are then required.

## Required tests

At minimum:

1. canonical Center ID uses existing UUIDv7 validation/generation;
2. `can-tho` seed/bootstrap is idempotent;
3. retry does not duplicate Center;
4. conflicting duplicate key fails deterministically;
5. initial Center is ACTIVE with `Asia/Ho_Chi_Minh`;
6. invalid IANA timezone is rejected;
7. `getCenter` returns ACTIVE and INACTIVE Center by ID;
8. missing Center returns stable not-found behavior;
9. `requireActiveCenter` rejects INACTIVE Center;
10. `listActiveCenters` excludes INACTIVE Center;
11. display-name changes in fixtures do not alter canonical identity behavior;
12. no read use case resolves Center by display name as authority;
13. existing time/calendar tests continue to pass unchanged;
14. migration portability verification passes.

## Validation commands

Use the repository's existing scripts. Current pino-core contract includes:

```text
npm run lint
npm run typecheck
npm run verify:migrations:portable
npm test
npm run verify
```

Run local D1 migration/tests only. Do not apply production migrations or deploy.

## Suggested implementation sequence

```text
1. inspect current migration/module/error patterns
2. add Center domain type + repository contract
3. add centers migration
4. add D1 repository adapter
5. add timezone validator
6. add idempotent initial Center bootstrap/seed
7. add read use cases
8. add unit/integration tests
9. run npm run verify
10. independent spec-vs-code-vs-test audit
```

Do not combine this PR with Access runtime or Policy Center runtime unless a later integration step explicitly requests it.

## Definition of Done

Center Identity v1 is implementation-complete when:

- one canonical `centers` table exists locally/dev through a migration;
- `CenterId` uses existing Core UUIDv7 semantics;
- initial Cần Thơ Center exists idempotently in the validated environment;
- Center timezone is explicit and validated;
- internal read contracts work and are tested;
- no generic Center CRUD/UI exists;
- no Room/facility semantics were introduced;
- no production migration/deployment occurred;
- `npm run verify` passes;
- independent review finds no material drift from this handoff.
