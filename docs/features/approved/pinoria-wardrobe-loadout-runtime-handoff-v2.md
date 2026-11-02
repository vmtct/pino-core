---
title: Pinoria Wardrobe Self-native F2 Runtime Handoff v2
feature_id: pinoria-wardrobe-loadout
document_type: IMPLEMENTATION_HANDOFF
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
parent_spec: docs/features/approved/pinoria-wardrobe-loadout.md
supersedes: docs/features/approved/pinoria-wardrobe-loadout-runtime-handoff-v1.md
---

# PNR-WARD Self-native F2 Runtime Handoff v2

**Feature:** `PNR-WARD` / `pinoria-wardrobe-loadout`
**Parent product Epic:** PAP-1097 — Pinoria Self & Wardrobe
**Current implementation slices:** S4 PAP-1121 (ownership), S5 PAP-1122 (base Loadout), S6 PAP-1123 (Set overlay / Starter), S7 PAP-1124 (consumer compatibility).
**Implementation tasks:** Core PAP-1354 / Team PAP-1356 / this contract reconciliation PAP-1358.
**Authority:** latest Founder decisions recorded in PAP-1097, PAP-1121 and PAP-1122 supersede the old learner-only F2 prose in v1. This handoff remains subordinate to the approved parent spec and current i5 prototype decisions.

## 1. Current packet boundary

PNR-WARD remains the single domain owner for Item catalog/render references and Self-native Wardrobe/Loadout capabilities. The current vertical implementation is **Person → Pinoria Self → canonical Item**, not StudentProfile → legacy Variant → Character.

- F0 catalog identity and render metadata remain owned by the canonical Pinoria Item authority (current concrete `pinoria_items` IDs and immutable Item revisions). Do not create a parallel wearable catalog or Variant-based ownership owner.
- S1/S2 HO Item / Variant / Set catalogue work remains its separately approved scope. A thin Item relation/Variant may be a catalog reference where explicitly supported, but S4/S5 ownership and base Loadout commands persist concrete `ItemId`.
- S4 owns the canonical `(SelfId, ItemId)` entitlement row, Grant/Revoke, provenance, command receipts and ownership read projection.
- **S5 owns the eight base equipment slots** and the one Core SaveSlots authority. This is not a second wardrobe, character or inventory.
- **S6 owns Set overlay activation/clear and Starter semantics.** The active Set is separate from the eight base slots. S5 SaveSlots must never set, clear, replace, flatten or rewrite the active Set.
- S7 owns any remaining consumer compatibility/read adaptations. No legacy migration/backfill is implied by this handoff.

The legacy learner/Variant/Character F2 contract in handoff v1 and the legacy F2 text in the parent spec are retained as history only for the new greenfield Self path. Do not revive them as the current write path.

## 2. F1–F7 foundations and canonical identity

### F1 — owner and identity

- A Person has one canonical Pinoria Self identity. A Person may be linked to a Student profile, a Staff Member, or both; the Self does not split by role.
- Ownership key is exactly `SelfId + ItemId`. Use canonical UUIDv7 identifiers and the existing Self / Item owners.
- Grant/revoke and equip/unequip operate on one Self. The Team BO surface does not store its own inventory or loadout state.
- Canonical slot keys are the current Item schema values: `HAIR`, `FACE`, `HEADWEAR`, `OUTFIT`, `BACK`, `AURA_BACK`, `AURA_GROUND`, `PATH_MARK`. Do not use legacy `HEAD/HAIR`.
- A `WEARABLE` is slotted; `ACCESSORY` is catalog/ownership-capable but is not one of the eight loadout slots. A Set is not a ninth base slot.

### F2 — access, actor and trust boundary

- Read the Person/Self directory only under the existing directory contract and Center eligibility. Read Owned Items and published catalog under `pinoria.self.item.view` with explicit Center scope.
- Mutating a base Loadout requires a dedicated Core authorization for BO, CENTER-scoped to the selected Center (proposed stable permission key: `pinoria.self.loadout.manage`). It is distinct from surface entry, directory view and Item ownership Grant/Revoke. Add it to the canonical permission registry and role provisioning/negative tests in the runtime implementation task; **do not silently infer it from job title, `pinoria.self.item.manage`, directory permission, selected Center UI state or Founder visibility**.
- The server resolves the authenticated User/actor. Client payload supplies only SelfId, explicit CenterId, the complete desired slot map, expected Self version, and an idempotency key. The server independently proves Person↔Self, actor permission, Center eligibility, ownership and item eligibility.
- Cross-Center, absent/invalid actor, wrong BO surface, missing permission, wrong Self/Center relationship and malformed IDs fail closed. No direct Team→D1 or client-side authorization.

### F3 — lifecycle and time

- Base Loadout is a mutable projection of eight nullable slots attached to an ACTIVE Self. It has no independent Character entity and no duplicated READY lifecycle column.
- Initial state is eight null slot selections. Saving an unchanged complete map is a no-op or a documented idempotent no-op; it must not manufacture unrelated history.
- A previously equipped Item that later becomes UNPUBLISHED may remain in the exact same slot only when the immutable previously published Item revision/media reference is still available. It cannot be newly selected, moved to another slot or re-equipped after removal. Missing historical media fails closed rather than using a mock/fallback identity.
- READY is derived, never persisted. With no active Set overlay, the base composition requires Hair + Face + Outfit. When an active Set overlay is present, S6 owns the effective visible-composition / readiness projection; S5 must preserve the base selections and consume that projection without inventing Set completion rules.
- Timestamps use the established UTC/Core time abstraction.

### F4 — SaveSlots mutation safety, CAS and idempotency

Expose one Core-owned command contract:

`SaveSlots(selfId, itemIdsBySlot, expectedSelfVersion, idempotencyKey)`

- `itemIdsBySlot` is a complete map with exactly the eight canonical keys; each value is a concrete ItemId or null. This is a full replacement of base slot selections, not a sparse patch. Omitted, duplicate, unknown or legacy keys are invalid.
- At most one Item occupies each slot and one ItemId cannot occupy more than one slot.
- A new selection must be an ACTIVE/owned Item with current PUBLISHED status, a real valid published asset revision, and exact Item.slot compatibility. A Set or Accessory cannot be equipped into a base slot.
- An unchanged historical equipped-but-now-UNPUBLISHED Item may remain only with its existing slot and exact previously published immutable Item revision. Removing it means a future re-selection is denied unless it is republished through the catalog owner.
- Use the existing `pinoria_selfs.version` as the aggregate CAS token unless implementation evidence proves that a separate version is necessary. Do not invent a second independently writable Loadout version. On success return the new Self version and canonical slot projection. A stale expected version returns stable HTTP 409 conflict with current-state refresh guidance.
- Store durable slot rows keyed by `SelfId + slot`, with uniqueness on `SelfId + ItemId`; persist the immutable Item revision used to render. Use FK/check constraints for Self, Item, slot key and revision references. Avoid storing duplicated media binaries/metadata in Team or loadout rows.
- A successful mutation commits Self version increment, replacement slot rows, immutable Core command receipt, domain event and required audit event in one atomic D1 transaction. The idempotency receipt is bound to actor, Self, Center, command scope and complete normalized request fingerprint. Reusing a key with different input/actor/subject conflicts; exact retries converge to the original result without duplicate slot events or version increments.
- Validation that protects ownership, publication, slot compatibility, historical revision and scope is repeated/guarded at the protected write boundary; do not rely on a UI pre-read/check/write sequence.

### S4 regression — atomic equipped Item Revoke

Revoke of an ACTIVE owned Item currently selected in one or more base slots must not leave dangling slot references.

- The Core Revoke command owns one atomic D1 transaction that removes all base slot references to the Item and changes its ownership row to REVOKED, while recording the same S4 ownership event, receipt and audit evidence. The Person/Self version advances once for the combined state change.
- The read projection after commit must show the Item as REVOKED and absent from all eight base slots. Repeating the same request must not revoke twice or create additional history.
- If the Item is contributing to an active S6 Set overlay, Core must invoke the S6-defined impact/invalidation rule in the same transaction or fail closed until that S6 contract is available. It must not silently clear/replace Set state from S5.
- Non-equipped Revoke remains the existing S4 behavior. Acquisition history is retained; no hard delete or backfill.

### F5 — event and audit truth

- SaveSlots emits a stable domain event (e.g. `PINORIA_SELF_LOADOUT_SAVED`) containing SelfId, actor, Center, before/after Self version, changed slots and canonical ItemIds, immutable Item revisions, request ID and timestamp. Record only changed slot facts; never store secrets or unnecessary personal data.
- Atomic equipped Revoke emits the existing S4 `PINORIA_SELF_ITEM_REVOKE` ownership event plus an explicit Loadout-unequip effect in the same transaction. Use existing audit repository/factory; exact event names are finalized in the implementation task and registered in Core tests.
- BO Lịch sử must read actual Core audit/domain history. No local/mock timeline and no invented events. If the required read projection is not yet available, the UI must say history is unavailable rather than fabricate a record.

### F6 — policy and overlay ownership

- The eight slot keys, exact compatibility, one Item per slot, renderer ordering, and CAS rules are INVARIANTS.
- Item publication/lifecycle remains F0 catalog policy/authority; S5 never edits or publishes Items.
- Active Set overlay state belongs to S6, not to the base slot command. SaveSlots must never set, clear, replace, flatten or rewrite the active Set. SaveSlots edits the eight underlying slot values even while the Set is visually covering them; the overlay remains selected and visually highest-z. Clearing Set later reveals the new underlying slots.
- S5 does not implement Apply Set, Starter grants, Set completion, or Set activation/clear. S6 must consume this Self-native ownership and base Loadout contract; legacy Variant/Character Set adapters are not a new authority.

### F7 — errors, observability and recovery

Stable errors include invalid/unknown slot map (400), malformed/missing Self or Item (404/400 as appropriate), not-owned/unpublished/new-selection ineligible (409 or the existing typed domain error per Core mapping), wrong slot/duplicate Item (400/409 per canonical validation classification), unauthorized/surface/scope/Cross-Center (401/403), stale Self version (409), idempotency-key fingerprint mismatch (409), and missing historical render revision (409/422). Preserve correlation/request IDs and actor/Center audit context without returning protected subject details across a denied Center boundary.

## 3. Team OS consumption contract

- BO uses the existing Person/Self Table → Quick View Drawer → Full Detail engine; built-in `Tổng quan` is first, `Lịch sử` last, typed `Loadout` business tab between them.
- Desktop layout: A = 9:16 Composition Preview; B = Set field first, then eight base Item selectors. Mobile stacks. Set remains a separate opaque highest-z overlay and must not be rendered as a ninth wearable.
- Team reads directory/Self, Owned Items, catalog, Loadout, effective render projection and history only through explicit private Core contracts with selected Center and verified BO identity. Team must never access Core D1, legacy StudentProfile/Variant/Character loadout tables or a parallel API.
- Only owned + PUBLISHED compatible Items are options for new selections; an unchanged historical equipped/unpublished Item is shown with its preserved historical state and cannot be newly selected.
- Save/Unequip calls the Core SaveSlots command with Self version and idempotency evidence, then refreshes the Core read projection. Conflict/403/invalid-state errors remain truthful in the UI. Grant/Revoke controls belong to S4 Tủ đồ, not the Loadout selector.
- Revoke of an equipped Item uses the atomic Core S4/S5 command; BO must explain the confirmed unequip + revoke consequence and read back both effects.
- Keyboard/focus, loading/empty/error/conflict states and 390/768/1440 responsive checks are required. No fake persistence/history.

## 4. Migration, integration and release constraints

- Greenfield Self/Item ownership is not a legacy cutover. Do not map or backfill StudentProfile/Variant/Wish/Shop ownership rows, do not dual-write, and do not delete/repair historical records for this feature.
- Existing Core Staging migration 0162 is Pinoria Self Item ownership. Open Studio PR #1958/PAP-1330 owns the next migration ordinal 0163 and the governed predecessor/guard integration. S5 must **not** claim or ship any migration ordinal until PAP-1336/PAP-1330 integration is resolved, current Staging ledger is independently read, and a safe next migration is authorized. Do not bypass guarded migration admission or restack controls.
- If S5 needs new D1 schema, prefer the smallest additive Self-native slot/receipt structures, exact-byte rehearsal against an isolated current Staging D1 clone, FK/integrity/data-hash proof, source SHA, narrow exact-file migration admission, negative drift/predecessor tests, protected-path L3 authorization, guarded CI/CD and serving SHA readback.
- Production remains READ-ONLY. A merged PR, local test, or Staging proof never authorizes Production.

## 5. Implementation order, tests and Definition of Done

1. Reconcile this handoff into Core feature registry and preserve v1 as historical evidence.
2. Core S5: complete domain rules, D1 persistence, SaveSlots/ReadLoadout, CAS/idempotency/audit, and atomic equipped Revoke. Keep Set overlay independent.
3. Team S5: typed BO Loadout tab, 9:16 preview and eight slot selectors consuming only the Core contract.
4. Integration: verify exact PR heads, trusted CI, protected merge admission, current Main CI, guarded Staging CD, actual serving Core/Team SHAs and migration ledger.
5. Staging E2E: owned/published equip, replacement/clear, reload persistence, unowned/wrong-slot/duplicate/Accessory/Set rejection, stale CAS 409, idempotency replay exactly once, historical unpublished retain/render, atomic equipped Revoke, ACL/Cross-Center negatives, true audit/history readback, 390/768/1440 keyboard and responsive checks.
6. Retain named synthetic fixtures and immutable receipts by default under PAP-1053/PAP-1055. No cleanup/reset unless separately authorized.

S5 is done only when Core and BO integration are both delivered and the real Staging E2E evidence above passes. Domain-rules unit tests or a Draft PR alone are not S5 completion. S6 Set/Starter and S7 consumer compatibility remain separate packets.

## 6. Stop conditions

Stop and report exact dependency when the Core F2 handoff/permission contract, migration predecessor order, actual Item render revision, Set impact semantics, or authenticated actor/Center cannot be proven. Never substitute legacy endpoints/tables, local mocks, UI-only authorization or a guessed migration number.


---

## Purpose

Deliver the greenfield Self-native PNR-WARD F2/S5 Core and Team contract over canonical Person → Pinoria Self → Item. Preserve a single Self identity and a single Item ownership authority. This handoff is the current F2 authority; the v1 StudentProfile/Variant/Character loadout path is historical for this feature.

## Scope

F2 Self-native: eight nullable base slots, owned/published Item eligibility, immutable render revision selection, Core SaveSlots/read projection, Self-version CAS, idempotent receipt, audit/history, atomic equipped Revoke, BO TDD integration and Staging acceptance. S4 ownership remains the existing S4 source owner. S6 Set overlay/Starter and S7 consumer compatibility remain separate packets.

## Non-goals

No legacy StudentProfile/Variant/Wish/Shop backfill or dual-write. No second Character/Relic entity, parallel Team inventory, direct Team D1 access, local mock persistence/history, F0 Item editing/publish, Wish economy/probability/pity, S6 Apply Set/Starter, F3 visit candidate generation, production deployment or historical cleanup.

## Dependencies and prerequisites

- Existing Core Self identity, current Item schema/revision authority, S4 ownership service and BO Center-scoped directory/read contract.
- Approved S5 technical contract PAP-1358, Core implementation PAP-1354, Team integration PAP-1356.
- Open Studio migration 0163 and governed Core integration lane PAP-1336/PAP-1330 must resolve before S5 chooses or ships another migration ordinal. The exact current Staging migration ledger must be read again first.
- S6 supplies its own active Set/effective-render projection contract; S5 preserves it without writing it.

## Module and ownership boundary

Core PNR-WARD owns Self base Loadout, save validation, render revision selection, command concurrency, audit and Revoke coordination. Existing Core Identity owns Person/Self and Student/Staff links. Canonical Item catalog owns Item identity, slot, publish state, immutable revisions and render media. S6 owns Set overlay activation/clear and Starter; PNR-WISH owns draw/probability/pity; Team OS only composes BO TDD and calls Core private contracts.

## Access and trust boundary

BO reads require the existing Center-scoped `pinoria.self.item.view`. SaveSlots requires a distinct Center-scoped BO loadout-management permission (proposed `pinoria.self.loadout.manage`); it must be registered and provisioned in Core Access Control before the runtime endpoint is enabled. Authentication, role, Founder visibility, selected Center UI and Item ownership-manage permission do not imply this permission. Core validates actor, BO surface, canonical Center scope and Person/Self Center eligibility server-side. Wrong-Center and missing permission deny.

## Lifecycle and time

Self must be ACTIVE. Base slots begin as eight null selections. Ownership and slots are distinct. New equip requires a published eligible Item; an unchanged historical equipped Item may remain only at its existing slot with an immutable published revision. A removed/unpublished Item cannot be re-equipped until the catalog owner republishes it. READY remains derived, not persisted. Timestamps are UTC through established Core time support.

## Mutation safety and concurrency

SaveSlots accepts a complete exact-key eight-slot map and uses `pinoria_selfs.version` as its aggregate CAS token. Commit the Self version increment, slot replacement, command receipt, event and audit in one atomic D1 transaction. Exact retries converge; stale version and mismatched replay fingerprints fail closed. Revoke of an equipped Item removes slot rows and ownership in the same atomic D1 transaction; Self version increments once and no dangling slot survives. Never rely on client pre-read/validation as the write guard.

## Audit and provenance

SaveSlots records actor, Self, Center, request identity, before/after Self versions, changed slots, Item IDs/revisions and UTC timestamp. Equipped Revoke records the existing S4 ownership event plus unequip effect and retains grant/revoke reason/provenance. The event and audit writes must commit atomically with data. BO Lịch sử displays actual Core history only.

## Policy and configuration implications

Slot taxonomy, one Item per compatible slot, published eligibility, render stack and concurrency are invariants. Item lifecycle/render metadata belongs to the canonical catalog owner. Set overlay/Starter is an S6 domain decision and never a base-slot field. No new Policy Center configuration is introduced by S5.

## Errors and operational failure

Use stable Core errors for malformed slot maps, invalid Item/slot, non-owned/unpublished Item, missing historical media, denied Center/permission, missing/archived Self, stale Self version, replay fingerprint mismatch and failed S6 impact validation. Preserve request/correlation IDs. Do not leak whether a protected cross-Center Self or Item exists on a denied request.

## Required tests

Test all eight exact keys, null/complete replacement, invalid/unknown key, duplicate Item ID, wrong slot, ACCESSORY/Set rejection, unowned and unpublished denial, historical unchanged unpublished revision retention and re-equip denial, real published media, Self version CAS race winner/loser, exact idempotent retry and mismatched key replay, Center/permission negatives, equipped Revoke atomicity (slots + ownership + event + audit), active Set impact fail-closed behavior, reload and actual BO history projection. Include S4 Grant/Revoke regression and 390/768/1440 keyboard/responsive BO checks.

## Validation commands

Core focused S5 and S4 regression tests, Node/Vitest unit/integration tests, TypeScript typecheck, lint, migration portability and feature-governance verification. Team lint, typecheck, tests, production build and authenticated Playwright against the current Staging Worker/Core SHAs after deployment. A local test or Draft PR is not staging acceptance.

## Definition of Done

Core and Team exact-head PRs have trusted required CI; protected integration/merge admission passes; current Main CI and guarded Staging CD pass; exact serving Core and Team SHAs and migration ledger are read back; real Staging D1 reflects the saved eight slots and immutable event/audit; complete authenticated positive/negative E2E including equipped Revoke and responsive TDD passes. S5 remains partial until both Core and BO acceptance finish. This does not authorize S6 or Production.

## Rollout and rollback safety

Schema work is additive and migration-ordered only after PAP-1336/0163 resolves, exact current Staging ledger is verified and a private clone rehearsal preserves existing protected data/FK integrity. Staging deployment uses protected admission and guarded CD; inspect serving SHA. Rollback must not delete Self ownership, Item revisions, receipts or audit. Production remains manual READ-ONLY.

## Implementation stop conditions

Stop if Self/Center authority, actor permission, canonical Item revision, Set impact semantics, migration predecessor, exact current Main, protected admission or serving SHA cannot be proven. Never use legacy endpoint/tables, raw integration bypasses, Team-side persistence, mock truth or a guessed migration ordinal.

## Independent audit

Before treating S5 as merge-ready, independently inspect exact Core and Team PR heads/diffs, canonical spec and permission alignment, ownership/loadout transaction atomicity, replay/CAS tests, audit/history truth, no legacy data mutation, no Set corruption, cross-Center/role negatives, migration sequence and Staging serving SHA. This audit is evidence, not a new runtime queue or legacy reviewer gate.
## Persistence and migration

Persist eight Self-native base slot rows keyed by SelfId plus canonical slot, with concrete ItemId and the immutable Item revision used for rendering. Use a durable command receipt for SaveSlots and the Self aggregate version as the CAS token. Atomic equipped Revoke deletes all matching slot rows and revokes the ownership record in the same transaction. No Team-side or legacy Character/StudentProfile persistence is allowed.

Migration 0162 is the existing Self Item ownership schema. Open Studio/PAP-1330 integration owns 0163. No S5 migration number or remote D1 write is authorized until PAP-1336 governed integration lands, the exact current Staging ledger is read, and a private clone rehearsal plus narrow protected admission is completed. The implementation may proceed with pure domain rules and contract tests before storage migration; it must not pretend that local or mocked storage is production architecture.
