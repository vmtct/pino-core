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

function Resolve-RepoSource([string]$Name, $RepoConfig) {
  if ($Name -eq 'pino-core') {
    $repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..')
    if (Assert-GitRepo $repoRoot.Path) { return $repoRoot.Path }
  }

  foreach ($candidate in $RepoConfig.candidates) {
    $expanded = Expand-TokenPath $candidate
    if (Assert-GitRepo $expanded) { return $expanded }
  }

  Write-Host ""
  Write-Host "Could not auto-find $Name." -ForegroundColor Yellow
  $manual = Read-Host "Paste the current local folder for $Name, or press Enter to skip"
  if ([string]::IsNullOrWhiteSpace($manual)) { return $null }
  if (!(Assert-GitRepo $manual)) { throw "$manual is not a Git repository." }
  return (Resolve-Path $manual).Path
}

Write-Host ""
Write-Host "PINO Local Platform v1 installer" -ForegroundColor Cyan
Write-Host "This setup does not move, reset, stash, merge, or deploy any repository." -ForegroundColor DarkGray
Write-Host "It creates a stable C:\PINO facade using Windows directory junctions." -ForegroundColor DarkGray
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
  $targetParent = Split-Path $target -Parent
  New-Item -ItemType Directory -Force -Path $targetParent | Out-Null

  if (Test-Path $target) {
    $item = Get-Item $target -Force
    if ($item.LinkType -eq 'Junction') {
      Write-Host "OK   $name already linked -> $source" -ForegroundColor Green
    } else {
      Write-Host "KEEP $target already exists and is not a junction. Nothing changed." -ForegroundColor Yellow
    }
  } else {
    New-Item -ItemType Junction -Path $target -Target $source | Out-Null
    Write-Host "LINK $name -> $source" -ForegroundColor Green
  }

  $installState.repos[$name] = [ordered]@{ source = $source; target = $target }
}

Copy-Item (Join-Path $sourceDir 'pino-local.ps1') (Join-Path $Root 'tools\pino-local.ps1') -Force
Copy-Item (Join-Path $sourceDir 'pino-local.config.json') (Join-Path $Root 'tools\pino-local.config.json') -Force
Copy-Item (Join-Path $sourceDir 'PINO Local.bat') (Join-Path $Root 'tools\PINO Local.bat') -Force
Copy-Item (Join-Path $sourceDir 'PINO Status.bat') (Join-Path $Root 'tools\PINO Status.bat') -Force
Copy-Item (Join-Path $sourceDir 'PINO Stop.bat') (Join-Path $Root 'tools\PINO Stop.bat') -Force

$statePath = Join-Path $Root '.local\state\installation.json'
$installState | ConvertTo-Json -Depth 6 | Set-Content $statePath -Encoding UTF8

Write-Host ""
Write-Host "PINO Local Platform installed." -ForegroundColor Cyan
Write-Host "Launcher: $Root\tools\PINO Local.bat"
Write-Host "Status:   $Root\tools\PINO Status.bat"
Write-Host "Stop:     $Root\tools\PINO Stop.bat"
Write-Host ""
Write-Host "Old repository folders were not deleted or moved." -ForegroundColor DarkGray
