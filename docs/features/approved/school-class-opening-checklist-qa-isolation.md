---
title: Class Opening Checklist QA Catalog Isolation
feature_id: school-class-opening-checklist-qa-isolation
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved Staging scope for PAP-2774 under PAP-759
---

# Class Opening Checklist QA Catalog Isolation

## Intent

Let Founder HO publish synthetic Checklist items for end-to-end opening evidence QA at the dedicated QA Center without exposing those items to Staff Pilot at Cần Thơ.

## Scope and product behavior

Founder can explicitly choose QA scope when creating a new draft through the existing HO Checklist create drawer. The choice is fixed at creation and visible in HO. Normal items remain global. QA scope is available only on Staging when Core can resolve the active, canonical QA Center. Published QA items are selectable and assignable only to a Running Class in that Center. BO and TOS continue using the existing native workflows and effective roles. No expansion of ACL, runtime release, or Production scope is granted.

## Acceptance

- Founder creates, edits, publishes and retires a synthetic QA item. Replay preserves the original identity and scope. A change in scope matches neither the original create request nor any edit contract.
- BO in QA can select and assign the published item. BO in Cần Thơ cannot see it in the picker or assign it by ID. A global published item remains selectable in both eligible Centers.
- TOS resolves the QA item only for its admitted class occurrence. Existing opening snapshots, photos and review rounds remain immutable.
- A prior runtime cannot discover the QA item as a global published item. The rollout and rollback protect Pilot without requiring a business-data reset.

## Platform Foundations Review

1. **F1. Domain Authority and Canonical Identity.** Core Delivery owns item identity, immutable revisions, assignment eligibility and snapshots. Core Center supplies the canonical Center ID. Team renders the private contract.
2. **F2. Access Control, Actor Context, and Trust Zone.** Existing Founder HO, Center-scoped BO and assigned Staff TOS enforcement remains authoritative. Scope is determined by Core and checked at write and read boundaries.
3. **F3. Lifecycle and Time.** QA scope is immutable from DRAFT through PUBLISHED and RETIRED. It applies to future resolutions, with no rewrite of historical occurrences, dates or evidence.
4. **F4. Mutation Safety, Idempotency, and Concurrency.** Scope participates in create idempotency. The database enforces scope, append-only revision CAS, valid item assignments and photo limits. Any failed scope check aborts the write.
5. **F5. Audit and Change Provenance.** Verified actor, Center, item ID, revision and replay receipt remain attributable. Existing Opening Evidence/R2 custody and audit contract applies.
6. **F6. Policy, Configuration, and Decision Ownership.** Restricting QA items to their Center is an invariant. Founder creation and retirement are operational decisions. Staging enablement and the approved QA Center are deployment admission. This adds no Policy Center surface.
7. **F7. Errors, Observability, and Operational Failure.** Missing or inactive QA Center, stale writes and foreign IDs fail closed under existing errors. Reconcile ambiguous write effects before retry. Evidence contains synthetic data only.

## Non-goals

No Pilot-data mutations, Production enablement, new roles, custom auth, scope conversion, new BO/TOS screens, or changes to opening, correction or review semantics.
