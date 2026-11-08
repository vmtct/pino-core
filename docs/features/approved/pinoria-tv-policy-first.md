---
title: Pinoria TV Policy-first Directory and Authenticated Viewer
document_type: FEATURE_SPEC
feature_id: pinoria-tv-policy-first
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: NOT_STARTED
foundation_review_status: COMPLETE
readiness_status: APPROVED_NOT_IMPLEMENTATION_READY
canonical_repo: pino-core
authority: PAP-650 Founder G0/P1628, full i5 prototype, S0 PAP-1651, and Option A approved in ChatGPT 2026-11-08 / PAP-1658 #24071
surfaces: pino-core, pino-team-os
---

# PNR-TV — Policy-first Directory and authenticated Viewer (Option A)

## Decision and status

The Founder approved **Option A** on 2026-11-08 in ChatGPT, recorded on PAP-1658 #24071. V1 is exactly one logical `PROJECTION_POLICY` per `DEFAULT` or canonical `CENTER:<centerId>` scope, backed by the existing Core `pinoria_tv_config_heads` and immutable `pinoria_tv_config_versions` records. A Policy ref is stable across drafts, publish and revert: `tvp1-default` or `tvp1-center-<lowercase canonical UUIDv7>`. A ref is non-secret and NEVER authorizes its holder. It is neither a physical Display nor a version UUID.

This is a Founder-approved **product specification**, not a claim that Core runtime APIs, actor/Center ACL, source provenance, Staging G4, or the Viewer are ready. Keep registry readiness `APPROVED_NOT_IMPLEMENTATION_READY` and handoff `NOT_READY` until the separately verified contract and authorized source implementation exist.

## Product outcomes and scope

- HO Founder primary module is the logical Policy directory (not Display/Device). G0 is **14 DATA fields** in the approved order: Policy display name, Type, Scope, Center, Effective State, Inherited From, Active Revision, Head Revision, Displays, Frame, Created Time, Created by (User), Last Modified Time, Last Modified by (User). Row actions **Mở TV** and **Sao chép URL** are not columns.
- One logical Ambient Welcome 16:9 slot for a real Center, independently of physical Display provisioning. A Center slot may be UNCONFIGURED until a valid published configuration exists.
- `HALL_OF_FAME` 9:16 is NOT a registered Type in this release and MUST NOT generate a second Policy record, type-inclusive ref, fake revision, config kind or row. Additional Types require a separate Founder+Core registry decision; portrait framing utility alone creates no new Type.
- HO uses PINO shared Table → Quick Drawer → Full Detail anatomy and approved i5 prototype, while each stage S1–S6 is separately approved. S1 approved, S2 Create N/A approved; S3 Directory pending Founder acceptance, then S4/S5 by their own gates.
- A signed-in TOS Staff member may view only a Policy for an assigned Center, HO Founder may view within authorized policy scope. No anonymous, Manager/Staff HO admission, BO shortcut, URL bearer grant or token in URL/storage/log. A valid authorized session may be reused, but only after Core validates the current principal and resource on every protected read.
- Viewer is **VIEW_ONLY**: never registers Display/Device, creates a TV-only runtime session, heartbeats, sends renderer acknowledgments, claims presentation or accepts TV commands. `/tv/[displayId]` Kiosk under PLT-TV is separate and unchanged.

## Effective config and truth

- Resolve published/effective Center configuration first, then published DEFAULT inheritance where valid. Missing/invalid Center+DEFAULT yields `SAFE_DEFAULT` for internal rendering resilience; **SAFE_DEFAULT is NOT a published Policy and MUST NOT be exposed as an authorized published Viewer result**.
- Draft/head revision and published/active version are distinct. Core `pinoria_tv_config_heads.revision` is a CAS counter updated on draft and publish/revert, **not** automatically the latest draft version. Stable refs never include revision/version IDs.
- No read causes a D1 write or Display provisioning. Center roster is an existing canonical SELECT-only Center projection, not synthesized from Display definitions or client rows.
- Physical Displays count is `null` until an independently authorized Policy→Display assignment projection exists (not zero). Frame is 16:9 for the single declared Ambient presentation contract, never inferred from browser viewport or arbitrary physical Display.
- Audit quartet must be real Core facts. Immutable version `created_at` is not automatically logical Policy creation time. Raw `version.created_by` string is **not** verified legal CCCD User identity. Missing origin/update/actor provenance returns typed `null` and UI renders `—`; no invented names or timestamps. Verified instant display format `DD/MM/YYYY · HH:mm` Asia/Ho_Chi_Minh.

## Security and source boundaries

Core owns scope validation, canonical identity, Center authorization, version resolution, published projection, sensitive-event redaction and API access decisions. PLT-TV continues to own physical DisplayDefinition/Device/runtime session; PAP-664 owns underlying Pinoria TV projection config lifecycle. Team OS owns HO UI and TOS/HO View-only FE composition only. Founder private TV config read exists but does not grant a cross-surface Viewer API. Do not reuse its identity assertion as an authorization check for TOS.

## Platform Foundations Review

### F1. identity: logical scope+existing `PROJECTION_POLICY` config kind, not Display/version UUID; Center UUIDv7 only; stable `tvp1` refs.
### F2. access: Founder HO surface admission and per-resource Core permission; TOS Staff Center entitlement; 401/403/404 negative and no cross-center disclosure; URL grants nothing.
### F3. lifecycle/time: published effective version vs draft/head; no silent approval or fake effective Policy; no new TV Type.
### F4. concurrency: config writes remain under existing CAS; Directory/Viewer GETs are SELECT-only and must never provision anything.
### F5. audit: four nullable, source-provenanced fields; no fallbacks that fabricate a legal name or time.
### F6. policy authority: PAP-650 product decision, PAP-664 Core config lifecycle, PLT-TV physical runtime boundary, registered Type only; separate campaigns PAP-1443.
### F7. errors: strict malformed-ref denial before DB, 401/403/404/503 fail-closed, cache/privacy safe, no false successful zero-rows for unavailable Core, no schema/delivery side effects.

## Acceptance and release separation

1. Founder G0 and one complete i5 Policy-first prototype were approved; S0 approved. S1 Founder approved, S2 N/A approved. S3 and Viewer V1 still PENDING.
2. Core PAP-1658 records registered domain handoff with verified immutable source; PAP-1656 read Directory, PAP-1650 authenticated published Viewer read; no create/Device writes.
3. Exact-head protected tests/CI; real authorized founder and TOS Staff positive/negative Center G4; actual served Staging SHA and G3 measured geometry at 390/768/1440; then explicit Founder S3/PAP-1631 and Viewer/PAP-1647 gates in ChatGPT.
4. No Production authorization, new migration ordinal, auto-merge, alternative auth grant or bypass from this document.
