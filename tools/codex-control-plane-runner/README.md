# PINO Codex Control Plane Runner

A small local wake-up daemon for the durable GitHub control plane used by PINO production workflows.

It solves one narrow problem: a GitHub issue can persist Governor/Founder decisions, but a stopped Codex process does not wake itself when a new comment arrives. The runner polls the control issue and starts a non-interactive Codex turn when a new explicitly actionable Governor comment appears.

## Architecture

```text
Founder in ChatGPT
    ↓ decision
ChatGPT Governor
    ↓ GitHub comment
vmtct/pino-core#53
    ↓ poll every ~20s
PINO Codex Control Plane Runner
    ↓ codex exec
Codex Executor
    ↓ status / decision / terminal comments
vmtct/pino-core#53
```

The runner is **not** a decision maker. It never converts a status comment into approval and never expands a mutation budget. The GitHub issue protocol remains authoritative.

## Current control plane

- Repository: `vmtct/pino-core`
- Issue: `#53`
- Historical interactive Codex session: `01a02e4e-24d3-72b3-b849-699ab6a19cf9`

The recommended daemon mode is `fresh`: each wake starts a fresh non-interactive Codex turn, which reads the entire control issue before acting. This avoids thread-lock conflicts with an interactive Codex TUI. The issue is intentionally the durable memory.

`resume` mode is available if a specific Codex session must be preserved, but only use it when that session is not simultaneously open in another Codex process.

## What wakes Codex

The runner reacts only to the newest unhandled issue comment matching one of these protocol markers:

```text
STATE: DECISION_RESPONSE
```

```text
STATE: EXECUTOR_WAKE
```

or a Governor checkpoint ending in `AUTHORIZED`, for example:

```text
CHECKPOINT: GOVERNOR_NEXT_SAFE_ACTION_AUTHORIZED
```

Ordinary `STATUS`, `WAITING_FOR_DECISION`, `TERMINAL`, discussion, and unrelated comments do not wake Codex.

## Safety properties

- GitHub comment content is not executed as shell input.
- The runner passes a fixed wake prompt to Codex through stdin.
- Codex must read the issue and reconcile current state before any authorized mutation.
- The runner does not store or print secrets, PINs, cookies, tokens, auth headers, or PII.
- Full Codex stdout/stderr is intentionally not persisted by the runner.
- If Codex exits non-zero, the runner retries with bounded exponential backoff rather than replaying production commands itself.
- After repeated wake failures, the runner posts a `RUNNER_ALERT` to the control issue.
- Only one local runner instance may hold the lock at a time.

The runner inherits the machine's Codex authentication and permission policy. It does **not** silently enable `--dangerously-bypass-approvals-and-sandbox` or another unrestricted mode. If unattended execution needs a different Codex approval/sandbox policy, configure that deliberately on the machine after review; do not put credentials or secret values in this repository.

## Requirements

On the executor machine:

- Windows
- Node.js 22+
- Git
- GitHub CLI (`gh`) authenticated for `vmtct/pino-core`
- Codex CLI authenticated
- a local `pino-core` checkout containing this tool

Check manually if needed:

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

The installer:

1. validates Node/Git/GitHub CLI/Codex;
2. writes non-secret config to `%LOCALAPPDATA%\PINO\codex-control-plane-runner\config.json`;
3. creates a current-user Startup entry;
4. starts the hidden runner immediately.

Default execution mode is `fresh`.

To use the historical session instead:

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

These files contain operational metadata only and must not be used to store production credentials.

## Config

Example generated config:

```json
{
  "repo": "vmtct/pino-core",
  "issue": 53,
  "pollMs": 20000,
  "repoRoot": "C:\\PINO\\pino-core",
  "execMode": "fresh",
  "sessionId": "01a02e4e-24d3-72b3-b849-699ab6a19cf9",
  "codexGlobalArgs": [],
  "codexExecArgs": [],
  "maxRetryMs": 900000,
  "alertAfterFailures": 3
}
```

`codexGlobalArgs` and `codexExecArgs` exist so an explicitly reviewed local Codex policy can be supplied without editing the runner. They are not populated by default.

## Uninstall

Preserve state/logs:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\codex-control-plane-runner\uninstall-windows.ps1
```

Remove runtime state too:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\codex-control-plane-runner\uninstall-windows.ps1 -RemoveState
```

## Recovery behavior

If the runner or Codex process dies, the supervisor restarts it after 10 seconds. If the whole machine restarts, the current-user Startup entry starts it after login.

The runner records the latest successfully handled actionable comment ID. On restart it looks only for a newer actionable Governor comment, so a completed production decision is not blindly replayed.

When multiple actionable comments arrive while the runner is offline, it selects the newest one and instructs Codex to read the full issue before acting. This deliberately favors canonical current state over replaying stale intermediate commands.

## Governor workflow

Once installed, the expected Founder experience is:

```text
ChatGPT: "Codex needs decision A/B/C"
Founder: "duyệt A"
ChatGPT posts DECISION_RESPONSE to #53
runner wakes Codex automatically
Codex executes within the approved budget
Codex posts next STATUS / WAITING_FOR_DECISION / TERMINAL
```

The Founder no longer needs to watch the Codex screen or copy/paste prompts between ChatGPT and Codex.
