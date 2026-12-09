#requires -Version 5.1
<#
.SYNOPSIS
    Delete the AWS resources created by aws/deploy.ps1.

.DESCRIPTION
    Terminates the tagged EC2 instance, releases its Elastic IP, and removes
    the security group, SSH key pair, IAM role/profile, and S3 bucket.

.EXAMPLE
    .\aws\teardown.ps1
    .\aws\teardown.ps1 -Force
#>
[CmdletBinding()]
param(
    [string]$Region = "",
    [string]$NamePrefix = "civicconnect",
    [switch]$Force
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
Write-Host "=== CivicConnect AWS teardown ===" -ForegroundColor Yellow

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
$sgName = "$NamePrefix-sg-$suffix"
$roleName = "$NamePrefix-ec2-role-$suffix"
$profileName = "$NamePrefix-ec2-profile-$suffix"

Write-Host "Account : $accountId"
Write-Host "Region  : $Region"
Write-Host "Instance: $instanceName"
Write-Host "Bucket  : $bucketName"
Write-Host ""

if (-not $Force) {
    $answer = Read-Host "This permanently deletes the instance, database, bucket, and IAM role. Type 'yes' to continue"
    if ($answer -ne 'yes') {
        Write-Host "Aborted."
        return
    }
}

# ------------------------------------------------------------- EC2 ----
$instanceIds = @()
$instancesJson = (Invoke-Aws -Arguments @(
    'ec2', 'describe-instances',
    '--region', $Region,
    '--filters',
    'Name=tag:Project,Values=civicconnect',
    'Name=instance-state-name,Values=pending,running,stopping,stopped',
    '--query', 'Reservations[].Instances[].InstanceId',
    '--output', 'json'
)).Text
$instanceIds = @($instancesJson | ConvertFrom-Json)

if ($instanceIds.Count -gt 0) {
    Write-Host "Terminating instance(s): $($instanceIds -join ', ')"
    Invoke-Aws -Arguments (@('ec2', 'terminate-instances', '--region', $Region, '--instance-ids') + $instanceIds) | Out-Null
    Write-Host "Waiting for termination ..."
    Invoke-Aws -Arguments (@('ec2', 'wait', 'instance-terminated', '--region', $Region, '--instance-ids') + $instanceIds) | Out-Null
} else {
    Write-Host "No tagged EC2 instances found."
}

# -------------------------------------------------------- Elastic IP ----
$addressesJson = (Invoke-Aws -Arguments @(
    'ec2', 'describe-addresses',
    '--region', $Region,
    '--filters', 'Name=tag:Project,Values=civicconnect',
    '--output', 'json'
)).Text
$addresses = @($addressesJson | ConvertFrom-Json)
foreach ($address in $addresses) {
    if ($address.AssociationId) {
        Invoke-Aws -Arguments @('ec2', 'disassociate-address', '--region', $Region, '--association-id', $address.AssociationId) -AllowFailure | Out-Null
    }
    Write-Host "Releasing Elastic IP $($address.PublicIp) ..."
    Invoke-Aws -Arguments @('ec2', 'release-address', '--region', $Region, '--allocation-id', $address.AllocationId) -AllowFailure | Out-Null
}

# ---------------------------------------------------- Security group ----
$vpcId = (Invoke-Aws -Arguments @('ec2', 'describe-vpcs', '--region', $Region, '--filters', 'Name=is-default,Values=true', '--query', 'Vpcs[0].VpcId', '--output', 'text')).Text
if ($vpcId -and $vpcId -ne 'None') {
    $sgId = (Invoke-Aws -Arguments @(
        'ec2', 'describe-security-groups',
        '--region', $Region,
        '--filters', "Name=group-name,Values=$sgName", "Name=vpc-id,Values=$vpcId",
        '--query', 'SecurityGroups[0].GroupId',
        '--output', 'text'
    ) -AllowFailure).Text

    if ($sgId -and $sgId -ne 'None') {
        Write-Host "Deleting security group $sgName ..."
        for ($attempt = 0; $attempt -lt 6; $attempt++) {
            $deleted = Invoke-Aws -Arguments @('ec2', 'delete-security-group', '--region', $Region, '--group-id', $sgId) -AllowFailure
            if ($deleted.Code -eq 0) { break }
            Start-Sleep -Seconds 10
        }
    }
}

# ---------------------------------------------------------- SSH keys ----
$keysJson = (Invoke-Aws -Arguments @('ec2', 'describe-key-pairs', '--region', $Region, '--output', 'json')).Text
$keys = @($keysJson | ConvertFrom-Json)
foreach ($key in $keys) {
    if ($key.KeyName -like "$NamePrefix-key-*") {
        Write-Host "Deleting key pair $($key.KeyName) ..."
        Invoke-Aws -Arguments @('ec2', 'delete-key-pair', '--region', $Region, '--key-name', $key.KeyName) -AllowFailure | Out-Null
    }
}

# --------------------------------------------------------------- IAM ----
Write-Host "Removing IAM role and instance profile ..."
Invoke-Aws -Arguments @('iam', 'remove-role-from-instance-profile', '--instance-profile-name', $profileName, '--role-name', $roleName) -AllowFailure | Out-Null
Invoke-Aws -Arguments @('iam', 'delete-instance-profile', '--instance-profile-name', $profileName) -AllowFailure | Out-Null
Invoke-Aws -Arguments @('iam', 'detach-role-policy', '--role-name', $roleName, '--policy-arn', 'arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore') -AllowFailure | Out-Null
Invoke-Aws -Arguments @('iam', 'delete-role-policy', '--role-name', $roleName, '--policy-name', 'CivicConnectS3') -AllowFailure | Out-Null
Invoke-Aws -Arguments @('iam', 'delete-role', '--role-name', $roleName) -AllowFailure | Out-Null

# ---------------------------------------------------------------- S3 ----
Write-Host "Deleting S3 bucket $bucketName ..."
Invoke-Aws -Arguments @('s3', 'rb', "s3://$bucketName", '--force', '--region', $Region) -AllowFailure | Out-Null

Write-Host ""
Write-Host "=== Teardown complete ===" -ForegroundColor Green
Write-Host "Local SSH keys remain in: $(Join-Path $PSScriptRoot 'keys')"
