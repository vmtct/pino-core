---
title: Cross-module Custom Attribute Engine
feature_id: custom-attribute-engine
feature_kind: PRODUCT_CAPABILITY
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved PAP-1665 architecture 2026-11-08; PAP-1666 prototype and PAP-1667 staging plan; generic entity authorization approved 2026-11-15; later gates remain distinct
surfaces: pino-core, pino-team-os
code_modules: src/modules/custom-attributes
---

# Cross-module Custom Attribute Engine

## Scope classification

PLT-ATTR belongs to platform Epic [PAP-1665](https://vmtct97.atlassian.net/browse/PAP-1665). Core owns typed extension definitions, per-entity Center-scoped values and audit. Student Management PAP-1365 and Parents & Guardians PAP-1384 retain native identity, affiliations and their own authorization. This feature does not own those records, roles, or other native field mutations.

## Intent and behavior

Founder configures reusable typed attributes in HO, without a schema change per attribute. Student and Parent in BO are the first approved pilot consumers, not the engine boundary. Recognized V1 definition types are Student, Parent, Staff, Center, Subscription and Mission; later consumer adapters are delivered under PAP-1674, with separate surface acceptance. Core sidecar records use immutable attribute key, type/scope and identity, typed text/number/boolean/date/datetime/select/multiselect/bounded JSON, options, required state, revisions and audit. Global definition applicability is distinct from Center-scoped data ownership; a global definition does not authorize global record access. Visibility only controls eligible surfaces, never grants permission. No implicit defaults/backfill, native-field overrides, secret/privilege fields, arbitrary code, hard delete or generic import/export in V1. Other registered adapters and advanced search/export are later scopes.

## UX implications

PAP-1666 approved authoritative i5 HO Custom Attributes Table, Quick Drawer and Full Detail only Tổng quan/Lịch sử, native PINO DSA controls. PAP-1667 approved BO Student and Parent Quick Drawer and Full Detail Thuộc tính bổ sung, unchanged Table/Nav. Both receive scoped Drawer FSG4 and separate Detail FSG7 acceptance, not a single FSG7 shortcut. HO Founder-only; no TOS consumer rollout under this scope. Do not treat prototype fixtures as runtime evidence.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

Core custom-attributes module owns definition/value/audit sidecar; migration 0174 installed the initial schema. Canonical IDs (UUIDv7), unique definition scope/key and value identity (definition, entity type, entity ID, Center); no native identity replacement. Student current affiliation and Parent canonical membership come from Identity, Center status from Center, actor from Access Control. Parent membership read is not write authority.

### F2. Access Control, Actor Context, and Trust Zone

Only authenticated Founder operates HO definition administration. Founder approved a single generic entity authorization contract on 2026-11-15 (PAP-1665, PAP-2024). All consumers require owning-entity read authority through a registered Core adapter and the authorized selected active Center and surface. For writes the shared custom_attribute.manage capability is additionally required (PAP-2090 Founder S0 delta 2026-11-17). The server chooses the adapter from the immutable allowlisted entity type, never a client-supplied permission key or role. The adapter resolves canonical entity identity, current membership/affiliation and the native action-specific authority, with explicit denial for absent adapter, missing authority or ambiguous scope. A read grant is not a write grant; existing narrow rename permissions (student.profile.edit and identity.parent.edit) cannot be silently widened. No hardcoded role matrix per entity, arbitrary fallback, default grants, raw D1 UI access, support bypass, public/member endpoints or Staff HO login. The owning feature must establish the appropriate effective capability for the custom-value action before its consumer is mounted. PAP-2090 replaces the two PAP-2043 pilot keys with one BO mutation, CENTER_ONLY, custom_attribute.manage, separate from native read and rename authority; no role grant. Source consolidation is not F3 admission; existing grants require coordinated cutover. The registered runtime handoff defines exact native read intersections and activation prerequisites. Shared engine independently checks definition scope, surface visibility, lifecycle and revision; an authorized adapter cannot override those constraints. Mutations recheck live entity/Center and CAS inside the atomic write; no role or Center inference from a client payload. Deny cross-Center, wrong authority, hidden definition, invalid entity and arbitrary IDs without disclosing other Center values. Student and Parent are pilot adapters; later Staff, Center, Subscription and Mission use the same contract. No TOS consumer rollout before its own approved surface. No new live ACL grant or runtime endpoint is established by this registration.

### F3. Lifecycle and Time

Approved architecture names DRAFT, PILOT, ACTIVE, DEPRECATED, ARCHIVED, auditable transitions, no destructive deletion. Exact forward edges, global activation confirmation and lifecycle acceptance remain distinct PAP-1906 Founder gate, not newly authorized here. Definition and value mutations use server timestamps; Vietnam local display. Preserve historic records; prohibit deprecated/archived writes. Pilot on Production requires independent manual release and classification.

### F4. Mutation Safety, Idempotency, and Concurrency

Bounded payload and typed constraints, versioned CAS for definition and value, synthetic local tests for stale writes, concurrent create/update, revision/affiliation drift and audit rollback. Read snapshots from trusted Core; actual mutation must atomically recheck required live predicates and append audit. Independent local component/test progress does not establish entity access authorization. Duplicate create replay is guarded in definition service; body validation and exact error contract are required for consumer writes. No silent backfill or schema mutation per attribute.

### F5. Audit and Change Provenance

Immutable audit events include canonical actor, target, action, revision, Center and timestamp in same atomic batch as mutation. Audit must avoid value/PII leakage and expose real authorized projections only; unknown actor names remain unavailable, not synthesized. No UI identity assumptions.

### F6. Policy, Configuration, and Decision Ownership

Definition is bounded Founder-managed configuration, not arbitrary executable policy or permission grant. Core registry and code define allowed entity adapters/types/surfaces; no user-supplied rule code. Approved architecture and i5/Stage plan do not authorize new role grants, exact lifecycle acceptance, Production rollout or deferred P1 functionality. PAP-2024 records authority reconciliation, PAP-1906 distinct lifecycle gate, PAP-1667 staging scope.

### F7. Errors, Observability, and Operational Failure

Use canonical authorization/not-found semantics, stable validation/conflict errors (400/401/403/404/409/422/503), correlation evidence, safe redaction and no value leak on denied requests. Surface loading/empty/denied/read-only/stale states honestly. CI, guarded Staging CD, served SHA and authenticated G3/G4 are distinct; no test-only/CI result presented as business E2E.

## Readiness and acceptance

PARTIAL implementation: initial sidecar schema, HO definition management and shared renderer have separate delivery evidence; consumer live authorization and value API remain unfinished. Draft Core PR 2160 internal components are not exposed runtime or a merge authorization. Generic authorization architecture is approved. The registered runtime handoff is ready for bounded source implementation against the exact action declarations in PAP-2043; live consumer activation still requires canonical permission identities, verified effective grants, applicable Founder stages and authenticated runtime evidence. Unsupported adapters fail closed, not a substitute for a rollout. PAP-1671 requires authorized positive/reload and foreign-Center/role negative tests, CAS and audit; PAP-1672 pilot and full authenticated E2E. Founder applicable gates remain explicit; manual-only Production.

This registration records the existing approved product boundary and outstanding readiness, not a new Founder gate decision, permission or deployment.
