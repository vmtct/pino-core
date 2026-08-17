# PINO Local Platform v1

This folder provides founder-friendly local development tooling for PINO.

## Product mental model

The launcher hides Git branch/worktree mechanics. Founder-facing states are:

- `LOCAL PREVIEW` — local review surface, not production.
- `PROTOTYPE / MOCK DATA` — interaction prototype with no canonical backend writes.
- `LOCAL INTEGRATED` — future state where an application is connected to local Core/D1.
- `STAGING` — production-like non-production environment.
- `LIVE` — production.

A Git branch is only a code draft. It is not an environment.

## Platform layout

The installer creates one stable repository shell regardless of whether a repository is a platform or an application:

```text
C:\PINO\
├── repos\
│   ├── pino-core\
│   ├── pino-web\
│   └── pino-team-os\
├── tools\
│   ├── PINO Local.bat
│   ├── PINO Status.bat
│   └── PINO Stop.bat
└── .local\
    ├── logs\
    ├── state\
    └── workspaces\
```

The filesystem layout intentionally does not encode product architecture. `pino-core` remains the canonical platform/domain layer; `pino-web` and `pino-team-os` remain application surfaces. Architecture belongs in Core docs and working contracts, while `C:\PINO\repos` stays simple for humans and tools.

The installer uses Windows directory junctions. Existing repositories are **not moved or deleted**. Their Git history, current branch, local changes, `node_modules`, remotes, and `.env.local` files remain in the original physical folders.

If an older PINO Local installation contains installer-created aliases at `C:\PINO\apps\...` or `C:\PINO\platform\...`, reinstalling safely creates the new `repos` aliases first, then removes only matching legacy junctions. A real directory or unexpected junction is preserved and reported instead of being deleted.

Future applications are reserved but are not fake-created as repositories:

- Piner — learner application, future canonical shell `C:\PINO\repos\piner`, port `3002`.
- Afterwork — adult creative wellbeing application, future canonical shell `C:\PINO\repos\afterwork`, port `3003`.
- Pinoria — PINO world/IP application, future canonical shell `C:\PINO\repos\pinoria`, port `3004`.

## Current ports

- `8787` — pino-core
- `3000` — pino-web
- `3001` — pino-team-os
- `3002` — Piner, reserved
- `3003` — Afterwork, reserved
- `3004` — Pinoria, reserved

## Install or migrate an existing v1 shell

Checkout/update the tooling branch in `pino-core`, then run:

```text
tools\pino-local\Install PINO Local.bat
```

The installer is intended to be idempotent. Running it again refreshes the launcher/config and verifies the canonical `C:\PINO\repos\...` junctions without moving repository contents.

The installer auto-detects the existing canonical/legacy aliases and common repository locations under the Windows Documents folder. If it cannot find a repo, it asks for the folder. It never resets, stashes, merges, moves repository contents, deletes real repository directories, or deploys code.

After installation use:

```text
C:\PINO\tools\PINO Local.bat
```

## Draft isolation

Founder review drafts are registered independently. When a draft branch is not already checked out, the launcher creates a Git worktree under:

```text
C:\PINO\.local\workspaces\
```

This allows draft code to coexist without forcing the user to switch the main working folder between branches.

The launcher never automatically resets or stashes local changes. Existing draft worktrees are reused.

## Process ownership

The launcher writes PID and log state beneath `.local`. `PINO Stop.bat` stops only processes previously started by this launcher using their process tree. It does not kill every Node process on the machine.

## Production boundary

This tooling does not deploy or merge. Promotion remains:

```text
Founder intent
→ PROPOSED spec
→ local prototype
→ APPROVED spec
→ implementation
→ local integrated verification
→ independent review
→ staging where needed
→ production
```
