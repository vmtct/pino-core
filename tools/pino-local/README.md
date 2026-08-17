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

The installer creates a stable facade:

```text
C:\PINO\
├── apps\
│   ├── pino-web\
│   └── pino-team-os\
├── platform\
│   └── pino-core\
├── tools\
│   ├── PINO Local.bat
│   ├── PINO Status.bat
│   └── PINO Stop.bat
└── .local\
    ├── logs\
    ├── state\
    └── workspaces\
```

The initial installer uses Windows directory junctions. Existing repositories are **not moved or deleted**. Their Git history, current branch, local changes, and `.env.local` files remain in the original folders.

Future applications are reserved but are not fake-created as repositories:

- Piner — learner application, port `3002`.
- Afterwork — adult creative wellbeing application, port `3003`.
- Pinoria — PINO world/IP application, port `3004`.

## Current ports

- `8787` — pino-core
- `3000` — pino-web
- `3001` — pino-team-os
- `3002` — Piner, reserved
- `3003` — Afterwork, reserved
- `3004` — Pinoria, reserved

## Install

Checkout this branch in `pino-core`, then double-click:

```text
tools\pino-local\Install PINO Local.bat
```

The installer auto-detects the common current repository locations under the Windows Documents folder. If it cannot find a repo, it asks for the folder. It never resets, stashes, merges, deletes, or deploys code.

After installation use:

```text
C:\PINO\tools\PINO Local.bat
```

## Draft isolation

Founder Docs, Workforce, Policy Center, and Piner Member Space are registered as separate local drafts. When a draft branch is not already checked out, the launcher creates a Git worktree under:

```text
C:\PINO\.local\workspaces\
```

Policy Center opens the TOS mock prototype branch `feat/policy-center-prototype-v1` at `/founder/policies` and is labeled `PROTOTYPE / MOCK DATA`. It does not imply a Core policy runtime, D1 writes, or production behavior.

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
