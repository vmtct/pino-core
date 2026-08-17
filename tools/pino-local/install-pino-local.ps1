param(
  [string]$Root = 'C:\PINO'
)

$ErrorActionPreference = 'Stop'
$sourceDir = $PSScriptRoot
$configPath = Join-Path $sourceDir 'pino-local.config.json'
if (!(Test-Path $configPath)) { throw "Missing config: $configPath" }
$config = Get-Content $configPath -Raw | ConvertFrom-Json

function Expand-TokenPath([string]$Path) {
  return $Path.Replace('${USERPROFILE}', $env:USERPROFILE)
}

function Assert-GitRepo([string]$Path) {
  if (!(Test-Path $Path)) { return $false }
  $gitMarker = Join-Path $Path '.git'
  return (Test-Path $gitMarker)
}

function Resolve-PhysicalPath([string]$Path) {
  if (!(Test-Path $Path)) { return $null }
  $item = Get-Item $Path -Force
  if ($item.LinkType -eq 'Junction' -and $item.Target) {
    $target = @($item.Target)[0]
    if ($target -and (Test-Path $target)) { return (Resolve-Path $target).Path }
  }
  return (Resolve-Path $Path).Path
}

function Same-Path([string]$A, [string]$B) {
  if (!$A -or !$B) { return $false }
  $left = [System.IO.Path]::GetFullPath($A).TrimEnd('\')
  $right = [System.IO.Path]::GetFullPath($B).TrimEnd('\')
  return $left.Equals($right, [System.StringComparison]::OrdinalIgnoreCase)
}

function Resolve-RepoSource([string]$Name, $RepoConfig) {
  if ($Name -eq 'pino-core') {
    $repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..')
    if (Assert-GitRepo $repoRoot.Path) { return (Resolve-PhysicalPath $repoRoot.Path) }
  }

  $canonical = Join-Path $Root $RepoConfig.target
  if (Assert-GitRepo $canonical) { return (Resolve-PhysicalPath $canonical) }

  foreach ($legacyRelative in @($RepoConfig.legacyTargets)) {
    $legacy = Join-Path $Root $legacyRelative
    if (Assert-GitRepo $legacy) { return (Resolve-PhysicalPath $legacy) }
  }

  foreach ($candidate in $RepoConfig.candidates) {
    $expanded = Expand-TokenPath $candidate
    if (Assert-GitRepo $expanded) { return (Resolve-PhysicalPath $expanded) }
  }

  Write-Host ""
  Write-Host "Could not auto-find $Name." -ForegroundColor Yellow
  $manual = Read-Host "Paste the current local folder for $Name, or press Enter to skip"
  if ([string]::IsNullOrWhiteSpace($manual)) { return $null }
  if (!(Assert-GitRepo $manual)) { throw "$manual is not a Git repository." }
  return (Resolve-PhysicalPath $manual)
}

function Ensure-Junction([string]$Name, [string]$Target, [string]$Source) {
  $parent = Split-Path $Target -Parent
  New-Item -ItemType Directory -Force -Path $parent | Out-Null

  if (Test-Path $Target) {
    $item = Get-Item $Target -Force
    if ($item.LinkType -eq 'Junction') {
      $existingSource = Resolve-PhysicalPath $Target
      if (Same-Path $existingSource $Source) {
        Write-Host "OK   $Name already linked -> $Source" -ForegroundColor Green
        return $true
      }
      Write-Host "KEEP $Target is a junction to a different source. Nothing changed." -ForegroundColor Yellow
      return $false
    }

    if (Assert-GitRepo $Target) {
      $existingSource = Resolve-PhysicalPath $Target
      if (Same-Path $existingSource $Source) {
        Write-Host "OK   $Name already exists as the canonical Git repository." -ForegroundColor Green
        return $true
      }
    }

    Write-Host "KEEP $Target already exists and is not the expected repo junction. Nothing changed." -ForegroundColor Yellow
    return $false
  }

  New-Item -ItemType Junction -Path $Target -Target $Source | Out-Null
  Write-Host "LINK $name -> $source" -ForegroundColor Green
  return $true
}

function Remove-LegacyAlias([string]$LegacyPath, [string]$ExpectedSource) {
  if (!(Test-Path $LegacyPath)) { return }
  $item = Get-Item $LegacyPath -Force
  if ($item.LinkType -ne 'Junction') {
    Write-Host "KEEP legacy path $LegacyPath because it is not a junction." -ForegroundColor Yellow
    return
  }

  $legacySource = Resolve-PhysicalPath $LegacyPath
  if (!(Same-Path $legacySource $ExpectedSource)) {
    Write-Host "KEEP legacy junction $LegacyPath because it points somewhere unexpected." -ForegroundColor Yellow
    return
  }

  # PowerShell Remove-Item may prompt as though it will recurse into a junction.
  # Windows cmd rmdir removes only the junction entry and never traverses its target.
  & cmd.exe /d /c rmdir "`"$LegacyPath`"" 2>$null
  if ($LASTEXITCODE -ne 0 -or (Test-Path $LegacyPath)) {
    throw "Could not remove verified legacy junction: $LegacyPath"
  }
  Write-Host "CLEAN legacy alias $LegacyPath" -ForegroundColor DarkGray
}

function Remove-DirectoryIfEmpty([string]$Path) {
  if (!(Test-Path $Path)) { return }
  $item = Get-Item $Path -Force
  if ($item.LinkType) { return }
  $children = @(Get-ChildItem $Path -Force -ErrorAction SilentlyContinue)
  if ($children.Count -eq 0) {
    Remove-Item $Path -Force
    Write-Host "CLEAN empty legacy folder $Path" -ForegroundColor DarkGray
  }
}

Write-Host ""
Write-Host "PINO Local Platform v1 installer" -ForegroundColor Cyan
Write-Host "This setup does not move, reset, stash, merge, or deploy any repository." -ForegroundColor DarkGray
Write-Host "It creates a stable C:\PINO facade using Windows directory junctions." -ForegroundColor DarkGray
Write-Host "Canonical repository shell: C:\PINO\repos\..." -ForegroundColor DarkGray
Write-Host ""

$folders = @(
  $Root,
  (Join-Path $Root 'repos'),
  (Join-Path $Root 'tools'),
  (Join-Path $Root '.local'),
  (Join-Path $Root '.local\logs'),
  (Join-Path $Root '.local\state'),
  (Join-Path $Root '.local\workspaces')
)
foreach ($folder in $folders) { New-Item -ItemType Directory -Force -Path $folder | Out-Null }

$installState = [ordered]@{
  installedAt = (Get-Date).ToString('o')
  root = $Root
  layout = 'repos'
  repos = [ordered]@{}
}

foreach ($property in $config.repos.PSObject.Properties) {
  $name = $property.Name
  $repoConfig = $property.Value
  $source = Resolve-RepoSource $name $repoConfig
  if (!$source) {
    Write-Host "SKIP $name" -ForegroundColor Yellow
    continue
  }

  $target = Join-Path $Root $repoConfig.target
  $linked = Ensure-Junction $name $target $source
  if (!$linked) {
    $installState.repos[$name] = [ordered]@{ source = $source; target = $target; ready = $false }
    continue
  }

  foreach ($legacyRelative in @($repoConfig.legacyTargets)) {
    $legacyPath = Join-Path $Root $legacyRelative
    if (!(Same-Path $legacyPath $target)) {
      Remove-LegacyAlias $legacyPath $source
    }
  }

  $installState.repos[$name] = [ordered]@{ source = $source; target = $target; ready = $true }
}

Remove-DirectoryIfEmpty (Join-Path $Root 'apps')
Remove-DirectoryIfEmpty (Join-Path $Root 'platform')

Copy-Item (Join-Path $sourceDir 'pino-local.ps1') (Join-Path $Root 'tools\pino-local.ps1') -Force
Copy-Item (Join-Path $sourceDir 'pino-local.config.json') (Join-Path $Root 'tools\pino-local.config.json') -Force
Copy-Item (Join-Path $sourceDir 'PINO Local.bat') (Join-Path $Root 'tools\PINO Local.bat') -Force
Copy-Item (Join-Path $sourceDir 'PINO Status.bat') (Join-Path $Root 'tools\PINO Status.bat') -Force
Copy-Item (Join-Path $sourceDir 'PINO Stop.bat') (Join-Path $Root 'tools\PINO Stop.bat') -Force

$statePath = Join-Path $Root '.local\state\installation.json'
$installState | ConvertTo-Json -Depth 6 | Set-Content $statePath -Encoding UTF8

Write-Host ""
Write-Host "PINO Local Platform installed." -ForegroundColor Cyan
Write-Host "Repos:    $Root\repos"
Write-Host "Launcher: $Root\tools\PINO Local.bat"
Write-Host "Status:   $Root\tools\PINO Status.bat"
Write-Host "Stop:     $Root\tools\PINO Stop.bat"
Write-Host ""
Write-Host "Physical repository folders were not deleted or moved." -ForegroundColor DarkGray
Write-Host "Legacy C:\PINO\apps / platform aliases are removed only when they are safe installer-style junctions." -ForegroundColor DarkGray
