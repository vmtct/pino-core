---
title: Custom Attribute Engine Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: custom-attribute-engine
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Subordinate to PAP-1665 approved architecture, PAP-1667 FSG0 and 15 November generic entity authorization decision; implementation only
parent_spec: docs/features/approved/custom-attribute-engine.md
---

# Custom Attribute Engine Runtime Handoff v1

## Purpose

Implement a single reusable Core sidecar-value service; prove Student and Parent BO pilots first. This readiness permits bounded implementation and synthetic local tests, not a permission grant, live consumer activation, Founder Staging acceptance, or Production release.

## Scope

PAP-1668 owns Core snapshot, typed value read/write, CAS, redacted audit, generic server authorization and entity adapters. PAP-2043 owns source permission declarations. PAP-1670 owns reusable renderer; PAP-1671 owns existing BO Student and Parent Drawer and Detail integration only after prerequisite gates. PAP-1672 owns integration evidence. Preserve existing Table/Nav, native fields and HO Founder-only administration.

## Non-goals

No additional entity rollout, TOS UI, generic table access, data deletion, backfill, sensitive field expansion, external/member API, privileged role default, production release, or automatic granting. PAP-1674 covers later adapters and PAP-1673 advanced query/import/export separately.

## Dependencies and prerequisites

Center identity, Access Control and canonical Parent/Guardian domain contracts are available; current source verified against Core Main fb9d5f70. Existing schema 0174 and definition lifecycle service are installed; no further schema migration required for basic values. PAP-2090 defines one shared custom-value write capability, superseding the PAP-2043 pilot keys in the target contract. Before any live consumer activation, verify exact current registry identity, effective grants via standard Staging ACL workflow, actor/Center and actual deployed authority. PAP-1906 FSG5-C definition lifecycle acceptance and explicit FSG6 N/A remain separate serial gates; never infer either from this handoff. PAP-1671 scoped Drawer FSG4 and separate Full Detail FSG7 approvals remain required.

## Module and ownership boundary

Core custom-attributes owns sidecar persistence and audit. Server-owned native adapters resolve identity, scope, action authority and status from Identity, Center and Membership. Access Service owns authentication and effective permission decisions. No native field writes from this service and no user-supplied SQL/permission/adapter. Team BFF uses existing authenticated BO private control plane and selected Center, never direct D1.

## Canonical model and contracts

Canonical UUIDv7 definition/entity/Center/actor IDs; one server-selected adapter per allowed entity type; explicit READ or WRITE selected by the transport. Use existing BO private dispatcher resource families for Student and Parent, delegating to the same engine; confirm precise route collision and request-resource contract before mounting. READ enumerates bounded applicable definitions and persisted values only in authorized Center, no cross-scope existence leakage. WRITE accepts only expectedDefinitionRevision, expectedValueRevision and typed value; zero means expected absence, positive means CAS. Server chooses actor and time, immutable definition/entity/type/Center and result revision. No defaulting/backfill/implicit clear. Unsupported entity/surface/action deny.

## Persistence and migration

Existing attribute_definitions, entity_attribute_values and attribute_audit_events under migration 0174. Value uniqueness (definition, entity type, entity id, Center). Use bound SQL, typed validation and one D1 atomic value+audit batch. No migration or new native persistence for attribute definitions or consumers.

## Access and trust boundary

Validate canonical active AccessPrincipal and effective BO surface entry with selected active Center. The following owning-domain action map is a technical declaration under approved generic authorization; membership alone never grants authority.

| Pilot | Required native READ at selected Center | Additional WRITE |
| --- | --- | --- |
| Student | student.profile.view AND membership.subscription.view | custom_attribute.manage |
| Parent | student.profile.view AND membership.subscription.view AND identity.parent_directory.view | custom_attribute.manage |

The single shared WRITE key is BO mutation, CENTER_ONLY, no default grant. Require applicable native read intersection and independently effective same-Center write grant. No use of name-only student.profile.edit / identity.parent.edit, global intake grant, Center-membership edit, protected Founder identity or client role as a substitute. Founder uses actual canonical effective authority. No widening PAP-2009/PAP-2025 fixed operational policy. Verify current active Student administrative affiliation; Parent active direct membership OR effective active Guardian and active Student current affiliation OR active subscription with currently effective enrollment in selected Center, matching canonical Parent service. Server validates definition type, applicable scope, visibility, lifecycle and revision. Unregistered adapters (including recognized definition types without rollout) fail closed. No public or TOS endpoint. Canonical source permission declaration does not provision a Staging identity or assign a role.

## Lifecycle and time

Server UTC instant; Parent Guardian effective interval uses UTC, enrollment current local date Asia/Ho_Chi_Minh. Only PILOT/ACTIVE writes; CENTER pilot only applicable Center, GLOBAL applicability does not bypass Center value ownership. DRAFT not writable; deprecated/archived values are historical read-only according to approved lifecycle contract. No automatic activation/deletion. Separate lifecycle acceptance unchanged.

## Mutation safety, idempotency, and concurrency

Recheck live entity membership, actor, active Center, definition revision/lifecycle/visibility and value revision within atomic D1 persistence. On stale CAS, no update/audit. Audit failure rolls back mutation. Distinguish request-time native authorization from atomic business predicates; verify revocation at the canonical request boundary, do not claim grant-race atomicity unless implemented and tested. No uncontrolled write replay.

## Audit and provenance

Persist canonical actor ID, Center, target definition/value, operation, revision and server timestamp atomically. Redact actual value and private contact data from audit payload and denial. Use genuine Core audit projections; never manufacture actor display name.

## Policy and configuration implications

Typed reusable definition is bounded configuration (not an executable policy or authority grant). Definition visibility is an additional restriction. No policy or role inference from field content. No new role, fixed policy, or global authorization introduced.

## Team Surface Decision

```yaml
surface: BO
primary_device: DESKTOP
bo:
  sidebar_group: existing School
  subnavigation: existing Students and Parents & Guardians
  primary_layout: TABLE
shared:
  permission_context: canonical selected Center plus native action permission
  cross_domain_links: existing Drawer and Detail only
founder_layout_review: APPROVED
```

Existing HO Founder-only Definition Manager unchanged. Student/Parent approved i5 prototype and FSG0 remain pinned in PAP-1666/PAP-1667; reuse native PINO DS/TDD renderer, new business tab only with applicable scoped gates. No new shell/nav or TOS app.

## Errors and observability

Canonical 400/401/403/404/409/422/503, safe correlation, no entity/value leak outside granted context. Stable typed validation and conflict; distinguish unavailable/empty/denied/read-only. No private values in logs or transport error metadata.

## Required tests

Unit typed values/revisions and each pilot native permission/surface/Center intersection, no role-name fallback or borrowed rename permission. Local D1 with active direct and inherited Parent membership, current enrollment, expired Guardian, foreign/wrong type, inactive actor/Center/entity, moved Student, hidden/inactive definition, stale definition/value, concurrent create/update, rollback and redacted immutable audit. No unsupported entity or surface. Authenticated Staging actual selected Center allowed and wrong Center/role denied, read after save/reload and audit; validate G3 shared DSA geometry, keyboard/focus/cancel, G4 positive/negative on actual served SHA. No actual ACL grants before canonical source/identity and admitted Staging workflow.

## Validation commands

npm run types; npm run typecheck; npm run lint; npm run verify:feature-contracts; npm run verify:access-registry-control-plane-v2; npm test; focused PAP-1668 and PAP-2043 tests; exact protected PR/Main CI and guarded Staging CD, real served SHA.

## Release risk classification

Class C, permission-scope and PII adjacency. Guarded Staging only, exact SHA, role and foreign Center negatives and explicit applicable Founder gates; manual Production only with separately authorized release.

## Rollout and rollback safety

One replacement source declaration and existing schema; no implicit grant. Retire old keys only through coordinated fail-closed admission; preserve native read and Center scope. Keep unsupported adapters unmounted, deny by default on missing identity/grant; rollback consumer exposure without deleting sidecar values/audit. Verify current roster/Center and release prerequisites JIT. No actual live role changes from this handoff.

## Implementation stop conditions

Stop on wrong/unknown effective native permission, unproven active scope, unsupported entity/surface, conflicting active writer, changed applicable prototype/gate or unverified release. Never broaden existing rename, role or Founder policy to make tests pass. Source implementation readiness does not bypass PAP-1906 or PAP-1671 acceptance, actual ACL admission or release. Do not mount live consumer until applicable requirements proven.

## Definition of Done

One shared engine and documented adapter contract, bounded typed values and snapshots, authorized pilot routes with exact native scope and tests, no privilege expansion, exact CI/CD/serving, genuine authenticated G3/G4 and separately approved Founder stages. Other adapters separately onboard under PAP-1674.

## Independent audit

Review exact spec, permission declarations, reducer/adapter, SQL, transport and test matrix against current main and staging; human second reviewer N/A_BY_SOLO_FOUNDER, not PASS. PAP-1690 conditional protected merge and PAP-184 resource pool rules unchanged.
