# PINO Codex Control Plane Runner

A small local daemon that turns GitHub into a durable transport layer between ChatGPT Governor and Codex Executor.

The runner is intentionally generic at the task level: one fixed **Executor Inbox** wakes Codex, while every product or engineering task gets its own GitHub **work-item issue**.

## Architecture

```text
Founder
  ↓ request / decision
ChatGPT Governor
  ↓ writes task context / decision
work-item issue (#N)
  ↓ posts EXECUTOR_DISPATCH
Executor Inbox (#59)
  ↓ poll ~20s
PINO Codex Control Plane Runner
  ↓ codex exec
Codex Executor
  ↓ STATUS / WAITING_FOR_DECISION / TERMINAL
work-item issue (#N)
  ↓
ChatGPT Governor
```

The Founder no longer needs to copy/paste prompts or reports between ChatGPT and Codex.

## Fixed inbox vs work items

### Executor Inbox

Current inbox:

- Repository: `vmtct/pino-core`
- Issue: `#59` — **PINO Codex Executor Inbox**

The inbox is transport only. It should not become a giant project log.

### Work-item issues

Each product feature, refactor, rollout, or engineering task gets its own issue. That issue is the durable source of truth for:

- scope and acceptance criteria;
- architecture/product decisions;
- current status;
- PRs/commits/tests;
- `WAITING_FOR_DECISION` requests;
- terminal outcome.

Production-sensitive work may keep stricter mutation-budget and rollback protocols on its work-item issue. The generic inbox does not weaken them.

## Dispatch protocol

The runner wakes only for inbox comments shaped like:

```text
STATE: EXECUTOR_DISPATCH
WORK_ITEM: vmtct/pino-core#123
DISPATCH_KIND: START

SCOPE:
- Implement the bounded feature described in work item #123.
```

`WORK_ITEM: #123` is also accepted as shorthand for the configured repository.

`DISPATCH_KIND` may be:

- `START`
- `CONTINUE`
- `DECISION`

The runner rejects cross-repository work items for now because the installed runner owns one reviewed local checkout. A future multi-workspace version can add an explicit repo→local-path allowlist instead of trusting issue text for filesystem paths.

## Durable acknowledgement

A Codex process exit code of `0` is **not** success by itself.

Before exiting, Codex must post exactly one durable response to the target work-item issue using one of:

```text
STATE: STATUS
```

```text
STATE: WAITING_FOR_DECISION
```

```text
STATE: TERMINAL
```

and it must include:

```text
RUNNER_ACTION_ID: <executor-inbox-comment-id>
```

The runner verifies that work-item response before marking the dispatch handled. It then posts a compact `STATE: EXECUTOR_ACK` back to the inbox for transport observability.

If no durable work-item response appears, the runner retries with bounded backoff. Retry prompts explicitly forbid blindly replaying uncertain production mutations merely to obtain an acknowledgement.

## Safety properties

- GitHub comment content is never executed as shell input.
- Only `STATE: EXECUTOR_DISPATCH` wakes the generic runner.
- The runner validates the work-item reference before starting Codex.
- The runner does not grant product, security, destructive-data, or production approval.
- Codex must read the entire target work-item issue before acting.
- Missing acknowledgement is failure, not success.
- Full Codex stdout/stderr is not persisted by the runner.
- Secrets, PINs, tokens, cookies, auth headers, and PII must never be written to control-plane issues or runner config.
- Only one local runner instance may hold the lock at a time.

The runner inherits the machine's existing Codex authentication and sandbox/approval policy. It does not silently enable unrestricted execution flags.

## Requirements

On the executor machine:

- Windows
- Node.js 22+
- Git
- GitHub CLI (`gh`) authenticated for `vmtct/pino-core`
- Codex CLI authenticated
- local `pino-core` checkout containing this tool

Manual checks if needed:

```powershell
node --version
git --version
gh auth status
codex --version
```

## Install on Windows

From the local `pino-core` checkout:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\codex-control-plane-runner\install-windows.ps1
```

The installer defaults to Executor Inbox `#59` and `fresh` Codex execution mode.

To choose another reviewed inbox issue explicitly:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\codex-control-plane-runner\install-windows.ps1 -InboxIssue 59
```

To resume a specific Codex session instead of fresh turns:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\codex-control-plane-runner\install-windows.ps1 -ExecMode resume -SessionId 01a02e4e-24d3-72b3-b849-699ab6a19cf9
```

Do not keep the same interactive session open while using `resume` mode.

## Local files

Runtime state lives outside Git:

```text
%LOCALAPPDATA%\PINO\codex-control-plane-runner\
  config.json
  state.json
  runner.pid
  runner.lock
  runner.log
  supervisor.log
```

Example config:

```json
{
  "repo": "vmtct/pino-core",
  "issue": 59,
  "pollMs": 20000,
  "ackWaitMs": 45000,
  "repoRoot": "C:\\PINO\\repos\\pino-core",
  "execMode": "fresh",
  "sessionId": "01a02e4e-24d3-72b3-b849-699ab6a19cf9",
  "codexGlobalArgs": [],
  "codexExecArgs": [],
  "maxRetryMs": 900000,
  "alertAfterFailures": 3
}
```

`issue` is the Executor Inbox issue number, retained as the config key for backwards compatibility with the first runner version.

## Normal product workflow

A typical feature should now look like:

```text
Founder: "Triển feature X"
ChatGPT Governor:
  - creates/updates work-item issue #123
  - posts EXECUTOR_DISPATCH to inbox #59
Runner:
  - wakes Codex
Codex:
  - reads #123
  - implements/tests/opens PR
  - posts STATUS or WAITING_FOR_DECISION to #123
Founder:
  - only answers genuine decisions
```

When the Founder answers a decision, ChatGPT records it on the work item and posts a new `DISPATCH_KIND: DECISION` inbox comment. No prompt/report copy-paste is required.

## Recovery behavior

If the runner or Codex process dies, the Windows supervisor restarts the runner after 10 seconds. If the machine restarts, the current-user Startup entry starts it after login.

The runner stores the latest successfully handled inbox comment ID. On restart it only considers newer dispatches.

When multiple dispatches arrive while offline, the runner selects the newest one and Codex is instructed to read the full target work item before acting. This favors current canonical state over stale intermediate replay.

## Uninstall

Preserve state/logs:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\codex-control-plane-runner\uninstall-windows.ps1
```

Remove runtime state too:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\codex-control-plane-runner\uninstall-windows.ps1 -RemoveState
```
