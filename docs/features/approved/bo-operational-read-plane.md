---
title: BO Operational Read Plane
document_type: FEATURE_SPEC
feature_id: bo-operational-read-plane
feature_kind: FOUNDATION
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
authority: Founder-approved Wave 2B-1 implementation authority
surfaces: pino-core, pino-team-os
related_adrs: 0009, 0011
code_modules: src/transport/bo, src/app/operational-read-service.ts
---

# BO Operational Read Plane

## Intent

Give the Founder a useful, read-only Back Office projection over canonical Path Programs, Running Classes, Syllabi, Sessions, and Session Registrations without creating a competing admin domain.

## Behavior

- A verified BO identity must first pass the canonical BO surface gate.
- Operational reads additionally require `bo.operations.view @ GLOBAL`.
- The private `BoAccessControlPlane` exposes only `GET /context`, `GET /path-programs`, `GET /running-classes`, `GET /syllabi`, `GET /sessions`, and `GET /sessions/:sessionId/registrations` for this slice.
- Team OS exposes equivalent `/api/bo/**` facades and desktop BO pages.
- Any non-read method or unregistered BO operation fails closed with a canonical structured error.

## Domain Rules

- Core modules and canonical IDs remain authoritative; this feature creates projections only.
- Team OS never queries D1, Notion, or Founder transport as a fallback.
- Authentication identity and authorization context come only from the verified Cloudflare Access assertion and current Core state.
- Email, user, staff, username, query, body, and arbitrary resource selectors cannot switch the actor or widen the collection read.
- `/api/founder/**` remains isolated on the BO host; TOS and BO host boundaries remain distinct.
- Session registration reads are scoped by the canonical Session ID in the route.

## UX Implications

BO uses the approved desktop grouped-sidebar shell. Wave 2B-1 provides Overview, Running Classes, Sessions, Registrations, and Syllabus / Programs as dense read-only views with loading, empty, error, and traceable canonical-ID states. No edit affordances or disabled write placeholders are included.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

- Catalog owns Path Programs and the preserved Syllabus projection; `delivery-occurrence-capacity` owns Running Classes and Sessions; `participation-attendance-visit-diary` owns learner participation/attendance truth consumed by operational projections.
- Existing Core UUIDv7 IDs are projected unchanged.
- No BO entity, alternate ID, local persistence model, or cross-module adapter import is introduced.
- Existing application services and the shared operational read projection are reused.

### F2. Access Control, Actor Context, and Trust Zone

#### Actors

Founder is the approved Wave 2B-1 actor.

#### Trust Zone and Data Exposure

Founder/control-plane only. The projection includes canonical operational fields already available to the private Founder read transport. Registration contact data remains inside the protected private BO boundary.

#### Permissions

`team.bo.access` opens the BO surface. `bo.operations.view` authorizes this read plane and is `BO`, `read`, and `GLOBAL` only.

#### Scope

Wave 2B-1 collection reads require a GLOBAL effective grant. Scoped operational administration is a later governed slice.

#### Context / Ownership Rules

The authenticated principal is resolved solely from the verified Access identity. Session registration reads use the canonical route Session ID; client identity selectors are ignored.

#### UI Visibility

Navigation is presentation only. Direct APIs perform the same server-side authentication and Core authorization.

#### Server Enforcement

Team OS verifies the BO Access JWT and forwards the verified identity through `PINO_BO_CORE`. Core resolves the canonical User, checks BO entry, and authorizes `bo.operations.view` for every operational read.

#### Explicit Deny Cases

Missing/invalid identity, unknown/inactive User, missing BO entry, missing feature permission, non-GLOBAL grant, non-GET method, forged selectors, invalid canonical Session ID, unregistered BO path, cross-host access, and public Core fetch access all deny.

### F3. Lifecycle and Time

This read plane does not create or transition state. It projects existing lifecycle/status and canonical timestamps. Session times remain canonical UTC snapshots; UI may format them for `Asia/Ho_Chi_Minh`.

### F4. Mutation Safety, Idempotency, and Concurrency

NOT_APPLICABLE: Wave 2B-1 has no mutation contract, idempotency key, command receipt, or state transaction. Non-read methods are rejected.

### F5. Audit and Change Provenance

No domain mutation occurs, so no new domain audit event is required. Additive permission-registry synchronization continues to use `ACCESS_PERMISSION_REGISTRY_CHANGED` under the existing Access contract.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

- Core authority, verified-identity-only actor resolution, BO surface plus feature authorization, GLOBAL-only Wave 2B-1 read permission, host isolation, and read-only behavior.

#### `POLICY`

NOT_APPLICABLE: no Founder-configurable business policy is introduced.

#### `OPERATIONAL_DECISION`

NOT_APPLICABLE: the feature displays existing decisions but creates none.

#### `DEPLOYMENT_CONFIG`

Cloudflare Access audience/team domain, `PINO_BO_CORE`, and BO hostname routing remain deployment configuration and are unchanged by this source delivery.

### F7. Errors, Observability, and Operational Failure

- Existing canonical Access, invalid-input, not-found, method-not-allowed, database-unavailable, and internal errors are preserved.
- Team OS preserves the Core request ID and returns `cache-control: no-store`.
- Authentication tokens and sensitive assertion data are never logged or returned.
- Core binding failure returns a bounded internal error; there is no alternate data-source fallback.

## Acceptance Criteria

- Founder BO identity can read all five canonical operational capabilities.
- BO entry alone cannot read operational data without the feature permission.
- Missing/invalid identity and ordinary TOS identity fail before data exposure.
- Identity/resource selector forgery cannot alter actor or widen access.
- All Wave 2B endpoints are GET-only and preserve structured errors/request IDs.
- BO/TOS/Founder host isolation remains intact.
- BO desktop pages provide clear loading, empty, error, and canonical-data states without write controls.
- Repository validation passes with no schema or migration change.

## Non-goals

Bookings, attendance mutation, Open Studio mutation, Workforce Scheduling, rewards, learner progression, Pinoria, policy or permission administration, write controls, new D1 tables, and production deployment are excluded.

## Technical Readiness

Existing Access Control, `BoAccessControlPlane`, Founder read projections, Catalog/Delivery services, D1 schema, and Team OS BO shell satisfy the prerequisites. No ADR or migration is required. The registered runtime handoff defines the exact source slice.

## Related

- `docs/platform-foundations.md`
- `docs/feature-governance.md`
- `docs/team-surface-access-control-v1.md`
- `docs/features/approved/tos-access-control.md`
- `docs/adr/0009-running-class-syllabus-session-resolution.md`
- `docs/adr/0011-founder-read-contract.md`
