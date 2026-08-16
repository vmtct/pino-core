# Architecture Decision Records

This directory is the append-only decision history for material `pino-core` architecture choices.

## Rules

- Accepted ADRs are historical records. Do not rewrite their rationale to match later architecture.
- If a decision changes, create a new ADR and mark the old decision as superseded where practical.
- A superseding ADR may replace only one boundary/portion of an older ADR; unaffected decisions remain accepted unless explicitly superseded.
- Use an ADR for changes to domain ownership, canonical identity, persistence strategy, transaction boundaries, trust/security boundaries, cross-repository contracts, or major infrastructure direction.
- Small implementation details that do not change architecture belong in code/tests/docs, not necessarily an ADR.
- ADRs should explain context and trade-offs, not merely restate the resulting code.
- If an accepted ADR materially conflicts with a Founder-approved Feature Spec or another accepted/superseding ADR, implementation must stop until the authority conflict is explicitly reconciled. Do not infer a winner from document type, recency guess, or current code convenience.

## Recommended structure

Use `TEMPLATE.md` for new records. At minimum capture Status, Context, Decision, Rationale, Consequences, and Supersedes/Superseded-by when applicable.

Earlier ADRs may be shorter than the current template. Preserve them as history unless a factual correction is necessary; add a follow-up ADR when the architecture decision itself changes.
