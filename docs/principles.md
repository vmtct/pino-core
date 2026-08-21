# PINO Architecture Principles

These principles summarize the stable rules that should guide implementation across PINO repositories.

## 1. Domain authority is explicit

Authority is decided per domain, not per vendor. `pino-core` is authoritative for capabilities already modeled and implemented there. Notion may remain authoritative only for explicitly unmigrated domains. Staff/User and future Workforce operations are greenfield Core domains, not migration candidates.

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

Public web contracts, authenticated parent/member contracts, internal application services, and Founder control-plane contracts must remain intentionally separated.

## 8. Integrations are replaceable edges

Notion, R2, Cloudflare bindings, email, and future vendors belong behind adapters/ports where practical. Vendor-specific details must not become domain identity or leak unnecessarily into core rules.

## 9. Architecture history is append-only

Accepted ADRs are historical records. When a decision changes, add a superseding ADR; do not rewrite old rationale as if the prior state never existed.

## 10. Documentation ships with architecture

A change that alters domain ownership, canonical authority, trust boundaries, transaction boundaries, or cross-repository contracts is incomplete until the relevant architecture docs and ADRs are updated.

## 11. Every capability declares its platform-foundation impact

Before a new or materially changed feature becomes implementation-ready, its canonical feature spec must explicitly address the seven concerns in `docs/platform-foundations.md`: authority/identity, access/trust, lifecycle/time, mutation safety, audit/provenance, policy/configuration, and errors/observability. A concern may be not applicable, but it must never be skipped implicitly.
