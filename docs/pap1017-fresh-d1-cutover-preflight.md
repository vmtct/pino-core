# PAP-1017 — Fresh D1 production cutover preflight

Status: nondeployable source preparation. This is not a release request, readiness receipt, migration authority, or approval. Governing task: PAP-1017; SOP: PAP-1054; PLT-RELEASE. Existing canonical production release path remains unchanged.

## Scope

Full greenfield Core, Team BO/HO/TOS, Web and Piner; preserve legitimate login users and their minimum verified identity, authorization, provider and Center dependencies, not business records. TOPPI remains an unchanged provider dependency only. Old live D1 and media must remain intact. Do not export secrets or account credential material into logs, artifacts, source or agent-visible output.

## Offline checks

- fresh-d1-preflight compares an independently produced source manifest (no process launch, CLI or source-provenance attestation) and validates exact source/digest, distinct candidate/live DB, expected migration filename set, blank-schema counts and foreign keys. It is schema-only, not a transplant or authentication test.
- fresh-d1-binding-plan validates the tracked source config and returns a nondeployable intended binding map; it rejects old/staging/dev DB aliases, media alias and configuration drift. No credentials, actual provider observation or Wrangler deployable config.
- fresh-d1-cutover-contract compares already trusted evidence and planned identifiers, including registry target, upload binding metadata, baseline deployment/version and traffic, schema, login, ACL, OTP, recovery and perimeter. It cannot independently authenticate evidence producers, prove freshness or authorize traffic. All outputs deny release authority.

Run the focused suite through node --test scripts/core-production-release-fence.node-test.mjs; the existing canonical verify includes that suite. Existing rollback and release fences are preserved.

## Required canonical operator integration (not yet implemented)

The current legacy release requests require historic production migration receipts against the old database and use the live production DB identifier for registry reconciliation. Neither those receipts nor a blank candidate receipt authorizes a new-database cutover. A fresh-D1 mode must have its own explicit, Founder-authored exact release authorization and trusted candidate-specific evidence, integrated in the same canonical release boundary, not an alternate deploy path.

Before any candidate writes: authenticate the exact approved source, current lineage, canonical CI, release authority and secret custody; check old live deployment/version/bindings and candidate identity, migration chain, foreign keys, login eligibility, minimized data graph and actual effective authorization. The candidate must not equal development, staging or old live D1. Prove readback and require a separate bounded authorization for any actual Production-side candidate data operation. Apply only candidate-scoped registry reconciliation; no old database write. Preserve existing permission semantics and recovery protections.

Before version upload: use an approved configuration materialization only on the admitted exact candidate; preserve runtime-managed binding and secret names, routes, no public Core ingress, existing media and staff-document bindings; add only intended private member media, with verified isolation. Verify real provider version metadata and unique candidate ownership. Before promotion: re-read live baseline and authority, verify exact candidate binding identity, evidence provenance/freshness and current migration/schema/auth evidence; fail closed on drift. Preserve canonical rollback and independent recovery controls. Never treat a local fixture or a caller-supplied PASS/hash as trusted evidence. Do not create a release request or trigger production mutation from this preflight.

Recovery must distinguish pre-traffic failure from post-traffic failure with new writes. Preserve the old version and D1; do not assume an automatic rollback safely reconciles new business writes. Review rollback and forward repair on the exact manifest before requesting separate Founder cutover authorization.

## Remaining blocking evidence

Independent provider readback; real eligible-login graph and supported continuity proof (including Parent login methods); OTP and negative ACL; fresh-D1 trusted migration authority and canonical operator integration; cross-runtime compatibility and immutable manifest; exact recovery exercise. No prior blocked credential operation may be retried or routed through an alternate executor. Use supported owner-controlled operations, reporting only non-secret receipts. No synthetic fixture result is real account continuity.

## Fresh D1 recovery classification

The offline recovery classifier composes the existing immutable deployment-ownership fence with exact old/candidate D1 binding identity and write-free evidence bound to source and deployment. It returns review-only, observed baseline, or HOLD; it never grants rollback authority. Unknown, incomplete or changed writer coverage, accepted writes, or loss of quiescence requires a HOLD and a separately approved recovery/forward-repair assessment. The existing release workflow and watchdog remain unchanged. A real independent evidence producer and enforced write fence must be implemented and exercised before any Fresh D1 traffic promotion. Fixture tests are not provider or recovery proof.
