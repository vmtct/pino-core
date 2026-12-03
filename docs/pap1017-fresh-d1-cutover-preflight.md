# PAP-1017 — Full Greenfield Production cutover preflight (Option A)

**Production HOLD.** PLT-RELEASE, Founder scope approval #66945; SOP PAP-1054. This is source preparation, not a release request or authority.

## Effective scope

Fresh Core D1, no legacy identity, credential or business-row migration. Retain public MEDIA (pino-media, assets.pinohouse.art), use two new private buckets for MEMBER_MEDIA and STAFF_DOCUMENTS. Preserve every existing bucket and object, including the unused fresh public-media candidate, and all unrelated consumers and domains. Old D1 retirement requires separate recovery-safe approval. Founder/Center bootstrap, one-step Staff self-registration with bank selector and approved BO review, eligible role and scoped negative authorization checks; no old-login continuity substitution. TOPPI is an independent provider boundary.

## Source and artifact preparation

The Option A storage, Q1, journal, recovery and artifact review modules are nonauthorizing. The artifact review hashes exact baseline/proposed configuration, bundle bytes and ordered migration file bytes, checks the approved config delta only, and compares a supplied candidate ledger, integrity, blank-table counts and binding inventory. The review cannot attest the producer or authorize a deploy. Use the canonical release-fence test entry: node --test scripts/core-production-release-fence.node-test.mjs. No release, secret change, migration, or provider action is issued by these checks.

## Read-only source evidence producer

Core Greenfield Source Preflight is a separate manual-only read-only workflow; it verifies exact current main, merged PR provenance, latest canonical CI/CD attempts and complete jobs, and hashes Git migration/config bytes. It emits source evidence only, never a release receipt. A consumer must independently re-read the hosted workflow/run/attempt/artifact identity and fresh source; local output cannot substitute. Provider evidence, protected operator and independent recovery remain required. It is deliberately not Core Production Release, so preflight failure does not trigger the production recovery watchdog.

## Read-only provider observation

The fixed-account Option A provider observer uses an already-authorized transport; no credential acquisition or provider mutation. It reads the serving Core version and current settings separately, bounded D1/R2 inventories, candidate aggregate blank counts and ledger, private bucket emptiness/perimeter and retained public media consumers. Compare the observed ledger to exact Git source. Current Worker settings are not a complete proof of every active/preview version. Bucket-name retention is not proof of all historical objects. Snapshot consistency is not a continuous writer fence, nor a source or cutover authorization. Source and provider evidence must be independently admitted by the protected operator.

## Unified read-only operator preflight

The local entrypoint greenfield-operator-preflight.mjs takes exact source SHA, repository, dry-run artifact directory, provider snapshot path, and independently recorded bundle/config digests. It reads current GitHub source evidence, checks the actual archive bytes against Git, compares candidate ledger and storage/perimeter, and rejects stale/future snapshots (120 seconds) or mismatched Staging source/CD. Independent checks remain visible even when CI/CD is incomplete. All outputs are review-only: a local snapshot has no hosted provenance and grants no release, deployment, recovery or reopening authority. No production secrets or mutable provider action are used. The protected release and watchdog are unchanged.

## Hosted dry-run bundle preparation

The read-only source workflow now archives exact Git SHA, installs pinned dependencies, prepares the approved Option A storage delta and runs Wrangler with fixed dry-run flags and an isolated credential-free child environment. It records actual baseline/config/lock/schema/bundle digests, source evidence hash, runner Node and Wrangler version and output file hashes, then re-collects and compares exact source evidence before publishing the bundle artifact. Local runs do not establish hosted artifact provenance. The protected consumer must independently validate the run, attempt and artifact, provider evidence and all remaining safety gates. No mutation or release authority is implemented here.

## Protected integration still required

The existing canonical Core production workflow targets the old D1 and requires historical old-DB migration receipts. Do not dispatch it unchanged for a cross-D1 cutover or fabricate old migration authority. Preserve Founder-authored exact issue authorization, current trusted source/CI, immutable predecessor, secret custody, independent readback, writer fencing and recovery latches. A new explicitly admitted target-bound workflow branch must independently acquire trusted evidence from the actual source and provider, validate the approved Option A config and artifact identity, verify candidate-specific bootstrap and runtime admission, and recheck all gates before any mutation. No caller-supplied PASS or hash is sufficient. Never re-use a denied operation by another path. No automatic rollback after accepted candidate writes.

## Remaining checks

Actual approved Founder/Center bootstrap and Staff form/BO approval/new-account E2E; HO ingress/evaluator; public media delivery and all-writer/external-effect fence (including shared public bucket); exact protected release and independent cross-D1 recovery execution; separately approved promotion and reopening. The blank schema, local dry-run and fixture PASS are not runtime acceptance. Preserve the old live version and database, all R2 resources, and unrelated feature HOLDs. A deferral of product acceptance is not production authorization.
