---
title: Piner Member Experience F0 Readiness Audit 2026-08-29
document_type: TECHNICAL_READINESS_AUDIT
feature_id: piner-member-experience
spec_status: APPROVED
canonical_repo: pino-core
authority: Current-main prerequisite closure evidence for the F0 consumer handoff
---

# Piner Member Experience F0 Readiness Audit — 2026-08-29

## Decision

The registered F0 prerequisites have been re-checked against current `pino-core/main`, a fresh `pino-web/main` reconstruction, and an isolated Cloudflare non-production topology. The F0 consumer handoff may be promoted from `BLOCKED_BY_PREREQUISITES` to `READY_FOR_CODEX`.

This promotion authorizes implementation only. It does not authorize a `pino-web/main` merge, `piner.pinohouse.art` route, production service binding, production D1 migration, production Core release, or traffic cutover.

## Prerequisite evidence

1. **Member authentication** — canonical Parent PIN/session plus Guardian-authorized Student contracts are implemented behind `ParentMemberControlPlane`; current-main tests cover Parent PIN, member transport, Student authorization, and private-control-plane isolation.
2. **Recurring learning commercial spine** — registry state is `IMPLEMENTED / LOCAL_INTEGRATED`.
3. **Learner Journey** — PianoHouse-first F0 member read is implemented on current main at `GET /v1/member/students/:studentProfileId/journey`; unsupported Paths fail explicitly rather than falling back to fixtures or another Path grammar.
4. **Piner Home** — reduced F0 deterministic member read is implemented on current main at `GET /v1/member/students/:studentProfileId/home`; Priority 2 remains deliberately deferred and Home does not fabricate it.
5. **Open Studio and member content** — both `open-studio-plg` and `member-content-access` are `IMPLEMENTED / LOCAL_INTEGRATED`; OpenStudioPass remains distinct from recurring Subscription/Enrollment authority.
6. **Private target transport** — `pino-core-staging` was brought to migrations `0001..0045` and deployed from current main on 2026-08-29 as Cloudflare version `887dff82-cd21-475e-b2a7-8d79bf201297`, exposing the named `ParentMemberControlPlane` entrypoint for service binding.
7. **Isolated non-production topology** — fresh `pino-web` branch `feat/piner-f0-current-main` at `f6d6a98` uses a workers.dev-only preview config with zero custom-domain routes and a private `PINO_MEMBER_CORE -> pino-core-staging#ParentMemberControlPlane` binding. Preview Worker version: `c1d909e6-a7ba-4e4f-b8c2-6e16b1bd7473`.
8. **Fresh consumer reconstruction** — pino-web PR #65 reconstructs only the allowed Parent PIN/BFF prerequisite seam from current main; Piner adapter tests pass 7/7 and the production Next build passes with `/piner` generated. No legacy learner fallback, Home/Journey inference, or Piner-owned business ledger is present.

## Runtime smoke evidence

Against `pino-web-piner-f0-preview.minhtri-van42.workers.dev`:

- `GET /piner` -> `200`;
- `GET /api/piner/session` without host session -> `401`, `Cache-Control: no-store`;
- unknown `/api/piner/*` -> `404`, `Cache-Control: no-store`;
- anonymous invalid Parent PIN login traverses the private service binding and returns canonical `401` with Core request id `01a04c08-1b3c-72bf-aeb8-8a12cc3d9f71`.

No real Parent credential or learner PII was required for this topology proof.

## Verification

Current Core main was verified after generating current Wrangler types and the generated feature index:

- lint: pass;
- typecheck: pass;
- feature governance/foundation/PINO Local checks: pass;
- 45-migration portability: pass;
- greenfield rebase and module/runtime-config checks: pass;
- Vitest: **82 files / 630 tests passed**;
- focused Home/Journey/member-control-plane tests are included in that suite.

## F0 implementation boundary after promotion

Codex may now implement only the registered F0 consumer contract: Parent household shell, authorized Student switching, canonical Home/Journey reads, four primary destinations, canonical-empty/degraded Collection, fail-closed dependency behavior, and Core-owned action/refetch semantics.

Production remains a separate release gate.