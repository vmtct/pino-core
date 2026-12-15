---
title: Global Tag Service
feature_id: global-tag-service
feature_kind: PRODUCT_CAPABILITY
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: PAP-2834 architecture and PAP-2835 ADR A1-A7 approved by Founder 2026-12-15 14:40 ICT
surfaces: pino-core, pino-team-os
code_modules: src/modules/global-tags
---

# Global Tag Service

Canonical source registration; product authority is DOC-56 (https://app.notion.com/p/4318156e326f81358ba7ff1f20e11218) and PAP-2834. Do not mount consumers or interpret this document as deployment, ACL materialization or FE gate approval.

## Scope classification

P1 Platform. One dynamic definition registry and typed record association service. T1 PAP-2839 canonical registry; T2 PAP-2840 native management API; T3 typed associations; T4 shared DS; T5 Mission/Specialty pilot; T6 incremental adapters. Mission Assignment retains PAP-2822 MissionDefinition Global Tag consumer integration; Specialty Unlock retains PAP-1491 catalog membership, grant and publication authority.

## Intent and behavior

Definition key is a unique immutable lowercase ASCII slug, 1-64 characters. Canonical UUIDv7 survives rename; Unicode NFC label 1-80; optional description 1-500; approved DS token color; ACTIVE/ARCHIVED, version and actor/time. No reuse, hard delete, implicit unarchive, free-text definition creation, or tag-specific PR/redeploy. Founder-authorized maintainer uses existing native management authority; no definition CRUD UI. Typed record adapters explicitly govern identity, existence, lifecycle, scope, ACL, CAS, audit and cleanup. Tag has no permission, entitlement, PLS, category, status, reward, credit or completion semantics.

## UX implications

T1/T2 backend only. Future shared TagBadge/TagPicker/TagFilter use actual runtime registry under record-specific ACL. No new shell, definition management UI, global record search leakage, or premature consumer exposure. T4/T5 require separate native M1A/M1B gates under PAP-184.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

Core global-tags owns definitions and association identity. Existing native domains own record identity and lifecycle. Explicit typed adapters only; no generic SQL or table names accepted from clients.

### F2. Access Control, Actor Context, and Trust Zone

Private authenticated Founder Control Plane, live protected GLOBAL system Founder check, native AccessService independent GLOBAL read/manage permissions. No Manager/Staff, public/member route, client actor, default custom role grant, impersonation, or widened existing permission. Staging/development admission only. Future consumer reads and attaches require the owning record's actual action permission and current scope; no broad management permission borrowed.

### F3. Lifecycle and Time

Server UTC instant and canonical actor; immutable key/UUID/creation facts; archived metadata frozen and no new links. Existing links/history remain readable only through native ACL, detach separately admitted. Record deletion cleanup atomic; no orphan links.

### F4. Mutation Safety, Idempotency, and Concurrency

D1 additive definitions and immutable actor-scoped command receipts, existing audit_events, native atomic batch. Normalized unique key includes archived definitions; version CAS and rollback on failed audit/receipt. Published Specialty and Syllabus historical metadata remains frozen; toolTags remain academic semantics until separately reviewed. Single writer per consumer, no inferred legacy classification.

### F5. Audit and Change Provenance

Native audit_events persist canonical actor, request, subject, UTC and resulting version with immutable actor-scoped command receipts in the same transaction. Native private API create/list/get/patch/archive; strict payloads, idempotency fingerprint and immutable result snapshots. Explicit approved AC fixed/elective classification maps exact registered UUIDs at import, not prefix or missing tag. Existing Subscription Specialty Grant is sole learning entitlement. No consumer integration in T1/T2.

### F6. Policy, Configuration, and Decision Ownership

Deny absent/revoked/wrong-role/Center-only grants and Production mutation; check Founder at commit. Positive/negative tests, concurrent CAS and replay, fault-injection rollback, source and exact served pins. No secret, private record, or provider diagnostic leakage.

### F7. Errors, Observability, and Operational Failure

Typed validation/conflict/denial and request correlation; generic failure without internal SQL or private data. Failed or ambiguous writes require independent readback before any retry. Unknown authorization, unavailable schema or incompatible release fence fails closed. No provider refusal replay or Production mutation.

## Release boundary

P1 Class C candidate because it adds privileged management capabilities. Protected CI/CD, fresh JIT, exact migration, ACL and authenticated Staging G4. Production HOLD; independent human reviewer N/A_BY_SOLO_FOUNDER. No code or permission declaration implies activation.
