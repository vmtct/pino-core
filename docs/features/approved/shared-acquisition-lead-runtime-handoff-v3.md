---
title: Shared Acquisition Lead Runtime Handoff v3 — Pancake Operator Configuration Permissiveness
document_type: IMPLEMENTATION_HANDOFF
feature_id: shared-acquisition-lead
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved PAP-543 Pancake operator-configuration permissiveness handoff subordinate to the Shared Acquisition Lead spec
parent_spec: docs/features/approved/shared-acquisition-lead.md
---

# Shared Acquisition Lead Runtime Handoff v3 — Pancake Operator Configuration Permissiveness

## Purpose
Authorize one bounded continuation of the already-existing Pancake conversation-routing runtime: make reversible operator-facing channel configuration permissive where safe without weakening provider identity, conversation mapping, provenance, authorization, or replay/concurrency physics. Parent spec authority wins on conflict.

## Scope
1. Keep `acquisition_pancake_settings` and channel `display_name` / `enabled` as operator configuration; ordinary display-name completeness belongs to the BO UI Contract.
2. Relax persisted channel `display_name` so an empty string is structurally valid while retaining the 120-character upper bound.
3. Let `configureChannel` accept and normalize an empty display name, and stop fabricating a presentation name from provider `channel` during auto-discovery when no display name was supplied.
4. Keep the existing GLOBAL BO + `acquisition.lead.manage` protected transport and make only that configure payload accept an empty string.
5. Add focused migration/application/BO regressions and preserve existing Pancake identity/deep-link tests.

## Non-goals
No Student, Parent, Guardian, House, Lead identity, external-identity binding, provider page/channel identity, provider conversation ID, deep-link validation, webhook delivery, message storage, CRM pipeline, Registration, Enrollment, or Production work. Do not relax `enabled` boolean shape, settings singleton identity/no-delete, `discovered_by` provenance, provider-key immutability, conversation-key immutability, dedupe, command receipts, optimistic versioning, or GLOBAL BO authorization. No generic workflow/readiness/policy/disposition runtime.

## Dependencies and prerequisites
`PLT-CENTER` and `PLT-ACCESS` contracts remain required as recorded in the registry. The existing `0104_pancake_conversation_deep_link.sql` runtime is the baseline. This slice is the separately reviewed Pancake configuration slice anticipated by the approved parent spec.

## Module and ownership boundary
`pino-core/src/modules/acquisition` owns the canonical acquisition/Pancake routing state used here. BO transport is an adapter only. External provider IDs remain mappings/FACTS; application surfaces must not create competing routing or identity authority.

## Canonical model and contracts
`acquisition_pancake_settings.auto_discover_channels` and channel `display_name` / `enabled` are editable operator configuration. `provider_page_id`, `channel`, `discovered_by`, conversation `channel_id`, `external_identity_id`, `provider_conversation_id`, and first-seen provenance remain strict routing/identity FACTS. Empty `display_name` means “not yet named by an operator”; it does not alter provider identity.

## Persistence and migration
Add a forward migration after the current `0109` baseline while reserving `0110` for the concurrent PAP-549 candidate. The PAP-543 migration is therefore `0111_pancake_operator_config_permissiveness.sql`. Change only the `display_name` CHECK from non-empty `1..120` to bounded `0..120`, preserving existing values. Do not rebuild/drop the referenced parent table; use supported column migration operations so FK/trigger/index relationships remain intact. No remote D1 mutation is authorized here.

## Access and trust boundary
Existing BO-only protection is unchanged. Pancake settings/channels/configure require effective BO access plus GLOBAL `acquisition.lead.manage`; Center-only or split-scope actors remain denied. No TOS or public configuration path is authorized.

## Lifecycle and time
No canonical lifecycle is added for operator configuration. `display_name` and `enabled` are ordinary mutable config with `updated_at` and optimistic `version`. Provider discovery/first-seen provenance remains immutable where already enforced.

## Mutation safety, idempotency, and concurrency
Keep the existing command-receipt scope, request fingerprint, expected-version guard, atomic config update + audit, replay convergence, and stale-version failure. Relaxing presentation completeness must not change transaction or identity guards.

## Audit and provenance
Keep `ACQUISITION_PANCAKE_SETTINGS_UPDATED` and `ACQUISITION_PANCAKE_CHANNEL_CONFIGURED` unchanged. A blank display name is audited as the actual configured value. Provider discovery/binding audit behavior remains unchanged.

## Policy and configuration implications
This is `OPERATIONAL_DECISION` / mutable operator configuration, not Founder `POLICY` and not a Policy Center stream. Provider identity, authorization, referential integrity, dedupe, idempotency, and concurrency remain `INVARIANT` system physics.

## Team Surface Decision
```yaml
surface: BO
primary_device: DESKTOP
tos:
  app_family: NONE
  footer_items: []
bo:
  sidebar_group: EXISTING_ACQUISITION
  primary_layout: NONE
shared:
  permission_context: GLOBAL acquisition.lead.manage plus BO surface entitlement
founder_layout_review: APPROVED
```
This Core-only slice changes no Team OS navigation or layout.

## Errors and observability
Keep existing stable acquisition validation, access-denied, replay-conflict, stale-version, not-found, and provider-link validation errors. Empty display name is no longer invalid; wrong type or over-120 content remains invalid. No sensitive provider/customer payload is added to logs or audit.

## Required tests
- populated migration preserves channel/conversation rows, FK integrity, provider keys, triggers, settings, and existing display names;
- auto-discovery without display metadata persists `display_name=''` rather than copying provider channel identity;
- service configure accepts blank/whitespace and returns normalized empty display name;
- BO configure accepts blank display name under Founder/GLOBAL authority;
- over-120 display name still fails;
- existing provider identity, rebinding, deep-link, auto-discovery race, access-scope, replay, and audit tests remain green.

## Validation commands
Run `npm run migrate:local`, focused Pancake/acquisition tests, `npm run typecheck`, `npm run verify:feature-contracts`, `npm run verify:migrations:portable`, `npm run verify:module-boundaries`, `git diff --check`, and repository CI/exact-head validation before DEV handoff. Full `npm run verify` remains the canonical broad gate where the environment supports it.

## Release risk classification
Class C fail-closed because this slice changes canonical persistence constraints. Production promotion requires the applicable PAP-185 safety-profile/evidence path, pre-production audit, migration safety evidence, explicit current Jira release authority, and post-deploy verification. This handoff grants none of those actions.

## Rollout and rollback safety
Migration must preserve populated `0104` data and run without disabling referential integrity or dropping the referenced channel parent table. The relaxed schema remains backward-readable by the prior runtime; rolling back application code may remove the ability to configure a new blank name but must not corrupt existing rows. No Production migration is part of PAP-543 DEV.

## Implementation stop conditions
Stop rather than widen scope if the change requires relaxing provider/external identity, conversation uniqueness, deep-link trust validation, access scope, webhook/message semantics, people/guardian/household authority, or another domain’s persistence. Stop if migration safety requires table rebuild/drop of referenced parents.

## Definition of Done
Canonical spec/registry/handoff align with this bounded slice; migration + service + BO contract + tests implement only operator-config permissiveness; focused and repository gates are green; immutable exact-head candidate is pushed with durable evidence; no unresolved P0/P1 remains; Jira handoff reaches Review + Sprint In Progress only after the current review directive is satisfied.

## Independent audit
Material persistence behavior requires the current PAP-507 review chain on the immutable exact-head candidate. The reviewer must compare this handoff with migration/code/tests and specifically verify no provider identity/conversation FACT was weakened. Green CI does not replace the required independent review.