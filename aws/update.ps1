#requires -Version 5.1
<#
.SYNOPSIS
    Rebuild and redeploy the CivicConnect code on an existing AWS instance.

.DESCRIPTION
    Packages the current backend/frontend sources, uploads them to S3, and runs
    aws/update.sh on the instance through SSM. The database, .env secrets, and
    S3 media bucket are left untouched.

.EXAMPLE
    .\aws\update.ps1
#>
[CmdletBinding()]
param(
    [string]$Region = "",
    [string]$NamePrefix = "civicconnect"
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Invoke-Aws {
    param(
        [Parameter(Mandatory = $true)][string[]]$Arguments,
        [switch]$AllowFailure
    )
    $previousPreference = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $raw = & aws @Arguments 2>&1
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previousPreference
    }
    $parts = foreach ($item in $raw) {
        if ($item -is [System.Management.Automation.ErrorRecord]) {
            $item.Exception.Message
        } else {
            [string]$item
        }
    }
    $text = ($parts -join "`n").Trim()
    if ($code -ne 0 -and -not $AllowFailure) {
        throw "aws $($Arguments -join ' ') failed (exit $code):`n$text"
    }
    return [pscustomobject]@{ Text = $text; Code = $code }
}

function Resolve-Region {
    param([string]$Requested)
    if ($Requested) { return $Requested.Trim() }
    $configured = Invoke-Aws -Arguments @('configure', 'get', 'region') -AllowFailure
    if ($configured.Code -eq 0 -and $configured.Text) { return $configured.Text.Trim() }
    return 'us-east-1'
}

Write-Host ""
Write-Host "=== CivicConnect AWS update ===" -ForegroundColor Cyan

$awsCommand = Get-Command aws -ErrorAction SilentlyContinue
if (-not $awsCommand) {
    throw "AWS CLI not found. Install it with: winget install --exact --id Amazon.AWSCLI"
}

$Region = Resolve-Region -Requested $Region

$identityResult = Invoke-Aws -Arguments @('sts', 'get-caller-identity', '--output', 'json') -AllowFailure
if ($identityResult.Code -ne 0) {
    throw "AWS credentials are not available. Run 'aws login' or 'aws configure' first.`n$($identityResult.Text)"
}

$accountId = [string](($identityResult.Text | ConvertFrom-Json).Account)
$suffix = $accountId.Substring($accountId.Length - 6)

$instanceName = "$NamePrefix-server-$suffix"
$bucketName = "$NamePrefix-media-$suffix-$Region".ToLowerInvariant()

$instanceJson = (Invoke-Aws -Arguments @(
    'ec2', 'describe-instances',
    '--region', $Region,
    '--filters',
    "Name=tag:Name,Values=$instanceName",
    'Name=instance-state-name,Values=running',
    '--query', 'Reservations[].Instances[].InstanceId',
    '--output', 'json'
)).Text
$instanceIds = @($instanceJson | ConvertFrom-Json)
if ($instanceIds.Count -eq 0) {
    throw "No running instance named $instanceName. Run .\aws\deploy.ps1 first."
}
$instanceId = $instanceIds[0]

Write-Host "Instance: $instanceId"
Write-Host "Bucket  : $bucketName"

$tempDir = Join-Path $env:TEMP ("civicconnect-update-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tempDir -Force | Out-Null

try {
    $repoRoot = Split-Path $PSScriptRoot -Parent
    $backendSource = Join-Path $repoRoot 'civic-connect-backend'
    $frontendSource = Join-Path $repoRoot 'civic-connect-frontend'
    if (-not (Test-Path (Join-Path $backendSource 'manage.py'))) { throw "Backend source not found at $backendSource" }
    if (-not (Test-Path (Join-Path $frontendSource 'package.json'))) { throw "Frontend source not found at $frontendSource" }

    Write-Host "`n--- Packaging the application ---"
    $stage = Join-Path $tempDir 'bundle'
    New-Item -ItemType Directory -Path $stage | Out-Null

    & robocopy $backendSource (Join-Path $stage 'backend') /E /NFL /NDL /NJH /NJS /NP `
        /XD __pycache__ .venv venv media staticfiles .git .pytest_cache `
        /XF db.sqlite3 .env *.pyc .DS_Store | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "robocopy failed for the backend (exit $LASTEXITCODE)." }

    & robocopy $frontendSource (Join-Path $stage 'frontend') /E /NFL /NDL /NJH /NJS /NP `
        /XD node_modules .next .git out coverage `
        /XF .env.local .env.production *.tsbuildinfo .DS_Store | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "robocopy failed for the frontend (exit $LASTEXITCODE)." }

    $bundlePath = Join-Path $tempDir 'app.tar.gz'
    Push-Location $stage
    try { & tar -czf $bundlePath backend frontend } finally { Pop-Location }
    if ($LASTEXITCODE -ne 0) { throw "Failed to create the deployment archive." }

    Write-Host "Uploading application bundle ..."
    Invoke-Aws -Arguments @('s3', 'cp', $bundlePath, "s3://$bucketName/deploy/app.tar.gz", '--region', $Region) | Out-Null
    $bundleUrl = (Invoke-Aws -Arguments @('s3', 'presign', "s3://$bucketName/deploy/app.tar.gz", '--expires-in', '3600', '--region', $Region)).Text

    $templatePath = Join-Path $PSScriptRoot 'update.sh'
    if (-not (Test-Path $templatePath)) { throw "Missing $templatePath" }
    $updateScript = Get-Content -Raw -LiteralPath $templatePath
    $updateScript = ($updateScript -replace "`r`n", "`n").Replace('__BUNDLE_URL__', $bundleUrl)
    $updateScriptPath = Join-Path $tempDir 'update.sh'
    [System.IO.File]::WriteAllText($updateScriptPath, $updateScript, (New-Object System.Text.UTF8Encoding -ArgumentList $false))

    Invoke-Aws -Arguments @('s3', 'cp', $updateScriptPath, "s3://$bucketName/deploy/update.sh", '--region', $Region) | Out-Null
    $updateUrl = (Invoke-Aws -Arguments @('s3', 'presign', "s3://$bucketName/deploy/update.sh", '--expires-in', '3600', '--region', $Region)).Text

    Write-Host "`n--- Running the update on the instance ---"
    $remoteCommand = "curl -fsSL '$updateUrl' -o /tmp/civicconnect-update.sh && bash /tmp/civicconnect-update.sh"
    $parameters = "commands=[`"$remoteCommand`"]"

    $commandId = (Invoke-Aws -Arguments @(
        'ssm', 'send-command',
        '--region', $Region,
        '--instance-ids', $instanceId,
        '--document-name', 'AWS-RunShellScript',
        '--parameters', $parameters,
        '--query', 'Command.CommandId',
        '--output', 'text'
    )).Text

    $deadline = (Get-Date).AddMinutes(40)
    $status = 'Pending'
    $output = ''

    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 10
        $result = Invoke-Aws -Arguments @(
            'ssm', 'get-command-invocation',
            '--region', $Region,
            '--command-id', $commandId,
            '--instance-id', $instanceId,
            '--query', '[Status,StandardOutputContent,StandardErrorContent]',
            '--output', 'json'
        ) -AllowFailure
        if ($result.Code -ne 0) { continue }

        try { $data = $result.Text | ConvertFrom-Json } catch { continue }
        $status = [string]$data[0]
        if ($status -in @('Success', 'Failed', 'Cancelled', 'TimedOut')) {
            $output = "STDOUT:`n$($data[1])`nSTDERR:`n$($data[2])"
            break
        }
        Write-Host "." -NoNewline
    }
    Write-Host ""

    if ($status -ne 'Success') {
        Write-Host $output
        throw "The remote update finished with status '$status' (command $commandId)."
    }

    Write-Host "=== Update complete ===" -ForegroundColor Green
    Write-Host $output
}
finally {
    if (Test-Path $tempDir) {
        Remove-Item -Recurse -Force $tempDir -ErrorAction SilentlyContinue
    }
}
