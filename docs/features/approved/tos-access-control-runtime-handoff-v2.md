---
title: TOS Access Control Runtime Handoff v2
document_type: IMPLEMENTATION_HANDOFF
feature_id: tos-access-control
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Technical implementation handoff subordinate to Founder-approved Access Control, Team Surface Entitlements, and Greenfield Bootstrap contracts; introduces no new product semantics
parent_spec: docs/features/approved/tos-access-control.md
---

# TOS Access Control Runtime Handoff v2

## Local password authentication amendment — 2026-09-03

ADR 0040 extends this handoff additively. F0 introduces Access-owned password verifier material, generic brute-force controls, and opaque revocable Staff sessions without removing the existing Cloudflare ingress yet. WFM-ONB may persist only prepared verifier material at registration and must atomically provision it with the canonical User on approval. Cloudflare removal is a later cutover gate after local login, Team cookies, Founder recovery, and authorization regression evidence pass.

## Canonical permission-registry reconciliation — 2026-08-22

The complete governed source `PERMISSION_REGISTRY` is canonical platform metadata. Runtime persistence must converge additively to the complete source registry; it must not synchronize only the permission needed by the current caller or release. Existing keys whose persisted metadata differs from source fail closed. Permission removal or rename requires a separate governed compatibility migration and is never inferred from source absence.

Registry persistence is not a grant. Custom roles retain only their explicit `access_role_permissions` membership. The protected Founder system role continues to synthesize effective grants from the governed source registry and therefore needs no materialized Founder role-permission rows or assignment rewrite when the registry grows.

Registry reconciliation must run through the shared Access runtime preflight before principal resolution and authorization on every Access-governed entry path, including HTTP Team Access, the private BO control plane, and the private Workforce control plane. Founder bootstrap remains separate clean-install identity/recovery initialization.

The source registry revision is the SHA-256 digest of a deterministic key-sorted serialization covering key, domain, display label, description, access kind, surface applicability, allowed scopes, and contextual policy. An immutable revision claim provides concurrency-safe, at-most-once reconciliation audit provenance. Steady-state calls validate the current registry and perform no writes.

Observed production reconciliation evidence for this repair is 32 governed source definitions versus 6 persisted definitions, so the first complete production reconciliation is expected to add 26 definitions. Six is an observed release baseline, not a permanent invariant. Runtime derives `previousPersistedCount`, `newPersistedCount`, and `addedKeys`; production-specific counts are not hard-coded.

### Governed source registry baseline

| Permission key | Domain | Surface | Scope rule | Approved authority |
| --- | --- | --- | --- | --- |
| `team.bo.access` | team | BO | GLOBAL, CENTER, PATH, RUNNING_CLASS | `docs/team-surface-access-control-v1.md`; this handoff |
| `bo.operations.view` | bo | BO | GLOBAL only | `docs/features/approved/bo-operational-read-plane.md` and runtime handoff v1 |
| `access.user.view` | access | BO | all v1 scopes | `docs/features/approved/tos-access-control.md` |
| `access.user.manage` | access | BO | GLOBAL only | `docs/features/approved/tos-access-control.md` |
| `access.role.view` | access | BO | all v1 scopes | `docs/features/approved/tos-access-control.md` |
| `access.role.create` | access | BO | all v1 scopes | `docs/features/approved/tos-access-control.md` |
| `access.role.edit` | access | BO | all v1 scopes | `docs/features/approved/tos-access-control.md` |
| `access.role.archive` | access | BO | all v1 scopes | `docs/features/approved/tos-access-control.md` |
| `access.role.assign` | access | BO | all v1 scopes | `docs/features/approved/tos-access-control.md` |
| `access.audit.view` | access | BO | all v1 scopes | `docs/features/approved/tos-access-control.md` |
| `workforce.plan.view` | workforce | BO | all v1 scopes | `docs/features/approved/tos-access-control.md` |
| `workforce.plan.edit` | workforce | BO | all v1 scopes | `docs/features/approved/tos-access-control.md` |
| `workforce.plan.publish` | workforce | BO | all v1 scopes | `docs/features/approved/tos-access-control.md` |
| `workforce.assignment.assign` | workforce | BO | all v1 scopes | `docs/features/approved/tos-access-control.md`; Workforce Shift Operations |
| `workforce.shift_template.manage` | workforce | BO | all v1 scopes | `docs/features/approved/workforce-shift-operations.md` |
| `workforce.policy.manage` | workforce | BO | GLOBAL only | `docs/features/approved/tos-access-control.md`; Policy Center runtime handoff v1 |
| `staff.record.view` | staff | BO | all v1 scopes | `docs/features/approved/workforce-staff-records.md` |
| `staff.record.create` | staff | BO | all v1 scopes | `docs/features/approved/workforce-staff-records.md` |
| `staff.record.update` | staff | BO | all v1 scopes | `docs/features/approved/workforce-staff-records.md` |
| `staff.record.status.manage` | staff | BO | all v1 scopes | `docs/features/approved/workforce-staff-records.md` |
| `workforce.availability.submit` | workforce | TOS | all v1 scopes; SELF_STAFF_ONLY | `docs/features/approved/tos-access-control.md`; Workforce Shift Operations |
| `workforce.preference.submit` | workforce | TOS | all v1 scopes; SELF_STAFF_ONLY | `docs/features/approved/tos-access-control.md` and this handoff |
| `workforce.absence.report` | workforce | TOS | all v1 scopes; SELF_STAFF_ONLY | `docs/features/approved/tos-access-control.md` and this handoff |
| `workforce.support.request` | workforce | TOS | all v1 scopes; SELF_STAFF_ONLY | `docs/features/approved/tos-access-control.md` and this handoff |
| `staff.schedule.view_self` | staff | TOS | all v1 scopes; SELF_STAFF_ONLY | `docs/features/approved/workforce-shift-operations.md` |
| `staff.profile.view_self` | staff | TOS | all v1 scopes; SELF_STAFF_ONLY | `docs/features/approved/workforce-staff-records.md` and runtime handoff v1 |
| `staff.profile.update_self` | staff | TOS | all v1 scopes; SELF_STAFF_ONLY | `docs/features/approved/workforce-staff-records.md` and runtime handoff v1 |
| `staff.timekeeping.view_self` | staff | TOS | all v1 scopes; SELF_STAFF_ONLY | `docs/features/approved/workforce-timekeeping.md` and runtime handoff v1 |
| `staff.timekeeping.record_self` | staff | TOS | all v1 scopes; SELF_STAFF_ONLY | `docs/features/approved/workforce-timekeeping.md` and runtime handoff v1 |
| `session.attendance.submit` | session | TOS | all v1 scopes | `docs/features/approved/tos-access-control.md`; `docs/features/approved/member-session-access.md` |
| `session.evidence.submit` | session | TOS | all v1 scopes | `docs/features/approved/tos-access-control.md` registry contract; feature runtime remains separately governed |
| `student.profile.view` | student | BOTH | all v1 scopes | `docs/features/approved/tos-access-control.md` registry contract; feature runtime remains separately governed |

All 32 definitions have approved authority as canonical permission metadata. Registration does not promote deferred feature runtime to `READY_FOR_IMPLEMENTATION` and grants no User or custom role by itself.

## Implementation checkpoint — 2026-08-20

Founder-approved readiness classification: `PARTIAL`.

Implemented and validated on `feat/tos-access-control-runtime-v1`:

- canonical User, external identity, Role, Permission, and RoleAssignment persistence;
- protected Founder bootstrap and recovery guards;
- canonical permission registry with `TOS | BO | BOTH` applicability;
- verified Cloudflare Access JWT boundary with surface-specific audiences;
- fresh per-request principal/grant resolution and deny-by-default authorization;
- explicit `team.bo.access`, BO administration APIs, and GLOBAL-only collection reads;
- scope/context evaluation, prompt revocation, self-escalation guards, and atomic access audit;
- full repository validation and independent PRE-MAIN audit with no unresolved P0/P1 findings.

Explicitly deferred; therefore this feature is not `LOCAL_INTEGRATED` or complete:

- the HTTP TOS surface remains fail-closed until an owning runtime supplies authoritative `ACTIVE StaffMember` proof;
- Workforce end-to-end authorization proof is not implemented;
- legacy protected-TOS bearer removal/regression evidence is not implemented;
- BO Access administration UI in `pino-team-os` is not implemented;
- production Cloudflare Access applications, DNS, routing, migration, and deployment remain unauthorized.

This checkpoint narrows readiness only; it does not weaken the approved Definition of Done below.

## Purpose

Give a fresh implementation agent one executable greenfield sequence for approved Access Control v1 without importing obsolete staff-migration, dual-auth, or single-surface TOS assumptions.

The approved parent specs are authoritative. If this handoff conflicts with them, stop and follow the newest Founder-approved parent/amendment contract.

## Scope

Implement the canonical Access Control runtime needed for the PINO Team protected surfaces: User/external identity, Role/Permission/RoleAssignment, Founder bootstrap, Cloudflare Access verification, authorization kernel, TOS/BO surface entitlement, access-management use cases, audit, and the first Workforce authorization proof.

## Non-goals

- no StaffMember/HR migration or ownership change;
- no fake production StaffMembers;
- no generic IAM/SCIM;
- no role hierarchy or compound scopes;
- no Policy Center runtime in this branch;
- no production DNS/custom-domain routing for `tos.pinohouse.art` or `bo.pinohouse.art`;
- no production deployment authorization.

## Dependencies and prerequisites

Product/security contracts are already approved:

- `docs/features/approved/tos-access-control.md`;
- `docs/team-surface-access-control-v1.md`;
- `docs/features/approved/tos-access-control-greenfield-bootstrap.md`;
- `docs/founder-product-decisions-2026-08-20.md`.

The Team Surface Entitlements amendment is a newer Founder-approved contract and supersedes conflicting assumptions that TOS is one undifferentiated staff surface.

Canonical Center identity is now present in canonical main through `0008_center_identity.sql`. Access follows it as `0009_tos_access_control.sql`. Unsupported broader scope relationships must still deny rather than guess.

## Module and ownership boundary

Implement one Access Control module inside the existing pino-core modular monolith. It owns canonical access Users, external identity mappings, Roles, Permission registry including `surfaceApplicability`, RoleAssignments, TOS/BO surface entitlement evaluation, authorization evaluation, protected Founder invariants, access-management use cases, and access-related privileged audit events.

It must not own StaffMember semantics or domain-specific contextual rules. The PINO Team app consumes private Core contracts and must not query D1 directly.

## Canonical model and contracts

Initial canonical state after successful bootstrap:

```text
User: Founder [ACTIVE, staffMemberId = null]
External Identity: Cloudflare Access -> Founder
Role: Founder [SYSTEM, PROTECTED]
Permission registry: approved integrated-v1 keys + team.bo.access + surfaceApplicability
RoleAssignment: Founder -> Founder @ GLOBAL
StaffMember: empty
```

This is bootstrap state only. Access bootstrap never creates a fake StaffMember. The Founder may later be linked to a real operational `ACTIVE` StaffMember by its owning capability; TOS entry then uses the same effective TOS/BOTH permissions, usable scope/context, and target-self policy as every other staff User. The protected Founder role alone remains insufficient for TOS entry.

RoleAssignment uses exactly one approved scope: `GLOBAL`, `CENTER`, `PATH`, or `RUNNING_CLASS`. `GLOBAL` has no scope ID; non-GLOBAL uses canonical IDs only.

Each staff permission definition includes canonical `surfaceApplicability: TOS | BO | BOTH` in addition to the existing stable permission metadata.

Permission registry includes approved Access and Workforce keys from the parent spec plus `team.bo.access` from the Team Surface Entitlements amendment. `access.user.manage` and `workforce.policy.manage` are GLOBAL-only. Workforce self-service requires `principal.staffMemberId == targetStaffMemberId`.

Integrated-v1 applicability:

```text
team.bo.access                  BO
access.*                        BO
workforce.plan.*                BO
workforce.assignment.assign     BO
workforce.policy.manage         BO
workforce.availability.submit   TOS
workforce.preference.submit     TOS
workforce.absence.report        TOS
workforce.support.request       TOS
```

Owning feature contracts must explicitly classify later staff permissions before runtime wiring.

## Surface entitlement contract

Surface entry is a distinct authorization step after authentication and before feature authorization.

### TOS — Team Ops

Target host: `tos.pinohouse.art`.

Do not create `team.tos.access`.

TOS entry requires all of:

1. verified external identity -> canonical `ACTIVE` User;
2. User linked to an `ACTIVE` StaffMember;
3. at least one effective permission grant with `surfaceApplicability = TOS | BOTH`;
4. usable scope/context for at least one actionable TOS context.

No proof means DENY.

### BO — Back Office

Target host: `bo.pinohouse.art`.

BO entry requires an effective `team.bo.access` grant. This opens the BO surface only. Every BO feature still requires its own permission + scope + context.

A BO-only User is valid and does not need a StaffMember link. Revoking/expiring `team.bo.access` must deny BO even when other BO feature grants remain.

Founder receives `team.bo.access` through the protected full-access semantic, but a Founder with `staffMemberId = null` does not automatically gain TOS entry.

The client app/surface switcher is visibility/navigation only and cannot authorize either surface.

## Persistence and migration

Represent at least:

```text
users
user_external_identities
roles
permissions
role_permissions
role_assignments
```

Use canonical opaque IDs and repository conventions. Permission persistence/seed must include one valid surface applicability for every staff permission. Register `team.bo.access` idempotently.

Enforce unique provider subject when bound, valid scope/scope-ID semantics, referential integrity, duplicate active assignment prevention, and indexes required by authorization/surface-entitlement resolution.

Do not replace database-protected invariants with JavaScript read/check/write races. Do not create a second UI-owned TOS/BO entitlement table.

## Founder bootstrap

Use exact initialization input:

```text
PINO_BOOTSTRAP_FOUNDER_EMAIL
```

Bootstrap is one finite D1 atomic write boundary and must be transactional, idempotent, fail-closed, and one-way as authority. After canonical bootstrap-complete state exists, changing the environment value must not transfer Founder or create another Founder automatically.

The pre-provisioned Founder external identity may initially have no provider subject. The first successfully verified Cloudflare Access JWT may atomically bind its verified `sub` only to the already-provisioned matching Founder identity. It must not auto-create a User from email.

## Access and trust boundary

Cloudflare Access is authentication; pino-core is authorization.

At each protected PINO Team boundary verify `Cf-Access-Jwt-Assertion` server-side for signature, configured issuer/team domain, the correct application audience for that surface, and temporal validity before reading the external principal. TOS and BO may use distinct Access application audiences because they are distinct target hosts.

Do not trust raw email headers, client state, route visibility, surface-switcher state, Access group names, or an unverified JWT payload.

Authenticated identities without a canonical User mapping are denied and are not auto-provisioned.

Authorization order is conceptually:

1. verified external identity -> canonical User;
2. require User ACTIVE;
3. resolve effective RoleAssignments;
4. resolve Role -> Permission grants;
5. evaluate requested TOS or BO surface entitlement;
6. for feature actions, match canonical scope/resource context;
7. invoke owning-domain contextual policy when required;
8. allow only when all required conditions prove access.

Surface entry never substitutes for steps 6-8. No proof means DENY.

## Lifecycle and time

User lifecycle includes ACTIVE/SUSPENDED/DISABLED according to the parent contract. Custom Role lifecycle includes ACTIVE/ARCHIVED. Founder is a protected SYSTEM role.

RoleAssignment effective-time semantics follow the approved access spec. Do not cache long-lived effective permissions or surface entitlements in client/session tokens as canonical authority.

Surface lifecycle effects:

- User suspended/disabled -> TOS and BO deny;
- StaffMember inactive/unlinked -> TOS deny; BO may remain if User + `team.bo.access` remain effective;
- last TOS-applicable effective grant removed -> TOS deny;
- `team.bo.access` removed/expired/out of scope -> BO deny;
- feature permission removed while surface entry remains -> surface may open, feature action denies.

## Mutation safety, idempotency, and concurrency

Use existing D1 atomic batch + constraints/conditional SQL for correctness-sensitive writes. Protect:

- bootstrap idempotency;
- permission-registry surface applicability and `team.bo.access` seed idempotency;
- duplicate effective RoleAssignments;
- stale privileged edits where relevant;
- state + audit atomicity;
- last-active-Founder invariants;
- first verified provider-subject binding.

Normal mutations must deny Founder rename/archive/delete/duplicate, self-suspend, non-Founder management of Founder, and removal/suspension of the last active Founder recovery path.

## Audit and provenance

Required stable access events include:

```text
ACCESS_ROLE_CREATED
ACCESS_ROLE_UPDATED
ACCESS_ROLE_ARCHIVED
ACCESS_ROLE_ASSIGNED
ACCESS_ROLE_REMOVED
ACCESS_USER_ACTIVATED
ACCESS_USER_SUSPENDED
ACCESS_PERMISSION_REGISTRY_CHANGED when applicable
```

Changes to permission surface applicability and registration of `team.bo.access` are permission-registry changes and must follow the existing audit/provenance contract when applicable.

Suspend reason is required. Audit must not store JWTs, OTPs, secrets, or bearer credentials.

## Policy and configuration implications

Access permission/scope semantics, TOS-derived surface entry, BO explicit `team.bo.access`, and permission `surfaceApplicability` are `INVARIANT` contracts.

Cloudflare team domain/AUD, bootstrap email, and target host routing are deployment/bootstrap configuration, not Founder business policy. `tos.pinohouse.art` and `bo.pinohouse.art` are approved target hostnames but production DNS/routing is not authorized by this handoff.

Workforce `workforce.policy.manage` protects Policy Center decisions but Access Control does not own policy payload semantics.

## Team Surface Decision

```yaml
surface: DUAL
primary_device: MOBILE # TOS; BO remains desktop-first

tos:
  app_family: NONE
  entry_context: surface gate only; no Access Control administration UI
  footer_items: []
  theme: NONE
  primary_action: NONE
  capture_requirements: NONE

bo:
  sidebar_group: System
  subnavigation: Users | Roles | Audit
  primary_layout: TABLE

shared:
  permission_context: TOS derived from effective TOS/BOTH grant + ACTIVE StaffMember; BO requires team.bo.access, then feature permission/scope/context
  cross_domain_links: account/app switcher may link surfaces only when entitlement projection allows; switcher is not authorization

founder_layout_review: APPROVED
```

TOS target host is `tos.pinohouse.art`. BO target host is `bo.pinohouse.art`. These are logical application-surface boundaries; no production route/DNS change is part of this implementation handoff.

## Errors and observability

Authentication failure, unknown canonical User, inactive User, inactive/missing StaffMember for TOS, no TOS-applicable grant, missing/ineffective `team.bo.access`, feature permission missing, scope mismatch, contextual deny, protected-Founder violation, stale conflict, and bootstrap conflict must map to stable non-secret outcomes.

Preserve request/correlation context privately without leaking Access tokens or raw D1 errors. Internal diagnostics should distinguish surface-entry denial from feature-level authorization denial.

## Required tests

Automated tests must cover at least:

- clean DB + valid bootstrap -> exactly one Founder User/role/GLOBAL assignment/pre-provisioned identity and zero StaffMembers;
- bootstrap rerun -> no duplicate or privilege drift;
- changed bootstrap env after completion -> no Founder transfer;
- missing/invalid bootstrap input on empty install -> fail closed;
- verified Founder JWT -> one-time subject bind and canonical resolution;
- verified unknown identity -> DENY/no User auto-create;
- invalid signature/issuer/audience/expired/not-yet-valid JWT -> DENY;
- suspended User denied despite valid authentication;
- permission/assignment removal takes effect without long-lived permission snapshot;
- GLOBAL and exact scoped matching behavior;
- unsupported hierarchy denies rather than guesses;
- self-service target mismatch denies;
- GLOBAL-only permission violations deny;
- protected/last-Founder guards hold under direct server calls and concurrency;
- duplicate active RoleAssignment cannot be created;
- privileged state mutation + audit are atomic;
- legacy protected bearer URL cannot authenticate after approved cutover/removal;
- no production StaffMember fixture is created by bootstrap;
- ACTIVE User + ACTIVE StaffMember + effective TOS-applicable grant -> TOS entry ALLOW;
- TOS grant without ACTIVE StaffMember -> TOS entry DENY;
- removal of last TOS-applicable grant -> TOS entry DENY;
- effective `team.bo.access` -> BO entry ALLOW;
- BO feature grant without `team.bo.access` -> BO entry DENY;
- `team.bo.access` alone -> BO opens but unrelated feature actions DENY;
- scoped BO entry cannot widen feature scope;
- revoked/expired `team.bo.access` takes effect promptly;
- Founder full-access semantic includes BO entry;
- Founder with `staffMemberId = null` does not automatically receive TOS entry;
- client-forged surface/switcher state cannot bypass either surface gate.

## Validation commands

Run repository-standard local checks including:

```text
npm run verify
local D1 migration apply on isolated/local database
Access module unit/integration tests
TOS and BO protected endpoint/E2E tests
```

No production migration, custom-domain routing, or deployment is authorized by this handoff.

## Rollout and rollback safety

Implement and validate locally first. Verify the new Founder BO path and staff TOS path in appropriate non-production Access configuration before removing the legacy protected bearer path. Inventory any separate non-TOS dependency before deletion. Do not retain a hidden privileged fallback.

Custom-domain/DNS activation for `tos.pinohouse.art` and `bo.pinohouse.art` is a separate explicit release/configuration action.

## Implementation stop conditions

Stop and report rather than invent behavior if:

- a parent approved invariant cannot be implemented with current module/schema boundaries;
- a legacy bearer path serves a real separately approved non-TOS dependency;
- canonical scope ownership needed by a requested slice cannot be resolved;
- D1 atomicity cannot protect a last-Founder or state+audit invariant;
- Cloudflare issuer/AUD configuration cannot be resolved for a target surface/environment;
- implementation would require arbitrary identity auto-provisioning;
- implementation would require fake production StaffMembers;
- a staff permission needed by implementation lacks canonical `TOS | BO | BOTH` applicability;
- app code attempts to define or infer permission truth from BO/TOS UI placement.

## Definition of Done

Access runtime is locally integrated only when canonical persistence, Founder bootstrap, verified external identity resolution, authorization kernel, permission surface applicability, TOS derived entry, BO `team.bo.access` entry, all approved scopes/contracts, protected access-management use cases, required audit, Workforce authorization proof, legacy-bearer regression behavior, and required automated tests pass without unresolved P0/P1 spec/security drift.

BO Access administration must compose the approved BO/System shell placement; TOS must contain no Access Control administration surface.

## Independent audit

Before staging/production readiness, use a fresh reviewer/agent to compare approved Access specs against code/migrations/tests and report unresolved P0/P1 drift. The audit must explicitly verify TOS/BO surface gates, permission applicability, `team.bo.access` non-escalation, Team Surface placement, and the distinction between UI visibility and server authority.

This handoff does not authorize production promotion.

## PAP-2009 / PAP-2025 — Proposed bounded operational policy (NOT an activation approval)
Epic PAP-9 / PLT-ACCESS / tos-access-control. Founder scope approval PAP-2009 #30984.
This is the bounded operational policy alternative in the approved scope, not a general role hierarchy.
The protected SYSTEM Founder remains independent. Generic self-assignment and role removal remain denied.
The canonical existing custom Manager role is selected by stable Role ID via governed admission, not by label/email.
No general GLOBAL RoleAssignment is created by this policy. The binding represents operational access at each
currently active Center, not a fabricated Staff affiliation or a permission to impersonate anyone.
The binding records an explicit reviewed operational permission ceiling, revision and audit history. Effective
permissions are the intersection of live role membership, known CENTER-only non-contextual registry definitions,
and the admitted ceiling. Role permission removal and binding revocation take effect on the next authorized read.
New role permissions remain subject to registry and policy admission; there is no per-user/per-Center copy.
Sensitive credential, fixture, self-service, HO-only and separate controlled actions must not enter the ceiling
merely because they are part of a custom role. No override of feature affiliation, tenant, current Center, CAS
or domain-specific checks. Unknown, inactive or missing Centers deny. Ordinary Managers remain unchanged.
Activation must be separately admitted via a reviewed Staging-only control-plane operation with exact live
canonical role identity, permission ceiling and current revision, atomic audit/readback and exact release evidence.
No direct D1 role grant. No production activation. Existing real Founder G4 remains mandatory.
Implementation candidate uses additive migration 0185 and the central AccessRepository reader. An absent
pre-policy schema adds no grants; partial schema fails closed. The private BO access-admin control plane
accepts only the fixed reviewed initial Student policy marker and expected revision, no caller-selected
identity, role or permission list. The Staging-only admission and revocation commands use canonical
Founder checks and atomic audit. The initial ceiling is student.profile.edit and student.intake.create_center;
broader operational coverage and re-admission after revocation are not implemented by this slice.
Migration deployment alone does not activate the policy. Actual authenticated admission, readback and
existing G4 acceptance are outstanding. No V1 general role-inheritance rule or generic self-assignment guard is removed.

## PAP-2065 — Founder operational policy revision 2 (approved scope 2026-11-16)

Founder approval PAP-2009 #32420 admits the exact Staging-only revision-2 scope: retain student.profile.edit and student.intake.create_center; add student.custom_attribute.manage, identity.parent_custom_attribute.manage and staff.registration.view. This is not generic role inheritance or a permission grant to an ordinary Manager. The existing canonical protected User and exact Manager role binding are retained; compare-and-swap active revision 1 with exact predecessor ceiling, current role/registry proof, five revision-2 rows and one atomic actor audit event; stale, revoked, changed role or non-Founder commands fail closed. Previous ceiling rows remain historical. No arbitrary keys/role in the private command, no PIN or Staff registration review expansion, no change to feature read/affiliation/CAS constraints or HO/Staff-self boundary. The previously fixed two-key ceiling remains effective until the authenticated Staging transition succeeds. No new migration or Production activation; actual integrated G4 proof remains required.


### PAP-2065 successor plan (PAP-2090, 17 November)
The prior five-key activation is deferred and not admitted. Source-only successor retains revision 1 as the live baseline and replaces the two proposed custom-value keys with custom_attribute.manage; staff.registration.view remains a deferred candidate. Four-key target; exact successor policy string PAP-2065-OPERATIONAL-V2-PLT-ATTR-2090 rejects the historical command. Preserve all existing Founder identity, role, Center, predecessor CAS, atomic audit and Staging-only guards. F3 activation requires separate explicit Founder authorization; no live grant or policy change follows from this source draft.
