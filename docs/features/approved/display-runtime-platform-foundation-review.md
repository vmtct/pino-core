---
title: Display Runtime Platform Foundation Review
document_type: FOUNDATION_REVIEW
feature_id: display-runtime-platform
feature_code: PLT-TV
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
canonical_repo: pino-core
authority: Founder-approved 2026-09-29; reconciled against the single independent review round
parent_spec: docs/features/approved/display-runtime-platform.md
---

# Display Runtime Platform Foundation Review

## Decision
COMPLETE for the current foundation slice. The canonical parent spec defines F1 through F7. This review records closure evidence required before implementation handoff.

## F1 — authority
pino-core owns DisplayDefinition, DisplayDevice, and DisplayRuntimeSession. PINORIA_HOUSE is the first adapter only.

## F2 — access and trust
tv.view, tv.launch, and tv.manage are explicit GLOBAL/CENTER permissions. BO operations additionally require BO surface entitlement. TOS launch is the only Staff-authenticated transition; runtime uses an opaque HttpOnly display session.

## F3 — lifecycle and time
Display, device, and session lifecycles plus 12-hour runtime expiry are explicit. A disabled or revoked managed device ends linked active sessions.

## F4 — mutation safety
Definition contract fields are trigger-protected. Device writes validate Center/default-display compatibility. Device disable plus session termination is atomic. Raw tokens are never persisted.

## F5 — audit and provenance
Device register/update and runtime launch are transactionally audited. Runtime rows retain actor, scope, and time provenance while excluding raw secrets.

## F6 — policy and config
No business policy stream. Team service binding and host-route allowlists are deployment configuration, not authorization.

## F7 — failure and observability
Invalid, expired, or ended authority fails closed; runtime adapters are no-store and request-id preserving; release gates verify migration 0095 and Team binding inventory.

## Independent review reconciliation
The single independent review round reported four P1 blockers: malformed Team release binding YAML, missing Team BO host allowlist entries, managed-device revocation not terminating runtime authority, and missing canonical generic TV governance identity. It also reported two material P2 findings: missing actor-attributed device mutation audit and insufficient migration verification of runtime token-hash constraints. Pre-review self-audit separately closed presentation-envelope compatibility; descendant remediation also closes generic proxy token exposure and exact BO surface entitlement. No second review round is permitted; descendant-head tests and CI must prove closure before handoff.
