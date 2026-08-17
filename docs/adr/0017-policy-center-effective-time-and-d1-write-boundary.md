# ADR 0017: Policy Center effective-time state and D1 write boundary

Status: accepted

Date: 2026-08-17

## Context

The approved Policy Center product contract uses the Founder-facing lifecycle `DRAFT -> SCHEDULED -> ACTIVE -> SUPERSEDED`, while pino-core ADR 0003 establishes D1 `batch()` as the atomic write boundary and explicitly rejects pretending that D1 provides a generic interactive transaction callback.

Policy runtime also needs to remain correct when no scheduler fires at an exact effective instant.

## Decision

### 1. Published policy state is effective-time derived

The persistence model stores a minimal publication state:

```text
DRAFT | PUBLISHED
```

Founder-facing effective state is derived for a supplied `effectiveAt`:

```text
DRAFT       = unpublished mutable version
SCHEDULED   = published and effectiveFrom > effectiveAt
ACTIVE      = published and effectiveFrom <= effectiveAt < effectiveUntil (or no end)
SUPERSEDED  = published and effectiveUntil <= effectiveAt
```

`SCHEDULED`, `ACTIVE`, and `SUPERSEDED` remain valid product/domain concepts, but they are not authoritative mutable status flags that require a cron job to flip at an exact second.

Canonical resolution uses effective intervals, not a housekeeping status column.

A scheduler may later emit lifecycle audit/notification events or materialize projections, but delayed housekeeping must never change which policy governs an effective instant.

### 2. V1 publication appends the effective timeline

Within one Policy Stream, published versions are ordered by `effectiveFrom`.

V1 requires a newly published version to have `effectiveFrom` strictly later than the latest already-published version's `effectiveFrom`. This keeps version order and effective-time order aligned and matches the accepted `v2 -> v3 -> v4 -> v5` UX.

Publishing a new version closes the prior latest published interval by setting its `effectiveUntil` to the new `effectiveFrom` in the same atomic batch.

Inserting a newer version into the middle of an already-published future timeline, generic rollback, and cancellation/rescheduling workflows are intentionally deferred. If PINO needs those semantics, they require an explicit later contract rather than silently reordering version history.

### 3. Pure validation is outside the SQL batch; database-sensitive invariants are inside it

Application/domain code may perform immediately-before-write checks that are pure or read-oriented, including:

- authenticated Principal resolution and authorization;
- policy definition lookup;
- payload decoding and pure validation;
- Founder-readable summaries;
- preliminary target validation;
- request fingerprinting.

These checks do not constitute the atomic correctness boundary.

Any invariant that can become false because of a concurrent write must be enforced again by SQL constraints, conditional/assertion statements, revision predicates, or equivalent database guards inside the single D1 `batch()` that commits the mutation.

Examples include:

- expected stream/version revision;
- one mutable Draft per stream;
- monotonic version allocation;
- idempotency command uniqueness;
- publication ordering/effective-time conflict;
- state + required audit + command receipt atomicity.

Do not implement JavaScript `read -> check -> write` as the final guard for these cases.

If a future requirement genuinely needs interleaved application logic under serialized transaction state, stop and review the architecture rather than emulating an interactive transaction over multiple D1 calls.

### 4. Idempotency uses a receipt reservation inside the atomic batch

Policy mutation commands carry a client-generated `commandId`.

The database enforces uniqueness for the command identity (actor + command type + commandId). A new successful command atomically commits:

```text
receipt reservation / assertion guards
+ canonical mutation
+ required audit event
+ receipt result reference/completion
```

An identical retry may read and return the already-completed receipt. If two first attempts race, the uniqueness constraint selects one winner; the losing attempt re-reads the receipt and returns the original result only when its request fingerprint matches. Reuse of the same command identity with a different fingerprint is a stable idempotency conflict.

A failed correctness guard must abort the whole batch so no success receipt or audit event survives without the canonical mutation.

### 5. Database support

D1 uses SQLite semantics and supports transaction-like atomic `batch()` execution. Partial indexes are available and may be used, for example, to enforce at most one Draft row per Policy Stream.

Exact SQL belongs to implementation, but schema constraints should carry as much correctness as practical rather than relying only on application code.

## Consequences

- No exact-time activation worker is required for correctness in Policy Center v1.
- TOS can still display Current / Upcoming / History exactly as the accepted prototype does.
- Historical reconstruction is based on immutable published payloads plus effective intervals.
- Policy write services must prepare one finite atomic statement set consistent with ADR 0003.
- Published payloads remain immutable; only system-owned interval metadata on the prior latest published version is closed during a later publication.
- Future cancellation, rollback, middle-of-timeline insertion, or retroactive correction require explicit semantics before implementation.

## Related

- `0003-d1-transaction-boundary.md`
- `0016-policy-center-domain-owned-policy-governance.md`
- `../features/approved/policy-center.md`
- `../features/proposals/policy-center-runtime-contract-v1.md`
