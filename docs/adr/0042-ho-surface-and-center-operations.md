---
title: Separate HO application surface and canonical Center operations
spec_status: PROPOSED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: PAP-1000 proposed ADR only; not runtime approval
---

# ADR 0042: Separate HO application surface and canonical Center operations

Status: **proposed draft — not accepted, not implementation authority**

Date: 2026-10-25. Task: PAP-1000 (PAP-992 / PAP-990). Feature: `PLT-HO-CENTER` / `ho-center-administration`.

## Context

ADR 0018 already establishes canonical Center identity and local time. CenterService and migration 0008 implement it. Team entitlement v1 models TOS and BO, with BOTH meaning exactly those two. Existing BO GLOBAL commands and the protected Founder's dynamic expansion over the permission registry must not accidentally become an HO entitlement when a third app appears. HO is global management; BO operates one authorized Center; TOS is operational execution.

## Proposed decision

1. Keep shared Core/D1 and existing Center identity. Consume CenterService; do not replace Center, clone Student/Staff identities or stamp Center ownership onto global master tables. House/Station profiles require separate domain/schema approval.
2. Add HO as an explicit trusted application context, distinct from BO/TOS. Require `team.ho.access @ GLOBAL` plus a separate explicitly HO-applicable GLOBAL feature permission. No implicit HO through old BO keys, GLOBAL roles, routes or client claims.
3. Introduce versioned explicit applicability sets. Decode v1 TOS to [TOS], BO to [BO], BOTH to [TOS, BO]. Unknown/ambiguous values deny; no wildcard and no auto-addition of HO. HO permissions are new reviewed grants, not conversions of old BO grants.
4. BO carries server-verified active `actingCenterId`, intersecting surface and feature grants with domain-owned resource context for all query/action shapes. GLOBAL coverage remains bounded to that selection on admitted BO operational contracts. No change to existing BO grants or commands occurs in this ADR draft.
5. Treat current BO master-author operations as a separately inventoried transition. Future HO cutover requires explicit owning-spec amendments, including Policy Center placement; never infer that historical BO full access is HO authorization.
6. Preserve protected Founder recovery. Current AccessRepository expands Founder to all registered definitions; merely registering new HO keys would have security effects. Before implementation, approve an explicit protected GLOBAL Founder grant to named HO keys and verify credential/recovery paths, or hold for an approved alternative. Do not use generic GLOBAL as the grant, remove legacy recovery first, or fabricate a StaffMember. Normal mutations cannot remove the last usable Founder path.
7. Follow ADR 0040 authentication authority: canonical User from a verified session, fresh Core authorization, separately admitted HO credential assurance and cookie/audience separation. No PIN/support or forged BO surface upgrade; no public private-contract exposure. No ingress change is authorized here.
8. Reuse existing enrollment/Open Studio/Workforce relationships only for their actual domain meaning. New multi-site affiliation semantics require owner approval, dated history, transactional audit and migration admission. Membership is not a permission grant.

## Environment hostname decision (Founder 2026-10-25)

The planned production HO origin is `https://ho.pinohouse.art`; staging is `https://ho.staging.pinohouse.art`. These are canonical **distinct** origins, not a BO subpath, and must be wired with separate trusted callback/origin and session-cookie boundaries. Host casing is normalized lower-case. The approved names do not themselves authorize DNS, Access, Workers or Production changes.

## Alternatives and consequences

BO with GLOBAL show-all was rejected by the Founder product direction: it conflates site operations and network control. Expanding BOTH to all apps would widen existing permissions. Duplicating Centers or identities would fork authority; universal Center foreign keys would misclassify global data. An explicit set preserves exact legacy semantics and makes each new surface reviewable, at the cost of versioned adapters and per-key migration evidence.

The proposed design requires negative security tests, explicit Founder treatment and domain-by-domain master-command cutover. It grants no runtime/deploy/data authority. Shared PAP-879 UI components can be reused without sharing entitlement. PAP-512 staging sequencing is unchanged.

## History and admission

This forward-only draft leaves ADR 0018 and all accepted history unchanged. If accepted, it would extend Team surface v1 and require explicit amendments for the approved BO global author/Policy Center placement contracts; it does not silently supersede them today. ADR 0018 identity/time rules and ADR 0040 credential rules remain valid. Acceptance must resolve all gates in the [proposal](../features/proposals/ho-center-administration.md) and [handoff candidate](../features/proposals/ho-center-administration-handoff-m02.md) before M02B/C start.
