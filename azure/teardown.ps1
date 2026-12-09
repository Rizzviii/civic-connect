#requires -Version 5.1
<#
.SYNOPSIS
    Delete every Azure resource created for CivicConnect.

.EXAMPLE
    .\azure\teardown.ps1
    .\azure\teardown.ps1 -ResourceGroup rg-civic-connect -Force
#>
[CmdletBinding()]
param(
    [string]$SubscriptionId = "a3234eb4-69e5-49a5-9b2e-5a7ebad9cbf4",
    [string]$ResourceGroup = "rg-civic-connect",
    [switch]$Force
)

$ErrorActionPreference = "Stop"

$azCommand = Get-Command az -ErrorAction SilentlyContinue
$az = if ($azCommand) { $azCommand.Source } else { $null }
if (-not $az) {
    $fallback = "C:\Program Files\Microsoft SDKs\Azure\CLI2\wbin\az.cmd"
    if (Test-Path $fallback) { $az = $fallback } else { throw "Azure CLI not found." }
}

& $az account set --subscription $SubscriptionId --output none
if ($LASTEXITCODE -ne 0) { throw "Could not select subscription $SubscriptionId." }

if (-not $Force) {
    Write-Host "This permanently deletes resource group '$ResourceGroup' and everything inside it." -ForegroundColor Yellow
    $answer = Read-Host "Type the resource group name to confirm"
    if ($answer -ne $ResourceGroup) {
        Write-Host "Cancelled."
        exit 0
    }
}

Write-Host "Deleting $ResourceGroup ..."
& $az group delete --name $ResourceGroup --yes --no-wait
if ($LASTEXITCODE -ne 0) { throw "Delete request failed." }
Write-Host "Delete request accepted. Check the portal or run: az group show --name $ResourceGroup" -ForegroundColor Green
