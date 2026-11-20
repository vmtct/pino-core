---
title: Student Birth Profile Editing Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: school-student-birth-date
spec_status: APPROVED
implementation_status: IN_PROGRESS
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Student Birth Profile Editing spec
parent_spec: docs/features/approved/student-birth-profile-editing.md
---

# Student Birth Profile Editing Runtime Handoff v1

## Purpose

Implement the Founder-approved DOB correction writer for Epic PAP-1365 / SCH-STUDENT-MGMT under PAP-1787. Three-box precision mapping is approved in PAP-1787 #45716.

## Scope

- Add one Core private BO atomic birth-profile correction command.
- Add dedicated BO Center-only permission student.birth_profile.edit.
- Validate explicit precision tuple using Core validateBirthProfile.
- Preserve selected Center, current-affiliation, Archived-denial, CAS, audit and error behavior.
- Keep BO FE-only until PAP-2219 integration.

## Non-goals

No status/archive/intake/Parent/gender changes; no role grant, Staging D1, read-projection, UI, merge, deploy or Production action.

## Dependencies and prerequisites

- center-identity: selected Center identity and scope contract.
- tos-access-control: canonical principal and permission evaluation contract.
- PAP-1791 #25621 FSG0 DOB workflow admission.
- PAP-1787 #45716 precision mapping approval.
- PAP-1365 / SCH-STUDENT-MGMT is keeping this shared permission integration slice. PAP-9 remains canonical Access Control authority. No ACL debt unlock, role grant, staging admission or D1 mutation is implied.

## Module and ownership boundary

Core Identity owns StudentProfile. Core Access Control owns the permission catalog. BO learner lifecycle transport owns the private BO route. Do not use another module's persistence adapter or allow Team OS to write D1.

## Canonical model and contracts

Input: {birthYear:number|null, birthMonth:number|null, birthDay:number|null, birthPrecision:StudentBirthPrecision, expectedVersion:number, centerId:CanonicalId<center>}. Transport derives centerId from selected request resource, not body fields. Precision must match: UNKNOWN all-null; YEAR_ONLY year only; YEAR_MONTH year+month; FULL_DATE a valid full date. Reject non-contiguous partials. Success returns canonical StudentProfile with incremented version.

## Persistence and migration

Founder-approved migration 0198 preserves the existing birth-fact guard for other writers. The BO writer inserts an intent bound to Student, Center, version and exact target tuple, updates the profile, writes redacted audit, and deletes the intent in one D1 batch. Existing student_profiles columns include year/month/day/precision/updated_at/version. Write all DOB columns in one SQL UPDATE inside D1AtomicWriter. Predicate enforces expectedVersion, current Center affiliation and status != ARCHIVED. No client D1 writes.

## Access and trust boundary

Authenticated BO transport only. Require effective student.birth_profile.edit at selected Center for all actors; no role-name checks and no implicit Founder/global bypass. Permission catalog entry is mutation / BO / CENTER_ONLY. Identity service independently verifies current affiliation. UI visibility is not authorization. Deny missing permission, Center, affiliation, archived record and malformed body with no write.

## Lifecycle and time

No new lifecycle. Archived remains read-only. Audit timestamps use Core clock in UTC.

## Mutation safety, idempotency, and concurrency

Use expectedVersion CAS plus affiliation and Archived predicates in the D1 UPDATE. Bind conditional audit in the same atomic writer transaction. One command replaces tuple; no component writes. Stale edit returns 409 and requires refetch.

## Audit and provenance

Emit identity.student_updated with changedFields [birthYear,birthMonth,birthDay,birthPrecision], centerId and before/after precision. Do not put raw DOB values in audit payload. Actor is from RequestContext; timestamp from Core clock.

## Policy and configuration implications

INVARIANT: tuple validation, explicit nulls, Center auth, current affiliation, CAS and audit. POLICY, OPERATIONAL_DECISION and DEPLOYMENT_CONFIG are NOT_APPLICABLE. No PAP-9 F3 debt unlock, permission role grant or staging ACL/D1 mutation.

## Team Surface Decision

```yaml
surface: BO
primary_device: DESKTOP
tos:
  app_family: NONE
  entry_context:
  footer_items: []
  theme:
  primary_action:
bo:
  sidebar_group: Students
  subnavigation:
  primary_layout: TABLE
shared:
  permission_context: selected Center
  cross_domain_links: []
founder_layout_review: APPROVED
```

BE handoff does not change navigation, sidebar, TOS surface or UI shell.

## Errors and observability

Invalid tuple/date: 400. Missing permission or current Center affiliation: 403. Unknown Student: 404. Archived or stale version: 409. Use canonical error mapping, redacted diagnostics and request correlation.

## Required tests

- Validator: UNKNOWN/all-null, YEAR_ONLY, YEAR_MONTH, valid FULL_DATE; reject non-contiguous/mismatched/invalid dates.
- Service: correction and clear-to-UNKNOWN update all columns, increment version and audit atomically.
- Security negatives: missing permission, wrong Center/affiliation, Archived, stale version; assert no profile or audit write.
- Transport: Center required, exact payload keys, permission and returned version.
- Existing name-only and gender routes remain unchanged.

## Validation commands

Focused Identity/BO transport and permission catalog suites; npm run typecheck; npm run verify:feature-contracts; npm run verify; then exact-head protected GitHub CI. No local Staging or direct D1 mutation.

## Release risk classification

Class C: protected Student PII mutation and a new effective permission. Merge/Staging requires protected CI, authorized governed Staging, exact served SHA and authenticated positive/negative ACL evidence. No Production action.

## Rollout and rollback safety

Migration 0198 must precede code deployment. Code rollback restores FE-only DOB behavior and removes the new command/capability from code; do not modify existing DOB data. No staging ACL, role binding, D1 admission or Production release included.

## Implementation stop conditions

Stop if current-affiliation semantics differ, permission cannot be evaluated at selected Center, a shared catalog writer appears, main advances into overlapping paths, or approved precision mapping cannot be represented exactly.

## Definition of Done

Core command passes required checks, feature spec/handoff/registry agree, no direct D1 or role-grant side effect, and existing Student behavior is preserved. BO integration remains separate PAP-2219.

## Independent audit

N/A_BY_SOLO_FOUNDER for a second reviewer. Exact-head CI and factual self-audit still apply before merge or Staging readiness.
