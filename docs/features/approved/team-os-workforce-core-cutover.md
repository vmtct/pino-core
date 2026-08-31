---
title: Workforce Team OS Integration Cutover
feature_id: team-os-workforce-core-cutover
feature_kind: INTEGRATION_SLICE
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
surfaces: pino-core, pino-team-os
---

# Team OS Workforce Core Cutover

## Scope

Cut the existing TOS `Ca làm` Workforce flows to canonical Core contracts: authenticated Staff identity, self profile, final Shift Assignment reads, Availability Draft/Submit, Check-in/Check-out, and Timekeeping history. This is greenfield runtime state; no Staff, Shift, Schedule, Availability, or Timesheet data migrates from Notion.

The cutover preserves the current mobile operational composition. It does not implement Workforce Scheduling, CoverageDemand, payroll, leave, correction/reopen, Learning, Pinoria, BO Workforce planning, or production rollout.

## Platform Foundations Review

### F1 — Authority and identity

Core Workforce owns StaffMember, profile, ShiftTemplate, StaffShiftAssignment, StaffAvailabilitySubmission, and TimekeepingSession. Access owns User and the explicit User-to-StaffMember link. IDs are Core UUIDv7 values. Team OS is presentation/orchestration only; username, mobile, email, display label, Notion IDs, and client input never establish Staff identity.

### F2 — access and trust

The private service binding is the only Team OS-to-Core boundary. Team OS verifies the Cloudflare Access assertion and passes verified external identity; Core resolves the ACTIVE Access User on every request, derives `principal.staffMemberId`, requires ACTIVE StaffMember proof and TOS surface entitlement, then applies the owning Workforce permission. No `team.tos.access`, bearer URL, or client-selected Staff target exists.

### F3 — lifecycle and time

Profile uses native Staff status. Assignments expose final ACTIVE operational state. Availability remains `DRAFT -> SUBMITTED`, optimistic-versioned, and submitted-immutable. Timekeeping remains `OPEN -> CLOSED`, uses Center timezone for work date, and permits one OPEN session. Policy effective time remains Core-owned.

### F4 — mutation safety

Team OS sends only canonical command inputs. Existing Core D1 constraints, conditional writes, revisions, and atomic batches remain the correctness boundary. No Core failure falls back to Notion.

### F5 — audit and provenance

Existing Core profile, availability, assignment, and timekeeping audit contracts remain authoritative and atomic where required. Team OS does not create a competing audit trail and does not persist request IP/location evidence.

### F6 — policy/configuration/decisions

User/Staff separation, self-target derivation, immutable submitted Availability, and fail-closed policy gates are `INVARIANT`. Availability and Timekeeping `allowedActions` are effective-dated `POLICY`; no shared/production values are seeded. Assignments and staff commands are `OPERATIONAL_DECISION`. service bindings and Access configuration are `DEPLOYMENT_CONFIG`. Scheduling remains a separate `PROPOSAL_ONLY` feature.

### F7 — failure behavior

Missing/invalid identity, inactive User/StaffMember, absent permission, spoofed target, missing/ambiguous/malformed policy, stale availability version, invalid assignment, and unavailable Core all fail closed with stable private errors. Team OS renders controlled authentication, forbidden, conflict, and policy-unavailable states without exposing D1 or raw policy JSON.

## Team Surface Decision

```yaml
surface: TOS
primary_device: MOBILE
tos:
  app_family: CA_LAM
  entry_context: canonical authenticated Staff self-service
  footer_items: [Home, Ca lam, Lich su]
  theme: blue
  primary_action: Check-in or Check-out according to canonical open session
  capture_requirements: none; request evidence is transient only
bo:
  sidebar_group: Workforce
  subnavigation: none in this slice
  primary_layout: NONE
shared:
  permission_context: canonical TOS surface plus owning self-service permission
  cross_domain_links: canonical Center and TermWeek only
founder_layout_review: APPROVED
```

## Acceptance

- Legacy `?t=`, username, and mobile values cannot authenticate or select Staff.
- Protected Workforce code has zero Notion Staff/Profile/Shift/Schedule/Timesheet/Web Config dependency or fallback.
- Profile reads/updates, own assignments, Availability, Check-in/out, and history use private Core contracts.
- Policy absence is a controlled unavailable state and never defaults to allow.
- Unrelated Notion-backed domains remain untouched.
- Access Control remains `PARTIAL` while the separately required BO Access administration UI is absent.
- No production deployment, shared D1 mutation, or policy-data seed is part of this feature.
## Integration Evidence — 2026-08-31

- `pino-core` issue #397 proved the full synthetic TOS Workforce lifecycle on staging from source `b15e2012cbdbd3cb6fed9e89c47189526b56b395`: canonical identity, PIN rotation, self profile, assignment read, Availability draft/submit, Check-in/Check-out, history, selector-injection denial, Access reconciliation, and Team staging reads all PASS.
- The WFM-relevant Core runtime diff from that proven source through current main `581bfff36fe48717351c8db7d6290fac586d32de` is empty.
- `pino-team-os` issue #261 deployed current Team main `8408fb60fc7299790c094e17e5db81793ce668b9` to `pino-team-os-staging`; Workforce BO/API plus Staff login/PIN-change smoke PASS, with production untouched.
- Current Team main local verification passes lint (warnings only), typecheck, 160/160 tests, and production build.
- Core full `npm run verify` passed on `594b6af` with 97/97 Vitest files and 713/713 tests; after reconciling current main `581bfff`, feature-contracts, typecheck, and targeted Workforce transport/identity/timekeeping tests pass 22/22.
- The original Core and Team cutover commits are patch-equivalent to main; the stale source branches are not merge inputs.
