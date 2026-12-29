# PAP-2733 / PAP-2624 - Draft runtime handoff proposal, M2A

Status: PROPOSAL ONLY. This is a bounded technical implementation proposal, not a new commercial policy approval, registered implementation handoff, release, or migration. Parent feature personalized-online-quote / PLT-QUOTE remains PROPOSAL_ONLY until its actual readiness gate is satisfied.

## Scope and ownership
- Proposed owner: Core acquisition module, because pre-sale quote is a prospect/household consultation rather than a bill, subscription or payment. Identity, Access, Workforce, policy and Billing retain their own authority; no duplicate commercial/identity ownership.
- Team native TOS Shift Lead is the only new operator surface; same Core repository owns commands and persistence. Existing IAP operator/public capability remain serving until separately admitted single-writer transfer.
- M2A draft only: create, scoped list/read, update, exact recovery. Non-goals: issuance, delivery, payment report, revoke/archive, automatic enrollment or new identity creation. Four recipient classifications remain exact.

## Proposed transport contract
Use existing TOS authenticated principal, trusted surface and registered Core route conventions. Candidate operations (final path and transport registry follow existing TOS conventions): list by current Center, read by canonical quote ID, create with intent ID plus recipient and canonical draft inputs, recover by intent ID and exact server-derived fingerprint, update by canonical quote ID plus expected revision and full validated input. No arbitrary actor/Center/session supplied by client. Resolve current eligible duty explicitly. Return stable canonical ID, status, revision, server timestamps, scoped recipient summary, and capability availability. Do not return legacy token/slug, hidden PII, old unscoped records or client-authorized quote price. Error response follows Core conventions with typed conflict/unavailable reason. Reauthorize each read and write. Unknown create/update must be recovered by exact key/revision, not blind retry.

## Persistence / atomicity
Core UUIDv7 canonical identity and separate immutable unique legacy numeric identity; preserve legacy sequence and external Q-number/capability. One Core authoritative D1 schema and transaction fence; actual D1 adapter must prove same-statement grant, actor/active assignment/leader duty, relationship, Center, revision, status and attributable append-only audit. No cross-database read/check/write. Legacy unscoped quotes stay Founder-only, never infer Center. Existing SQLite synthetic evidence 66/66 includes identity retry/collision rollback; actual D1 migration and rollback still required. Use synthetic-only Staging, no live quote data, no change to old public links. Do not enable dual writers; production transfer separately authorized.

## Policy adapter and review
Existing Founder canonical source: 793289687904e539ed8661c9b71f72eb2dac722c; qualification checkout 485bf41abf8b48d739b6da6cb2d736b1a9c137e8. Shared immutable package/adapter from exactly verified source, not independent UI formulas or policy duplication. Current file SHA256:
- quote-manager.mjs: 87089f11e3f6ada7a6e092cba04940a30edcc41cc4469dd43fe8000edc941811
- family-catalogue.mjs: abf6f7df547dc49e06fcbf346d7020a544b46adf7918ff737b29e8d8622e55e7
- family-policy.mjs: 9a869d21f643b42ec7937b75fe64607d73c11d8d9ebdad3e19295cfa6b60d0b4
- commercial-policy.mjs: 03f178c49e0a7a9d3eb89204a2c9b20dd6bb529a421bf1089f9917a73bdc578a
- payment-policy.js: e2c8e8d49a40cea8fef3df7f87867efaa0486973f960a24c103d3fa548f28be0
- course-schedule.js: 8b0abe6a4647967de0c4a007df6cbd573e3d030f24f944f6cb4f8e5406192637

8/8 direct synthetic source-boundary assertions PASS 2026-12-29: server-sourced ICT as-of, reject injected total/discount, reject unsupported MYTIME, no stale/cross-record/incomplete preview, ICT midnight. Existing policy source declares demo-only commercial policy comment; exact commercial authority and release source must be independently reconciled before real priced delivery. Retain prior AC-only qualified scope; other products consultation-only pending commercial evidence. Derive early-renewal eligibility from trusted source or leave unavailable; do not silently grant manual discounts based on UI assertions. No issuance or sending in M2A.

## Readiness gates
1. Accept bounded M2A draft ownership and handoff through feature registry, with current canonical spec and release prerequisites. No runtime edit while PROPOSAL_ONLY.
2. Actual trusted versioned adapter; approved TOS-only explicit Center grants and role defaults, exact transport and migration plan. Verify against real D1 synthetic two-Center fixtures and authenticated staff, checkout/revocation, CAS/recovery, historical link and retention continuity.
3. Separate M2B issuance/delivery policy, including channel, explicit confirmation and receipt semantics. Generating a link never claims actual delivery. Only after authorization and commercial evidence.
4. M1B Trưởng Ca remains tied to verified Core supplier admission and authenticated Staging acceptance. No deploy while supplier requalification fails.

## Isolated adapter evidence (2026-12-29)

- Exact six source files are hash-pinned in src/integrations/iap-quote-policy/manifest.json; no independent pricing formula. The narrow ESLint exception preserves the original intentional control-character sanitizer; all other checks remain enabled. Typechecked wrapper and declarations are separate.
- 44/44 targeted Node/Workerd tests, targeted lint and tsc --noEmit PASS. The server-created evaluation date is omitted from intent fingerprint, preserving recovery across ICT midnight while other changes fail closed.
- This adapter is deliberately unmounted. It rejects more than one learner until every learner has authoritative identity, relationship and Center fences. AC is a qualified synthetic validation only; PH/LP/LP_PLUS/myTime remain consultation, no price, no issuance. Independent recipient requires myTime. Identity binding must come from Core; no fabricated data.
- Native wizard currently lacks authoritative path, course position and first due date. Gate 1A review of compact input and multi-learner identity selection is required; no client defaults for existing learner/prospect. Next: verified identity binding, per-learner atomic scope, registered ACL/transport, Staging synthetic migration and E2E. Do not activate commercial delivery or change Founder legacy writer.
## Scoped identity binding (2026-12-29)

- Identity-owned label reader reuses the exact recipient eligibility predicate against canonical display-name views and current Center; no contact data or client replacement for known identities. Unknown/duplicate/missing identities, revoked guardian, inactive Center and outside-Center or minor guest fail closed. New intake stays unlinked text. Independent myTime has no parent identity.
- D1 IAP binding enables the isolated draft adapter to retrieve those labels, withholding renewal benefit and expiry until a qualified Core supplier exists. This is not a commercial policy decision or a serving route. No change to legacy writer, ACL grants, or data migration.
- 40/40 targeted tests (actual SQLite label SQL and existing Workerd D1 repository test), lint and typecheck PASS. Prior adapter commit b90a27a CI 7/7 PASS. Multi-learner contract, path/position and due-date UX Gate 1A still separate. Do not mount this draft adapter for real data until all scoped predicates and migration are qualified.

## R2 family admission evidence (2026-12-29)

- Supersedes the single-learner limitation above for the isolated candidate only. Ordered 1-3 members, each existing learner or new learner, exact case/member alignment, unique existing IDs, same verified parent and Center. Scoped read and same-statement write fence check every existing member including revocation after draft creation. New learners are proposals, not created identities.
- 46/46 targeted Node/Workerd assertions PASS, including family create/read/recover, invalid member count/case, duplicate IDs, cross-Center relationships and second member guardian revocation across operations. Targeted lint and typecheck PASS; no migration, transport registration, ACL grants or deployment.
- Mixed/non-AC families remain consultation-only; AC synthetic canonical package validation does not expose an authoritative price or payment schedule. Existing AC learner selection fails closed without authoritative academic program/path/position. No verified mapping from current Core academic IDs to IAP J01/J02 course labels was found in the inspected source; do not infer from names or product-plan cadence. Versioned academic crosswalk, commercial source readiness, explicit grant and actual migration/transport remain admission gates.
- Runtime Team PR #1969 remains fixture-only and is held before merge under P2.
## Unmounted draft transport candidate (2026-12-29)

The approved M2A handoff in docs/features/approved/personalized-online-quote-m2a-handoff.md supersedes the earlier proposal-only status above for bounded implementation, not activation. Candidate src/transport/tos/quote-draft-transport-candidate.ts is deliberately not imported by a serving dispatcher. The route fragments below are a proposed internal TOS contract, not a registered or available HTTP endpoint. Trusted service-to-service adapter must verify principal, actor, surface and selected Center independently of browser payload before passing scope. Actual mount must update Core API Registry with verified caller/contract pins and grant/migration, and exclude Production.

| Method and candidate path | Input | Output | Permission (explicit Center + active leader duty) |
|---|---|---|---|
| GET acquisition/quote-drafts | optional limit 1-100 | scoped draft summaries | quote.operator.view |
| GET acquisition/quote-drafts/{canonicalId} | no fields | scoped private detail | quote.operator.view |
| POST acquisition/quote-drafts | intentId, recipient, draft | 201 created or 200 exact recovered | quote.operator.draft.manage |
| POST acquisition/quote-drafts/recover | same exact input | 200 recovered only | quote.operator.draft.manage |
| PATCH acquisition/quote-drafts/{canonicalId} | expectedRevision, recipient, draft | 200 updated | quote.operator.draft.manage |

No bulk, import/export, issue, send, payment, revoke or archive. No caller actor/Center/session, price or competing idempotency header. Explicit current actor/subject match, no support, TOS only, matching development/staging mode, no Production. Service revalidates current grants/duty/relationship and repository fences; candidate supplies no new grants. 9/9 service/transport Node tests PASS; exact two-Center synthetic scope, malformed/injected requests, wrong surface/actor/environment, current revision conflicts, exact recovery. Targeted lint/typecheck/diff PASS. Real D1 migration, actual service-to-service wiring and authenticated QA not yet admitted.