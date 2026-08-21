---
title: Operating Cycle owns canonical Term and TermWeek
spec_status: APPROVED
implementation_status: IMPLEMENTED
canonical_repo: pino-core
authority: Accepted architecture decision
---

# ADR 0026: Operating Cycle owns canonical Term and TermWeek

- Status: Accepted
- Date: 2026-08-21

## Context

PINO terms currently follow a typical 12-week cadence, but each week has its own stable identity and rhythm across Workforce, Learning, Pinoria, campaigns, and events. Treating a PINO week as a Monday-start calendar bucket loses those semantics and would make Workforce the accidental owner of shared time context.

## Decision

Create a neutral `operating-cycle` Core module owning canonical UUIDv7 `Term` and `TermWeek` identities. Terms are Center-scoped. TermWeeks are ordered, contained by their parent date range, and non-overlapping within a Term. `rhythm_key` is an extensible descriptive key and contains no consumer rules. The database enforces only positive ordinal, not a 12-week maximum.

No lifecycle status is introduced until transitions and actor authority are approved. V1 has internal contracts only and no legacy import.

Future weekly Workforce inputs reference `term_week_id`; daily assignment truth retains explicit `work_date` even when linked to a TermWeek.

## Consequences

- Shared domains gain one canonical temporal reference without querying Workforce tables.
- Calendar/ISO weeks remain a separate concept.
- Product policy may enforce a 12-week cadence above the platform schema.
- Consumer behavior stays in each consuming domain rather than in `rhythm_key` or a generic rules engine.
- Any future admin UI/update/lifecycle requires explicit Access Control, audit, and concurrency governance.
