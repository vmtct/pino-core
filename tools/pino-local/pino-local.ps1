param(
  [ValidateSet('menu','status','stop','start-web','start-team','start-core','draft-founder-docs','draft-workforce','draft-access','draft-piner','draft-pinoria','full')]
  [string]$Action = 'menu',
  [string]$Root = 'C:\PINO'
)

$ErrorActionPreference = 'Stop'
$configPath = Join-Path $PSScriptRoot 'pino-local.config.json'
if (!(Test-Path $configPath)) { throw "Missing config: $configPath" }
$config = Get-Content $configPath -Raw | ConvertFrom-Json
$stateDir = Join-Path $Root '.local\state'
$logDir = Join-Path $Root '.local\logs'
$workspaceDir = Join-Path $Root '.local\workspaces'
New-Item -ItemType Directory -Force -Path $stateDir,$logDir,$workspaceDir | Out-Null

function Repo-Path([string]$Name) {
  $repo = $config.repos.$Name
  if (!$repo) { return $null }
  return Join-Path $Root $repo.target
}

function Git-Info([string]$Path) {
  if (!(Test-Path $Path)) { return @{exists=$false} }
  try {
    $inside = (& git -C $Path rev-parse --is-inside-work-tree 2>$null).Trim()
    if ($inside -ne 'true') { return @{exists=$true; git=$false} }
    $branch = (& git -C $Path branch --show-current 2>$null).Trim()
    $dirtyLines = @(& git -C $Path status --porcelain 2>$null)
    $origin = (& git -C $Path remote get-url origin 2>$null).Trim()
    return @{exists=$true;git=$true;branch=$branch;dirty=($dirtyLines.Count -gt 0);origin=$origin}
  } catch {
    return @{exists=$true;git=$false}
  }
}

function Port-InUse([int]$Port) {
  return [bool](Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
}

function Ensure-Dependencies([string]$Path) {
  if (Test-Path (Join-Path $Path 'node_modules')) { return }
  Write-Host "Installing dependencies once for this local workspace..." -ForegroundColor Yellow
  if (Test-Path (Join-Path $Path 'package-lock.json')) {
    & npm --prefix $Path ci
  } else {
    & npm --prefix $Path install
  }
  if ($LASTEXITCODE -ne 0) { throw "Dependency install failed for $Path" }
}

function Stop-Key([string]$Key) {
  $pidFile = Join-Path $stateDir "$Key.pid"
  if (!(Test-Path $pidFile)) { return }

  $pidValue = (Get-Content $pidFile -Raw).Trim()
  if ($pidValue -match '^\d+$') {
    $process = Get-Process -Id ([int]$pidValue) -ErrorAction SilentlyContinue
    if (!$process) {
      Write-Host "OK   $Key already stopped; cleaning stale PID $pidValue" -ForegroundColor DarkGray
    } else {
      $pidRecordedAt = (Get-Item $pidFile -Force).LastWriteTime
      $looksReused = $false
      try {
        $looksReused = ($process.StartTime -lt $pidRecordedAt.AddSeconds(-10))
      } catch {}

      if ($looksReused) {
        Write-Host "SKIP $Key PID $pidValue appears reused by another process; removing stale launcher state only." -ForegroundColor Yellow
      } else {
        try {
          & taskkill.exe /PID $pidValue /T /F 2>$null | Out-Null
          Write-Host "STOP $Key" -ForegroundColor DarkGray
        } catch {
          Write-Host "WARN $Key process could not be stopped cleanly; launcher state will still be cleaned." -ForegroundColor Yellow
        }
      }
    }
  } else {
    Write-Host "WARN $Key has an invalid PID record; cleaning launcher state." -ForegroundColor Yellow
  }

  Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
}

function Stop-All {
  Get-ChildItem $stateDir -Filter '*.pid' -ErrorAction SilentlyContinue | ForEach-Object {
    $key = $_.BaseName
    Stop-Key $key
  }
  Write-Host "Stopped PINO Local processes started by this launcher." -ForegroundColor Green
}

function Wait-ForPort([int]$Port,$Process,[int]$TimeoutSeconds = 30) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if (Port-InUse $Port) { return $true }
    try {
      if ($Process.HasExited) { return $false }
    } catch {}
    Start-Sleep -Seconds 1
  }
  return (Port-InUse $Port)
}

function Show-LogTail([string]$Log,[int]$Lines = 12) {
  if (!(Test-Path $Log)) { return }
  Write-Host ""
  Write-Host "Last log lines:" -ForegroundColor DarkGray
  Get-Content $Log -Tail $Lines -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "  $_" -ForegroundColor DarkGray }
}

function Start-NodeApp([string]$Key,[string]$Path,[int]$Port,[string]$Command,[string]$Url,$Environment = $null) {
  if (!(Test-Path $Path)) { throw "Local app not found: $Path" }
  $git = Git-Info $Path
  if (!$git.git) { throw "Not a Git working copy: $Path" }

  Write-Host ""
  Write-Host "$Key" -ForegroundColor Cyan
  Write-Host "Path:   $Path"
  Write-Host "Branch: $($git.branch)"
  if ($git.dirty) {
    Write-Host "State:  LOCAL CHANGES PRESENT (preserved; launcher will not stash/reset)" -ForegroundColor Yellow
  } else {
    Write-Host "State:  clean" -ForegroundColor Green
  }

  if (Port-InUse $Port) {
    Write-Host "Port $Port is already in use. Opening the requested URL without changing processes." -ForegroundColor Yellow
    if ($Url) { Start-Process $Url }
    return
  }

  Ensure-Dependencies $Path
  $log = Join-Path $logDir "$Key.log"
  $runner = Join-Path $stateDir "$Key-run.cmd"
  $runnerLines = @(
    '@echo off',
    "cd /d `"$Path`""
  )
  if ($Environment) {
    foreach ($entry in $Environment.GetEnumerator()) {
      $runnerLines += "set `"$($entry.Key)=$($entry.Value)`""
    }
  }
  $runnerLines += "$Command >> `"$log`" 2>&1"
  $runnerLines | Set-Content $runner -Encoding ASCII

  $process = Start-Process -FilePath $runner -PassThru -WindowStyle Minimized
  Set-Content (Join-Path $stateDir "$Key.pid") $process.Id -Encoding ASCII

  Write-Host "Starting... waiting for port $Port (up to 30 seconds)" -ForegroundColor DarkGray
  if (Wait-ForPort $Port $process 30) {
    Write-Host "Running on port $Port" -ForegroundColor Green
    if ($Url) { Start-Process $Url }
  } else {
    if ($process.HasExited) {
      Write-Host "Startup failed: local process exited before port $Port became ready." -ForegroundColor Red
    } else {
      Write-Host "Startup timed out: port $Port did not become ready within 30 seconds." -ForegroundColor Yellow
    }
    Write-Host "Log: $log" -ForegroundColor Yellow
    Show-LogTail $log
  }
}

function Find-ExistingWorktree([string]$Repo,[string]$Branch) {
  $lines = @(& git -C $Repo worktree list --porcelain 2>$null)
  $currentPath = $null
  foreach ($line in $lines) {
    if ($line -like 'worktree *') { $currentPath = $line.Substring(9) }
    if ($line -eq "branch refs/heads/$Branch" -and $currentPath) { return $currentPath }
  }
  return $null
}

function Refresh-DraftWorkspace([string]$Repo,[string]$Path,[string]$Branch) {
  Write-Host "Refreshing draft branch: $Branch" -ForegroundColor DarkGray
  & git -C $Repo fetch origin $Branch | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "Cannot fetch origin/$Branch" }

  $git = Git-Info $Path
  if (!$git.git) { throw "Draft workspace is not a Git working copy: $Path" }
  if ($git.branch -ne $Branch) { throw "Draft workspace branch mismatch at $Path. Expected $Branch, found $($git.branch)." }

  if ($git.dirty) {
    Write-Host "Draft workspace has local changes; preserving them and skipping auto-update: $Path" -ForegroundColor Yellow
    return
  }

  & git -C $Path merge --ff-only "origin/$Branch" | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "Could not fast-forward $Branch in $Path" }
}

function Ensure-DraftWorkspace($Draft) {
  $repo = Repo-Path $Draft.repo
  if (!(Test-Path $repo)) { throw "Repository not installed: $($Draft.repo)" }

  $existing = Find-ExistingWorktree $repo $Draft.branch
  if ($existing) {
    Refresh-DraftWorkspace $repo $existing $Draft.branch
    return $existing
  }

  $target = Join-Path $workspaceDir "$($Draft.repo)-$($Draft.key)"
  if (Test-Path $target) {
    $git = Git-Info $target
    if (!$git.git) { throw "Workspace path already exists but is not a Git worktree: $target" }
    if ($git.branch -ne $Draft.branch) { throw "Workspace path already exists on branch $($git.branch), expected $($Draft.branch): $target" }
    Refresh-DraftWorkspace $repo $target $Draft.branch
    return $target
  }

  Write-Host "Preparing isolated local draft: $($Draft.label)" -ForegroundColor Cyan
  & git -C $repo fetch origin $Draft.branch | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "Cannot fetch origin/$($Draft.branch)" }

  & git -C $repo show-ref --verify --quiet "refs/heads/$($Draft.branch)"
  if ($LASTEXITCODE -eq 0) {
    & git -C $repo worktree add $target $Draft.branch | Out-Host
  } else {
    & git -C $repo worktree add -b $Draft.branch $target "origin/$($Draft.branch)" | Out-Host
  }
  if ($LASTEXITCODE -ne 0) { throw "Could not create worktree for $($Draft.branch)" }

  Refresh-DraftWorkspace $repo $target $Draft.branch
  return $target
}

function Ensure-DraftCompanions($Draft) {
  $environment = @{}
  if (!$Draft.companions) { return $environment }

  foreach ($companion in @($Draft.companions)) {
    $companionDraft = [pscustomobject]@{
      key = $Draft.key
      label = "$($Draft.label) companion"
      repo = $companion.repo
      branch = $companion.branch
    }
    $companionPath = Ensure-DraftWorkspace $companionDraft
    if ($companion.env) {
      $environment[$companion.env] = $companionPath
      Write-Host "$($companion.env): $companionPath" -ForegroundColor DarkGray
    }
  }
  return $environment
}

function Start-Draft([string]$Key) {
  $draft = $config.drafts | Where-Object { $_.key -eq $Key } | Select-Object -First 1
  if (!$draft) { throw "Unknown draft: $Key" }
  $path = Ensure-DraftWorkspace $draft
  $environment = Ensure-DraftCompanions $draft
  Write-Host "Mode:   $($draft.badge)" -ForegroundColor Magenta
  Start-NodeApp "draft-$Key" $path ([int]$draft.port) "npm run dev -- -p $($draft.port)" "http://localhost:$($draft.port)$($draft.route)" $environment
}

function Show-Status {
  Write-Host ""
  Write-Host "PINO LOCAL STATUS" -ForegroundColor Cyan
  Write-Host "Root: $Root" -ForegroundColor DarkGray
  Write-Host ""
  $rows = @(
    @{label='PINO Core';repo='pino-core';port=8787},
    @{label='PINO Web';repo='pino-web';port=3000},
    @{label='Team OS';repo='pino-team-os';port=3001}
  )
  foreach ($row in $rows) {
    $path = Repo-Path $row.repo
    $git = Git-Info $path
    if (!$git.exists) {
      Write-Host ("{0,-12} NOT INSTALLED" -f $row.label) -ForegroundColor Yellow
      continue
    }
    $state = if ($git.dirty) {'local changes'} else {'clean'}
    $running = if (Port-InUse $row.port) {"running :$($row.port)"} else {'stopped'}
    Write-Host ("{0,-12} {1,-34} {2,-14} {3}" -f $row.label,$git.branch,$state,$running)
  }
  Write-Host ""
  foreach ($app in $config.reservedApps) {
    Write-Host ("{0,-12} {1} (reserved port {2})" -f $app.name,$app.status,$app.port) -ForegroundColor DarkGray
  }
  Write-Host ""
  Write-Host "Drafts available:" -ForegroundColor DarkGray
  foreach ($draft in $config.drafts) {
    Write-Host "- $($draft.label): $($draft.badge)"
  }
}

function Show-Menu {
  while ($true) {
    Clear-Host
    Write-Host "====================================" -ForegroundColor DarkGray
    Write-Host "             PINO LOCAL             " -ForegroundColor Cyan
    Write-Host "====================================" -ForegroundColor DarkGray
    Write-Host ""
    Write-Host "APPLICATIONS"
    Write-Host " 1  PINO Web        current local state   :3000"
    Write-Host " 2  Team OS         current local state   :3001"
    Write-Host " 3  PINO Core       local platform        :8787"
    Write-Host ""
    Write-Host "FOUNDER REVIEW"
    Write-Host " 4  Founder Docs    LOCAL PREVIEW"
    Write-Host " 5  Workforce       PROTOTYPE / MOCK DATA"
    Write-Host " 6  Access Control  PROTOTYPE / MOCK DATA"
    Write-Host " 7  Piner Space     PROTOTYPE / MOCK DATA  :3002"
    Write-Host " 8  Pinoria         LOCAL PREVIEW / MOCK DATA :3001"
    Write-Host ""
    Write-Host "RESERVED"
    Write-Host "    Piner app :3002 | Afterwork :3003 | Pinoria app :3004"
    Write-Host ""
    Write-Host "SYSTEM"
    Write-Host " 9  Full current stack"
    Write-Host "10  Status"
    Write-Host "11  Stop PINO Local"
    Write-Host " 0  Exit"
    Write-Host ""
    $choice = Read-Host 'Choose'
    switch ($choice) {
      '1' { Start-NodeApp 'web' (Repo-Path 'pino-web') 3000 'npm run dev -- -p 3000' 'http://localhost:3000'; Read-Host 'Press Enter' }
      '2' { Start-NodeApp 'team-os' (Repo-Path 'pino-team-os') 3001 'npm run dev -- -p 3001' 'http://localhost:3001'; Read-Host 'Press Enter' }
      '3' { Start-NodeApp 'core' (Repo-Path 'pino-core') 8787 'npm run dev -- --port 8787' 'http://localhost:8787'; Read-Host 'Press Enter' }
      '4' { Start-Draft 'founder-docs'; Read-Host 'Press Enter' }
      '5' { Start-Draft 'workforce'; Read-Host 'Press Enter' }
      '6' { Start-Draft 'access-control'; Read-Host 'Press Enter' }
      '7' { Start-Draft 'piner-member-space'; Read-Host 'Press Enter' }
      '8' { Start-Draft 'pinoria-prototype'; Read-Host 'Press Enter' }
      '9' {
        Start-NodeApp 'core' (Repo-Path 'pino-core') 8787 'npm run dev -- --port 8787' 'http://localhost:8787'
        Start-NodeApp 'web' (Repo-Path 'pino-web') 3000 'npm run dev -- -p 3000' 'http://localhost:3000'
        Start-NodeApp 'team-os' (Repo-Path 'pino-team-os') 3001 'npm run dev -- -p 3001' 'http://localhost:3001'
        Read-Host 'Press Enter'
      }
      '10' { Show-Status; Read-Host 'Press Enter' }
      '11' { Stop-All; Read-Host 'Press Enter' }
      '0' { return }
    }
  }
}

switch ($Action) {
  'menu' { Show-Menu }
  'status' { Show-Status }
  'stop' { Stop-All }
  'start-web' { Start-NodeApp 'web' (Repo-Path 'pino-web') 3000 'npm run dev -- -p 3000' 'http://localhost:3000' }
  'start-team' { Start-NodeApp 'team-os' (Repo-Path 'pino-team-os') 3001 'npm run dev -- -p 3001' 'http://localhost:3001' }
  'start-core' { Start-NodeApp 'core' (Repo-Path 'pino-core') 8787 'npm run dev -- --port 8787' 'http://localhost:8787' }
  'draft-founder-docs' { Start-Draft 'founder-docs' }
  'draft-workforce' { Start-Draft 'workforce' }
  'draft-access' { Start-Draft 'access-control' }
  'draft-piner' { Start-Draft 'piner-member-space' }
  'draft-pinoria' { Start-Draft 'pinoria-prototype' }
  'full' {
    Start-NodeApp 'core' (Repo-Path 'pino-core') 8787 'npm run dev -- --port 8787' 'http://localhost:8787'
    Start-NodeApp 'web' (Repo-Path 'pino-web') 3000 'npm run dev -- -p 3000' 'http://localhost:3000'
    Start-NodeApp 'team-os' (Repo-Path 'pino-team-os') 3001 'npm run dev -- -p 3001' 'http://localhost:3001'
  }
}
