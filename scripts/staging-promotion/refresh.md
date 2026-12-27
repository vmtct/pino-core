# PAP-3098 M6.5 Refresh Release Candidate

Use Node 24 in a private workspace. This review never changes a Worker, a database,
an access grant or an existing manifest. The previous release remains frozen.
The operator must authenticate the source of every pin and receipt independently.
Do not store credentials, operational records or evidence in this repository.

## Business scope

Exercise BO navigation and performance, Subscription V2 offers and existing TOS
learner journeys within their current permissions. Check availability of the
underlying content and catalog separately. Keep HO pathway publication, HO HRM,
BO direct Post publication and historical bill import outside the Production
availability claim. Do not widen environment checks. The new Center permission
`piner.post.publish` requires an explicit grant decision. Exclude QA, synthetic
and unresolved staff identities from any migration.

## Prepare each cut

1. Pin the four served commits, Worker versions, 100% traffic, deployment runs
   and successful candidate runs. Use the actual HO release branch. Check the
   version serving traffic independently of the most recently uploaded version.
2. Verify each GitHub artifact archive against its provider SHA-256 and exact
   repository, workflow, commit and attempt. In a new directory retain the four
   original Staging bundles and identity receipts named as in intake.mjs. Keep
   each isolated candidate as ROLE.tar and its identity as ROLE-candidate.json.
   Verify the archive's worker module independently. Never edit a receipt to
   make a dependency match.
3. Pin cut.json, containing environment "staging", releaseApproved false and
   sources keyed by core, team, founder and web. Each source contains commit,
   run, attempt, digest, module, zip (sha256: prefix), expires, ci ("success"),
   stagingRun, stagingExpires, version, traffic and receipt (digest of the raw
   Staging identity). Use string IDs and ISO timestamps. Use different
   directories for alternative approved cuts in descending preference order.
4. Pin a review index containing cuts (list of dir and pin pairs) and previous
   (four prior candidate tar digests keyed by role). A mismatched Core
   dependency leaves that cut ineligible. Collect new native Staging receipts
   on the same Core or choose a different complete cut. Do not republish Web
   solely to change its timestamp. A matching digest only permits byte reuse.
5. Run `node scripts/staging-promotion/refresh.mjs INDEX INDEX_SHA256`.
   Exit 2 means NO_GO. Any read or verification error also stops review.

## Rehearsals

Run `node scripts/staging-promotion/refresh-schema.mjs OLD_CORE NEW_CORE ACL_JSON`
against trusted checkouts at the reviewed revisions with identical line endings.
Use the de-identified Center projection from PAP-3090 Staff Identity Migration.
The temporary SQLite backup and independent synthetic event test schema
compatibility only. Review pending trigger SQL separately, compare the actual
catalog, scopes and assigned permissions with mapCenterRole, then test on an
isolated restored environment. This does not waive the planner's SQL restrictions.

Use reserveRound from refresh-journal.mjs for local simulations only. Keep a
single fixed private root across rounds, with one chain per role. Supply the
content set digest and a fresh operation UUID. Call the returned completion
function once after a successful simulation. Stop on an incomplete or damaged
chain. Never clear an attempt or use another root to retry. The protected
version uploader and its original one-attempt store remain unchanged.

## Evidence and decision

Supply the optional final two arguments PROOF_DIRECTORY and PROOF_SHA256.
The independently pinned proof.json includes set, cut, validUntil (epoch ms),
environment "isolated", productionMutation false, restricted, metrics and
receipts keyed by gate with each raw file's sha256. Each GATE.json must bind
its gate, set, cut, environment, productionMutation, result and validUntil.
See refresh.node-test.mjs for the exact shape. Preserve the underlying verified
evidence independently. Generated test data cannot qualify a real release.

Require authenticated Founder, Manager, Staff and Web journeys, two equivalent
Centers and negative cross-Center cases, reset completion, identity and ACL
checks, backup, schema, restore and rollback of all four components including
unbound HO where applicable. Require RPO 0, RTO at most 1800 seconds, p95 at
most 1000 ms and errors at most 5000 ppm over at least 1800 seconds. Run the
separate activation consistency checks and submit for explicit Founder review.
No outcome authorizes release.
