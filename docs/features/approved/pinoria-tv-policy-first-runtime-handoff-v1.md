---
title: Pinoria TV Policy-first Runtime Handoff v1 — HOLD
document_type: IMPLEMENTATION_HANDOFF
feature_id: pinoria-tv-policy-first
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: NOT_READY
canonical_repo: pino-core
parent_spec: docs/features/approved/pinoria-tv-policy-first.md
authority: PAP-650/PAP-1658 Founder Option A approved; runtime implementation awaits approved Core contract and authenticated ACL proof
---

# PNR-TV — Option A Core handoff, explicit NOT_READY

## Source and implementation ownership

Owner Epic PAP-650 / `PNR-TV`, Core [SPEC] PAP-1658; BE Directory PAP-1656; BE Viewer PAP-1650; Team FE S3 PAP-1386/PAP-1419; Viewer FE/INT PAP-1646. Founder Stage gates PAP-1631 and PAP-1647 remain unapproved. This document is a bounded future handoff, **not** authorization for an unreviewed Core endpoint, schema or cross-surface session bridging.

## Model constraints

1. Existing `src/modules/pinoria/application/pinoria-tv-projection-policy-service.ts`: `TvConfigScope = DEFAULT | CENTER<canonicalId>`, existing `pinoria_tv_config_heads` keyed by `scope_key` + `config_kind='PROJECTION_POLICY'`; immutable versions are separate.
2. Core PAP-1650 PR #2038 only adds a proposed pure `tvp1` scope-only parser/formatter. It does not supply ACL, published read, Directory, Type registry or Viewer link. Integrate after current-main/registry checks without inventing a new API.
3. Registered v1 Policy Type presentation label Ambient Welcome / 16:9 maps to **one existing PROJECTION_POLICY**. No second Hall of Fame row or config key. Do not use physical Display runtime_type as logical Type.
4. A Center Policy resolves valid published Center override, else published DEFAULT, else **UNCONFIGURED**. `SAFE_DEFAULT` internal fallback is not a published viewer configuration. Never hydrate a fake Policy from it.

## 14-column source contract (nullable when not proven)

| Field | Exact allowed Core source / caveat |
|---|---|
| Policy display name | Deterministic logical scope/registered Ambient label; never a physical Display name. |
| Type | Existing single PROJECTION_POLICY as registered v1 Ambient presentation, no second type. |
| Scope | DEFAULT/CENTER canonical `TvConfigScope`. |
| Center | Canonical authorized SELECT-only Center roster, even without a Display. |
| Effective State | Published Center / inherited DEFAULT / unconfigured; only validated active published source. |
| Inherited From | Actual DEFAULT source when inherited; otherwise nullable. |
| Active Revision | Published `active_version_id` joined to immutable version revision; never version UUID displayed as numeric. |
| Head Revision | Separate draft/latest version revision from version history; HEAD CAS counter alone insufficient. |
| Displays | `null` until independently authorized physical Policy→Display assignment exists. |
| Frame | 16:9 for v1 registered Ambient, never browser orientation. |
| Created Time | `null` until logical Policy creation timestamp is proven, not version timestamp. |
| Created by (User) | `null` until verified legal CCCD User identity source; raw created_by string insufficient. |
| Last Modified Time | Head update time only if clearly defined as logical Policy last modification and selected in Core. |
| Last Modified by (User) | `null` until verified legal CCCD User identity, no heuristic mapping. |

## Existing endpoints and security proof required

- Founder config read `src/transport/founder/founder-tv-config-read.ts` uses `authorizeFounderHo`, exact GET method, `pinoria.tv.config.view` per resource. This is **not** a TOS viewer permission contract.
- Founder health `founder-tv-health-read.ts` SELECTs Displays with `tv.view`; not an authoritative Policy assignment roster. Do not use a Display list that auto-provisions on GET.
- Before admitting new Directory or published Viewer read: specify exact private Core transport, resource ACL/Center handling, response schema, pagination/sort limits, a safe session/admission path for both TOS Staff and HO Founder, and privacy/safe published-projection selection. The URL is never an auth token.
- Reader must prove **zero mutation on GET**, including no Device, heartbeat, ACK, TV-only session or config write. 401 absent/expired, 403 wrong role/Center, 404 no authorized Policy, no inference from 200 transport.
- No Viewer route until the true Core published read/auth contract exists and frontend host boundary/return-to is reviewed.

## Readiness decision and next gates

**Current readiness: NOT_READY** because Core PAP-1656 14-field directory/auth read, PAP-1650 published view-only resolver and trusted identity audits are not implemented/verified. Technical active-writer/source freshness check remains distinct from Founder i5 host ownership and cannot reproduce previously refused OS process inquiry. Once sanctioned proof and exact-head Core contract tests pass, upgrade registry readiness/handoff under an authorized Jira task, then implement authorized BE/FE/INT. Founder S3/PAP-1631 and Viewer/PAP-1647 remain separate Staging decisions. Production manual-only; no migration number reserved.
