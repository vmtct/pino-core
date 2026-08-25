$ErrorActionPreference = "Continue"

$Runner = Join-Path $PSScriptRoot "runner.mjs"
$StateDir = Join-Path $env:LOCALAPPDATA "PINO\codex-control-plane-runner"
$SupervisorLog = Join-Path $StateDir "supervisor.log"

New-Item -ItemType Directory -Force -Path $StateDir | Out-Null

while ($true) {
  $started = Get-Date
  try {
    & node $Runner
    $exitCode = $LASTEXITCODE
  }
  catch {
    $exitCode = 1
  }

  $duration = [int]((Get-Date) - $started).TotalSeconds
  $line = "$(Get-Date -Format o) runner exited code=$exitCode durationSeconds=$duration"
  Add-Content -Encoding UTF8 -Path $SupervisorLog -Value $line

  Start-Sleep -Seconds 10
}
