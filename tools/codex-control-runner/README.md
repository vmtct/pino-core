# PINO Codex Control Runner

Small local daemon that turns GitHub issue `vmtct/pino-core#53` into a wake-up channel for the existing Codex session.

## Why this exists

The GitHub control-plane issue is durable, but a stopped/idle Codex session does not wake itself when a new issue comment appears. This runner polls the issue and resumes the existing Codex session when a Governor authorization comment appears.

The current session is:

`01a02e4e-24d3-72b3-b849-699ab6a19cf9`

Codex CLI supports non-interactive session resumption with `codex exec resume <SESSION_ID> <prompt>`.

## Wake events

The runner wakes Codex only for comments matching either:

- `STATE: DECISION_RESPONSE`
- `STATE: STATUS` plus a `CHECKPOINT: GOVERNOR_*` marker

It intentionally does not wake Codex for its own `STATUS`, `WAITING_FOR_DECISION`, or `TERMINAL` comments.

## Safety model

The runner does not decide scope. It only wakes the executor and instructs it to reread the issue before acting.

Authorization remains in the GitHub control-plane protocol:

- no matching `DECISION_RESPONSE` -> no decision-bound mutation;
- safe Governor checkpoints may authorize only explicitly stated read-only/reversible work;
- Codex must post a fresh `WAITING_FOR_DECISION` for any broader mutation boundary.

The runner itself does not contain Cloudflare credentials, Parent PIN values, secrets, or production tokens.

It reuses the machine's existing authenticated `gh` and `codex` CLI sessions.

## Requirements

On the machine that owns the Codex session:

- Node.js 22+
- GitHub CLI `gh`, already authenticated to `vmtct/pino-core`
- Codex CLI, already authenticated
- the local `pino-core` checkout containing this runner

Verify manually:

```powershell
gh auth status
codex --version
node --version
```

## Install on Windows

From an elevated or normal PowerShell session under the same Windows user that owns the Codex session:

```powershell
cd C:\PINO\pino-core
powershell -ExecutionPolicy Bypass -File .\tools\codex-control-runner\install-windows-task.ps1
```

The installer creates a Task Scheduler task named:

`PINO Codex Control Runner`

It starts at user logon and is also started immediately by the installer.

Default poll interval: 20 seconds.

## Runtime files

Local-only state and logs:

```text
C:\PINO\pino-core\.local\codex-control-runner\state.json
C:\PINO\pino-core\.local\codex-control-runner\runner.log
```

These files should remain uncommitted.

## Current pending wake

On a fresh install the state starts at comment ID `0`, so the runner selects the latest matching Governor wake comment. This lets it immediately pick up the current `GOVERNOR_NEXT_SAFE_ACTION_AUTHORIZED` checkpoint from issue #53 without a new manual Codex prompt.

After Codex exits successfully, that comment ID is persisted as handled.

If Codex exits with an error, the runner does not advance the handled comment and retries with bounded exponential backoff up to five minutes.

## Manual run

For troubleshooting:

```powershell
cd C:\PINO\pino-core
node .\tools\codex-control-runner\runner.mjs
```

Stop with Ctrl+C.

## Uninstall

```powershell
Stop-ScheduledTask -TaskName "PINO Codex Control Runner" -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName "PINO Codex Control Runner" -Confirm:$false
```

This removes only the Windows task. Local state/log files are left for audit and can be removed manually if desired.
