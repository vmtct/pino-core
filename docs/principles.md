# PINO Architecture Principles

These principles summarize the stable rules that should guide implementation across PINO repositories.

## 1. Domain authority is explicit

Authority is decided per domain, not per vendor. `pino-core` is authoritative for capabilities already modeled and implemented there. Notion may remain authoritative for explicitly unmigrated CMS, staff, HR, scheduling, or operational domains until those domains are intentionally migrated.

## 2. Canonical identity belongs to Core

Core-generated opaque UUIDv7 identifiers are canonical. Vendor IDs, Notion IDs, email, phone, slugs, URLs, and UI keys are references or mappings only.

## 3. Application surfaces do not own canonical rules

`pino-web` and `pino-team-os` may adapt, compose, cache, and present Core contracts. They must not fork Core-owned domain rules or invent competing canonical state.

## 4. Prefer a modular monolith

Keep one deployable Core Worker and one D1 database per environment unless scale or operational evidence justifies a different decision through an ADR.

## 5. Boundaries matter more than folders

Each module owns its model and persistence contracts. Cross-module access must happen through explicit contracts/orchestration rather than direct adapter imports or table coupling.

## 6. Correctness-sensitive writes are transactional

Capacity, lifecycle transitions, identity promotion, Trial activation, audit writes, command receipts, and similar invariants must be protected by database constraints/triggers/batches or equivalent transactional mechanisms rather than optimistic application-side checks.

## 7. Public and private transports are different trust zones

Public web contracts, authenticated parent contracts, internal application services, and Founder control-plane contracts must remain intentionally separated.

A narrowly approved public privacy exception does not automatically weaken the broader authenticated-member boundary. Exceptions must state exactly which coarse information may be exposed and which member data/actions remain protected.

## 8. Integrations are replaceable edges

Notion, R2, Cloudflare bindings, email, and future vendors belong behind adapters/ports where practical. Vendor-specific details must not become domain identity or leak unnecessarily into core rules.

## 9. Architecture history is append-only

Accepted ADRs are historical records. When a decision changes, add a superseding ADR; do not rewrite old rationale as if the prior state never existed.

## 10. Documentation ships with architecture

A change that alters domain ownership, canonical authority, trust boundaries, transaction boundaries, or cross-repository contracts is incomplete until the relevant architecture docs and ADRs are updated.

## 11. Authority conflicts block implementation

Conflict detection happens before implementation effort.

Before planning or writing code for business behavior, read the minimum relevant authority set: applicable Founder-approved feature specs, accepted/superseding ADRs, and current reconstructed behavior where it already exists.

If authoritative sources materially disagree:

1. stop before implementation;
2. cite the conflicting statements;
3. identify the smallest decision needed to resolve the conflict;
4. reconcile or supersede the documentation explicitly;
5. resume implementation only after the authority set is coherent.

Do not resolve an architectural ambiguity by inference, document-type precedence, or implementation convenience. The system should fail early on semantic/authority conflict rather than spend implementation and review effort on a potentially wrong interpretation.
