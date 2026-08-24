param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('INITIAL_BOOTSTRAP', 'REAUTHORIZE')]
    [string]$Operation,

    [Parameter(Mandatory = $true)]
    [string]$AccessExpiresAt,

    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[0-9a-f]{40}$')]
    [string]$ExpectedHead
)

$ErrorActionPreference = 'Stop'
$expectedRepo = 'C:\Users\USER\Documents\Codex\2026-08-23\files-mentioned-by-the-user-pino\pino-core'
$actualRepo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path

if (-not $actualRepo.Equals($expectedRepo, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'OA operator must run from the authorized pino-core workspace.'
}

Set-Location -LiteralPath $actualRepo
$actualHead = (git rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or $actualHead -ne $ExpectedHead) {
    throw 'OA operator source HEAD does not match the reviewed commit.'
}

if (git status --porcelain) {
    throw 'OA operator requires a clean working tree.'
}

$parsedExpiry = [DateTimeOffset]::MinValue
if (-not [DateTimeOffset]::TryParseExact(
    $AccessExpiresAt,
    'yyyy-MM-ddTHH:mm:ss.fffZ',
    [Globalization.CultureInfo]::InvariantCulture,
    [Globalization.DateTimeStyles]::AssumeUniversal,
    [ref]$parsedExpiry
) -or $parsedExpiry -le [DateTimeOffset]::UtcNow) {
    throw 'AccessExpiresAt must be a future UTC instant in yyyy-MM-ddTHH:mm:ss.fffZ format.'
}

$accessSecure = $null
$refreshSecure = $null
$accessBstr = [IntPtr]::Zero
$refreshBstr = [IntPtr]::Zero
$accessPlain = $null
$refreshPlain = $null
$requestJson = $null
$process = $null

try {
    $accessSecure = Read-Host 'Enter OA access token' -AsSecureString
    $refreshSecure = Read-Host 'Enter OA refresh token' -AsSecureString
    $accessBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($accessSecure)
    $refreshBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($refreshSecure)
    $accessPlain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($accessBstr)
    $refreshPlain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($refreshBstr)

    $requestJson = [ordered]@{
        operation = $Operation
        accessToken = $accessPlain
        refreshToken = $refreshPlain
        accessExpiresAt = $parsedExpiry.UtcDateTime.ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
    } | ConvertTo-Json -Compress

    $operatorPath = Join-Path $PSScriptRoot 'zalo-oa-staging-operator.mjs'
    $nodePath = (Get-Command node.exe -ErrorAction Stop).Source
    $startInfo = [Diagnostics.ProcessStartInfo]::new()
    $startInfo.FileName = $nodePath
    $startInfo.Arguments = '"' + $operatorPath.Replace('"', '\"') + '"'
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $startInfo.RedirectStandardInput = $true
    $startInfo.RedirectStandardOutput = $true
    $startInfo.RedirectStandardError = $true

    $process = [Diagnostics.Process]::new()
    $process.StartInfo = $startInfo
    if (-not $process.Start()) {
        throw 'OA operator process could not start.'
    }
    $process.StandardInput.Write($requestJson)
    $process.StandardInput.Close()
    $stdout = $process.StandardOutput.ReadToEnd()
    $null = $process.StandardError.ReadToEnd()
    $process.WaitForExit()

    if ($process.ExitCode -ne 0) {
        throw 'OA operator failed with a redacted error. No credential values were emitted.'
    }
    Write-Output $stdout.Trim()
}
finally {
    if ($process) { $process.Dispose() }
    if ($accessBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($accessBstr) }
    if ($refreshBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($refreshBstr) }
    $accessSecure = $null
    $refreshSecure = $null
    $accessPlain = $null
    $refreshPlain = $null
    $requestJson = $null
    $stdout = $null
}
