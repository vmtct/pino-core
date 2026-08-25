param(
  [ValidateSet("fresh", "resume")]
  [string]$ExecMode = "fresh",
  [string]$SessionId = "01a02e4e-24d3-72b3-b849-699ab6a19cf9",
  [int]$PollMs = 20000,
  [int]$InboxIssue = 59
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$StateDir = Join-Path $env:LOCALAPPDATA "PINO\codex-control-plane-runner"
$ConfigPath = Join-Path $StateDir "config.json"
$StartupDir = [Environment]::GetFolderPath("Startup")
$StartupCmd = Join-Path $StartupDir "PINO-Codex-Control-Plane-Runner.cmd"
$RunScript = Join-Path $PSScriptRoot "run-windows.ps1"

foreach ($command in @("node", "gh", "git", "codex")) {
  if (-not (Get-Command $command -ErrorAction SilentlyContinue)) {
    throw "Required command not found in PATH: $command"
  }
}

& gh auth status *> $null
if ($LASTEXITCODE -ne 0) {
  throw "GitHub CLI is not authenticated. Run gh auth login first."
}

& codex --version *> $null
if ($LASTEXITCODE -ne 0) {
  throw "Codex CLI is not available/authenticated."
}

if ($InboxIssue -le 0) {
  throw "InboxIssue must be a positive issue number."
}

New-Item -ItemType Directory -Force -Path $StateDir | Out-Null

$config = [ordered]@{
  repo = "vmtct/pino-core"
  issue = $InboxIssue
  pollMs = $PollMs
  ackWaitMs = 45000
  repoRoot = $RepoRoot
  execMode = $ExecMode
  sessionId = $SessionId
  codexGlobalArgs = @()
  codexExecArgs = @()
  maxRetryMs = 900000
  alertAfterFailures = 3
}
$configJson = $config | ConvertTo-Json -Depth 4
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($ConfigPath, $configJson + [Environment]::NewLine, $utf8NoBom)

$escapedRunScript = $RunScript.Replace('"', '""')
$startupBody = @"
@echo off
start "" /min powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "$escapedRunScript"
"@
Set-Content -Encoding ASCII -Path $StartupCmd -Value $startupBody

$existingPidPath = Join-Path $StateDir "runner.pid"
if (Test-Path $existingPidPath) {
  $existingPid = (Get-Content $existingPidPath -ErrorAction SilentlyContinue | Select-Object -First 1)
  if ($existingPid -match '^\d+$') {
    $proc = Get-Process -Id ([int]$existingPid) -ErrorAction SilentlyContinue
    if ($proc) {
      Write-Host "Runner already active as PID $existingPid. Config and startup entry updated."
      Write-Host "Executor inbox: vmtct/pino-core#$InboxIssue"
      exit 0
    }
  }
}

Start-Process powershell.exe -WindowStyle Hidden -ArgumentList @(
  "-NoProfile",
  "-ExecutionPolicy", "Bypass",
  "-File", ('"' + $RunScript + '"')
)

Start-Sleep -Seconds 2
$pidPath = Join-Path $StateDir "runner.pid"
if (-not (Test-Path $pidPath)) {
  throw "Runner did not create its PID file. Check $StateDir\runner.log"
}

$runnerPid = (Get-Content $pidPath | Select-Object -First 1)
Write-Host "PINO Codex Control Plane Runner installed and started."
Write-Host "Mode: $ExecMode"
Write-Host "Executor inbox: vmtct/pino-core#$InboxIssue"
Write-Host "PID: $runnerPid"
Write-Host "Config: $ConfigPath"
Write-Host "Log: $(Join-Path $StateDir 'runner.log')"
Write-Host "Startup entry: $StartupCmd"
