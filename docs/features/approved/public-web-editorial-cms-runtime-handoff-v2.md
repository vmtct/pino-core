---
title: Public Web Editorial CMS Runtime Handoff v2
document_type: IMPLEMENTATION_HANDOFF
feature_id: public-web-editorial-cms
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-directed PINOHOUSE Production E2E closure, 2026-09-30
parent_spec: docs/features/approved/public-web-editorial-cms.md
supersedes_for_scope: docs/features/approved/public-web-editorial-cms-runtime-handoff-v1.md
---

# Public Web Editorial CMS Runtime Handoff v2

## Purpose

Authorize the bounded PINOHOUSE Production closure of `PLT-WEB-CMS`: make the already-implemented source manifest sync reachable through the governed Founder BO boundary, expose a dedicated read-only Core CMS service binding, and cut PINO House text content from legacy Notion reads to the canonical Core public bundle.

## Scope

- Team OS may admit exactly `/api/founder/web-cms/manifests/sync` on the BO host. No wildcard Founder facade expansion is authorized.
- Core may export a dedicated `PublicWebCmsControlPlane` that serves only canonical public CMS bundle GETs.
- `pino-web` may add a dedicated service binding to that entrypoint and adapt the VI/EN PINOHOUSE bundle into the existing `CmsHydrator` text map.
- Existing static React copy remains the browser fallback when the CMS dependency fails.
- Production acceptance adds an E2E journey covering sync, draft, publish, public observation, history, rollback, and restoration.
- The current PINOHOUSE manifest has 18 text slots and no IMAGE slots. Legacy image CMS consumption remains unchanged until registered IMAGE slots and active image consumers exist.

## Non-goals

Toppi and Afterwork consumer cutover, wildcard Founder facade exposure, BO-created slot identity, page/layout editing, business-rule editing, Notion data import, image consumer migration, schema changes, and Production release authority are outside this handoff.

## Required module and ownership boundary

Core `src/modules/web-cms` remains the sole canonical editorial registry/revision owner. Team OS is a privileged application facade only. PINO Web is a read-only presentation consumer. The new Core service-binding entrypoint must route through the existing public Web CMS transport and must not expose Founder, BO, audit, member, or unrelated public contracts.

## Persistence and migration safety

No schema or migration changes are authorized. Manifest sync continues using the existing D1 registry, expected revision, idempotency receipt, immutable revision, and audit model. This slice does not import legacy Notion rows or rewrite existing Web CMS history.

## Access and trust boundary

Manifest sync remains Founder-only through the private Core `FounderControlPlane`. BO host routing is not authority. Team must allow only the exact sync path and continue rejecting unrelated Founder routes.

The public Core CMS entrypoint is unauthenticated but read-only and must admit only `GET /v1/web-cms/bundles/{PINOHOUSE|TOPPI|AFTERWORK}`. It returns only published/fallback presentation data. Drafts, actor identity, revision internals, audit details, private media, and mutation commands remain unreachable.

## Lifecycle and time

Existing slot lifecycle and publication semantics remain unchanged. Consumer cutover changes only which read authority supplies public text after publication. Deployment time does not alter editorial effective time. Static source fallback remains available when the CMS dependency is unavailable.

## Mutation safety and concurrency

No new mutation primitive is introduced. Manifest sync continues to derive source URL internally, uses expected manifest revision plus deterministic idempotency, and fails closed. BO draft/publish/rollback retain existing expected-revision and command-receipt behavior. The Web consumer performs no CMS mutation.

## Audit and provenance

Existing Core manifest-sync, draft, publish, rollback, and media audit events remain authoritative. The production journey must retain request/runtime evidence sufficient to bind the observed public result to the deployed Core/Team/Web versions without copying credentials or private content.

## Policy and configuration implications

No Policy Center state is introduced. The new Web-to-Core service binding is deployment configuration. Site enum, manifest identity, supported locales, allowed content kinds, canonical media rules, and source fallback remain product invariants.

## Required tests

- Team host boundary admits the exact Founder CMS sync path and rejects neighboring/unrelated Founder paths.
- Core service-binding boundary serves valid public CMS bundle GETs and rejects wrong methods, unsupported paths, and unrelated Core routes.
- Web adapter maps VI values to bare keys and EN values to `__en` keys without exposing drafts or revision metadata.
- Web dependency failure returns a failed CMS fetch so the existing client hydrator resolves to static copy rather than blank content.
- Existing Web CMS/F0 authorization, fallback, draft isolation, publish, rollback, idempotency, and public-redaction tests remain green.

## Validation commands

Run focused Core Web CMS/service-binding tests, Team host-boundary tests, Web CMS/adapter tests, repository typecheck/build, `git diff --check`, Core `npm run verify:feature-contracts`, candidate Slice Test Contract, exact-head CI, one DEV self-audit, one canonical INDIE review, and final-head self-test/CI.

## Dependencies and prerequisites

Canonical `PLT-ACCESS` Founder authorization and existing Web CMS F0/F1 contracts must remain available. Core public CMS entrypoint must be deployed before Web consumer promotion. PINOHOUSE source manifest must remain available at its registered source URL before Production sync.

## Rollout and rollback safety

Rollout order is Core read-only entrypoint -> Team exact sync route -> Production PINOHOUSE manifest sync -> Web text consumer cutover -> Production Golden Journey.

If the Core read dependency is unavailable, Web degrades to deployed static copy. If the Web cutover must be reverted, restore the prior Web reader without altering Core CMS publication history. Do not drop or rewrite Web CMS rows. Toppi, Afterwork, and image consumer cutovers remain independent future releases.

## Implementation stop conditions

Stop and reconcile if the change requires a wildcard Founder route, browser-to-D1 access, direct Notion-to-Core concurrency authority, arbitrary runtime CMS keys, business-rule editing, public draft/revision exposure, a schema migration, or image consumer migration without registered IMAGE slots.

## Definition of done / readiness

Candidate implementation is ready for DEV handoff when the exact Core/Team/Web heads are clean, focused and repository validation is green, one Slice Test Contract covers the cross-repo business cases, one DEV self-audit is remediated, one canonical INDIE review is terminal, final-head self-test/CI is green, and the machine Handoff Gate grants transfer.

Production closure additionally requires a Founder-authenticated PINOHOUSE manifest sync followed by real BO Draft -> Publish -> public-site observation -> History -> Rollback -> public-site restoration evidence.

## Independent audit

Audit the exact cross-repository candidate for private Founder boundary leakage, accidental broad Core service exposure, draft/revision leakage, Notion authority retention in the PINOHOUSE text path, fallback failure behavior, deployment-order assumptions, and test gaps. Any unresolved P0/P1 or blocking finding remains HOLD.

## Errors and operational failure

Founder sync routing denial remains fail closed. Core public CMS invalid site/locale and dependency failures must not expose internals. Web treats Core CMS unavailability or malformed bundle as content-unavailable so the existing client hydrator falls back to static source copy. No failure may fabricate a successful publish or silently promote legacy Notion text as canonical after cutover.
