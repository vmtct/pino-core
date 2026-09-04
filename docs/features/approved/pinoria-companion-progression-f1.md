---
title: Pinoria Companion Progression F1
feature_code: PNR-COMP/F1-PROGRESSION
feature_id: pinoria-companion-catalog
feature_kind: PRODUCT_CAPABILITY
domain: PINORIA
spec_status: APPROVED
implementation_status: PARTIAL
canonical_repo: pino-core
overlap: PNR-COMP-READY
---

# PNR-COMP/F1-PROGRESSION

Status: APPROVED / IN PROGRESS

## Authority
F1 owns Companion stage-transition requirements and readiness rule resolution. F0 owns species/stage catalog content. Existing `PNR-COMP-READY` remains the execution/readiness authority until DB runtime reconciliation lands.

## V1 requirement algebra
- `FEED_FRUIT(amount)`
- `CREDENTIAL(credentialKey)`
- requirements on one transition are AND-ed
- stage-local progress; no feed carry between stages
- credential may arrive before or after feeds
- unknown requirement kinds fail closed

## Compatibility
Species without `metadata.catalogV1` keep legacy behavior:
- 1→2 = Fruit ×2
- 2→3 = Fruit ×5 + WATER_SIGIL
- 3+ = undefined / fail closed

Catalog V1 is parsed and validated in Core. While migrations 0066/0067 are reserved by WARD, ACTIVE publication is restricted to rules the current DB checks/triggers can enforce. This prevents metadata from claiming a runtime rule that D1 cannot uphold.

## Runtime migration follow-up
After WARD migrations land, Companion F1 must use the next migration number to remove legacy hard-coded readiness CHECK/trigger/history constraints and persist an effective immutable rule revision for each materialization event.
