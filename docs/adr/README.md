# Architecture Decision Records

This directory is the append-only decision history for material `pino-core` architecture choices.

## Rules

- Accepted ADRs are historical records. Do not rewrite their rationale to match later architecture.
- If a decision changes, create a new ADR and mark the old one as superseded where practical.
- Use an ADR for changes to domain ownership, canonical identity, persistence strategy, transaction boundaries, trust/security boundaries, cross-repository contracts, or major infrastructure direction.
- Small implementation details that do not change architecture belong in code/tests/docs, not necessarily an ADR.
- ADRs should explain context and trade-offs, not merely restate the resulting code.

## Recommended structure

Use `TEMPLATE.md` for new records. At minimum capture Status, Context, Decision, Rationale, Consequences, and Supersedes/Superseded-by when applicable.

Earlier ADRs may be shorter than the current template. Preserve them as history unless a factual correction is necessary; add a follow-up ADR when the architecture decision itself changes.
