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
