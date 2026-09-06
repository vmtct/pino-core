---
title: Workforce Timekeeping Center Network Hardening Handoff v2
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-timekeeping
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved PRE_PROD remediation subordinate to Workforce Timekeeping and Center Network Presence authority
parent_spec: docs/features/approved/workforce-timekeeping.md
---

# Workforce Timekeeping Center Network Hardening Handoff v2

## Purpose
Close the four recorded Core #511 Center Network Presence PRE_PROD findings without changing Timekeeping product semantics or enabling production enforcement.

## Scope
- Scope Center-agent heartbeat credentials so one compromised Center credential cannot mutate another Center anchor.
- Invalidate Center Network proof immediately when the canonical Center is inactive, even if its stored anchor is still fresh.
- Make anchor heartbeat persistence monotonic so an older observation cannot overwrite a newer timestamp/IP.
- Give Center Network rejection reasons stable Workforce Timekeeping domain errors while preserving the current pre-enforcement behavior that converts missing/stale/mismatched presence into absence of proof.
- Preserve trusted transport IP, normalized proof privacy, and existing CHECK_IN/CHECK_OUT authority.

## Non-goals
No new Timekeeping lifecycle, payroll/location/geofence semantics, QR/SSID authority, Team UI, production enforcement, production secret mutation, new migration, or rewrite of historical network anchors.

## Dependencies and prerequisites
Reuse locally integrated Center Identity, Workforce Timekeeping, canonical CenterService/D1CenterRepository composition, existing migration 0069 anchor storage, and the current trusted service-binding IP path. Existing Center Network policy remains advisory/pre-enforcement.

## Module and ownership boundary
WFM-TIME remains the sole owner of Center Network Presence. Center activity is consumed through a typed application adapter over canonical CenterService; Workforce does not invent Center lifecycle state. Transport may compose CenterService with its canonical repository as existing Workforce composition already does.

## Persistence and migration
No migration is authorized. Keep `workforce_center_network_anchors` as the one-anchor-per-Center operational table from migration 0069. Harden its existing upsert with a monotonic `observed_at` predicate; no new table, column, trigger, or migration number is required.

## Access and trust boundary
`CENTER_NETWORK_AGENT_TOKEN` remains a secret binding but must no longer be a global bearer credential. Runtime accepts either a per-Center JSON token map keyed by canonical `center_key`, or the existing single raw token only when deployment config explicitly binds it to `CENTER_NETWORK_AGENT_CENTER_KEY`. A token resolved for one Center must fail for every other Center. Agent token values and raw IP never enter response data, audit payloads, or normalized policy evidence.

## Lifecycle and time
Heartbeat and verification both require the canonical Center to be active at decision time. Center deactivation therefore invalidates a recent anchor immediately without rewriting anchor history. A heartbeat may only advance the anchor when its observation instant is strictly newer than the stored instant; equal or older observations are non-regressive no-ops.

## Mutation safety, idempotency, and concurrency
Credential scope is resolved before anchor mutation. The D1 upsert itself enforces monotonic observation ordering so concurrent/reordered heartbeat requests cannot regress IP or time. No read-check-write concurrency assumption may protect this rule.

## Audit and change provenance
No new business audit event is introduced because heartbeat anchors remain ephemeral operational presence state and existing Timekeeping audit intentionally excludes network evidence. Validation evidence must prove no token or raw IP is emitted.

## Policy and configuration implications
Center Network enforcement remains OFF unless existing policy later requires `CENTER_NETWORK` proof. Center activity and monotonic anchor ordering are invariants. Presence eligibility remains policy input. `CENTER_NETWORK_AGENT_TOKEN` and optional `CENTER_NETWORK_AGENT_CENTER_KEY` are deployment configuration, not editable Policy Center state.

## Team Surface Decision
`NOT_APPLICABLE`: Core-only hardening; no Team UI or TOS interaction change is authorized.

## Errors and operational failure
Expose stable Workforce Timekeeping domain codes for network unavailable, stale, and mismatch. Unavailable/stale remain retryable operational failures; mismatch is a non-retryable presence rejection. Current Timekeeping pre-enforcement composition must still swallow these typed network failures into absence of proof rather than deny CHECK_IN/CHECK_OUT itself.

## Required tests
Cover per-Center credential isolation, wrong/missing/malformed credential configuration, legacy single-token Center binding, active-to-inactive Center invalidation without anchor rewrite, newer-then-older heartbeat ordering, equal timestamp non-regression, stable network error codes, trusted-IP privacy, current pre-enforcement no-proof behavior, and existing WFM-TIME regressions.

## Validation commands
Run focused Center Network/Timekeeping Vitest, `npm run typecheck`, `npm run lint`, `npm run verify:feature-contracts`, `npm run verify:module-boundaries`, runtime-config verification, and full `npm run verify`. Require exact-head CI before DEV handoff.

## Rollout and rollback safety
No deploy, production secret mutation, or production enforcement is authorized. Existing staging raw secret may continue only when staging binds it to the intended Center key; multi-Center deployments should use the per-Center JSON secret map. Production Train owns any later environment mutation.

## Implementation stop conditions
Stop if hardening requires a new migration, a second Center authority, client-supplied IP, persisted raw-IP business evidence, production enforcement activation, or a secret rotation/deploy in Engineering.

## Definition of Done
All four Core #511 PRE_PROD findings have executable coverage; focused and repository verification pass; exact candidate is pushed; readiness returns to LOCAL_INTEGRATED; Engineering stops at PRE-INDEPENDENT-AUDIT / DEV_HANDOFF_READY and hands off to Merge Tower.

## Independent audit
A fresh reviewer must compare this v2 handoff, parent spec, exact candidate code/config/tests, and the four recorded findings. P0=0/P1=0 is required before merge.
