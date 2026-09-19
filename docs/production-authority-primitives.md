# Production Authority Primitives

Status: MVP

Purpose: centralize recurring Production safety invariants as reusable, read-only implementation primitives without creating a new lifecycle gate or approval layer.

## Migration Execution Authority

Consumer job: prove that the exact Core candidate has one current, trusted, actually-executed production migration wave before release, and revalidate that same authority immediately before traffic mutation.

Inputs:
- canonical repository
- exact candidate SHA
- canonical migration workflow
- canonical display-title prefix
- for revalidation: expected workflow ID, run ID, and run attempt

PASS proves:
- canonical workflow remains active
- latest effective canonical exact-SHA run is selected by immutable creation ordering
- a run becomes effective only after its `migrate` job has actually started execution
- queued/pending or cancelled-before-start submissions do not supersede current authority while release and migration share the same production concurrency group
- any newer run whose `migrate` job has started is effective and supersedes older authority, including later failure/cancellation
- run identity is trusted and terminal-success
- exactly one `migrate` job actually completed successfully
- revalidation still sees the same workflow/run/attempt identity

This primitive is read-only. It does not add a lifecycle stage. It replaces duplicated inline authority logic inside existing release gates.
