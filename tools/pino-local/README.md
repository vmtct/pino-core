# PINO Local Platform v1

This folder provides Founder-friendly local development tooling for PINO.

## Product mental model

The launcher hides normal Git branch/worktree mechanics. A branch is a code draft, not an environment and not implementation authority.

Founder-facing environment/review states include:

- `LOCAL PREVIEW` — local review surface, not production.
- `PROTOTYPE` — interaction/product prototype; may use mock data.
- `LOCAL INTEGRATED` — application connected to local canonical Core/data infrastructure.
- `STAGING` — production-like non-production validation.
- `LIVE` — production.

Feature governance is separate and comes from `pino-core/docs/features/feature-registry.json`:

- `PROPOSAL_ONLY` — prototype/review only; no canonical runtime implementation.
- `READY_WITH_PREREQUISITES` — design is technically sound but named runtime prerequisites must land first.
- `READY_FOR_CODEX` — canonical runtime implementation may begin against the registered handoff.
- `RECONSTRUCTED_ONLY` — current-state evidence, not future implementation authority.

For governed Founder-review drafts, the menu badge includes the registered readiness state. `npm run verify:feature-contracts` fails if a governed draft's displayed readiness drifts from the Core registry.

## Platform layout

Current stable facade:

```text
C:\PINO\
├── repos\
│   ├── pino-core\
│   ├── pino-web\
│   ├── pino-team-os\
│   ├── piner\          future
│   ├── afterwork\      future
│   └── pinoria\        future
├── tools\
│   ├── PINO Local.bat
│   ├── PINO Status.bat
│   └── PINO Stop.bat
└── .local\
    ├── logs\
    ├── state\
    └── workspaces\
```

The tooling must preserve existing repositories, Git history, local changes, and environment files. It never resets, stashes, force-checkouts, merges, deletes repositories, or deploys production.

## Current ports

- `8787` — pino-core
- `3000` — pino-web
- `3001` — regular pino-team-os
- `3002` — Piner, reserved
- `3003` — Afterwork Public
- `3004` — Pinoria, reserved
- `3005` — Afterwork TOS review
- `3006` — TOS Adaptive Workspace review
- `3007` — TOS Shell Foundation review

Dedicated review ports are used when a TOS prototype or main-bound UI foundation should be runnable alongside the regular Team OS without opening the wrong process.

## Governed drafts

`pino-local.config.json` may associate a draft with a canonical `featureId`.

Examples in governance v1:

```text
Workforce Draft
featureId             workforce-scheduling
governanceReadiness   PROPOSAL_ONLY
menu badge             PROTOTYPE / PROPOSAL_ONLY

Policy Center
featureId             policy-center
governanceReadiness   READY_WITH_PREREQUISITES
menu badge             PROTOTYPE / READY_WITH_PREREQUISITES
```

Founder Docs is a tooling/documentation review surface and therefore explicitly governance-exempt. Its TOS preview UI remains on the dedicated preview branch, but `PINO_CORE_REPO_PATH` resolves the Core companion from canonical `pino-core/main` so Founder Docs reads the current governance/spec authority rather than a stale docs branch.

TOS Adaptive Workspace is governance-exempt as the Founder-approved app-local presentation-shell prototype. It remains UX evidence rather than implementation authority.

TOS Shell Foundation is a separate governance-exempt local review entry for the main-bound reusable shell extraction. It points at `chore/tos-shell-foundation-v1` and exists so the Founder can review the exact reusable `OpsShell` / `BoShell` foundation before any Team OS main merge. It contains no canonical business behavior or Core feature authority.

Piner Member Space is a legacy prototype explicitly marked governance-unregistered; it must receive a Core feature spec/registry entry before canonical implementation authority can exist.

The launcher does not infer or approve readiness. CI verifies that the displayed governed readiness matches the Core registry.

## Draft isolation

Registered drafts are opened through isolated Git worktrees under:

```text
C:\PINO\.local\workspaces\
```

This allows multiple review drafts to coexist without forcing the Founder to switch the primary repository checkout.

Existing clean worktrees may be fast-forwarded to their registered remote branch. Dirty worktrees are preserved and not auto-updated. When a companion branch is already checked out in an existing worktree (for example canonical Core `main`), the launcher reuses that working copy rather than creating a duplicate branch checkout.

## Process ownership

The launcher writes PID/log state beneath `.local`. `PINO Stop.bat` stops only process trees previously started by this launcher. It does not kill unrelated Node processes.

## Production boundary

PINO Local does not merge, approve, or deploy.

Canonical promotion is:

```text
Founder intent
→ PROPOSED spec + feature registry
→ F1–F7 review
→ local prototype when useful
→ Founder review
→ APPROVED spec
→ technical readiness
→ READY_FOR_CODEX handoff
→ implementation
→ local integrated verification
→ independent spec/code/test audit
→ staging where needed
→ PROD READY
→ explicit production deployment
→ production verification
```
