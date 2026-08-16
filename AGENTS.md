# PINO Core — AI Working Contract

This file is the entry point for coding agents and architecture-aware automation.

## Read order

Before changing architecture or business behavior, read:

1. `docs/system-context.md`
2. `docs/principles.md`
3. `docs/architecture.md`
4. the relevant feature spec in `docs/features/`, when one exists
5. relevant accepted ADRs in `docs/adr/`
6. relevant module source, migrations, and tests

Use the minimum relevant authority set first. Do not spend implementation budget exploring broadly before checking whether the governing documents already disagree.

## Feature-spec authority

Feature specs separate product intent from implementation state.

- `APPROVED` — founder-approved behavior and direct implementation authority unless explicitly superseded or reconciled.
- `RECONSTRUCTED` — current-state documentation derived from code/ADRs; useful for understanding reality, but not automatic authority for future changes.
- `PROPOSED` — future proposal only; do not implement it merely because it exists in Git.
- `SUPERSEDED` — historical only.

Implementation state (`IMPLEMENTED`, `PARTIAL`, `NOT_STARTED`) is separate from spec authority. Never interpret `IMPLEMENTED` as proof that every reconstructed behavior has founder approval for future evolution.

## Mandatory pre-implementation conflict gate

Before producing an implementation plan or writing code for business behavior:

1. identify the applicable Founder-approved Feature Spec(s);
2. identify the accepted/superseding ADRs that govern the same boundary;
3. identify reconstructed/current behavior if the capability already exists;
4. compare the relevant statements for semantic or authority conflict.

If two authoritative sources materially disagree, **STOP before implementation**.

Report:

- the exact conflicting sources;
- the conflicting statements/semantics;
- the smallest Founder or architecture decision required to resolve them;
- which document/ADR needs reconciliation or supersession.

Do not resolve the conflict by guessing which source is newer, treating one document type as universally stronger, following current code for convenience, or spending implementation tokens on multiple speculative interpretations.

Resume only after the authority set is coherent.

## Non-negotiable invariants

- `pino-core` owns canonical domain identity and rules for capabilities implemented in Core.
- External IDs are mappings; they must not become canonical IDs.
- Keep the modular monolith. Do not introduce a microservice or domain-specific database without an accepted ADR.
- Do not couple domain/application code directly to vendor APIs or Cloudflare-specific adapters.
- Do not bypass module boundaries by importing another module's persistence adapter or querying its tables for convenience.
- Use the established transactional model for state + audit correctness; do not replace protected D1 invariants with read/check/write logic in JavaScript.
- Public, founder, internal, and authenticated-member contracts are separate security boundaries. Do not expose private Founder control-plane capabilities through the public fetch surface.
- A narrowly approved public privacy exception is scoped only to the exact disclosure/action documented for that flow; it does not weaken the general member-auth boundary.
- `pino-web` and `pino-team-os` are application surfaces, not alternate owners of Core domain rules.
- Notion remains valid only for explicitly unmigrated operational/CMS domains. Never assume that “Notion” or “D1” is globally authoritative without checking domain ownership.
- A material architecture change requires documentation. If it changes an accepted decision, add a new ADR that supersedes the prior record rather than editing history silently.

## Change discipline

For architecture-affecting or business-behavior work:

1. identify the owning module/domain;
2. identify the relevant feature spec and its authority status;
3. identify the current ADR/invariant;
4. run the conflict gate and stop if the authority set is incoherent;
5. implement only approved behavior (or explicit current Founder instruction);
6. update tests and migrations as required;
7. update feature/architecture docs in the same change when system behavior changes;
8. record a new ADR when decision rationale changes.

If documentation and executable behavior disagree materially, report the drift and investigate before broad refactoring.
