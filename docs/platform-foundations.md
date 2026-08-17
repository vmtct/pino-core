---
title: PINO Platform Foundations Contract
spec_status: APPROVED
implementation_status: PARTIAL
canonical_repo: pino-core
authority: Founder-approved cross-cutting implementation contract
---

# PINO Platform Foundations Contract

This document defines the cross-cutting questions every new PINO capability must answer before implementation authority is granted.

The goal is not to create a framework or service for every concern. The goal is to prevent each feature from inventing its own identity, authorization, lifecycle, write-safety, audit, configuration, or failure semantics.

`pino-core` already contains platform support for IDs, persistence, audit, errors, and time. Access Control has an approved contract but is not yet implemented end to end. Other concerns below may remain doctrine until a feature actually needs dedicated runtime support.

## Foundation rule

Every new or materially changed feature spec must declare its impact on all seven foundations below.

A foundation may be marked `NOT_APPLICABLE`, but the spec must explain why. Silence is not an acceptable design decision.

Application surfaces may adapt these contracts for UX, but they must not create competing canonical behavior.

## F1. Domain Authority and Canonical Identity

Every feature must state:

- which Core module or explicitly unmigrated external system is authoritative for the capability;
- the canonical entity identifiers it owns;
- which identifiers are only external mappings or presentation keys;
- which module owns each referenced entity and how cross-module access occurs;
- whether the capability creates a new canonical entity or only projects existing state.

Rules:

- Core canonical IDs are opaque UUIDv7 values.
- Email, phone, Notion IDs, vendor IDs, slugs, URLs, human-readable codes, and UI keys are not canonical identity.
- Application surfaces do not become domain owners because they need a convenient local model.
- Cross-module reads or mutations use explicit contracts/orchestration rather than direct table coupling.

Runtime status: existing foundation; continue using `src/platform/ids` and established module boundaries.

## F2. Access Control, Actor Context, and Trust Zone

Every feature must state:

- which trust zone each contract belongs to: public, authenticated member/parent, staff/internal, or Founder/control-plane;
- which actor performs each protected operation;
- permissions, scopes, and contextual rules for protected TOS/internal behavior;
- ownership rules for member-facing resources;
- which fields are intentionally public and which are private;
- server-side enforcement points and explicit deny cases.

Rules:

- Authentication is not authorization.
- Record IDs, phone numbers, email addresses, URL knowledge, client state, and UI visibility are not authorization credentials.
- Protected operations deny by default.
- Public transports expose only intentionally public data.
- Private or privileged operations must authorize on the server even when the UI hides the action.

For TOS authorization, `docs/access-control-doctrine.md` and `docs/features/approved/tos-access-control.md` remain the detailed authority.

Runtime status: approved contract; end-to-end Access Control implementation pending.

## F3. Lifecycle and Time

Every feature must state:

- entity lifecycle states and allowed transitions;
- who or what may cause each transition;
- whether state is current, scheduled, effective-dated, or historical;
- the relevant timezone and clock semantics;
- which timestamps mean creation time, occurrence time, effective time, or observed time;
- archive/cancel/end semantics and whether hard deletion is ever allowed.

Rules:

- Do not infer lifecycle from missing rows, UI labels, or timestamps when a canonical state transition is required.
- Historical records that support audit, financial, attendance, access, or operational truth should not be destructively deleted merely for UI convenience.
- Scheduled/effective behavior must distinguish when a decision was recorded from when it takes effect.
- Business-time comparisons must use the established Core time abstraction rather than scattered direct clock calls where deterministic tests matter.

Runtime status: base time support exists in `src/platform/time`; feature lifecycle remains domain-owned.

## F4. Mutation Safety, Idempotency, and Concurrency

Every write-capable feature must state:

- the invariants that must remain true across concurrent requests;
- the transaction boundary;
- whether retries are possible and therefore require idempotency;
- deduplication keys or command receipts where applicable;
- conflict behavior for stale edits or concurrent updates;
- validation that must happen inside the protected write boundary rather than only before it.

Rules:

- Correctness-sensitive writes must not rely on application-level read/check/write races.
- Capacity, entitlements, lifecycle transitions, identity promotion, privileged role changes, and similar invariants require database constraints, transactional batches, command receipts, or equivalent protected mechanisms.
- External callers must not choose authoritative relationship IDs without server-side ownership/relationship validation.
- Retriable commands that may create duplicate business effects must have an idempotency strategy.

Runtime status: persistence/transaction support exists; idempotency is required per feature where retries can duplicate effects rather than as a universal framework.

## F5. Audit and Change Provenance

Every feature must state:

- which mutations are materially important enough to audit;
- the stable audit event types;
- actor identity or system actor;
- target resource identity;
- timestamp and relevant before/after or reason metadata;
- whether the audit write must commit atomically with the state change.

Rules:

- Audit is not a substitute for domain history, and domain history is not automatically a privileged audit trail.
- Privileged access-management changes, policy changes, publishes, assignments, financial/access entitlement changes, destructive lifecycle transitions, and other governance-sensitive actions should normally be auditable.
- When state and audit must never diverge, they belong in the same transactional correctness boundary.
- Do not store secrets or unnecessary sensitive payloads in audit metadata.

Runtime status: existing foundation in `src/platform/audit`; feature specs own their event taxonomy and required metadata.

## F6. Policy, Configuration, and Decision Ownership

Every feature must state:

- which behavior is a stable domain invariant versus Founder-configurable policy;
- which configuration is operational and may be changed by a Manager or other authorized actor;
- defaults, validation, effective dates, and fallback behavior;
- whether policy changes require versioning or historical reconstruction;
- what happens to already-created records when a policy changes.

Rules:

- Do not hide business policy in UI constants, route code, environment variables, or duplicated application configuration when it must be managed as canonical business state.
- Founder policy defines rules; operational assignments select people/resources within those rules unless the feature explicitly says otherwise.
- Configuration that affects historical decisions should be versioned or snapshotted sufficiently to explain past outcomes.
- Environment variables are deployment configuration, not a general business-policy database.

Runtime status: cross-cutting doctrine. Dedicated policy/config modules should only be introduced where the business domain needs them.

## F7. Errors, Observability, and Operational Failure

Every feature must state:

- stable domain/application error outcomes exposed to callers;
- what is logged privately versus returned publicly;
- request/correlation identifiers where investigation across boundaries matters;
- health/readiness implications for new external dependencies;
- privacy/redaction rules for logs and errors;
- expected behavior for dependency timeout, partial failure, duplicate delivery, and unavailable downstream services.

Rules:

- Client responses must not leak raw vendor responses, secrets, stack traces, tokens, or unnecessary internal identifiers.
- Logs must avoid unnecessary phone numbers, access tokens, child data, or other sensitive values.
- Public APIs return intentionally bounded error information; diagnostic detail belongs in protected observability.
- A capability that introduces a critical external dependency must define how failure is detected and surfaced operationally.

Runtime status: structured error support exists in `src/platform/errors`; broader observability is an operational foundation to expand when required.

## What is deliberately not a universal foundation yet

The following may become shared platform capabilities later but must not be generalized prematurely:

- notifications and messaging;
- generic event bus or microservice messaging;
- workflow engine;
- generic approval engine;
- feature-flag platform;
- generic rules engine;
- global search;
- analytics warehouse.

When a concrete feature creates repeated cross-domain need, propose the smallest shared contract and record an ADR if it changes architecture.

## Feature approval gate

A feature is not implementation-ready merely because its happy-path UX is clear.

Before status becomes `APPROVED`, the spec must answer:

1. Authority & Identity — who owns truth and what is canonical?
2. Access & Trust — who may see/do what, from which trust zone?
3. Lifecycle & Time — what states exist and when do changes take effect?
4. Mutation Safety — what can race, retry, duplicate, or conflict?
5. Audit — what material changes must be explainable later?
6. Policy & Configuration — what is invariant versus configurable, and by whom?
7. Errors & Operations — how does the capability fail safely and become diagnosable?

The feature template and AI working contract enforce this review discipline.
