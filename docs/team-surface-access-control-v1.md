---
title: PINO Team Surface Entitlements v1
document_type: APPROVED_ARCHITECTURE_AMENDMENT
feature_id: tos-access-control
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved amendment to TOS Access Control Foundation; supersedes conflicting TOS-only surface assumptions
parent_spec: docs/features/approved/tos-access-control.md
---

# PINO Team Surface Entitlements v1

## Purpose

Extend the approved Access Control foundation from a single undifferentiated TOS surface to the Founder-approved PINO Team Platform model with two distinct application surfaces:

- **TOS — Team Ops**: target host `tos.pinohouse.art`, mobile-first operational execution.
- **BO — Back Office**: target host `bo.pinohouse.art`, desktop-first management/configuration/control-plane work.

This amendment changes surface-entry semantics and permission-registry metadata only. It does not collapse authentication, surface entitlement, and feature authorization into one check.

Target hostnames are architecture intent. This document does not authorize production DNS, Cloudflare routing, or deployment changes.

## F1 — Actors, identities, and surface entry

### Three-layer access model

Protected PINO Team access resolves in three separate layers:

```text
Authentication
  -> canonical User
  -> Surface Entitlement (TOS or BO)
  -> Feature Permission + Scope + Context
  -> Domain action
```

Passing one layer never implies the next.

### TOS entry

TOS does **not** introduce or manually grant a `team.tos.access` permission.

A request may enter the TOS application surface only when all of the following are true at request time:

1. the authenticated external identity resolves to an `ACTIVE` canonical User;
2. that User is linked to an `ACTIVE` StaffMember;
3. the User has at least one effective permission grant whose canonical `surfaceApplicability` is `TOS` or `BOTH`;
4. the grant has a usable scope/context for at least one actionable TOS context.

If any condition fails, TOS entry denies by default.

The derived TOS gate prevents a person from receiving an otherwise empty operational application and avoids a second manually maintained entitlement that could drift from real operational authority.

A non-staff User cannot enter TOS solely because a permission key exists. A StaffMember without an active canonical User/permission grant also cannot enter protected TOS.

### BO entry

BO requires an explicit effective permission grant:

`team.bo.access`

`team.bo.access` is a **surface-entry entitlement only**. It does not imply access to any BO module, read model, mutation, or Founder/system capability.

After BO entry succeeds, every protected feature still requires its own permission + scope + contextual authorization.

`team.bo.access` uses the existing Role/RoleAssignment model and may be scoped according to the canonical scope contract. A User with only a CENTER-scoped BO entitlement may enter BO only for the contexts that can be proven from effective grants; it does not receive GLOBAL authority by entering the surface.

Revoking the effective `team.bo.access` grant denies BO entry immediately even if underlying BO feature grants still exist.

BO-only Users are valid. For example, a system/Founder identity may have BO authority while having no active StaffMember link and therefore no TOS entry.

### Founder

The protected Founder system role continues to authorize newly registered permissions, therefore includes `team.bo.access` under the existing full-access semantic. Founder still does not gain TOS entry unless the TOS StaffMember-linked entry conditions are satisfied.

### App/surface switcher

The account/app switcher is UX only:

- TOS entitlement only -> no BO destination is rendered.
- TOS + BO entitlement -> render a Back Office destination.
- BO entitlement only -> BO is available; TOS is not.

Server-side surface gates remain authoritative even when a destination is hidden or shown incorrectly in the client.

## F2 — Authorization model and permission registry

### Canonical surface applicability

Every canonical permission definition used by a staff application declares:

`surfaceApplicability: TOS | BO | BOTH`

This is canonical authorization metadata in the Core permission registry. It is **not** owned by UI composition and is not inferred from whether a page, checkbox, route, or navigation item exists in BO.

Minimum permission-definition contract becomes conceptually:

```ts
{
  key,
  domain,
  displayLabel,
  description,
  classification,
  surfaceApplicability: "TOS" | "BO" | "BOTH",
  permittedScopeConstraints,
  contextualPolicyNote,
}
```

Surface applicability participates in the surface gate, but it never authorizes a feature action by itself.

### Integrated-v1 surface classifications

The existing approved Access permission keys are classified for BO because Access administration is a BO/System concern:

- `access.user.view` -> BO
- `access.user.manage` -> BO
- `access.role.view` -> BO
- `access.role.create` -> BO
- `access.role.edit` -> BO
- `access.role.archive` -> BO
- `access.role.assign` -> BO
- `access.audit.view` -> BO

Add:

- `team.bo.access` -> BO

Existing approved Workforce planning/admin permissions are BO:

- `workforce.plan.view` -> BO
- `workforce.plan.edit` -> BO
- `workforce.plan.publish` -> BO
- `workforce.assignment.assign` -> BO
- `workforce.policy.manage` -> BO

Existing approved Workforce staff self-service permissions are TOS:

- `workforce.availability.submit` -> TOS
- `workforce.preference.submit` -> TOS
- `workforce.absence.report` -> TOS
- `workforce.support.request` -> TOS

For existing/future keys, owning feature specs must explicitly resolve applicability before implementation. Current directional examples are:

- `session.attendance.submit` -> TOS
- `session.evidence.submit` -> TOS
- `student.profile.view` -> BOTH when the owning feature requires both operational and management reads.

These directional examples do not authorize unapproved feature semantics; their owning feature contract remains authoritative.

### BO administration is not permission truth

BO may render Role Builder and grant-management UI, but:

```text
Core Permission Registry
  -> Role permissions / scoped assignments
  -> effective authorization
  -> TOS / BO render available capabilities
```

The direction must never reverse. UI routes, labels, checkboxes, hidden buttons, sidebar groups, or surface hostnames cannot create permissions or authorization authority.

### Feature authorization after surface entry

Examples:

- `team.bo.access` + no `workforce.plan.view` -> BO may open, Workforce planning read remains denied.
- `team.bo.access` + `workforce.plan.edit @ CENTER:X` -> BO may open; edit is allowed only when the target resource context matches Center X and domain policy also allows it.
- TOS-derived entry through `workforce.availability.submit` -> TOS may open; this does not grant class, student, attendance, or Pinoria actions.

## F3 — Trust boundaries

Cloudflare Access remains authentication infrastructure. Core remains authorization authority.

TOS and BO may have separate Access application audiences/configuration because they are distinct target hosts, but neither Access policy nor audience membership substitutes for `team.bo.access`, TOS derived entitlement, or feature authorization.

An authenticated User must be re-evaluated against current Core state on protected requests; long-lived client tokens must not carry canonical effective surface or feature authority.

## F4 — Lifecycle and revocation

Surface entry uses current effective grants and current User/StaffMember state.

- User suspension/disable -> both TOS and BO deny.
- StaffMember becomes inactive -> TOS denies; BO may remain available if canonical User + `team.bo.access` remain valid.
- last TOS-applicable grant removed -> TOS denies.
- `team.bo.access` removed/expired/out of scope -> BO denies.
- feature permission removed while surface entitlement remains -> surface can still open, but that feature/action denies and should disappear/disable on refreshed projections.

No deployment or session restart is required to make canonical revocation effective.

## F5 — Persistence and concurrency

The permission registry persistence/seed must store surface applicability as canonical data or an equivalently authoritative typed registry property.

Schema/seed behavior must ensure every staff permission has one valid applicability value and that `team.bo.access` is registered idempotently. Permission-registry changes remain auditable under the existing Access contract.

Surface-gate resolution must use the same effective RoleAssignment, scope, time, User-status, and contextual data semantics as feature authorization. Do not maintain a second UI-owned access table.

## F6 — Policy/configuration classification

The following are `INVARIANT` architecture/security contracts for v1:

- TOS derives entry rather than using `team.tos.access`;
- BO requires explicit `team.bo.access`;
- permission `surfaceApplicability` is canonical Core metadata;
- surface entry does not imply feature authority;
- TOS and BO are distinct application surfaces.

The target hostnames `tos.pinohouse.art` and `bo.pinohouse.art` are `DEPLOYMENT_CONFIG` targets. This approval does not create DNS/routing or authorize production release.

## F7 — Observability and audit

Authorization diagnostics must distinguish internally between at least:

- authentication failure;
- inactive User;
- inactive/missing StaffMember for TOS;
- no TOS-applicable effective grant;
- missing/ineffective `team.bo.access`;
- feature permission missing;
- scope mismatch;
- contextual deny.

Caller-facing errors remain non-secret. Logs/audit must not expose authentication tokens or other credentials.

Permission registry changes that alter surface applicability or `team.bo.access` registration use the existing `ACCESS_PERMISSION_REGISTRY_CHANGED` audit contract when applicable.

## Required deny/test cases

Implementation must add automated coverage for at least:

- ACTIVE StaffMember-linked User with one effective TOS permission -> TOS entry allowed;
- same User after last TOS-applicable grant removal -> TOS entry denied;
- ACTIVE User with TOS permission but no ACTIVE StaffMember link -> TOS entry denied;
- ACTIVE User with `team.bo.access` -> BO entry allowed;
- ACTIVE User with BO feature permission but no `team.bo.access` -> BO entry denied;
- `team.bo.access` alone -> BO entry allowed but unrelated BO feature actions denied;
- scoped BO entitlement does not widen feature scope;
- revoked/expired `team.bo.access` takes effect without waiting for a long-lived permission snapshot;
- Founder receives BO access through protected full-access semantics;
- Founder with `staffMemberId = null` does not automatically receive TOS entry;
- client-forged surface/switcher state cannot bypass either gate;
- BO Role Builder/UI absence or presence does not alter Core permission truth.

## TOS / BO presentation relationship

The app-local presentation doctrine in `pino-team-os` composes the two surfaces as follows:

- TOS uses the mobile-first `TosShell`, app-family launcher, contextual footer and app themes.
- BO uses the desktop-first `BoShell`, grouped sidebar and management layouts.
- Access Control administration belongs to `BO -> System`.
- TOS/BO shell choice is presentation placement, never authorization authority.

Any future feature touching the staff platform must declare a `Team Surface Decision` in its handoff: `TOS | BO | DUAL`, then list the relevant app-family/sidebar placement and canonical permission context.
