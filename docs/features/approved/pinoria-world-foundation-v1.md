---
title: Pinoria World Foundation V1
document_type: FEATURE_SPEC
feature_id: pinoria-world-foundation-v1
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved product scope and prototype review 2026-10-02 to 2026-10-03
surfaces: pino-core, pino-team-os
---

# Pinoria World Foundation V1

Status: **APPROVED**
Feature-Code: **PNR-WORLD**
Feature-Id: **pinoria-world-foundation-v1**
Domain: **PINORIA**

## Intent

Provide the durable foundation for authored Pinoria Worlds without prematurely encoding progression policy. BO authors World definitions and Scenes; each Scene has a base visual, ordered media layers, and exactly one required dynamic Character layer. BO may grant independent WorldInstances to learners and manually control Scene access, media-layer unlock state, and which instance is LIVE.

V1 is deliberately policy-light. Attendance, Keygate, PLS, campaigns, achievements, automatic unlock sequencing, and gameplay rules are future integrations over these primitives, not hidden rules in this foundation.

## Canonical ownership

- PNR-WORLD owns World, Scene, SceneLayer, WorldInstance, Scene access state, and media-layer unlock state.
- Student Profile remains the learner target authority; V1 does not invent a new learner identity.
- Character/Ward visual truth remains owned by existing Pinoria Character and PNR-WARD contracts. A Scene Character layer is a render slot that projects the learner's current canonical Character/Ward state rather than copying appearance into the World.
- BO is the authoring/control surface. Public prototype routes are not implementation authority and are excluded from the production branch.
## Behavior

- BO can create, edit, archive, and explicitly delete World definitions.
- A World can contain multiple ordered Scenes.
- Every Scene has one PNG base asset and exactly one required `CHARACTER` layer.
- BO can append ordered PNG or WEBM media layers, rename them, replace their media, and calibrate X/Y/scale/Z placement.
- The Character layer is always enabled, cannot be unlocked/relocked, and cannot be deleted directly. Its placement is editable.
- BO can grant the same World definition multiple times to one learner, producing independent WorldInstances.
- A learner may have zero or one LIVE WorldInstance at a time; switching LIVE is atomic and demotes the previous LIVE instance.
- Each WorldInstance stores manual Scene access and media-layer unlock state independently. New definition layers appear locked on existing instances until explicitly unlocked.
- Revocation preserves instance history and configuration. Reactivation returns an instance to INACTIVE. Explicit destructive permission may hard-delete an instance.
- World definition hard delete normally fails when referenced. Explicit Founder destructive control may force-delete referenced WorldInstances with the definition.

## Domain Rules

1. `World.key` is stable and unique.
2. Scene keys are unique within a World; Scene order is deterministic within a World.
3. Each Scene has exactly one `CHARACTER` layer. Direct disable/delete/identity mutation of that layer fails closed.
4. Media layers belong to exactly one Scene and can be PNG or WEBM only in V1.
5. A WorldInstance references exactly one World definition and one Student Profile.
6. At most one LIVE WorldInstance exists per Student Profile.
7. Scene-access rows and layer-unlock rows must reference definitions belonging to the instance's World; cross-World state writes fail closed.
8. Only media layers are unlockable. Character is always rendered when the Scene is accessible.
9. Definition evolution is live: instances consume the current World definition plus their own state. V1 does not snapshot copied Scene media into each instance.
10. No automatic progression rule is inferred from attendance, curriculum, Keygate, PLS, campaigns, or time.

## UX Implications

BO provides two explicit workspaces: World Builder for definitions and Student Instances for learner grants/state. World Builder previews layers in authored Z order and uses the Scene canvas ratio. Student Instances makes LIVE/INACTIVE/REVOKED visible, exposes manual Scene/layer checkboxes, and previews the current learner Character projection. Destructive controls are explicit and separate from ordinary management.
## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

COMPLETE. PNR-WORLD owns World definitions and learner WorldInstance state. Canonical entities are `pinoria_worlds`, `pinoria_world_scenes`, `pinoria_world_scene_layers`, `pinoria_world_instances`, `pinoria_world_instance_scene_states`, and `pinoria_world_instance_layer_unlocks`. Student Profile remains the target identity. Character and Ward appearance are projected from existing canonical Pinoria contracts; PNR-WORLD stores placement, not copied appearance.

### F2. Access Control, Actor Context, and Trust Zone

COMPLETE. V1 is BO-only and requires authenticated local-password BO identity. Permissions are split by read, definition management, destructive definition delete, instance view, grant, configure, set-LIVE, revoke/reactivate, and destructive instance delete. Server transport authorizes each operation; UI visibility never substitutes for authorization. Media upload accepts only bounded PNG/WEBM bytes and requires definition-management authority.

### F3. Lifecycle and Time

COMPLETE. World lifecycle is DRAFT/ACTIVE/ARCHIVED. Scene lifecycle is ACTIVE/DISABLED. WorldInstance lifecycle is INACTIVE/LIVE/REVOKED. Grant records `granted_at`; revoke records `revoked_at`; reactivation clears revoked state and returns INACTIVE. V1 has no scheduled activation or timezone policy.

### F4. Mutation Safety, Idempotency, and Concurrency

COMPLETE. Definition updates use optimistic versions. Database constraints enforce one Character layer per Scene and at most one LIVE instance per learner. LIVE switching is transactional. Cross-World Scene/layer state writes fail closed. Media replacement never implicitly changes enabled state when the caller omits it. Definition and instance mutation routes remain bounded; media upload carries replay identity.

### F5. Audit and Change Provenance

COMPLETE for V1. Instance grant, Scene access, layer unlock/relock, LIVE switch, revoke, and reactivate record canonical actor/time events through Core audit. Definition mutation retains actor context through BO transport and version history fields. Future automated progression must add its own decision/provenance rather than impersonating a manual BO actor.
### F6. Policy, Configuration, and Decision Ownership

COMPLETE. V1 intentionally introduces no generic policy engine. World/Scene/layer authoring is domain configuration. Grant, manual Scene access, manual layer unlock, LIVE selection, revoke/reactivate, and explicit delete are operational decisions by authorized BO actors. The following are deferred product/policy decisions: automatic unlock rules, attendance/Keygate coupling, progression ordering, campaign eligibility, economy costs, scheduled activation, and runtime selection beyond the single LIVE instance invariant.

### F7. Errors, Observability, and Operational Failure

COMPLETE. Invalid cross-World references, Character-layer mutation, stale versions, duplicate keys/order, unsupported media, revoked-instance mutation, and unauthorized operations fail closed with stable platform/domain errors. BO surfaces display operation failures and do not fabricate local success. Production migration 0102 is separately governed by exact ledger baseline, exact-main CI, one-shot Founder authority, schema postflight, and foreign-key checks.

## Acceptance Criteria

- Author a World with multiple Scenes, a PNG base, required Character layer, and ordered PNG/WEBM media layers.
- Calibrate layer placement and preserve Character as a live canonical render projection.
- Grant multiple independent instances of one World to a learner.
- Manually control Scene access and media unlock state per instance.
- Atomically switch LIVE so the learner never has more than one LIVE WorldInstance.
- Preserve unlock state across definition evolution while new layers remain locked.
- Revoke/reactivate without destroying state; destructive ACL can hard-delete when explicitly used.
- Reject cross-World state writes and direct Character deletion/disable.
- BO implementation has no public prototype route and remains behind canonical BO authorization.
- Migration 0102 has portable fresh-chain coverage and a production authority verifier/workflow.

## Non-goals

No automatic Keygate/attendance unlock, PLS economy, campaign progression, achievement engine, procedural world generation, runtime TV composition, generic scene scripting DSL, or end-user world editor. No copied Character snapshot per WorldInstance. No new public or Parent surface.

## Technical Readiness

The V1 domain boundary, persistence model, ACL split, BO contracts, media limits, migration strategy, and rollback behavior are resolved. Runtime implementation is authorized only inside `pino-core` and `pino-team-os` against the registered handoff. Production deployment requires current Jira release Job + PAP-185/applicable Directive authority and is not authorized by this feature approval.

## Related

- `docs/features/approved/pinoria-wardrobe-loadout.md`
- `docs/features/approved/pinoria-house-rollout.md`
- `docs/features/approved/pinoria-world-foundation-v1-runtime-handoff.md`
- `docs/platform-foundations.md`
- `docs/feature-governance.md`

## PAP-523 / PAP-549 primitive-first amendment (2026-10-13)

Founder-approved PAP-523 architecture narrows definition persistence to product truth rather than editor completeness. For the bounded PAP-549 World-definition candidate:

- World and Scene display names are editable presentation metadata. They may persist empty and be completed by the BO UI Contract before an operator considers the definition presentable.
- World and Scene PATCH operations are sparse: omitted editable fields preserve their persisted values instead of forcing clients to resubmit a complete editor form.
- World DRAFT/ACTIVE/ARCHIVED order and the former archived-definition edit lock are authoring workflow, not persistence physics. Definition edits may move between those labels; no generic publish/readiness engine is introduced.
- World/Scene canonical keys, optimistic versioning, actor/time provenance, Scene order, governed base PNG, canvas bounds, and the required Character render slot remain strict in this first candidate because they are structural identity/concurrency/renderer contracts.
- WorldInstance grant/LIVE/revoke/reactivate, Scene access, layer unlock membership, economy, inventory/loadout ownership, onboarding grants, and relic grants remain FACT authority and are unchanged. In particular, an ARCHIVED World is still unavailable for a new WorldInstance grant in this candidate.

This amendment deliberately does not make every 0102 field nullable. Further relaxation of base/canvas/Character completeness requires a bounded renderer contract that can represent an incomplete Scene without creating a second readiness authority.
