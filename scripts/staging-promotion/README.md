# Staging release planner

PAP-3021 Production Revival & Promotion Pipeline. Production HALT.
This offline check has no deploy authority. Use Node 24 and a private directory
outside the repository. Never include credentials or operational data.

1. Obtain independently reviewed build outputs and QA receipts for both sets.
   Use the exact structure in plan.node-test.mjs. Each candidate and rollback
   receipt must reference its own Core digest and the post-migration schema.
   Verify the origin of receipts and approved digests before planning.
   The CLI checks consistency only. A self-authored QA assertion is insufficient.
2. Supply ordered D1 histories and reviewed additive SQL. Pending SQL requires
   an external backup and restore-test receipt. Only simple CREATE TABLE is
   supported. Other SQL requires separate review and cannot pass this planner.
3. Run node scripts/staging-promotion/plan.mjs freeze input.json PRIVATE_DIR
   and record the returned digest independently. Preserve the input bundles
   and manifest in immutable storage. Freeze creates an exclusive local copy.
4. Run node scripts/staging-promotion/plan.mjs verify PRIVATE_DIR/DIGEST.json PRIVATE_DIR DIGEST
   before rehearsal. A new main commit does not change the pinned set.
5. Run node --test scripts/staging-promotion/plan.node-test.mjs for a synthetic
   SQLite test. No Worker is actually switched. For live acceptance require
   isolated Staging bindings, actual smoke results, failure injection, verified
   prior Worker versions restored, unchanged primary Staging and no Production writes.
## PAP-3053 offline target review

Run `node --test scripts/staging-promotion/*.node-test.mjs` from the Core root.
Use Node 24. Run `node scripts/staging-promotion/targets.mjs` to print the
expected targets. Pass a private JSON file path as the sole argument to compare
three independent inventories, release, rollback and observed. Each inventory
must supply core, team, founder and web. Each entry contains exactly target,
version (Worker version UUID) and digest (lowercase SHA-256 of the retained
artifact). Collect the observed entry from the active Worker and a verified
receipt. Never substitute expected values for missing observations.

The dedicated Founder target is a proposal. Its first installation requires
separate approval and a verified baseline. Keep ingress closed and omit all
cohort secrets. Do not use the prototype, IAP gateway or Staging as fallback.
The rollback set must match the pre-release inventory. Never roll back data
automatically. Check compatibility with the expanded schema separately.

This compares selected routing and storage fields only. Independently verify
live domains, email, schedules, secret names, permissions, artifact provenance,
monitoring, data recovery and Founder approval. No workflow invokes this as a
release authority. Keep runtime receipts and credentials outside Git.

## Activation evidence (PAP-3062 Production Activation Preparation)

Run offline on a trusted directory with an independently pinned manifest SHA-256.

    node scripts/staging-promotion/activation.mjs DIRECTORY PIN

Use the synthetic fixture in activation.node-test.mjs for schema 1. The set
identifier hashes the JSON array of release and rollback in manifest key order.
Timestamps use Unix milliseconds. The manifest pins eight tar files and
receipt hashes. Keep receipts, backups and real manifest data outside Git.
Exit 2 means NO_GO. Exit 0 indicates internal consistency only. Verify
receipt provenance, live targets, backup availability, migration history,
freshness and Founder authorization separately. Never use this result as a
deployment or traffic approval. Candidate CI runs synthetic tests only.


## PAP-3082 Protected version-only upload and isolation gates

The operator must come from a separately admitted protected runner. Candidate
CI tests the interface with synthetic grants. It holds no provider credentials.
No default transport, issue dispatch or automatic promotion is installed.

1. Pin the independent manifest digest, exact GitHub artifacts, protected
   account, target, profile hash, module digests and rollback receipt. Verify
   provenance and CI outside the package. Reject expiry and drift.
2. Observe the actual serving version and all ingress before reserving.
   Missing Founder requires a separate empty Worker with workers.dev and
   version previews disabled, no routes, no domains and admission disabled.
   Web requires preview closure while preserving its existing workers.dev
   setting. Re-read independently and bind a new grant after either change.
3. Call uploadOne with a durable single-use reserve and exact per-role grant.
   Use sendPacket only with a credential-scoped POST adapter, a safe in-memory
   module reader and independently attested asset ticket for frontend bundles.
   Verify inherited bindings against the active environment before admission.
   Never write asset tickets or secrets to receipts.
4. Independently verify the uploaded module, bindings and assets in readVersion.
   Observe the serving identity again. On any error after reservation, stop,
   retain the operation as unresolved and reconcile before another attempt.
   Discard a non-serving candidate by withholding promotion. An unexpected
   serving change requires separate recovery authority. No traffic action is
   implemented here.

### Version upload journal

Use versionJournal(bucket, account, role) for reserve and record inside the
protected operator. Supply a dedicated, retention-protected R2 binding with
conditional create and read access. The account and Worker share a single slot
for this rehearsal across grant changes and process restarts. Never clear it
for a retry. A missing, unreadable or mismatched result requires independent
provider reconciliation. Only a NON_SERVING result linked to the exact attempt
hash completes the pair. Both entries must be retained. Neither permits release.
Offline tests simulate R2, with no hosted binding or live authority.

Use workerMutex with a shared absolute directory on the designated upload host
as acquireWorker. Hold only the named Worker through reserve, upload, exact
version verification and receipt. Never take a main or CD lock for rehearsal.
An interrupted owner's lock requires reconciliation before manual release.
The R2 journal remains the cross-host single-use guard. Compare serving state
with servingBaseline at every observation, including the final transport check.
Only latest may move. Verify the returned version by ID and operation even
when another build becomes latest. Never derive inherited bindings from latest.
