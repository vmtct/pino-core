---
title: HO and Center Administration Contract
feature_kind: FOUNDATION
spec_status: PROPOSED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: PAP-990/PAP-992/PAP-1000 Founder-requested design; runtime not yet admitted
surfaces:
  - pino-core
  - pino-team-os
related_features:
  - docs/features/approved/center-identity.md
  - docs/features/approved/tos-access-control.md
  - docs/features/approved/bo-operational-read-plane.md
related_adrs:
  - docs/adr/0018-center-identity-and-local-time.md
  - docs/adr/0042-ho-surface-and-center-operations.md
code_modules: []
---

# HO/BO Center Authorization — M02A contract proposal

**Tracking:** PAP-1000 under PAP-992 and PAP-990. This is an architecture proposal and executable handoff outline, not an approval to deploy, migrate, or expose new access paths. Future M02B (PAP-1001) and M02C (PAP-1002) have separate source and staging gates.

## Scope and current-state reconciliation

- Canonical `Center` **already exists**: `src/modules/center` with opaque UUIDv7 ID, stable key, display name, IANA timezone, active/inactive status, and internal `getCenter`, `requireActiveCenter`, `listActiveCenters`. Source contract and migration `0008_center_identity.sql` must be reused, not cloned. The existing Cần Thơ seed remains.
- Canonical AccessControl **already exists** with `User`, distinct `StaffMember`, protected Founder role, `RoleAssignment` at `GLOBAL | CENTER | PATH | RUNNING_CLASS`, per-feature permissions, server-side auth, audit and TOS/BO entry. Today `SurfaceApplicability = TOS | BO | BOTH`; `BOTH` means exactly TOS and BO. Current `team.bo.access` is a surface entry permission; it does not authorize business actions.
- Existing enrollment, visits, running classes, shifts and staff assignments contain center-scoped relations. They **do not automatically constitute** a canonical unrestricted Student–Center or Staff–Center membership table. M02C must inventory the actual domain-owner joins before proposing a new link table.
- Existing `bo.operations.view` and some BO-author mutations are GLOBAL under the old design. Neither is HO entitlement; their later migration requires explicit new Core contracts and per-domain source ownership.
- First-party local staff-password authentication (ADR 0040) supersedes obsolete Access/Cloudflare-only text; authentication evidence is distinct from scope and permission truth. No email or provider identity is a privilege claim.

## Product boundaries

**HO:** global PINO administration and authoring of master data, global policies, program/content and network oversight. HO is a distinct protected application surface, **not** BO with a broad client filter. **BO:** operations in exactly one currently authorized Center (House/Station) at a time. **TOS:** execution in assigned staff context. One Core/D1 and one canonical ID per person across Centers. UI components may be shared; domain ownership and authorization cannot be merged merely because navigation is shared.

`Center` remains the canonical operational location ID. Whether a location is a House or Station is a proposed site classification/business profile, not a replacement identity or authorization scope. A generic Center CRUD, hierarchy or Room/Facility model is OUT OF SCOPE for M02A; require a separate approved lifecycle and schema before implementing such attributes.

## Canonical HO hostnames by environment — Founder directive 2026-10-25

| Environment | Canonical HO origin | State |
| --- | --- | --- |
| Production | `https://ho.pinohouse.art` | Approved target hostname; not a deployment/activation approval |
| Staging | `https://ho.staging.pinohouse.art` | Approved target hostname; not evidence that DNS, worker route or auth exists |

DNS names are case-insensitive; always use lower-case canonical hostname in configuration and logs. These are two **separate environment origins**, not aliases to BO, and should be configured through environment-specific routing and origin checks. Do not share production and staging session cookies, keys, callback allowlists or authorization state. Each environment's auth callback, cookie scope, CORS/CSRF origin checks and Cloudflare routing must admit only its intended canonical HO origin. Treat any other `ho.*` hostname as **not approved** until explicitly added to the contract.

No DNS record, Worker route, authentication ingress, Cloudflare zone or production/staging deployment is changed by M02A. PAP-993 implements UI routing only after M02B access admission and the relevant environment gates.

## Proposed permission surface migration

1. Introduce surface `HO` alongside `TOS` and `BO` at the **Core** authorization boundary. Model applicability as a canonical set of surfaces, or lossless extensible encoding, with **backward-compatible mapping**: old `TOS -> {TOS}`, `BO -> {BO}`, `BOTH -> {TOS,BO}`. In particular, `BOTH` must **never** include HO. Preserve existing serialized values/digests until a reviewed additive compatibility migration is admitted.
2. Register an explicit `team.ho.access` entry entitlement, applicable only to HO at `GLOBAL`. It is *entry only*; require a separate action permission applicable to HO at the resource scope for each read/mutation. A BO or TOS permission never turns into an HO permission because the caller is GLOBAL or Founder.
3. The protected Founder system role is a separately reviewed recovery exception: its existing auto-grant/new-permission semantics must be reconciled with HO entitlement without giving arbitrary custom BO roles HO rights, without a silent Founder lockout, and without exposing private Founder endpoints. Define and test recovery/break-glass logging before admission.
4. Until an authorized migration explicitly moves a global-author action from BO to HO, preserve the old API only as separately gated legacy contract; a new HO API cannot forward to an unaudited Founder/private control plane. No generic `surface=HO` query parameter may bypass the old authorization kernel.

## Acting Center contract (BO only)

`selectedCenterId` from a route, cookie or frontend is **untrusted input**, not an authorization grant. Core resolves the current authenticated active User, fresh effective grants, selected canonical Center (must exist and be active), and resource's canonical Center context. Only then it resolves `actingCenterId` as a server-authorized request context. If the selection is absent or ambiguous, fail closed: no implied default Center, even for a User with multiple assignments. A GLOBAL-authorized operator (including Founder where separately granted) can explicitly select an active Center for a BO operation; still cannot author HO masters via the BO route.

Every operation must bind acting Center to its resource: list, search, count, filtered aggregate, export, relation lookup, pagination cursor, detail, read-back, create, update and delete. Cross-Center IDs and related records are denied **at Core query/command boundary**, not postfiltered in React. Client caches/saved views must be keyed by actor + surface + actingCenter and invalidated on switch/revocation. Inactive Center, stale role grants, unknown resource and stale request fail closed. Return no protected existence hints across Centers; use documented 401/403/404 policy. No unmanaged mass listing or audit-table client filtering.

### Proposed private read projections (no implementation admission)

```ts
// HO: authenticated User with distinct HO entitlement and action authorization.
GET /private/ho/context
{ surface: "HO", userId, entitlement: true, availableActions: ["..."] }
// BO: authenticated User; selection is an untrusted hint validated in Core.
GET /private/bo/centers
{ centers: [{ centerId, displayName, timeZone, availableActions: ["..."] }] }
GET /private/bo/context?centerId=<canonical-uuidv7>
{ surface: "BO", userId, actingCenterId, center: { id, displayName, timeZone }, capabilities: ["..."] }
```

Actual transport prefixes and field names must be reconciled with the existing private BoAccessControlPlane and Auth session conventions before coding. Responses never expose unredacted grants, credential tokens, payroll private fields, or other centers' protected business records.

## Student / Staff / Subscription membership and usage

Global StudentProfile and StaffMember each preserve a single canonical ID. Center-specific Enrollment, Visit, Class participation, shift, assignment or payroll facts reference that ID plus a valid authorized Center where domain rules require. M02C first maps existing relations and effective-time semantics; it must **not** create a catch-all `student_centers` or `staff_centers` table by assumption. Only add minimal canonical relations if a defined multi-Center business action cannot use the existing domain truth; preserve idempotency, lifecycle, audit, FK, indexes and historical consistency. Package/price/mission catalogs are global master IDs; consumption belongs to Center-anchored records. No blanket `center_id` on all master tables.

## Security negative test matrix — required before M02B/M02C review

| Case | Expected boundary |
| --- | --- |
| BO account with CENTER(A) asks list/count/search/export for B | 403 or bounded 404; no data/row count leak |
| Forged, inactive, malformed, stale or revoked Center selector | Fail closed; fresh server-grant evaluation |
| BO User with GLOBAL legacy permission but without HO entitlement hits HO | HO entry denied, including mutable global masters |
| Old `BOTH` permission applied on HO after migration | DENIED; old `BOTH` still TOS+BO only |
| New `team.ho.access` without feature permission | HO entry permitted, action denied |
| HO feature permission without `team.ho.access` | HO entry denied |
| Cross-center Student/Staff relation, nested record or pagination cursor | No foreign identity/PII/aggregate disclosure |
| BO-only User without StaffMember link | BO allowed only where entitled; TOS denied |
| Protected Founder rights after new registration and credential recovery | Recovery retained, audited, not an arbitrary BO grant escalation |
| Unauthorized BO mutation of HO global master | 403, no auditless write |
| Role revocation or Center switch during a pending read | No stale cross-center response/cache |
| Payroll/private staff fields and integration secrets | Separate field ACL, mask/redact, server-audited access |

Required positives: two active Centers, single Student identity across both, StaffMember linked to multiple authorized Center operations, legitimate GLOBAL HO actions, and separately authorized center operator; all without duplicate master rows or data widening.

## Platform Foundations F1–F7

F1 **Identity:** one Core Center/User/StaffMember/Student ID, scoped edges; no display names as identity. F2 **Access:** separate HO entitlement plus action permission; BO acting Center validated afresh. F3 **Lifecycle/time:** Center ACTIVE/INACTIVE, effective-dated employment/enrollment and Center IANA timezone, UTC instants. F4 **Mutation:** atomic domain writes, idempotency/replay, concurrency checks and FK; no new writes in M02A. F5 **Audit:** privileged grants, cross-center denials, policy/membership and role changes audited/redacted; protected Founder recovery. F6 **Policy:** global defaults are HO owned, Center overrides separately scoped, authorization is invariant rather than editable policy. F7 **Failure:** explicit deny codes, no stale privilege/cache, safe missing/disabled Center errors and rollback.

## Implementation admission (separate Jira tasks)

**PAP-1001 / M02B:** Accept this security contract and register implementation-ready feature handoff before editing Core permissions/surface enum, auth kernel, private contexts or BO shell. Plan additive D1 registry migration if necessary, prove exact old `BOTH` equivalence in tests and no accidental grants. Targeted Core tests for all negative/positive cases, CI and exact-head review. No shared staging D1 without separate lease/approval.

**PAP-1002 / M02C:** Trace current enrollment, visits, staff identity and shift assignment truth; choose reuse or specific bounded edge schema. Review indexes, FK, uniqueness, transfer semantics and rollback; migration plan separately approved. Add isolated local fixtures for at least two Centers plus shared Student/Staff identity. Never treat the user's no-business-data statement as authority to reset auth, secrets, production or migration ledger.

**Staging and rollout:** PAP-512 still serially stages BO pilot → Pinoria TV → TOS → Staff, then TR-41 reconcile. PAP-990 preparation is separate and does not override it. PAP-971 HOLD_OUTBOUND remains. No E2E before Production ship. M02A is not proof of runtime integration, live entitlement or production release.
