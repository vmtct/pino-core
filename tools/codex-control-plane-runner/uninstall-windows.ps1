param(
  [switch]$RemoveState
)

$ErrorActionPreference = "Stop"

$StateDir = Join-Path $env:LOCALAPPDATA "PINO\codex-control-plane-runner"
$PidPath = Join-Path $StateDir "runner.pid"
$StartupDir = [Environment]::GetFolderPath("Startup")
$StartupCmd = Join-Path $StartupDir "PINO-Codex-Control-Plane-Runner.cmd"

if (Test-Path $PidPath) {
  $runnerPid = (Get-Content $PidPath -ErrorAction SilentlyContinue | Select-Object -First 1)
  if ($runnerPid -match '^\d+$') {
    Stop-Process -Id ([int]$runnerPid) -Force -ErrorAction SilentlyContinue
  }
}

Remove-Item $StartupCmd -Force -ErrorAction SilentlyContinue

if ($RemoveState) {
  Remove-Item $StateDir -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host "PINO Codex Control Plane Runner uninstalled."
if (-not $RemoveState) {
  Write-Host "State/logs preserved at: $StateDir"
}
