#requires -Version 5.1
<#
.SYNOPSIS
    Provision CivicConnect on Azure and deploy the Django + Next.js apps.

.DESCRIPTION
    Creates a resource group, PostgreSQL Flexible Server, Blob Storage,
    a Linux App Service plan, and two Web Apps (backend + frontend), then
    deploys both codebases with zip deploy.

    The subscription must be enabled first. Azure for Students subscriptions
    that have passed their offer end date are read-only and must be upgraded
    to pay-as-you-go or renewed.

.EXAMPLE
    .\azure\deploy.ps1
    .\azure\deploy.ps1 -Location westeurope -AppServiceSku B1
#>
[CmdletBinding()]
param(
    [string]$SubscriptionId = "a3234eb4-69e5-49a5-9b2e-5a7ebad9cbf4",
    [string]$ResourceGroup = "rg-civic-connect",
    [string]$Location = "eastus",
    [string]$NamePrefix = "civicconnect",
    [string]$DbAdminUser = "civicadmin",
    [SecureString]$DbAdminPassword,
    [string]$AdminUsername = "admin",
    [string]$AdminEmail = "admin@civicconnect.local",
    [string]$AppServiceSku = "B1",
    [string]$PythonRuntime = "PYTHON:3.13",
    [string]$NodeRuntime = "NODE:22-lts",
    [switch]$LoadInitialData,
    [switch]$SkipDeploy
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

$azCommand = Get-Command az -ErrorAction SilentlyContinue
$script:Az = if ($azCommand) { $azCommand.Source } else { $null }
if (-not $script:Az) {
    $fallback = "C:\Program Files\Microsoft SDKs\Azure\CLI2\wbin\az.cmd"
    if (Test-Path $fallback) {
        $script:Az = $fallback
    } else {
        throw "Azure CLI not found. Install it with: winget install --exact --id Microsoft.AzureCLI"
    }
}

# Invoke the CLI through its Python entry point when possible. This avoids
# cmd.exe expanding '%' sequences inside generated passwords/connection strings.
$script:AzExe = $script:Az
$script:AzPrefix = @()
if ($script:Az -like "*.cmd") {
    $cliRoot = Split-Path (Split-Path $script:Az -Parent) -Parent
    $cliPython = Join-Path $cliRoot "python.exe"
    if (Test-Path $cliPython) {
        $script:AzExe = $cliPython
        $script:AzPrefix = @("-IBm", "azure.cli")
    }
}

function Invoke-Az {
    param([Parameter(Mandatory = $true)][string[]]$AzArgs)
    & $script:AzExe @($script:AzPrefix + $AzArgs)
    if ($LASTEXITCODE -ne 0) {
        throw "az $($AzArgs -join ' ') failed with exit code $LASTEXITCODE"
    }
}

function Get-AzText {
    param([Parameter(Mandatory = $true)][string[]]$AzArgs)
    $output = & $script:AzExe @($script:AzPrefix + $AzArgs)
    if ($LASTEXITCODE -ne 0) {
        throw "az $($AzArgs -join ' ') failed with exit code $LASTEXITCODE"
    }
    return (($output | Out-String).Trim())
}

function Test-Az {
    param([Parameter(Mandatory = $true)][string[]]$AzArgs)
    & $script:AzExe @($script:AzPrefix + $AzArgs) *> $null
    return ($LASTEXITCODE -eq 0)
}

function Copy-Stage {
    param(
        [Parameter(Mandatory = $true)][string]$Source,
        [Parameter(Mandatory = $true)][string]$Destination,
        [string[]]$ExcludeDirs = @(),
        [string[]]$ExcludeFiles = @()
    )

    if (Test-Path $Destination) {
        Remove-Item -Recurse -Force $Destination
    }
    New-Item -ItemType Directory -Path $Destination -Force | Out-Null

    $robocopyArgs = @($Source, $Destination, "/E", "/NFL", "/NDL", "/NJH", "/NJS", "/NP")
    foreach ($dir in $ExcludeDirs) {
        $robocopyArgs += @("/XD", $dir)
    }
    foreach ($file in $ExcludeFiles) {
        $robocopyArgs += @("/XF", $file)
    }

    & robocopy @robocopyArgs | Out-Null
    if ($LASTEXITCODE -ge 8) {
        throw "robocopy failed with exit code $LASTEXITCODE"
    }
}

# ---------------------------------------------------------------------------
# Pre-flight checks
# ---------------------------------------------------------------------------

Write-Host "`n=== CivicConnect Azure deployment ===" -ForegroundColor Cyan

$accountJson = Get-AzText -AzArgs @("account", "show", "--subscription", $SubscriptionId, "--output", "json")
$account = $accountJson | ConvertFrom-Json

if ($account.state -ne "Enabled") {
    throw @"
Subscription '$($account.name)' is '$($account.state)' and cannot accept writes.

To fix it, open the Azure Portal -> Subscriptions -> $($account.name):
  1. Choose 'Upgrade' to convert to Pay-As-You-Go, OR
  2. Renew Azure for Students at https://aka.ms/azureforstudents (if still eligible).

Then verify with:
  az account show --query "{name:name,state:state}" -o table
"@
}

Invoke-Az -AzArgs @("account", "set", "--subscription", $SubscriptionId, "--output", "none")
Write-Host "Subscription: $($account.name) ($SubscriptionId)" -ForegroundColor Green

if (-not $DbAdminPassword) {
    $DbAdminPassword = Read-Host -AsSecureString "PostgreSQL admin password (min 8 chars, mixed case + number)"
}
$dbPasswordPlain = [System.Net.NetworkCredential]::new("", $DbAdminPassword).Password
if ($dbPasswordPlain.Length -lt 8) {
    throw "PostgreSQL admin password must be at least 8 characters."
}

$safePrefix = ($NamePrefix.ToLower() -replace '[^a-z0-9-]', '-').Trim('-')
if (-not $safePrefix) { $safePrefix = "civicconnect" }
$suffix = $SubscriptionId.Substring(0, 6).ToLower()

$storageName = (($safePrefix -replace '[^a-z0-9]', '') + $suffix)
if ($storageName.Length -gt 24) { $storageName = $storageName.Substring(0, 24) }
$pgName = "$safePrefix-pg-$suffix"
$planName = "$safePrefix-plan"
$backendName = "$safePrefix-api-$suffix"
$frontendName = "$safePrefix-web-$suffix"

Write-Host "Resource group : $ResourceGroup ($Location)"
Write-Host "Backend app    : $backendName"
Write-Host "Frontend app   : $frontendName"
Write-Host "PostgreSQL     : $pgName"
Write-Host "Storage account: $storageName"

# ---------------------------------------------------------------------------
# Resource group + providers
# ---------------------------------------------------------------------------

Invoke-Az -AzArgs @(
    "group", "create",
    "--name", $ResourceGroup,
    "--location", $Location,
    "--tags", "project=civic-connect", "managed-by=deploy-script",
    "--output", "none"
)

foreach ($namespace in @("Microsoft.Web", "Microsoft.DBforPostgreSQL", "Microsoft.Storage")) {
    Write-Host "Registering provider $namespace ..."
    Invoke-Az -AzArgs @("provider", "register", "--namespace", $namespace, "--wait", "--output", "none")
}

# ---------------------------------------------------------------------------
# Blob Storage (complaint images)
# ---------------------------------------------------------------------------

if (-not (Test-Az -AzArgs @("storage", "account", "show", "--name", $storageName, "--resource-group", $ResourceGroup))) {
    Write-Host "Creating storage account ..."
    Invoke-Az -AzArgs @(
        "storage", "account", "create",
        "--name", $storageName,
        "--resource-group", $ResourceGroup,
        "--location", $Location,
        "--sku", "Standard_LRS",
        "--kind", "StorageV2",
        "--allow-blob-public-access", "true",
        "--min-tls-version", "TLS1_2",
        "--output", "none"
    )
}

$storageKey = Get-AzText -AzArgs @(
    "storage", "account", "keys", "list",
    "--account-name", $storageName,
    "--resource-group", $ResourceGroup,
    "--query", "[0].value",
    "--output", "tsv"
)

if (-not (Test-Az -AzArgs @("storage", "container", "show", "--name", "media", "--account-name", $storageName, "--account-key", $storageKey))) {
    Write-Host "Creating media container ..."
    Invoke-Az -AzArgs @(
        "storage", "container", "create",
        "--name", "media",
        "--account-name", $storageName,
        "--account-key", $storageKey,
        "--public-access", "blob",
        "--output", "none"
    )
}

# Browser uploads/reads for complaint images.
Test-Az -AzArgs @("storage", "cors", "clear", "--services", "b", "--account-name", $storageName, "--account-key", $storageKey) | Out-Null
Invoke-Az -AzArgs @(
    "storage", "cors", "add",
    "--services", "b",
    "--methods", "GET", "HEAD", "OPTIONS",
    "--origins", "*",
    "--allowed-headers", "*",
    "--exposed-headers", "*",
    "--max-age", "3600",
    "--account-name", $storageName,
    "--account-key", $storageKey,
    "--output", "none"
)

$storageConnectionString = Get-AzText -AzArgs @(
    "storage", "account", "show-connection-string",
    "--name", $storageName,
    "--resource-group", $ResourceGroup,
    "--query", "connectionString",
    "--output", "tsv"
)

# ---------------------------------------------------------------------------
# PostgreSQL Flexible Server
# ---------------------------------------------------------------------------

$pgExists = Test-Az -AzArgs @("postgres", "flexible-server", "show", "--name", $pgName, "--resource-group", $ResourceGroup)
if (-not $pgExists) {
    Write-Host "Creating PostgreSQL Flexible Server (this can take 5-10 minutes) ..."
    Invoke-Az -AzArgs @(
        "postgres", "flexible-server", "create",
        "--name", $pgName,
        "--resource-group", $ResourceGroup,
        "--location", $Location,
        "--admin-user", $DbAdminUser,
        "--admin-password", $dbPasswordPlain,
        "--sku-name", "Standard_B1ms",
        "--tier", "Burstable",
        "--storage-size", "32",
        "--version", "16",
        "--public-access", "0.0.0.0",
        "--output", "none"
    )
} else {
    Write-Host "PostgreSQL server already exists; syncing admin password ..."
    Invoke-Az -AzArgs @(
        "postgres", "flexible-server", "update",
        "--name", $pgName,
        "--resource-group", $ResourceGroup,
        "--admin-password", $dbPasswordPlain,
        "--output", "none"
    )
}

if (-not (Test-Az -AzArgs @("postgres", "flexible-server", "db", "show", "--name", "civicconnect", "--server-name", $pgName, "--resource-group", $ResourceGroup))) {
    Write-Host "Creating civicconnect database ..."
    Invoke-Az -AzArgs @(
        "postgres", "flexible-server", "db", "create",
        "--name", "civicconnect",
        "--server-name", $pgName,
        "--resource-group", $ResourceGroup,
        "--output", "none"
    )
}

$pgFqdn = Get-AzText -AzArgs @(
    "postgres", "flexible-server", "show",
    "--name", $pgName,
    "--resource-group", $ResourceGroup,
    "--query", "fullyQualifiedDomainName",
    "--output", "tsv"
)

$encodedUser = [System.Uri]::EscapeDataString($DbAdminUser)
$encodedPassword = [System.Uri]::EscapeDataString($dbPasswordPlain)
$databaseUrl = "postgresql://${encodedUser}:${encodedPassword}@${pgFqdn}:5432/civicconnect?sslmode=require"

# ---------------------------------------------------------------------------
# App Service plan + apps
# ---------------------------------------------------------------------------

if (-not (Test-Az -AzArgs @("appservice", "plan", "show", "--name", $planName, "--resource-group", $ResourceGroup))) {
    Write-Host "Creating App Service plan ..."
    Invoke-Az -AzArgs @(
        "appservice", "plan", "create",
        "--name", $planName,
        "--resource-group", $ResourceGroup,
        "--location", $Location,
        "--is-linux",
        "--sku", $AppServiceSku,
        "--output", "none"
    )
}

if (-not (Test-Az -AzArgs @("webapp", "show", "--name", $backendName, "--resource-group", $ResourceGroup))) {
    Write-Host "Creating backend web app ..."
    Invoke-Az -AzArgs @(
        "webapp", "create",
        "--name", $backendName,
        "--resource-group", $ResourceGroup,
        "--plan", $planName,
        "--runtime", $PythonRuntime,
        "--output", "none"
    )
}

if (-not (Test-Az -AzArgs @("webapp", "show", "--name", $frontendName, "--resource-group", $ResourceGroup))) {
    Write-Host "Creating frontend web app ..."
    Invoke-Az -AzArgs @(
        "webapp", "create",
        "--name", $frontendName,
        "--resource-group", $ResourceGroup,
        "--plan", $planName,
        "--runtime", $NodeRuntime,
        "--output", "none"
    )
}

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

Write-Host "Loading existing secrets (if any) ..."
$existingSettingsJson = Get-AzText -AzArgs @(
    "webapp", "config", "appsettings", "list",
    "--name", $backendName,
    "--resource-group", $ResourceGroup,
    "--output", "json"
)

$djangoSecret = $null
$adminPassword = $null
if ($existingSettingsJson) {
    $existingSettings = $existingSettingsJson | ConvertFrom-Json
    $secretSetting = $existingSettings | Where-Object { $_.name -eq "DJANGO_SECRET_KEY" } | Select-Object -First 1
    $adminSetting = $existingSettings | Where-Object { $_.name -eq "DJANGO_SUPERUSER_PASSWORD" } | Select-Object -First 1
    if ($secretSetting) { $djangoSecret = $secretSetting.value }
    if ($adminSetting) { $adminPassword = $adminSetting.value }
}

if (-not $djangoSecret -or -not $adminPassword) {
    Write-Host "Generating missing secrets ..."
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $secretBytes = New-Object byte[] 48
    $rng.GetBytes($secretBytes)
    $rng.Dispose()
    if (-not $djangoSecret) {
        $djangoSecret = [Convert]::ToBase64String($secretBytes)
    }
    if (-not $adminPassword) {
        $adminPassword = "Civic!" + (([Convert]::ToBase64String($secretBytes)) -replace '[^a-zA-Z0-9]', '').Substring(0, 12)
    }
}

$backendSettings = @(
    "DJANGO_DEBUG=False",
    "DJANGO_SECRET_KEY=$djangoSecret",
    "DJANGO_ALLOWED_HOSTS=$backendName.azurewebsites.net",
    "CORS_ALLOWED_ORIGINS=https://$frontendName.azurewebsites.net",
    "CSRF_TRUSTED_ORIGINS=https://$frontendName.azurewebsites.net",
    "DATABASE_URL=$databaseUrl",
    "DB_SSL_REQUIRE=True",
    "AZURE_STORAGE_CONNECTION_STRING=$storageConnectionString",
    "AZURE_STORAGE_CONTAINER_NAME=media",
    "WEBSITES_PORT=8000",
    "SCM_DO_BUILD_DURING_DEPLOYMENT=true",
    "SECURE_SSL_REDIRECT=True",
    "SECURE_HSTS_SECONDS=3600",
    "DJANGO_SUPERUSER_USERNAME=$AdminUsername",
    "DJANGO_SUPERUSER_EMAIL=$AdminEmail",
    "DJANGO_SUPERUSER_PASSWORD=$adminPassword",
    "DEFAULT_FROM_EMAIL=noreply@civicconnect.local",
    "CONTACT_EMAIL=noreply@civicconnect.local"
)

if ($LoadInitialData) {
    $backendSettings += "LOAD_INITIAL_DATA=true"
}

$frontendSettings = @(
    "NEXT_PUBLIC_API_URL=https://$backendName.azurewebsites.net/api",
    "SCM_DO_BUILD_DURING_DEPLOYMENT=true",
    "NODE_OPTIONS=--max-old-space-size=1536"
)

Write-Host "Applying backend settings ..."
Invoke-Az -AzArgs (@(
    "webapp", "config", "appsettings", "set",
    "--name", $backendName,
    "--resource-group", $ResourceGroup,
    "--settings"
) + $backendSettings + @("--output", "none"))

Write-Host "Applying frontend settings ..."
Invoke-Az -AzArgs (@(
    "webapp", "config", "appsettings", "set",
    "--name", $frontendName,
    "--resource-group", $ResourceGroup,
    "--settings"
) + $frontendSettings + @("--output", "none"))

Invoke-Az -AzArgs @("webapp", "config", "set", "--name", $backendName, "--resource-group", $ResourceGroup, "--startup-file", "bash startup.sh", "--always-on", "true", "--output", "none")
Invoke-Az -AzArgs @("webapp", "config", "set", "--name", $frontendName, "--resource-group", $ResourceGroup, "--startup-file", "bash startup.sh", "--always-on", "true", "--output", "none")
Invoke-Az -AzArgs @("webapp", "update", "--name", $backendName, "--resource-group", $ResourceGroup, "--https-only", "true", "--output", "none")
Invoke-Az -AzArgs @("webapp", "update", "--name", $frontendName, "--resource-group", $ResourceGroup, "--https-only", "true", "--output", "none")

# ---------------------------------------------------------------------------
# Deploy code
# ---------------------------------------------------------------------------

if (-not $SkipDeploy) {
    $repoRoot = Split-Path -Parent $PSScriptRoot
    $backendDir = Join-Path $repoRoot "civic-connect-backend"
    $frontendDir = Join-Path $repoRoot "civic-connect-frontend"
    $stageRoot = Join-Path $env:TEMP "civicconnect-deploy"

    if (-not (Test-Path $backendDir)) { throw "Backend directory not found: $backendDir" }
    if (-not (Test-Path $frontendDir)) { throw "Frontend directory not found: $frontendDir" }
    if ($LoadInitialData -and -not (Test-Path (Join-Path $backendDir "fixtures\initial_data.json"))) {
        throw "-LoadInitialData was set but civic-connect-backend\fixtures\initial_data.json is missing."
    }

    Write-Host "Staging backend ..."
    $backendStage = Join-Path $stageRoot "backend"
    $backendExcludeDirs = @("__pycache__", ".venv", "media", "staticfiles")
    if (-not $LoadInitialData) {
        $backendExcludeDirs += "fixtures"
    }
    Copy-Stage -Source $backendDir -Destination $backendStage `
        -ExcludeDirs $backendExcludeDirs `
        -ExcludeFiles @("db.sqlite3", ".env", "*.pyc")

    $backendZip = Join-Path $env:TEMP "$backendName.zip"
    if (Test-Path $backendZip) { Remove-Item -Force $backendZip }
    Compress-Archive -Path (Join-Path $backendStage "*") -DestinationPath $backendZip -Force

    Write-Host "Deploying backend ..."
    Invoke-Az -AzArgs @(
        "webapp", "deployment", "source", "config-zip",
        "--name", $backendName,
        "--resource-group", $ResourceGroup,
        "--src", $backendZip,
        "--timeout", "900",
        "--output", "none"
    )

    Write-Host "Staging frontend ..."
    $frontendStage = Join-Path $stageRoot "frontend"
    Copy-Stage -Source $frontendDir -Destination $frontendStage `
        -ExcludeDirs @("node_modules", ".next", ".git") `
        -ExcludeFiles @(".env", ".env.local", ".env.production", "tsconfig.tsbuildinfo")

    $apiUrl = "https://$backendName.azurewebsites.net/api"
    Set-Content -Path (Join-Path $frontendStage ".env.production") -Value "NEXT_PUBLIC_API_URL=$apiUrl" -Encoding ascii

    $frontendZip = Join-Path $env:TEMP "$frontendName.zip"
    if (Test-Path $frontendZip) { Remove-Item -Force $frontendZip }
    Compress-Archive -Path (Join-Path $frontendStage "*") -DestinationPath $frontendZip -Force

    Write-Host "Deploying frontend ..."
    Invoke-Az -AzArgs @(
        "webapp", "deployment", "source", "config-zip",
        "--name", $frontendName,
        "--resource-group", $ResourceGroup,
        "--src", $frontendZip,
        "--timeout", "900",
        "--output", "none"
    )

    Invoke-Az -AzArgs @("webapp", "restart", "--name", $backendName, "--resource-group", $ResourceGroup, "--output", "none")
    Invoke-Az -AzArgs @("webapp", "restart", "--name", $frontendName, "--resource-group", $ResourceGroup, "--output", "none")
}

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------

$backendUrl = "https://$backendName.azurewebsites.net"
$frontendUrl = "https://$frontendName.azurewebsites.net"

Write-Host "`n=== Deployment complete ===" -ForegroundColor Green
Write-Host "Frontend : $frontendUrl"
Write-Host "Backend  : $backendUrl"
Write-Host "API      : $backendUrl/api"
Write-Host "Health   : $backendUrl/api/health/"
Write-Host "Admin    : $backendUrl/admin/  ($AdminUsername / $adminPassword)"
Write-Host "           (initial password only; it is applied when the user is first created)"
Write-Host ""
Write-Host "PostgreSQL: $pgFqdn (database: civicconnect, user: $DbAdminUser)"
Write-Host "Storage   : $storageName (container: media)"
Write-Host ""
Write-Host "First deploy can take several minutes while Oryx builds both apps." -ForegroundColor Yellow
Write-Host "Watch logs with: az webapp log tail --name $backendName --resource-group $ResourceGroup"
Write-Host "Teardown with  : .\azure\teardown.ps1 -ResourceGroup $ResourceGroup"
