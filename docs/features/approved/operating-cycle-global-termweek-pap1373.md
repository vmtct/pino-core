---
title: Global TermWeek management — PAP-1373
spec_status: APPROVED
implementation_status: PARTIAL
feature_id: operating-cycle-foundation
canonical_repo: pino-core
---

# PAP-1372 / OC-GLOBAL-TERMWEEK-HO

PAP-1373 implements the current Epic on PLT-CYCLE / operating-cycle-foundation.
Founder 2026-11-03 authorizes coordinated lock cutover; consumer edits belong
to PAP-1202 and are committed separately. Jira latest effective descriptions
supersede older BO-only authoring and Workforce lock ownership.

F1: Operating Cycle owns terms/term_weeks and global_week_registration_locked.
F2: private global-weeks/ho list/detail/create/update/delete require actual
Founder, BO entitlement and existing GLOBAL manage permission. Team owns HO
host/origin enforcement. Non-Founder permission grants are insufficient.
F3: inclusive real dates, no ISO-week/cadence constraint or lifecycle enum.
Identity/parent immutable. Metadata uses expectedUpdatedAt; the lock retains
its independent monotonic integer version to preserve existing clients.
F4: D1 containment/overlap/uniqueness and RESTRICT FKs, CAS, command receipt,
state and audit in one batch. Create replay stores snapshots. Every HO CRUD
write requires reason; lock also requires reason, expectedVersion, idempotency.
F5: exact subject audit (newest 100) includes actor/time/reason and changes;
historical lock action and command scope retained so old receipts stay valid.
F6: lock is an operator decision, not Policy Center automation. No Center
control, assignment, availability or planning state is rewritten.
F7: 400 invalid, 401 unauthenticated, 403 non-Founder, 404 wrong scope/absent,
409 CAS/reference/uniqueness/overlap/replay, honest infrastructure failures.

## Cutover and rollback

Migration 0163 must run as one migration transaction. It copies existing lock
values, versions and provenance into term_weeks, freezes the renamed old table,
and installs an explicitly temporary read-only old-name view onto canonical
columns. Existing readers remain correct; old writers fail closed. There is
no dual write or synchronization. All four Workforce guards switch under
PAP-1202 to the canonical predicate, inside their existing atomic statements.
Do not remove the immutable snapshot/view before deployed-reader inventory,
old-Worker retirement and migration readback. Cleanup is separate post-rollout
work, not a permanent second store. Rolling code back preserves restrictions
via the read-only view; global lock mutations on old code fail closed.

No merge, Staging deployment or Production mutation authorized by this change.
Core and Team PRs must remain STOP_BEFORE_MERGE through exact-head CI.
