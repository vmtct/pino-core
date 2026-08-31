---
title: Legacy Snapshot — Parent/Student Identity & Trial
feature_kind: LEGACY_SNAPSHOT
spec_status: SUPERSEDED
implementation_status: PARTIAL
canonical_repo: pino-core
authority: Reconstructed from current code and accepted ADRs; founder review required
surfaces: pino-core public auth, future parent surfaces
related_adrs: 0005, 0006
code_modules: src/modules/identity, src/modules/intake, src/transport/http/routes/parent-auth.ts
---

# Parent / Student Identity & Trial

> Historical current-state evidence only. The automatic Trial and learner-promotion semantics are superseded by `recurring-learning-commercial-spine`, `participation-attendance-visit-diary`, and ADR 0029. The recorded `PARTIAL` implementation status is intentionally unchanged until the later runtime rebase.

## Intent

Create canonical Parent and Student identities only from trusted attendance outcomes, then provide a bounded parent authentication mechanism for existing canonical families.

## Behavior

- Public registration data remains pre-canonical until explicit promotion.
- Promotion requires explicit create/reuse resolution; identity is never inferred from similar personal data.
- Guardianship is an independently revocable relationship.
- Parent auth v1 verifies normalized Vietnamese phone + related Student date of birth, then issues an opaque bearer session.
- First eligible attendance creates one immutable automatic Student Trial beginning on the PINO-local attendance date and ending 14 calendar days later.

## Domain Rules

- Shared phone values are allowed.
- Authentication succeeds only when phone + DOB resolves to exactly one active Parent through an active guardian relationship.
- Persist only SHA-256 hashes of bearer tokens; sessions expire after 30 absolute non-sliding days and can be revoked.
- No-show creates no identity or Trial.
- Authentication throttling remains required before treating Parent Auth as a fully hardened production authentication release.

## UX Implications

Current Core auth capability exists, but canonical Parent/Student account surfaces and guardian-management UI are not yet complete.

## Acceptance Criteria

- Eligible attendance can promote canonical identity without heuristic matching.
- Parent auth can create, validate, and revoke an opaque session.
- One Student receives at most one automatic Trial.
