# PINO Architecture Principles

These principles summarize the stable rules that should guide implementation across PINO repositories.

## 1. Domain authority is explicit

Authority is decided per domain, not per vendor. `pino-core` is authoritative for capabilities already modeled and implemented there. Notion may remain authoritative only for explicitly unmigrated domains. Staff/User and future Workforce operations are greenfield Core domains, not migration candidates.

## 2. Canonical identity belongs to Core

Core-generated opaque UUIDv7 identifiers are canonical. Vendor IDs, Notion IDs, email, phone, slugs, URLs, and UI keys are references or mappings only.

## 3. Application surfaces do not own canonical rules

`pino-web` and `pino-team-os` may adapt, compose, cache, and present Core contracts. They must not fork Core-owned domain rules or invent competing canonical state.

Application surfaces may own **UI Contracts**: non-canonical, surface-local rules for human interaction such as presentation, input affordances, sequencing, confirmation, and visibility. A UI Contract may guide a person through an edit or operation, but it must not become a second domain lifecycle, write authority, or persisted business truth.

## 4. Prefer a modular monolith

Keep one deployable Core Worker and one D1 database per environment unless scale or operational evidence justifies a different decision through an ADR.

## 5. Boundaries matter more than folders

Each module owns its model and persistence contracts. Cross-module access must happen through explicit contracts/orchestration rather than direct adapter imports or table coupling.

## 6. Correctness-sensitive writes are transactional

Capacity and resource claims, entitlement/right changes, identity or privilege/security effects, effect-bearing lifecycle transitions, material-history writes that must not diverge from their audit evidence, command receipts, and similar invariants must be protected by database constraints/triggers/batches or equivalent transactional mechanisms rather than optimistic application-side checks.

An ordinary edit to a mutable planning primitive, or UI-only sequencing around that edit, is not correctness-sensitive merely because a screen presents it as a step or status.

## 7. Public and private transports are different trust zones

Public web contracts, authenticated parent/member contracts, internal application services, and Founder control-plane contracts must remain intentionally separated.

## 8. Integrations are replaceable edges

Notion, R2, Cloudflare bindings, email, and future vendors belong behind adapters/ports where practical. Vendor-specific details must not become domain identity or leak unnecessarily into core rules.

## 9. Architecture history is append-only

Accepted ADRs are historical records. When a decision changes, add a superseding ADR; do not rewrite old rationale as if the prior state never existed.

## 10. Documentation ships with architecture

A change that alters domain ownership, canonical authority, trust boundaries, transaction boundaries, or cross-repository contracts is incomplete until the relevant architecture docs and ADRs are updated.

## 11. Every capability declares its platform-foundation impact

Before a new or materially changed feature becomes implementation-ready, its canonical feature spec must explicitly address the seven concerns in `docs/platform-foundations.md`: authority/identity, access/trust, lifecycle/time, mutation safety, audit/provenance, policy/configuration, and errors/observability. A concern may be not applicable, but it must never be skipped implicitly.

## 12. Prefer the smallest truthful authority shape

Before adding canonical state, a server workflow, or a hard constraint, ask two review questions:

1. Does real-world correctness require this constraint at the protected write boundary?
2. If Core does not enforce it, can a surface-local UI Contract still guide the human safely without corrupting effects, resources, rights, security, or material history?

For editable `PRIMITIVE` data, the default is permissive persistence: APIs and storage accept any structurally safe partial state. Ordinary form completeness and interaction sequencing belong in the UI Contract and must not become backend persistence preconditions unless demonstrated system physics requires them. Keep identity, authorization, referential integrity, concurrency/idempotency, resource/right/effect safety, and material-history protections strict at their responsible boundaries.

Use the following labels only as architecture-review vocabulary:

- `PRIMITIVE` — editable canonical input or planning data;
- `FACT` — finalized operational truth or an observation that must remain historically explainable;
- `DERIVED` — state that is recomputable from other canonical truth;
- `BRIDGE` — compatibility/migration representation that is not the target domain model;
- `PLATFORM` — delivery/control-plane machinery rather than product/effect truth.

These labels are a reasoning aid, not a runtime type system, registry, database discriminator, workflow engine, or generic disposition framework.
