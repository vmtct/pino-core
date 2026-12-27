---
title: Display Runtime Platform Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: display-runtime-platform
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Display Runtime Platform spec
parent_spec: docs/features/approved/display-runtime-platform.md
---

# Display Runtime Platform Runtime Handoff v1

## Purpose
Authorize the first cross-repo PLT-TV implementation slice: canonical display/device/session authority in Core plus governed TOS launcher/runtime and BO device management in Team.

## Scope
- migration 0095 display runtime platform persistence;
- code-provisioned Reception Pinoria definition;
- tv.view, tv.launch, and tv.manage permission surface;
- BO-scoped Display/Device management;
- opaque 12-hour runtime sessions and DisplayRuntimeControlPlane;
- dedicated Team launch facade with HttpOnly runtime cookie;
- /tv launcher/runtime host and Pinoria House adapters;
- BO /bo/tvs facade and host-boundary entries;
- PINO_TV_RUNTIME_CORE production binding inventory;
- transactional audit for device register/update and runtime launch.

## Non-goals
No public TV launch, arbitrary signage authoring, remote screen control, raw device secrets, replacement of Pinoria domain services, or Production deployment from DEV.

## Dependencies and prerequisites
- tos-access-control provides canonical Access principal, BO/TOS surface entitlement, and scoped permission evaluation.
- center-identity provides canonical Center scope.
- Pinoria House/presence/presentation services remain canonical sources for the first runtime adapter.

## Module and ownership boundary
pino-core owns DisplayDefinition, DisplayDevice, DisplayRuntimeSession, scoped authorization and runtime session validation. pino-team-os owns BO/TOS presentation facades, browser cookie adaptation, navigation and host-boundary routing. Pinoria services retain content semantics.

## Persistence and migration
Migration 0095 creates display definitions, display devices and display runtime sessions plus canonical Reception Pinoria. It is additive and release-gated by the production migration workflow. Definition contract fields are protected from ad hoc drift.

## Access and trust boundary
Only the dedicated Team launch facade may convert Core runtimeToken to browser state. The generic TOS learning proxy must reject launch. BO routes require BO surface entitlement plus scoped TV permission. Runtime routes accept only the opaque display session cookie and never ambient Staff authority.

## Lifecycle and time
DisplayDevice uses ACTIVE, INACTIVE and REVOKED. DisplayRuntimeSession uses ACTIVE, ENDED and EXPIRED with a maximum 12-hour lifetime. Device INACTIVE/REVOKED transitions atomically end linked ACTIVE sessions. runtimeContext rechecks linked device status.

## Mutation safety and concurrency
Code-owned definitions are immutable at contract fields. Device writes validate exact Center/default-display compatibility. Device mutation and linked session termination are one D1 batch. Launch persists only SHA-256 token hash and server-derived effective scope.

## Audit and provenance
Device registration/update and runtime launch append canonical audit events in the same D1 batch as their privileged mutation. Raw runtime authority is excluded. Runtime rows retain launcher, scope, device, start, expiry, last-seen, and terminal state.

## Policy and configuration implications
No business policy stream in v1. PINO_TV_RUNTIME_CORE service binding and Team host allowlists are deployment configuration only; they do not grant tv permissions or BO/TOS surface entitlement.

## Team Surface Decision
surface: BOTH
tos.routes: /tv, /tv/[displayId]
bo.routes: /bo/tvs
legacy.redirect: /pinoria-tv -> /tv
service_binding: PINO_TV_RUNTIME_CORE -> pino-core/DisplayRuntimeControlPlane
shared.permission_context: tv.view, tv.launch, tv.manage plus canonical BO/TOS surface entitlement

## Errors and operational failure
Missing/expired/ended runtime authority fails closed. Cross-Center or inactive display/device state is rejected. Runtime HTTP facades are no-store and preserve x-request-id. Malformed presentation responses are not treated as success.

## Required tests
- scoped list/launch denial and cross-Center device denial;
- BO surface denial even when tv.manage exists;
- raw token hash-only persistence and no browser JSON leak;
- generic TOS proxy launch denial;
- device disable/revoke ends active runtime session;
- privileged display mutations emit audit events without raw token data;
- BO and TOS host-boundary allowlist coverage;
- presentation envelope compatibility;
- release YAML/service-binding inventory validation;
- migration 0095 plus greenfield and migration portability;
- full Core and Team CI.

## Validation commands
Core: npm run typecheck; npm run verify:feature-contracts; npm run verify:prod-migration-0095; focused Vitest; npm run verify.
Team: npm run lint; npm run typecheck; npm test; npm run build; npm run pino:verify.

## Release risk classification
Class C: authorization boundary, database migration, service binding, and runtime authority are affected. Exactly one independent pre-main review is required, followed by remediation and descendant-head self-test. RC owns latest-main reconciliation, merge, migration, deploy, and Production verification.

## Rollout and rollback safety
Core governance plus migration/runtime candidate is reconciled first. Team may merge only when the Core export and PLT-TV registry identity exist on reconciled main. Production migration precedes runtime traffic. Team can be traffic-rolled back without deleting display history; Core migration is additive; active display sessions may be ended on rollback.

## Implementation stop conditions
Stop if raw runtimeToken must be exposed to browser JSON, BO/TOS surface entitlement is bypassed, caller-provided Center becomes runtime authority, a device lifecycle cannot terminate its linked session, or release requires a Production mutation from DEV.

## Definition of Done
All four P1 blockers and both material P2 findings from the single independent review are remediated; pre-review and descendant hardening findings are also closed; descendant final Core and Team heads have green focused/full tests and CI; Test Impact contract passes; final-head seal and handoff gate bind exact SHAs. RC then owns main reconciliation and Production closure.

## Independent audit
Exactly one independent Codex review round is required for this material Class C slice. Its findings are remediated without a second review round, then final descendant heads are self-tested and sealed.

## PAP-1438 · House advertising pilot (PAP-1443 Pinoria TV Ads)

The Core service exposes an optional internal PNG campaign for one verified House Ambient instance per Center. Pi3 display labels are never identifiers. A caller supplies the canonical centerId and policyRef on each request. Only explicitly listed TV_ADS_PILOT_CENTERS on Staging are eligible. No default, production fallback, role grant, device enrollment or change to Presence.

The paths below are relative to the existing Founder or TOS service binding under pinoria/tv-ads/house/. Founder requires global Founder admission, Center authority and TV configuration view or publish permission. TOS requires active assigned staff, Center policy read, and pinoria.tv.ads.receipt for playback mutations. Support sessions cannot play ads.

- Founder GET head returns the active revision, version summaries and recent receipts.
- Founder POST publish requires expectedRevision, approved=true, startMs and endMs in UTC epoch milliseconds, and pngBase64 (16 by 9 PNG, up to 2 MB). The immutable image key is scoped by Center and content digest. The fixed pilot runs 15 seconds per start, at most once per five minutes, twelve starts per rolling hour and twenty per Vietnam calendar day.
- Founder POST withdraw takes expectedRevision. POST rollback also takes restoreRevision and only restores a nonexpired campaign as a new revision.
- TOS GET next returns ad=null or one authorized creative with expiry. Decode locally before POST start with revision and unique opaque playId. Only an explicit started response with duplicate=false permits rendering. Never begin if Welcome, Gift, Farewell or a critical state is pending. On denial, conflict, expiry or media failure, keep House running.
- TOS POST finish takes playId and outcome completed, interrupted or skipped. Welcome always preempts. A start consumes frequency budget even when interrupted. Retries reuse the play ID. No learner identifiers are accepted.

Private R2 holds content-addressed media and one conditional state object per Center containing revisions, audit actor and playback receipts. Concurrent updates require a reread after conflict. Receipts are pruned after seven days when another start occurs. The pilot covers one creative and one campaign slot. Multi-campaign scheduling, MP4 and simulated attendance rules remain local to Pi3. No player integration or activation is implied by the API.
