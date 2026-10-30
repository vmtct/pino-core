---
title: Global TermWeek and Center Shift Plan Founder amendment
spec_status: APPROVED
implementation_status: PARTIAL
canonical_repo: pino-core
authority: Explicit Founder implementation instruction 2026-10-26
---

# PAP-901 local backend scope expansion ? 2026-10-26

Authority: explicit Founder instruction in FOUNDER_SHIFT_BE_TASK.md and this session. PAP-901 live description covers the UI; this local scope expansion is linked evidence only and is not a claim that Jira was updated. PAP-184/PAP-512 inspected read-only. Source writer: this Codex session, isolated detached worktree D:/pino-worktrees/gpt-shift-global-be-20261026 at 694da7a90361fa7997452ac4ad2a685c6ee0c738. No other worktree or refs may change. No merge/deploy/remote mutation/outbound authority. INDIE_WAIVED_BY_FOUNDER under PAP-507; exact candidate/CI receipt remains pending an eventual commit and authorized integration.

Canonical identities: PLT-CYCLE / operating-cycle-foundation; WFM-PLAN / workforce-weekly-shift-planning; WFM-SHIFT / workforce-shift-operations. Their approved specs and READY_FOR_IMPLEMENTATION handoffs are extended by the Founder amendment below.

## Approved amendment and implementation handoff

Supersedes Center-only Term assumptions in ADR 0026 for new GLOBAL Terms only, and prior progressive availability mutation behavior. Reuse workforce_week_controls as the sole Center/week Shift Plan. Explicit creation is recorded separately from override-only rows. Existing registration API toggles only an already explicitly created plan; only createShiftPlan creates a plan. Registration defaults closed. Plan creation is not publication and assignment has no additional plan/publication prerequisite.

F1: Operating Cycle owns one global Term/week identity. Keep physical terms.center_id as a compatibility anchor, never as GLOBAL authorization or duplicated per-Center identity. Existing CENTER Terms and Delivery remain unchanged.
F2: Private BO transport only. Global authoring requires operating_cycle.manage with empty resource (GLOBAL grant), plus BO entitlement. BO reads global weeks using workforce.plan.view for the selected active Center. Self availability requires effective active CENTER assignment through access User/RoleAssignment/Role plus target-self permission. Managers must check the target staff assignment again. No new membership model.
F3: Dates remain local date ranges; Center timezone resolves policy cutoffs. Scope/parent/availability identity are immutable. Existing submitted/history remains readable when closed.
F4: Preserve constraints, overlap/replacement, CAS, replay and atomic audit. Rebuild availability parent AND child with exact copies and count/content admission checks, preserving FKs and triggers. No foreign_keys OFF or terms rebuild. Mutations require explicit plan + open registration + existing window. Independent Center controls.
F5: Existing registration audit and receipt transaction is reused for plan creation; global Term/week creation uses existing atomic state/audit/receipt machinery.
F6: Canonical shared week identity and no overlaps are INVARIANT. Registration and plan creation are OPERATIONAL_DECISION. Availability/planning windows stay POLICY. No DEPLOYMENT_CONFIG changes.
F7: Deny missing/expired assignment, missing plan, registration closed, locked window, stale version, cross-scope access. Preserve bounded error responses; no outbound dependencies.

Local implementation is not MERGE_READY: no exact committed-head CI or remote admission has been performed. Stop at local DEV_HANDOFF_READY only after required checks pass.
