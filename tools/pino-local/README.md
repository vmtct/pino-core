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

Feature governance is separate and comes from `pino-core/docs/features/feature-registry.json`.

## Platform layout

Current stable facade:

```text
C:\PINO\
├── repos\
│   ├── pino-core\
│   ├── pino-web\
│   ├── pino-team-os\
│   ├── toppi\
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
- `3007` — TOPPI Web

TOPPI local preview runs the Worker locally while its R2 binding remains remote. This preserves the production-style `/visuals/*` route without relying on legacy `wrangler dev --remote`.

## Governed drafts

`pino-local.config.json` may associate a draft with a canonical `featureId`.

Founder Docs is a tooling/documentation review surface and therefore explicitly governance-exempt. TOS Adaptive Workspace is governance-exempt as the Founder-approved app-local presentation-shell prototype. Piner Member Space is a legacy prototype explicitly marked governance-unregistered and must receive a Core feature spec/registry entry before canonical implementation authority can exist.

## Draft isolation

Registered drafts are opened through isolated Git worktrees under:

```text
C:\PINO\.local\workspaces\
```

This allows multiple review drafts to coexist without forcing the Founder to switch the primary repository checkout.

Existing clean worktrees may be fast-forwarded to their registered remote branch. Dirty worktrees are preserved and not auto-updated. When a companion branch is already checked out in an existing worktree, the launcher reuses that working copy rather than creating a duplicate branch checkout.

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
→ READY_FOR_IMPLEMENTATION handoff
→ implementation
→ local integrated verification
→ independent spec/code/test audit
→ staging where needed
→ PROD READY
→ explicit production deployment
→ production verification
```