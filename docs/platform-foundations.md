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

`pino-core` already contains platform support for IDs, persistence, audit, errors, and time. Access Control and Policy Center have approved contracts but are not yet implemented end to end. Other concerns below may remain doctrine until a feature actually needs dedicated runtime support.

## Foundation rule

Every new or materially changed feature spec must declare its impact on all seven foundations below.

A foundation may be marked `NOT_APPLICABLE`, but the spec must explain why. Silence is not an acceptable design decision.

Application surfaces may adapt these contracts for UX, but they must not create competing canonical behavior. They may own non-canonical **UI Contracts** for surface-local human interaction; those contracts do not by themselves create canonical lifecycle state or server workflow.

### Review heuristic: authority shape, not runtime taxonomy

When deciding how much canonical machinery a capability needs, reviewers may classify a record or service as `PRIMITIVE`, `FACT`, `DERIVED`, `BRIDGE`, or `PLATFORM`. Use that classification to ask whether a write constraint or lifecycle is truly required, not to introduce a generic runtime registry or disposition engine.

Before hardening a constraint, ask:

1. Does real-world correctness require the constraint at the protected write boundary?
2. Without that Core constraint, can a surface-local UI Contract guide the human safely without corrupting effects, resources, rights, security, or material history?

For editable `PRIMITIVE` data, Core APIs and persistence should accept structurally safe partial states by default. Form completeness and interaction sequencing stay in the owning UI Contract; they become backend preconditions only when a documented system-physics invariant requires it. This does not relax identity, authorization, referential integrity, concurrency/idempotency, resource/right/effect, security, or material-history protections.

`PRIMITIVE / FACT / DERIVED / BRIDGE / PLATFORM` is review vocabulary only. It must not become a database discriminator, universal API contract, readiness framework, or workflow engine.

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

Every feature must first state **whether a canonical server lifecycle exists at all**. `NONE` / `NOT_APPLICABLE` is a normal and often preferred answer for a simple mutable primitive whose human interaction can remain a surface-local UI Contract.

When a canonical lifecycle does exist, the feature must state:

- lifecycle states and allowed transitions;
- who or what may cause each transition;
- whether state is current, scheduled, effective-dated, or historical;
- archive/cancel/end semantics and whether hard deletion is ever allowed.

Whether or not a lifecycle exists, state the time semantics that materially affect truth: relevant timezone/clock behavior and the meaning of timestamps such as creation, occurrence, effective, finalized, or observed time.

Rules:

- UI sequencing, labels, wizard steps, or confirmation screens do not manufacture a canonical server lifecycle.
- Do not infer lifecycle from missing rows, UI labels, or timestamps when a canonical state transition is actually required.
- Do not add a server state machine when an editable primitive plus a UI Contract preserves the required product physics.
- Historical records that support audit, financial, attendance, access, security, rights, or operational truth should not be destructively deleted merely for UI convenience.
- Scheduled/effective behavior must distinguish when a decision was recorded from when it takes effect.
- Business-time comparisons must use the established Core time abstraction rather than scattered direct clock calls where deterministic tests matter.

Runtime status: base time support exists in `src/platform/time`; canonical lifecycle, when required, remains domain-owned.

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
- Capacity/resource claims, entitlements or other rights, identity/security changes, effect-bearing lifecycle transitions, material-history writes, and similar invariants require database constraints, transactional batches, command receipts, or equivalent protected mechanisms.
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

Every feature must classify relevant behavior/decisions into these conceptual categories:

- `INVARIANT` — stable domain/architecture rule; changing it is not ordinary business configuration;
- `POLICY` — intentional business-operating choice that authorized Founder-level actors may change over time and that may need effective-dated/versioned history;
- `OPERATIONAL_DECISION` — dated/situational domain action taken while operating inside policy;
- `DEPLOYMENT_CONFIG` — technical environment/deployment state such as bindings, secrets, endpoints, or environment identifiers.

Every feature must state:

- which behavior is `INVARIANT`;
- which behavior is Founder-configurable `POLICY` and therefore a candidate for Policy Center;
- which configuration/choice is an `OPERATIONAL_DECISION` owned by Manager or another authorized domain actor;
- which values are `DEPLOYMENT_CONFIG` and must remain outside business policy;
- defaults, validation, effective dates, and fallback behavior for policies;
- whether policy changes require versioning or historical reconstruction;
- what happens to already-created/published records when a policy changes;
- which domain owns policy payload validation, resolution, composition, and runtime semantics.

Rules:

- Do not hide business policy in UI constants, route code, environment variables, or duplicated application configuration when it must be managed as canonical business state.
- Only `POLICY` is a candidate for the Founder Policy Center. Invariants, operational decisions, and deployment configuration remain in their proper domain/architecture/operations layers.
- Founder policy defines rules; operational assignments select people/resources within those rules unless the feature explicitly says otherwise.
- Configuration that affects historical decisions should be versioned or snapshotted sufficiently to explain past outcomes.
- Environment variables are `DEPLOYMENT_CONFIG`, not a general business-policy database.
- Policy Center is a unified governance/control-plane surface, not a generic rules interpreter. Owning domains define policy meaning, validation, resolution, and composition.
- Policy target metadata does not imply a universal GLOBAL/CENTER/PATH/RUNNING_CLASS inheritance or override hierarchy.

For shared policy governance, `docs/features/approved/policy-center.md` and ADR 0016 are the detailed authority.

Runtime status: approved Policy Center contract; runtime implementation remains domain-by-domain and is not yet started.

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

Policy Center does not remove the `generic rules engine` restriction: it governs versioned business policy while domain modules retain policy semantics.

When a concrete feature creates repeated cross-domain need, propose the smallest shared contract and record an ADR if it changes architecture.

## Feature approval gate

A feature is not implementation-ready merely because its happy-path UX is clear.

Before status becomes `APPROVED`, the spec must answer:

1. Authority & Identity — who owns truth and what is canonical?
2. Access & Trust — who may see/do what, from which trust zone?
3. Lifecycle & Time — does a canonical lifecycle exist; if so, what states exist and when do changes take effect; if not, what time semantics still matter?
4. Mutation Safety — what can race, retry, duplicate, or conflict?
5. Audit — what material changes must be explainable later?
6. Policy & Configuration — classify relevant decisions as Invariant / Policy / Operational Decision / Deployment Config; for Policy, who owns semantics and how is history resolved?
7. Errors & Operations — how does the capability fail safely and become diagnosable?

The feature template and AI working contract enforce this review discipline.
