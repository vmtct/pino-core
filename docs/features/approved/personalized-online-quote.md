---
title: Personalized Online Quote
document_type: FEATURE_SPEC
feature_id: personalized-online-quote
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder approved bounded M2A draft implementation 2026-12-29; M2B and real cutover held
surfaces: pino-core, pino-team-os
related_adrs:
code_modules: acquisition
---

# Personalized Online Quote - canonical ownership and bounded staff service

Owning business capability PAP-2624 Personalized Online Quote; staff operator PAP-2733 Quote Staff Operator Access; recipient identity PAP-3153; retention PAP-2718. Team OS epic PAP-938 TOS Runtime / PAP-944 TOS Shift Lead Workspace. Founder approved the desktop native prototype, four recipient cases, compact drawer wizard, Team OS operator surface and single Core authority direction. M2A draft-only implementation is approved in the linked handoff. Broader issuance, delivery, commercial policy, deployed grants and real migration are deferred, not approved. Foundation review is scoped to draft implementation. Evidence: [Core contract and continuity rehearsal](../../PAP2733-quote-admission.md), Team PR #1969 and Core PR #2549.

## Scope and behavior

- Team OS TOS Shift Lead is a native staff-facing workflow, not an alternate store or source of prices. The drawer selects existing parent/existing learner, existing parent/new learner, new parent/new learner, or independent MyTime. New recipients are intake text, not automatic identities. Existing independent MyTime only for eligible adult guest; unknown/minor needs appropriate intake or guardian path.
- Staff can create, list/read and revise authorized Center drafts during the active assigned leader duty; same Center next authorized shift can continue with version conflict detection and immutable origin. No cross-Center access, no permission inferred from being a Manager or PA alone.
- Price validation and issuance use the existing, versioned, canonical IAP pricing authority. Current prototype evidence supports AC; PH/LP/MyTime consultation-only until exact policy coverage is independently approved and verified. UI does not compute authoritative discounts, totals, installments, eligibility or payment.
- After separately admitted issuance the public viewer exposes only a scoped revocable, expiring share projection. A user must be able to distinguish draft, published link, actual delivery and payment report from each other; generating/copying a link is not proof of sending. Provider channel and final send semantics are pending. No enrollment, payment or subscription mutation from a quote alone.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

Core acquisition owns the M2A draft command and storage boundary in the existing modular monolith. Workforce owns real open session and leadership responsibility; Access Control owns grants; Identity owns parent/guardian/learner/guest relationships; Billing and commercial catalog retain sales and policy authority. Do not fork any of these. The legacy IAP single Quote DB remains serving authority until audited transfer; both existing IAP operator and public viewer currently bind the same store. Core canonical IDs must follow UUIDv7 doctrine; the historical numeric quote ID/sequence and capability/token/slug identity are preserved as compatibility mappings, not silently reinterpreted or regenerated. Mapping and projection compatibility require exact cutover proof. Synthetic rehearsal covers immutable UUIDv7 to numeric legacy ID mapping.

### F2. Access Control, Actor Context, and Trust Zone

Proposed TOS-only permissions quote.operator.view and quote.operator.draft.manage with explicit CENTER scope, default Manager and PA following PAP-1088; both still require actual linked staff, unique exact open assigned leadership duty and authenticated TOS surface. Founder-only legacy operator scope remains separate. No support-session bypass or global grant reinterpretation. Registry entry, action mapping, role defaults and ACL parity must land together with actual secure transport; no permission activation by this proposal. No recipient contact/PII in list where not needed; current relationship checked server-side, no existence reveal across Centers. Public view capability gets only minimal publication projection, never Core list/identity/ACL.

### F3. Lifecycle and Time

Draft create/update and recover are the initial service slice. The existing IAP lifecycle issued/revoked/archived and locked payment-report history, expiry, original clocks and retention must be preserved. Compare actual server time and Asia/Ho_Chi_Minh work date. Draft expiry 30 days and seven-day issued link are legacy policy evidence, not a new retention activation. Recheck retention redaction of scoped recipient data, immutable tombstones, locked/reported hold and expiry before lifecycle rollout. No staff issue, revoke, archive, delivery or financial effect until its own admitted rules.

### F4. Mutation Safety, Idempotency, and Concurrency

Authorization, exact active staff/assignment/leader session, current recipient relationship and explicit Center grant must be in the same authoritative SQL transaction as the quote create/update. Use unique intent key+canonical validated payload fingerprint; recovery is actor and Center scoped, same exact fingerprint, no duplicate. Update requires same Center and expected revision, draft-only state, immutable origin and attributable append-only history. Multi-DB read-then-write is not an atomic fence. Candidate SQLite tests establish feasibility, not actual deployment. No migration ordinal reserved yet; need reviewed schema/UUID mapping and same-transaction proof. Freeze old writer, verify backup and mapping, switch writer and public projection together; no parallel writable store; post-write rollback requires reconciliation.

### F5. Audit and Change Provenance

Record actor, Center, session, responsibility, revision, action and time atomically; preserve original creator and every historical revision. Preserve historical quote identities, hashes, expiry, immutable audit and locked reports. Never store capability plaintext in logs. Distinguish delivery evidence from issued link and report; no fabricated payment or contact. Reconcile retention and audit holds before data movement.

### F6. Policy, Configuration, and Decision Ownership

INVARIANTS: single authority, server-owned policy, scoped access, immutable audit, conflict/idempotency rules. Existing IAP versioned validateDraft policy remains the only pricing implementation until a reviewed shared adapter/cutover proves parity. No copied pricing formula or browser-supplied snapshot. Pending: supported PH/LP/MyTime commercial policy versions, capability issuance/delivery authority, exact migration decision/rollback and retention disposition. Staging feature activation is guarded separately; Production explicitly held.

### F7. Errors, Observability, and Operational Failure

Use Core's existing error conventions; reject invalid recipient/intent, unauthorized actor or scope, stale revision, revoked relationships or completed shift, unavailable or stale supplier/policy. A denied or uncertain command must not suggest success; safe exact-key recovery after unknown result, never blind retry. Show partial/unavailable data and readable status, no fake counts. Operations report sanitized typed reason, no recipient content or raw tokens in traces. Two synthetic Center parity and negative cross-Center are mandatory; real authenticated Staging QA and persisted readback separate from local tests.

## Acceptance and readiness prerequisites

1. Existing four recipient cases and native wizard parity remain exact; M1B Gate1B distinct from M2.
2. Approved module/ADR, scoped ACL registry/defaults and actual canonical transport registry, with current Core service and intended consumers.
3. Exact sole-store continuity rehearsal with UUID mapping, legacy public capabilities, expiry, snapshots, immutable historical events, retention/locked holds; no raw real-data import until separately authorized; Staging synthetic fixtures only.
4. Exact pricing adapter pinned and independently verified; no unsupported commercial quotes.
5. Actual persisted draft create/list/read/update/recover with two-Center parity, shift handoff/revocation/checkout, stale CAS and audit, current authenticated Manager/PA, cross-Center denied. No staff send until issuance/delivery contracts have their own evidence.
6. Protected CI/CD and authenticated native Gate1B/G4 as applicable. Production requires explicit Founder authorization.

Non-goals: second writable DB, duplicate CRM/identity/price/billing engine, real payment or enrollment mutation, broad parent PII access, public direct Core access, manual policy bypass. Draft implementation is authorized; actual transport activation, deployed grants, real migration, cutover and release remain separately gated.
