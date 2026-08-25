param(
  [string]$RepoPath = "C:\PINO\pino-core",
  [string]$TaskName = "PINO Codex Control Runner",
  [string]$SessionId = "01a02e4e-24d3-72b3-b849-699ab6a19cf9",
  [int]$PollSeconds = 20
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $RepoPath)) {
  throw "Repo path does not exist: $RepoPath"
}

$RunnerPath = Join-Path $RepoPath "tools\codex-control-runner\runner.mjs"
if (-not (Test-Path $RunnerPath)) {
  throw "Runner not found: $RunnerPath"
}

$Node = (Get-Command node -ErrorAction Stop).Source
$Gh = (Get-Command gh -ErrorAction Stop).Source
$Codex = (Get-Command codex -ErrorAction Stop).Source

& $Gh auth status | Out-Null
& $Codex --version | Out-Null

$TaskScriptDir = Join-Path $RepoPath ".local\codex-control-runner"
New-Item -ItemType Directory -Force -Path $TaskScriptDir | Out-Null
$LauncherPath = Join-Path $TaskScriptDir "launch-runner.ps1"

$launcher = @"
`$ErrorActionPreference = 'Stop'
`$env:PINO_CORE_REPO_PATH = '$RepoPath'
`$env:PINO_CODEX_SESSION_ID = '$SessionId'
`$env:PINO_CODEX_POLL_MS = '$($PollSeconds * 1000)'
`$env:GH_BIN = '$Gh'
`$env:CODEX_BIN = '$Codex'
Set-Location '$RepoPath'
& '$Node' '$RunnerPath'
"@

Set-Content -Path $LauncherPath -Value $launcher -Encoding UTF8

$Action = New-ScheduledTaskAction `
  -Execute "powershell.exe" `
  -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$LauncherPath`"" `
  -WorkingDirectory $RepoPath

$Trigger = New-ScheduledTaskTrigger -AtLogOn

$Settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -MultipleInstances IgnoreNew `
  -RestartCount 10 `
  -RestartInterval (New-TimeSpan -Minutes 1)

$Principal = New-ScheduledTaskPrincipal `
  -UserId $env:USERNAME `
  -LogonType Interactive `
  -RunLevel Limited

$Task = New-ScheduledTask `
  -Action $Action `
  -Trigger $Trigger `
  -Settings $Settings `
  -Principal $Principal

Register-ScheduledTask -TaskName $TaskName -InputObject $Task -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName

Write-Host "Installed and started: $TaskName"
Write-Host "Runner: $RunnerPath"
Write-Host "State:  $RepoPath\.local\codex-control-runner\state.json"
Write-Host "Log:    $RepoPath\.local\codex-control-runner\runner.log"
