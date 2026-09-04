---
title: Public Web Editorial CMS Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: public-web-editorial-cms
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Bounded F0 implementation subordinate to the approved Public Web Editorial CMS spec
parent_spec: docs/features/approved/public-web-editorial-cms.md
---

# Public Web Editorial CMS Runtime Handoff v1

## Purpose

Authorize `PLT-WEB-CMS/F0-CORE`: the canonical D1 registry, revision, publication, and read contracts needed by the approved multi-site BO editor and later public-site consumer cutovers.

## Scope

F0 may add:

- site/page/key manifest registration for `PINOHOUSE | TOPPI | AFTERWORK`;
- text kinds `HEADING | BODY | LABEL | CTA_LABEL | SEO_TITLE | SEO_DESCRIPTION` and `IMAGE`;
- locale-aware `vi | en` values, private drafts, immutable published revisions, rollback, and public read bundles;
- canonical PUBLIC media references plus locale alt text for IMAGE slots;
- BO and public read application contracts, command receipts, audit, errors, and tests.
## Non-goals

F0 does not implement consumer cutover in `pino-web`, `toppi`, or `pino-afterwork`; deploy production; author Campaign/Piner/Syllabus content; provide a page builder; or make pricing, scheduling, capacity, registration, enrollment, access, payment, or policy editable.

## Required module and ownership boundary

Keep canonical runtime under a bounded `src/modules/web-cms` module with BO/public transports. The module owns editorial registry/revisions only. It may reference Media identity through its approved read contract but must not own raw media bytes or private media delivery.

Consumer manifests remain source-controlled in their owning app repos. Core accepts only manifest-declared keys and never infers layout from DOM/CSS/component paths. `syncManifest` is callable only from a trusted source/deployment integration boundary and is not exposed through BO transport.

## Persistence and migration safety

Additive D1 persistence must include:

- `web_cms_slots` for registered semantic identity, type/status, fallback metadata, and current revision pointers;
- `web_cms_revisions` for immutable draft/published values;
- `web_cms_command_receipts` for retry-safe mutations.

Do not rewrite prior migrations. Existing Notion `PINO Web Content` and `PINO Web Image Assets` remain transition evidence only. A later bounded importer may seed exact manifest-mapped published values; unknown Notion keys are reported, never invented.
## Access and trust boundary

BO registry reads require `content.web.view @ GLOBAL`; draft writes require `content.web.edit @ GLOBAL`; publish requires `content.web.publish @ GLOBAL`; rollback requires `content.web.rollback @ GLOBAL`; media orchestration requires `content.web.media.manage @ GLOBAL` plus owning Media authorization.

Public bundle reads are unauthenticated presentation reads and return only effective published/fallback values. Drafts, actor identity, revision internals, private media, and audit details never enter the public bundle.

## Lifecycle and time

Slot lifecycle is `ACTIVE -> RETIRED`. Draft revisions are private and replaceable only through new revisions. Published revisions are immutable. Rollback creates a later published revision reproducing a historical snapshot.

IMAGE publication atomically binds one canonical public media reference with locale alt text. Referenced media delivery identity (provider/bucket/object key/mime/size/dimensions/checksum/status/class) is immutable; replacement requires a new asset ID and publication. Publication time is editorial effective time and does not alter business-domain effective time.

## Mutation safety and concurrency

`syncManifest`, `saveDraft`, `publishSlot`, and `rollbackSlot` use expected revisions and idempotency keys. State transition, immutable revision, command receipt, and required audit commit in one D1-compatible atomic boundary. Concurrent identical retries replay the committed receipt; reused idempotency with a changed payload fails closed.

## Audit and provenance

Audit manifest lifecycle, draft save, publication, rollback, and media association with actor/system, site/page/key, before/after revision references, timestamp, and correlation ID without copying unnecessary full content snapshots.
## Policy and configuration implications

Editorial values are not Policy Center state. Site enum, supported locale set, manifest identity, and canonical media safety are product invariants. Environment bindings and asset hosts are deployment configuration.

## Required tests

At minimum cover manifest duplicate/unknown/retired keys, locale validation, source fallback, draft isolation, stale revision rejection, idempotent retries, atomic publish, rollback history, IMAGE public-media validation, public bundle draft redaction, permission separation, and business-field rejection.

## Validation commands

Run `npm run verify:feature-contracts`, `npm run verify:migrations:portable`, focused web-cms tests, `npm run typecheck`, and `git diff --check`. Before merge, exact-head CI must pass.

## Dependencies and prerequisites

`PLT-ACCESS` domain contract must remain available for BO authorization. Canonical Media identity/public delivery contract must remain available before IMAGE publish is enabled. F0 does not require any public consumer to cut over.

## Rollout and rollback safety

F0 is local-first and additive. Consumer cutover is separately governed as F2/F3/F4. Rollback before consumer cutover may disable the new commands while preserving D1 history; never drop or reinterpret published revision history.

## Implementation stop conditions

Stop and reconcile if implementation requires arbitrary keys, DOM-derived identity, direct browser-to-D1 access, private media publication, Notion as concurrency authority, business-policy fields, production credentials, or a consumer deployment to validate F0.
## Definition of done / readiness

F0 is implementation-ready when the registered contract, migration, application services, BO/public transports, permissions, audit, fallback behavior, and focused tests exist without changing any production consumer. The next step is F1-BO integration against this contract.

## Independent audit

Before merge, run an independent PRE-MAIN review on the exact head. Audit must inspect authorization, draft leakage, stale-write handling, immutable history, media/public boundary, Notion transition isolation, business-authority creep, migration safety, and public fallback behavior.

Any unresolved P0/P1 security, correctness, data-history, authorization, or approved-spec drift is HOLD.
## Errors and operational failure

Stable failures are `WEB_CMS_SLOT_NOT_FOUND`, `WEB_CMS_SLOT_RETIRED`, `WEB_CMS_INVALID_VALUE`, `WEB_CMS_STALE_REVISION`, `WEB_CMS_PUBLISH_CONFLICT`, `WEB_CMS_ROLLBACK_TARGET_NOT_FOUND`, and `WEB_CMS_MEDIA_INVALID`, plus canonical forbidden/idempotency/persistence failures.

Public read dependency failure degrades to source fallback; mutation persistence or authorization failure is fail closed and never fabricates a successful publish.