---
title: Pinoria Wardrobe & Loadout
feature_id: pinoria-wardrobe-loadout
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: NOT_STARTED
foundation_review_status: COMPLETE
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
surfaces: pino-core, pino-team-os
---

# Pinoria Wardrobe & Loadout

## Intent
Give every learner a small owned inventory and a persistent five-slot loadout so their Pinoria minichar can visibly express earned items in the House without requiring Shop or Wish execution.

## Domain authority
This capability owns learner wearable possession and equipped loadout. For MVP, wearable definitions/variants are referenced from the already-canonical Wish catalog; the shared wearable slot taxonomy is `HEAD/HAIR`, `FACE`, `HEADWEAR`, `OUTFIT`, `BACK`. PNR-WARD may perform the bounded catalog taxonomy reconcile required by this overlap, but Wish draw/pity/banner semantics remain owned by PNR-WISH and unchanged.

## Canonical MVP model
- `PinoriaOwnedWearable`: learner + wearable variant + acquisition provenance + granted_at; duplicate grants are idempotent.
- `PinoriaCharacterLoadout`: one persisted loadout per learner/character with exactly five governed slots: `HEAD/HAIR`, `FACE`, `HEADWEAR`, `OUTFIT`, `BACK`. Persistence is slot-driven rather than fixed per-slot columns.
- Empty slot is valid.
- An equipped variant must be owned by that learner and its canonical catalog `slot` must exactly match the target loadout slot.
- Ownership is durable; equip/unequip changes presentation only and never consumes the item.

## MVP inventory and granting
- MVP may seed/grant a bounded set of already-defined 1–2★ common wearable variants to learners without invoking Wish.
- Grant provenance must be explicit (`MVP_SEED`, `STAFF_GRANT`, future `WISH_DRAW`, or another approved source); no anonymous ownership rows.
- No Shop, purchase, trading, gifting, salvage, duplicate conversion, or currency exchange.

## TOS UX
Authorized staff can open the selected learner's Wardrobe, inspect owned items grouped by `HEAD/HAIR`, `FACE`, `HEADWEAR`, `OUTFIT`, and `BACK`, choose at most one item per slot, preview the layered character, and apply the loadout. Previous loadout persists across later Check-ins; daily selection is optional, never mandatory.

## House projection
`PNR-HOUSE`/`PNR-HOUSE-VIS` receive a read-only character projection containing the current loadout. TV never owns inventory or equip truth.

## Mutation rules
1. Equip/unequip is Core-authorized, idempotent, optimistic-version protected, and audited.
2. Browser actor/student/ownership claims are never trusted as authority.
3. Slot compatibility and ownership are validated server-side.
4. Loadout mutation does not create Visit, Attendance, Wish draw, reward, or economy state.
5. Existing Wish ownership/resonance effects must not be silently duplicated; migration/reconciliation is required if existing data represents the same learner possession.

## Acceptance criteria
- Learner can hold provided common items independent of any new Wish draw.
- Staff can equip/unequip one owned compatible item in each of HEAD/HAIR, FACE, HEADWEAR, OUTFIT, and BACK and persisted loadout survives reconnect/check-in cycles.
- Unowned, wrong-slot, stale-version, forged-learner, and replay-mismatch mutations fail closed.
- House projection renders the exact persisted five-slot loadout.
- No Shop or production promotion is introduced.

## Platform Foundations Review
### F1 Domain authority
`PNR-WARD` owns learner wearable possession and equipped loadout; existing Wish catalog definitions are referenced, not duplicated.
### F2 Access and trust
Core resolves authenticated staff, Center, learner, ownership, and slot compatibility; Team never writes D1 directly.
### F3 Lifecycle and time
Ownership is durable from explicit grant; loadout persists independently from Visit lifecycle and changes only through governed equip/unequip.
### F4 Mutation safety
Grant and equip mutations are idempotent, optimistic-version protected, and constraint-backed; duplicate ownership and stale writes fail safely.
### F5 Audit and provenance
Every grant and loadout mutation records actor, learner, variant, slot/provenance, and request identity without unnecessary child-private data.
### F6 Policy and configuration
HEAD/HAIR, FACE, HEADWEAR, OUTFIT, and BACK are the canonical MVP slot taxonomy; seeded common-item selection and ordering are operational configuration, with no Shop/economy policy.
### F7 Errors and observability
Stable errors cover authorization, inactive learner, unavailable catalog ref, unowned item, wrong slot, stale version, duplicate grant, and replay mismatch.
