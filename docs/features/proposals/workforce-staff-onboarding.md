---
title: Workforce Staff Onboarding
document_type: FEATURE_SPEC
feature_id: workforce-staff-onboarding
spec_status: PROPOSED
implementation_status: NOT_STARTED
foundation_review_status: IN_PROGRESS
readiness_status: PROPOSAL_ONLY
canonical_repo: pino-core
authority: Proposal; not implementation authority
surfaces: pino-core, pino-team-os
related_adrs: docs/adr/0025-greenfield-workforce-identity-and-staff-records.md
code_modules: workforce, access-control, BO administration
---

# Workforce Staff Onboarding

## Intent

Provide one governed greenfield path for an authorized PINO administrator to create a native StaffMember and, when needed, provision that person to authenticate into PINO Team surfaces.

This capability exists to close the current operational gap between the already-live TOS access perimeter and the existing Core primitives for StaffMember, Access User, Cloudflare Access identity, role assignment, and explicit StaffMember linking.

This proposal does **not** authorize implementation. It requires Founder review, completed Platform Foundations review, technical readiness, and a separate `READY_FOR_CODEX` handoff before canonical runtime work starts.

## Behavior

The proposed admin flow is BO-first and composes existing canonical Core concepts instead of creating another identity model.

For access-enabled onboarding, the administrator would:

1. create a native StaffMember with a new canonical Core ID;
2. provide the person's intended Cloudflare Access login email;
3. create an active Access User and an unbound `cloudflare_access` external identity for that normalized email;
4. explicitly choose one or more existing non-Founder role assignments and scopes;
5. explicitly link the Access User to the active StaffMember;
6. allow the first verified Cloudflare Access login to bind the external identity subject through the existing Access principal resolution contract.

The UI must present the planned StaffMember, login email, role/scope assignments, and resulting surface access before confirmation. It must not infer permissions from job title, Notion fields, mobile number, or historical role labels.

### Founder review decisions still open

- **Onboarding modes:** whether v1 supports both `STAFF_RECORD_ONLY` and `STAFF_WITH_ACCESS`, or ships only access-enabled onboarding first.
- **Role assignment minimum:** whether every access-enabled staff member must receive at least one role during onboarding, or may be created with no effective role and remain unable to enter TOS/BO until a later explicit assignment.
- **Pilot rollout:** whether production onboarding begins with a bounded pilot before the remaining staff population is provisioned.

These decisions must be resolved in the approved spec; Codex must not choose them.

## Domain Rules

1. **Greenfield only.** StaffMember and Access User identities are newly created canonical Core identities. Notion Staff/User records are not imported, migrated, mapped, checksummed, mirrored, or treated as production authority.
2. **Notion is human reference only.** An administrator may consult legacy information manually while entering canonical data, but runtime code must not read Notion to provision Workforce identities.
3. **Founder remains independent of StaffMember.** The existing Founder Access User may validly have `staffMemberId = null`; onboarding must not fabricate a Founder StaffMember.
4. **Access identity is email-based before first login.** Access User creation stores a normalized Cloudflare Access email with no provider subject. Existing principal resolution binds the verified provider subject on first successful login.
5. **Staff link is explicit.** No Access User is considered a staff principal until linked to one active canonical StaffMember under the existing link invariant.
6. **Role and scope are explicit.** No role, permission, or scope may be inferred from StaffMember job title, employment type, Notion role names, phone number, or UI visibility.
7. **Founder role is protected.** Ordinary staff onboarding cannot create, duplicate, infer, or assign Founder authority.
8. **No public Core ingress.** Provisioning remains behind PINO Team / private Core trust boundaries; it must not create a public Core administration endpoint.
9. **Fail closed on ambiguity.** Duplicate email, existing StaffMember link, inactive target, invalid scope, stale admin state, or partially conflicting canonical records block confirmation rather than auto-merging.
10. **TOS is the staff work surface; BO is the management surface.** Initial onboarding administration belongs in BO, not in staff self-service TOS.

## UX Implications

The initial management experience should be a bounded BO workflow rather than a generic data editor.

Suggested sequence:

- **Identity** — legal/display name and operational StaffMember fields required for the selected onboarding mode.
- **Access** — intended login email and whether Team access is being provisioned.
- **Authority** — explicit role(s), scope(s), and effective dates from canonical Access Control.
- **Review** — show the resulting StaffMember + Access User + role/scope plan and warnings.
- **Confirm** — one privileged action with a stable request/idempotency identifier.
- **Result** — canonical IDs, access state (`awaiting first verified login` when applicable), and next action.

The BO UI must never imply that creating a StaffMember alone grants system access. TOS should show a normal Access denial for a user whose provisioning is incomplete rather than a special onboarding bypass.

## Platform Foundations Review

Status: **IN_PROGRESS**. The sections below define the bounded proposal and identify Founder/technical decisions that remain before approval.

### F1. Domain Authority and Canonical Identity

- Canonical Staff identity owner: Workforce `StaffMember` in `pino-core`.
- Canonical login/authorization owner: Access Control `AccessUser`, external identity, role assignment, and permission registry in `pino-core`.
- Canonical IDs: newly generated Core IDs only; no Notion source ID becomes a Workforce identity key.
- Existing composition points: `StaffRecordsService.createStaffMember`, `AccessService.createUser`, `AccessService.assignRole`, `StaffMemberLinkProvisioningService` / verified staff linking, and `AccessService.resolvePrincipal` first-login subject binding.
- `pino-team-os` owns BO presentation only and must not duplicate these invariants.

### F2. Access Control, Actor Context, and Trust Zone

#### Actors

- Onboarding administrator: authenticated Access User with the required BO surface and feature permissions.
- Target staff member: not an actor during administrative creation; later authenticates through Cloudflare Access.
- Founder: protected recovery/administration actor, not required to be a StaffMember.

#### Trust Zone and Data Exposure

- Admin operation: authenticated internal BO / private Core boundary.
- No public Core endpoint.
- Staff PII is exposed only to authorized BO operations; logs and audit payloads must avoid unnecessary sensitive field duplication.

#### Permissions

Existing permissions should be reused where semantically sufficient:

- `team.bo.access` for BO entry;
- `staff.record.create` for canonical StaffMember creation;
- `access.user.manage` for Access User creation and StaffMember link;
- `access.role.assign` for each role assignment.

Technical readiness must verify whether the composed operation can safely require all applicable existing permissions or whether one new aggregate onboarding permission is semantically necessary. A new permission must not be invented during implementation without returning to this spec.

#### Scope

Role assignment scope remains canonical Access Control scope (`GLOBAL`, `CENTER`, `PATH`, `RUNNING_CLASS`). StaffMember creation itself follows the existing Staff Records authorization boundary.

#### Context / Ownership Rules

- target StaffMember must be canonical and active before it can back a staff login;
- a user already linked to a StaffMember cannot be silently relinked;
- the administrator cannot use onboarding to mutate their own protected Founder authority;
- ordinary onboarding cannot assign Founder role.

#### UI Visibility

BO controls are shown only when effective access allows the relevant actions. Hidden UI is not authorization.

#### Server Enforcement

Core must authorize every canonical mutation. Team OS may orchestrate presentation but may not bypass Core permission checks with direct D1 writes.

#### Explicit Deny Cases

- anonymous or merely TOS-authenticated staff without BO/admin permission;
- duplicate normalized Access email;
- conflicting existing StaffMember link;
- inactive/archived target records;
- invalid or unauthorized role scope;
- Founder role assignment through ordinary onboarding;
- Notion-backed or legacy-token provisioning.

### F3. Lifecycle and Time

Proposed access-enabled lifecycle:

`PLANNED -> PROVISIONED_AWAITING_LOGIN -> ACTIVE_LOGIN_BOUND`

Failure before canonical commit leaves no provisioned onboarding result. Suspension/deactivation after onboarding remains owned by existing Staff Records and Access Control lifecycle rules rather than this feature.

Role effective times use existing canonical UTC instant semantics. Staff employment dates/timezone semantics remain owned by Workforce Staff Records.

`[OPEN — Founder Review]` If v1 allows `STAFF_RECORD_ONLY`, that state exists independently of Access onboarding and can later enter access provisioning through a separate explicit command.

### F4. Mutation Safety, Idempotency, and Concurrency

- One onboarding confirmation must have a stable request/idempotency key so retries cannot create duplicate StaffMember/User/link/assignment graphs.
- An access-enabled onboarding must not report success while leaving an untracked partial canonical graph.
- Technical readiness must choose and document the transaction boundary across Workforce and Access Control records in the same D1 database. Preferred outcome is one atomic canonical commit where current module boundaries permit it; otherwise a formally modeled staged lifecycle with deterministic recovery is required.
- Duplicate normalized email, stale role/scope state, or concurrently changed target records fail closed.
- No automatic merge or deduplication of StaffMember records.

### F5. Audit and Change Provenance

Required mutation evidence includes:

- StaffMember creation;
- Access User creation;
- StaffMember link;
- each role assignment;
- aggregate onboarding command outcome and request/idempotency ID.

Audit must identify the authorized administrator and canonical targets. It must not claim Notion provenance for greenfield identities.

Technical readiness must decide whether existing per-domain audit events are sufficient plus one aggregate onboarding event, or whether a dedicated onboarding event is required for atomic traceability.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

- greenfield Core identities only;
- explicit Access User ↔ StaffMember link;
- explicit roles/scopes;
- Founder protection;
- no public Core admin ingress;
- Notion is not runtime authority or migration source for Workforce identity.

#### `POLICY`

No new business policy is proposed in v1. Role definitions and permissions remain governed by Access Control / Policy Center where already applicable.

#### `OPERATIONAL_DECISION`

- which person to onboard;
- entered canonical staff data;
- whether access is provisioned when the approved mode allows a choice;
- selected non-Founder role(s), scopes, and effective dates;
- rollout/pilot sequencing.

#### `DEPLOYMENT_CONFIG`

- Cloudflare Access application/policy configuration;
- Worker service bindings and production ingress;
- environment-specific secrets/credentials.

### F7. Errors, Observability, and Operational Failure

Stable caller-facing failure classes should cover at least:

- invalid input;
- duplicate/conflicting Access email;
- StaffMember/User already linked or conflicting canonical state;
- role/scope not found or not authorized;
- stale concurrent change;
- protected Founder operation;
- Core dependency unavailable.

Private diagnostics must carry request/correlation ID and redact unnecessary staff PII. Readiness should expose aggregate onboarding/access health without returning individual identities.

A failed Cloudflare first login subject bind remains fail-closed under existing `resolvePrincipal` behavior; onboarding must not add a fallback token, username, phone, or Notion lookup.

## Acceptance Criteria

Before this proposal can become implementation authority:

- Founder resolves the open onboarding-mode, minimum-role, and rollout decisions.
- Foundation review is marked complete with evidence.
- The approved contract preserves the greenfield Workforce rebaseline and Founder-without-StaffMember invariant.
- Technical readiness specifies the cross-module transaction/idempotency strategy and stable command contract.
- A separate handoff reaches `READY_FOR_CODEX` before runtime implementation begins.

For the eventual implementation, expected observable outcomes include:

- an authorized BO administrator can provision a canonical staff identity without Notion runtime access;
- access-enabled provisioning produces one canonical StaffMember, Access User, unbound Cloudflare identity, explicit StaffMember link, and explicit authorized role/scope assignments;
- first verified Cloudflare Access login binds the expected subject and resolves the same canonical Access User;
- unauthorized, duplicate, conflicting, stale, or Founder-escalating attempts fail closed;
- audit and idempotency evidence make retries and administrative changes traceable;
- no public Core administration route is introduced.

## Non-goals

- importing or migrating Staff/User identity from Notion;
- mirroring Notion Staff into D1;
- automatically mapping historical titles/roles to Access roles;
- bulk CSV staff import in v1;
- inventing a second staff identity system in Team OS;
- onboarding parents/learners;
- changing Workforce scheduling, timekeeping, payroll, compensation, or employment policy;
- changing Cloudflare Access provider configuration;
- creating a Founder StaffMember solely to satisfy staff access rules;
- attaching BO or releasing production as part of feature implementation.

## Technical Readiness

Current architecture already provides the core primitives but not a complete administrative onboarding contract/surface:

- native StaffMember creation exists in Workforce Staff Records;
- Access User creation with an unbound `cloudflare_access` email identity exists;
- role assignment and user status management exist;
- explicit StaffMember linking exists;
- first-login subject binding exists in `AccessService.resolvePrincipal`;
- BO Access administration exists but does not currently expose the full StaffMember + Access User + link onboarding composition;
- no hidden private provisioning RPC should be assumed.

Before `READY_FOR_CODEX`, technical review must produce:

1. exact Core application coordinator/module boundary;
2. BO/private transport request and response contract;
3. transaction/idempotency strategy across Workforce + Access Control writes;
4. permission composition and deny matrix;
5. stable errors and audit event plan;
6. automated unit/integration/concurrency tests;
7. Team OS BO UX handoff;
8. bounded rollout and rollback/disable strategy;
9. explicit confirmation that no schema migration is required, or a reviewed migration plan if implementation evidence proves otherwise.

If technical review discovers a new Founder/business decision, readiness returns to Founder review instead of letting Codex decide.

## Related

- `docs/founder-greenfield-workforce-rebaseline-2026-08-20.md`
- `docs/founder-workforce-cutover-amendment-2026-08-20.md`
- `docs/features/approved/workforce-identity-foundation.md`
- `docs/features/approved/workforce-staff-records.md`
- `docs/features/approved/tos-access-control.md`
- `docs/features/approved/tos-access-control-greenfield-bootstrap.md`
- `docs/features/approved/bo-operational-read-plane.md`
- `docs/feature-governance.md`
- `docs/platform-foundations.md`
- `docs/adr/0025-greenfield-workforce-identity-and-staff-records.md`

## Registry update requirement

Register this proposal as `workforce-staff-onboarding` with `PROPOSAL_ONLY` readiness. Do not create a `READY_FOR_CODEX` handoff until the spec is Founder-approved and technical readiness is complete.
