---
title: Canonical Center Identity
feature_kind: FOUNDATION
spec_status: APPROVED
implementation_status: IMPLEMENTED
canonical_repo: pino-core
authority: Founder-approved minimal shared Center identity prerequisite
surfaces:
  - pino-core
  - pino-team-os
related_features:
  - docs/features/approved/tos-access-control.md
  - docs/features/approved/policy-center.md
related_adrs:
  - docs/adr/0018-center-identity-and-local-time.md
code_modules:
  - src/modules/center
---

# Canonical Center Identity Foundation

## Intent

Provide the smallest canonical Center identity required by already-approved PINO contracts that use `CENTER` as a real authorization scope, policy target, and business-time context.

This foundation exists so Core modules can reference a Center by canonical identity instead of labels such as `Cần Thơ`, environment variables, hostnames, or UI strings.

It is deliberately narrow. It does not create a Center Management product, multi-center operating model, facility/Room model, address book, scheduling engine, or policy-inheritance system.

## Approved canonical entity

```text
Center
- id: CenterId
- key: stable operator key
- displayName
- timeZone: IANA timezone identifier
- status: ACTIVE | INACTIVE
- createdAt
- updatedAt
```

### Identity rules

- `id` is the canonical opaque Core ID and follows the existing lowercase UUIDv7 convention.
- `key` is unique and stable for operations/import/bootstrap, but is not canonical identity.
- `displayName` is presentation and may change without changing identity.
- domain records and authorization contexts reference `centerId`, never `displayName` or `key` as identity.
- external/vendor/location labels remain mappings or presentation values, not Center identity.

The current Core ID foundation already enforces lowercase UUIDv7 canonical IDs; Center must reuse it rather than introducing a new identifier scheme.

## Lifecycle

V1 lifecycle is intentionally small:

```text
ACTIVE -> INACTIVE
```

Rules:

- active Center may be referenced by new operational records;
- inactive Center remains resolvable for historical references;
- no normal hard delete after historical references exist;
- reactivation/admin editing is not part of this foundation and requires a later explicit management contract if needed.

No generic Center-management UI or mutation API ships with this foundation.

## Timezone contract

Each Center owns one explicit IANA timezone identifier.

For the current operating Center:

```text
Asia/Ho_Chi_Minh
```

This is required because Center-targeted business policy can use local-clock values such as `17:30-21:00` while canonical event/effective timestamps remain instants.

### V1 timezone safety

Timezone is treated as stable reference data once a Center has operational history. V1 does not allow ordinary runtime timezone edits.

A future requirement to change a Center timezone after historical effective-time records exist must receive a separate lifecycle/history design rather than silently rewriting past interpretation.

### Existing single-center helper

The repository currently has a global `PINO_TIME_ZONE = "Asia/Ho_Chi_Minh"` helper for existing single-center flows. This foundation does not require an unrelated bulk refactor of those flows.

However, new Center-targeted behavior must resolve timezone from canonical Center context rather than introducing more global hard-coded timezone assumptions. In particular, Workforce/Policy Center interpretation of a Center-targeted shift template must use the target Center's `timeZone`.

## Initial Center

The first canonical Center represents the existing Cần Thơ operation.

Approved seed semantics:

```text
key         = can-tho
displayName = Cần Thơ
timeZone    = Asia/Ho_Chi_Minh
status      = ACTIVE
```

The canonical `CenterId` is generated/assigned by Core bootstrap or migration mechanics and must not be derived from `can-tho` or the display name.

The seed must be idempotent for each environment. This spec does not deploy or mutate production data by itself.

## Canonical ownership

Center is shared organizational reference data with one explicit Core owner.

Implementation module:

```text
src/modules/center
```

This module owns only Center identity/reference semantics. Do not expand it into a generic organization/facility/settings module merely because future concepts may also relate to a physical location.

Other modules must consume a typed Center application/domain contract and must not query the Center table through another module's persistence adapter.

## Read contract

Minimum internal Core capability:

```ts
getCenter(centerId)
requireActiveCenter(centerId)
listActiveCenters()
```

Required semantics:

- `getCenter` may return ACTIVE or INACTIVE Center for historical/reference reads;
- `requireActiveCenter` fails for missing or inactive Center when creating new operational state;
- `listActiveCenters` is reference discovery only, not a management surface.

No public unauthenticated Center mutation API is introduced.

## Consumers

### Access Control

Approved Access scope type `CENTER` carries canonical `centerId`.

Center identity does not create a universal scope hierarchy. Access Control continues to use domain-provided canonical resource context and must not infer scope from names/keys.

### Policy Center

A policy definition that supports target type `CENTER` validates the target through the Center contract.

The first planned concrete consumer is Workforce `PA_EVENING_SHIFT @ CENTER`.

Policy Center remains the policy governance mechanism; Center identity itself is reference data, not Founder Policy.

### Workforce

Workforce may use Center identity for:

- Center-targeted staffing policy;
- local business-time interpretation;
- planning resource context.

This foundation does not approve Workforce scheduling, CoverageDemand compilation, or Room-dependent merge rules by itself.

## Persistence contract

Minimum relational shape:

```text
centers
- id TEXT PRIMARY KEY
- center_key TEXT NOT NULL UNIQUE
- display_name TEXT NOT NULL
- time_zone TEXT NOT NULL
- status TEXT NOT NULL
- created_at TEXT NOT NULL
- updated_at TEXT NOT NULL
```

Required constraints:

- canonical ID format validated through existing Core ID boundary;
- unique `center_key`;
- status limited to `ACTIVE | INACTIVE` (repository naming/casing may follow code conventions);
- timezone validated as an accepted IANA timezone before insert/bootstrap;
- no duplicate initial Center on retry.

Indexes beyond the key/primary key are unnecessary until a concrete query requires them.

## Mutation and audit boundary

Initial v1 only needs controlled bootstrap/seed creation and protected internal reads.

Therefore:

- no generic create/update/deactivate Center command is part of v1;
- no Founder Center settings UI is part of v1;
- bootstrap must be deterministic in meaning and idempotent;
- bootstrap/migration provenance is sufficient for initial creation;
- any future user-driven Center mutation requires Access Control, optimistic concurrency, audit, and historical-time review before implementation.

## Stable errors

Minimum internal error concepts:

```text
CENTER_NOT_FOUND
CENTER_INACTIVE
CENTER_TIME_ZONE_INVALID
CENTER_BOOTSTRAP_CONFLICT
```

Raw D1 errors must not become client-facing behavior.

## Platform Foundations review

### F1 Domain Authority & Canonical Identity

One Core-owned Center module; opaque UUIDv7 identity; labels/keys are not identity.

### F2 Access Control & Trust Zone

Protected/internal reference reads only in v1. No generic management UI or public mutation surface.

### F3 Lifecycle & Time

`ACTIVE | INACTIVE`; explicit IANA timezone; timezone stable once operational history exists.

### F4 Mutation Safety

Unique key, idempotent seed/bootstrap, no destructive historical delete. Future user mutation requires a separate concurrency contract.

### F5 Audit & Provenance

Bootstrap/migration provenance is sufficient for initial fixed reference data. User-driven changes, if added later, must be privileged/audited.

### F6 Policy & Configuration Ownership

Center identity and timezone are organizational reference data. Founder Policy may target a Center but does not own Center identity.

### F7 Errors & Operations

Stable missing/inactive/timezone/bootstrap failures; no raw persistence leakage.

## Acceptance criteria

- Core has one canonical Center identity type/source.
- Initial Cần Thơ Center can be created idempotently without deriving identity from a display string.
- `CENTER` scope assignments and policy targets can reference a canonical `CenterId`.
- Center-targeted business time can resolve `Asia/Ho_Chi_Minh` from Center state.
- Existing single-center flows are not needlessly refactored merely to introduce this foundation.
- No Room/facility semantics are inferred from Center.
- No generic Center Management UI/API is introduced.
- No production deployment occurs merely because this spec is approved.

## Non-goals

- Room/facility identity;
- Center address/contact/profile management;
- opening hours;
- Center capacity;
- resource/room booking;
- multi-center policy inheritance/defaults;
- cross-center planning UX;
- Center CRUD UI;
- generic organizational hierarchy;
- retroactive timezone reinterpretation.
