#requires -Version 5.1
<#
.SYNOPSIS
    Provision CivicConnect on AWS and deploy the Django + Next.js apps.

.DESCRIPTION
    Creates a single Amazon Linux 2023 EC2 instance that runs PostgreSQL,
    Gunicorn (Django), Next.js, and nginx, plus an S3 bucket for complaint
    images. An Elastic IP keeps the URL stable.

    The instance bootstraps itself from aws/user-data.sh, which is uploaded
    to S3 and downloaded at first boot.

    Requirements:
      - AWS CLI v2 authenticated with `aws login` or `aws configure`
      - Permission to create EC2, IAM, S3, and SSM resources

.EXAMPLE
    .\aws\deploy.ps1
    .\aws\deploy.ps1 -Region us-west-2 -InstanceType t3.small
    .\aws\deploy.ps1 -LoadInitialData
#>
[CmdletBinding()]
param(
    [string]$Region = "",
    [string]$InstanceType = "t3.micro",
    [string]$NamePrefix = "civicconnect",
    [string]$AdminUsername = "admin",
    [string]$AdminEmail = "admin@civicconnect.local",
    [switch]$LoadInitialData
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Invoke-Aws {
    param(
        [Parameter(Mandatory = $true)][string[]]$Arguments,
        [switch]$AllowFailure
    )
    # Native stderr becomes an ErrorRecord in PowerShell 5.1. Under
    # $ErrorActionPreference = 'Stop' that would abort before we can read
    # $LASTEXITCODE, so relax it just for this call.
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

function New-RandomString {
    param(
        [int]$Length = 24,
        [string]$Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
    )
    $bytes = New-Object byte[] $Length
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $chars = New-Object char[] $Length
    for ($i = 0; $i -lt $Length; $i++) {
        $chars[$i] = $Alphabet[$bytes[$i] % $Alphabet.Length]
    }
    return -join $chars
}

function Resolve-Region {
    param([string]$Requested)
    if ($Requested) { return $Requested.Trim() }
    $configured = Invoke-Aws -Arguments @('configure', 'get', 'region') -AllowFailure
    if ($configured.Code -eq 0 -and $configured.Text) { return $configured.Text.Trim() }
    return 'us-east-1'
}

function New-JsonFile {
    param([string]$Path, [string]$Content)
    $normalized = $Content -replace "`r`n", "`n"
    [System.IO.File]::WriteAllText($Path, $normalized, (New-Object System.Text.UTF8Encoding -ArgumentList $false))
}

function Get-RemoteBootLog {
    param(
        [string]$InstanceId,
        [string]$RegionName,
        [int]$Lines = 160
    )
    $commandId = $null
    try {
        $commandId = (Invoke-Aws -Arguments @(
            'ssm', 'send-command',
            '--region', $RegionName,
            '--instance-ids', $InstanceId,
            '--document-name', 'AWS-RunShellScript',
            '--parameters', "commands=[`"tail -n $Lines /var/log/civicconnect-boot.log`"]",
            '--query', 'Command.CommandId',
            '--output', 'text'
        ) -AllowFailure).Text
    } catch { }

    if (-not $commandId -or $commandId -eq 'None') { return $null }

    for ($attempt = 0; $attempt -lt 12; $attempt++) {
        Start-Sleep -Seconds 5
        $result = Invoke-Aws -Arguments @(
            'ssm', 'get-command-invocation',
            '--region', $RegionName,
            '--command-id', $commandId,
            '--instance-id', $InstanceId,
            '--query', '[Status,StandardOutputContent,StandardErrorContent]',
            '--output', 'json'
        ) -AllowFailure
        if ($result.Code -ne 0) { continue }
        try { $data = $result.Text | ConvertFrom-Json } catch { continue }
        if ($data[0] -in @('Success', 'Failed', 'Cancelled', 'TimedOut')) {
            return ("STDOUT:`n" + $data[1] + "`nSTDERR:`n" + $data[2])
        }
    }
    return $null
}

Write-Host ""
Write-Host "=== CivicConnect AWS deployment ===" -ForegroundColor Cyan

$awsCommand = Get-Command aws -ErrorAction SilentlyContinue
if (-not $awsCommand) {
    throw "AWS CLI not found. Install it with: winget install --exact --id Amazon.AWSCLI"
}

if ($NamePrefix -notmatch '^[a-z0-9][a-z0-9-]{1,20}$') {
    throw "NamePrefix must be 2-21 lowercase letters, digits, or hyphens."
}

$Region = Resolve-Region -Requested $Region

$identityResult = Invoke-Aws -Arguments @('sts', 'get-caller-identity', '--output', 'json') -AllowFailure
if ($identityResult.Code -ne 0) {
    throw @"
AWS credentials are not available.

Authenticate first, then re-run this script:
  aws login          # browser / console sign-in
  aws configure      # access key + secret key

Details from the CLI:
$($identityResult.Text)
"@
}

$identity = $identityResult.Text | ConvertFrom-Json
$accountId = [string]$identity.Account
$suffix = $accountId.Substring($accountId.Length - 6)

$instanceName = "$NamePrefix-server-$suffix"
$bucketName = "$NamePrefix-media-$suffix-$Region".ToLowerInvariant()
$keyName = "$NamePrefix-key-$suffix"
$sgName = "$NamePrefix-sg-$suffix"
$roleName = "$NamePrefix-ec2-role-$suffix"
$profileName = "$NamePrefix-ec2-profile-$suffix"
$eipName = "$NamePrefix-eip-$suffix"

Write-Host "Account : $accountId"
Write-Host "Region  : $Region"
Write-Host "Instance: $instanceName ($InstanceType)"
Write-Host "Bucket  : $bucketName"

$existingJson = (Invoke-Aws -Arguments @(
    'ec2', 'describe-instances',
    '--region', $Region,
    '--filters',
    "Name=tag:Name,Values=$instanceName",
    'Name=instance-state-name,Values=pending,running,stopping,stopped',
    '--query', 'Reservations[].Instances[].InstanceId',
    '--output', 'json'
)).Text
$existing = @($existingJson | ConvertFrom-Json)
if ($existing.Count -gt 0) {
    throw "Instance $instanceName already exists ($($existing -join ', ')). Run .\aws\teardown.ps1 first, or use a different -NamePrefix."
}

$tempDir = Join-Path $env:TEMP ("civicconnect-aws-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tempDir -Force | Out-Null

try {
    # ---------------------------------------------------------------- S3 ----
    Write-Host "`n--- S3 media bucket ---"
    $head = Invoke-Aws -Arguments @('s3api', 'head-bucket', '--bucket', $bucketName, '--region', $Region) -AllowFailure
    if ($head.Code -ne 0) {
        if ($Region -eq 'us-east-1') {
            Invoke-Aws -Arguments @('s3api', 'create-bucket', '--bucket', $bucketName, '--region', $Region) | Out-Null
        } else {
            Invoke-Aws -Arguments @('s3api', 'create-bucket', '--bucket', $bucketName, '--region', $Region, '--create-bucket-configuration', "LocationConstraint=$Region") | Out-Null
        }
    }

    Invoke-Aws -Arguments @(
        's3api', 'put-public-access-block',
        '--bucket', $bucketName,
        '--public-access-block-configuration', 'BlockPublicAcls=false,IgnorePublicAcls=false,BlockPublicPolicy=false,RestrictPublicBuckets=false',
        '--region', $Region
    ) | Out-Null

    $policyPath = Join-Path $tempDir 'bucket-policy.json'
    New-JsonFile -Path $policyPath -Content @"
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "PublicReadMedia",
      "Effect": "Allow",
      "Principal": "*",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::$bucketName/media/*"
    }
  ]
}
"@
    Invoke-Aws -Arguments @('s3api', 'put-bucket-policy', '--bucket', $bucketName, '--policy', "file://$policyPath", '--region', $Region) | Out-Null

    $corsPath = Join-Path $tempDir 'cors.json'
    New-JsonFile -Path $corsPath -Content @"
{
  "CORSRules": [
    {
      "AllowedHeaders": ["*"],
      "AllowedMethods": ["GET", "HEAD"],
      "AllowedOrigins": ["*"],
      "ExposeHeaders": ["ETag"],
      "MaxAgeSeconds": 3000
    }
  ]
}
"@
    Invoke-Aws -Arguments @('s3api', 'put-bucket-cors', '--bucket', $bucketName, '--cors-configuration', "file://$corsPath", '--region', $Region) | Out-Null

    # --------------------------------------------------------------- IAM ----
    Write-Host "`n--- IAM role for the instance ---"
    $trustPath = Join-Path $tempDir 'trust.json'
    New-JsonFile -Path $trustPath -Content @"
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": { "Service": "ec2.amazonaws.com" },
      "Action": "sts:AssumeRole"
    }
  ]
}
"@

    $roleResult = Invoke-Aws -Arguments @('iam', 'get-role', '--role-name', $roleName) -AllowFailure
    if ($roleResult.Code -ne 0) {
        Invoke-Aws -Arguments @('iam', 'create-role', '--role-name', $roleName, '--assume-role-policy-document', "file://$trustPath") | Out-Null
    }

    $rolePolicyPath = Join-Path $tempDir 'role-policy.json'
    New-JsonFile -Path $rolePolicyPath -Content @"
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::$bucketName/*"
    },
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket"],
      "Resource": "arn:aws:s3:::$bucketName"
    }
  ]
}
"@
    Invoke-Aws -Arguments @('iam', 'put-role-policy', '--role-name', $roleName, '--policy-name', 'CivicConnectS3', '--policy-document', "file://$rolePolicyPath") | Out-Null
    Invoke-Aws -Arguments @('iam', 'attach-role-policy', '--role-name', $roleName, '--policy-arn', 'arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore') | Out-Null

    $profileResult = Invoke-Aws -Arguments @('iam', 'get-instance-profile', '--instance-profile-name', $profileName) -AllowFailure
    if ($profileResult.Code -ne 0) {
        Invoke-Aws -Arguments @('iam', 'create-instance-profile', '--instance-profile-name', $profileName) | Out-Null
    }
    $addRole = Invoke-Aws -Arguments @('iam', 'add-role-to-instance-profile', '--instance-profile-name', $profileName, '--role-name', $roleName) -AllowFailure
    if ($addRole.Code -ne 0 -and $addRole.Text -notmatch 'already|quota|LimitExceeded') {
        throw "Could not attach the IAM role to the instance profile: $($addRole.Text)"
    }
    Start-Sleep -Seconds 5

    # ---------------------------------------------------------- SSH key ----
    Write-Host "`n--- SSH key pair ---"
    $keyDir = Join-Path $PSScriptRoot 'keys'
    if (-not (Test-Path $keyDir)) { New-Item -ItemType Directory -Path $keyDir | Out-Null }
    $pemPath = Join-Path $keyDir "$keyName.pem"

    $keyResult = Invoke-Aws -Arguments @('ec2', 'describe-key-pairs', '--key-names', $keyName, '--region', $Region) -AllowFailure
    if ($keyResult.Code -eq 0 -and -not (Test-Path $pemPath)) {
        # The key exists in AWS but the private key was lost. Create a new one.
        $keyName = "$keyName-$(Get-Date -Format 'yyyyMMddHHmmss')"
        $pemPath = Join-Path $keyDir "$keyName.pem"
        $keyResult = [pscustomobject]@{ Code = 1; Text = '' }
    }
    if ($keyResult.Code -ne 0) {
        $material = (Invoke-Aws -Arguments @('ec2', 'create-key-pair', '--key-name', $keyName, '--region', $Region, '--query', 'KeyMaterial', '--output', 'text')).Text
        $material = ($material -replace "`r`n", "`n").TrimEnd() + "`n"
        [System.IO.File]::WriteAllText($pemPath, $material, (New-Object System.Text.UTF8Encoding -ArgumentList $false))
        Write-Host "Saved private key to $pemPath"
    }

    # ---------------------------------------------------- Security group ----
    Write-Host "`n--- Security group ---"
    $vpcId = (Invoke-Aws -Arguments @('ec2', 'describe-vpcs', '--region', $Region, '--filters', 'Name=is-default,Values=true', '--query', 'Vpcs[0].VpcId', '--output', 'text')).Text
    if (-not $vpcId -or $vpcId -eq 'None') {
        throw "No default VPC found in $Region. Create a default VPC in the AWS console and re-run."
    }

    $sgResult = Invoke-Aws -Arguments @(
        'ec2', 'describe-security-groups',
        '--region', $Region,
        '--filters', "Name=group-name,Values=$sgName", "Name=vpc-id,Values=$vpcId",
        '--query', 'SecurityGroups[0].GroupId',
        '--output', 'text'
    ) -AllowFailure
    $sgId = $sgResult.Text
    if ($sgResult.Code -ne 0 -or -not $sgId -or $sgId -eq 'None') {
        $sgId = (Invoke-Aws -Arguments @(
            'ec2', 'create-security-group',
            '--region', $Region,
            '--group-name', $sgName,
            '--description', 'CivicConnect web (HTTP + SSH)',
            '--vpc-id', $vpcId,
            '--query', 'GroupId',
            '--output', 'text'
        )).Text
    }

    try { $myIp = (Invoke-RestMethod -Uri 'https://checkip.amazonaws.com' -TimeoutSec 15).Trim() } catch { $myIp = $null }
    if ($myIp) {
        $sshCidr = "$myIp/32"
    } else {
        $sshCidr = '0.0.0.0/0'
        Write-Warning "Could not detect your public IP; SSH will be open to 0.0.0.0/0."
    }

    Invoke-Aws -Arguments @('ec2', 'authorize-security-group-ingress', '--region', $Region, '--group-id', $sgId, '--protocol', 'tcp', '--port', '80', '--cidr', '0.0.0.0/0') -AllowFailure | Out-Null
    Invoke-Aws -Arguments @('ec2', 'authorize-security-group-ingress', '--region', $Region, '--group-id', $sgId, '--protocol', 'tcp', '--port', '22', '--cidr', $sshCidr) -AllowFailure | Out-Null

    # ------------------------------------------------------ Elastic IP ----
    Write-Host "`n--- Elastic IP ---"
    $addrJson = (Invoke-Aws -Arguments @('ec2', 'describe-addresses', '--region', $Region, '--filters', "Name=tag:Name,Values=$eipName", '--output', 'json')).Text
    $addresses = @($addrJson | ConvertFrom-Json)
    $allocationId = $null
    $publicIp = $null
    foreach ($address in $addresses) {
        if (-not $address.AssociationId) {
            $allocationId = $address.AllocationId
            $publicIp = $address.PublicIp
            break
        }
    }
    if (-not $allocationId) {
        $alloc = (Invoke-Aws -Arguments @(
            'ec2', 'allocate-address',
            '--region', $Region,
            '--domain', 'vpc',
            '--tag-specifications', "ResourceType=elastic-ip,Tags=[{Key=Name,Value=$eipName},{Key=Project,Value=civicconnect}]",
            '--output', 'json'
        )).Text | ConvertFrom-Json
        $allocationId = $alloc.AllocationId
        $publicIp = $alloc.PublicIp
    }
    if (-not $publicIp) { throw "Could not allocate an Elastic IP." }
    Write-Host "Public address: $publicIp"

    # ------------------------------------------------------------- AMI ----
    $amiId = (Invoke-Aws -Arguments @(
        'ssm', 'get-parameter',
        '--region', $Region,
        '--name', '/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64',
        '--query', 'Parameter.Value',
        '--output', 'text'
    )).Text
    $rootDevice = (Invoke-Aws -Arguments @('ec2', 'describe-images', '--region', $Region, '--image-ids', $amiId, '--query', 'Images[0].RootDeviceName', '--output', 'text')).Text
    if (-not $amiId -or -not $rootDevice -or $rootDevice -eq 'None') {
        throw "Could not resolve the Amazon Linux 2023 AMI."
    }

    # ---------------------------------------------------------- Bundle ----
    Write-Host "`n--- Packaging the application ---"
    $repoRoot = Split-Path $PSScriptRoot -Parent
    $backendSource = Join-Path $repoRoot 'civic-connect-backend'
    $frontendSource = Join-Path $repoRoot 'civic-connect-frontend'
    if (-not (Test-Path (Join-Path $backendSource 'manage.py'))) { throw "Backend source not found at $backendSource" }
    if (-not (Test-Path (Join-Path $frontendSource 'package.json'))) { throw "Frontend source not found at $frontendSource" }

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
    $bundleUrl = (Invoke-Aws -Arguments @('s3', 'presign', "s3://$bucketName/deploy/app.tar.gz", '--expires-in', '43200', '--region', $Region)).Text

    # --------------------------------------------------------- Secrets ----
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $secretBytes = New-Object byte[] 48
        $rng.GetBytes($secretBytes)
    } finally {
        $rng.Dispose()
    }
    $djangoSecret = [Convert]::ToBase64String($secretBytes)
    $dbPassword = New-RandomString -Length 28
    $adminPassword = 'Civic!' + (New-RandomString -Length 14)
    if ($LoadInitialData) { $loadFlag = 'true' } else { $loadFlag = 'false' }

    # ------------------------------------------------------- User data ----
    $templatePath = Join-Path $PSScriptRoot 'user-data.sh'
    if (-not (Test-Path $templatePath)) { throw "Missing $templatePath" }

    $userData = Get-Content -Raw -LiteralPath $templatePath
    $userData = $userData -replace "`r`n", "`n"

    $replacements = [ordered]@{
        '__BUCKET__'           = $bucketName
        '__REGION__'           = $Region
        '__PUBLIC_HOST__'      = $publicIp
        '__DB_NAME__'          = 'civicconnect'
        '__DB_USER__'          = 'civic'
        '__DB_PASSWORD__'      = $dbPassword
        '__LOAD_INITIAL_DATA__' = $loadFlag
        '__BUNDLE_URL__'       = $bundleUrl
        '__DJANGO_SECRET__'    = $djangoSecret
        '__ADMIN_USERNAME__'   = $AdminUsername
        '__ADMIN_EMAIL__'      = $AdminEmail
        '__ADMIN_PASSWORD__'   = $adminPassword
    }
    foreach ($key in $replacements.Keys) {
        $userData = $userData.Replace($key, [string]$replacements[$key])
    }
    if ($userData -match '__[A-Z_]+__') {
        throw "Unreplaced placeholder in user-data: $($Matches[0])"
    }

    $userDataPath = Join-Path $tempDir 'user-data.sh'
    [System.IO.File]::WriteAllText($userDataPath, $userData, (New-Object System.Text.UTF8Encoding -ArgumentList $false))

    # ----------------------------------------------------------- Launch ----
    Write-Host "`n--- Launching EC2 instance ---"
    $bdm = @"
[{"DeviceName":"$rootDevice","Ebs":{"VolumeSize":20,"VolumeType":"gp3","DeleteOnTermination":true}}]
"@

    $runResult = (Invoke-Aws -Arguments @(
        'ec2', 'run-instances',
        '--region', $Region,
        '--image-id', $amiId,
        '--instance-type', $InstanceType,
        '--key-name', $keyName,
        '--security-group-ids', $sgId,
        '--iam-instance-profile', "Name=$profileName",
        '--user-data', "file://$userDataPath",
        '--block-device-mappings', $bdm,
        '--tag-specifications', "ResourceType=instance,Tags=[{Key=Name,Value=$instanceName},{Key=Project,Value=civicconnect}]",
        '--output', 'json'
    )).Text | ConvertFrom-Json

    $instanceId = $runResult.Instances[0].InstanceId
    Write-Host "Instance ID: $instanceId"

    # Use the instance's temporary public IP for the bootstrap health check so
    # the address does not change while packages are downloading. The Elastic
    # IP is attached only after the app is healthy.
    $instancePublicIp = [string]$runResult.Instances[0].PublicIpAddress
    if (-not $instancePublicIp -or $instancePublicIp -eq 'None') {
        $instancePublicIp = (Invoke-Aws -Arguments @(
            'ec2', 'describe-instances',
            '--region', $Region,
            '--instance-ids', $instanceId,
            '--query', 'Reservations[0].Instances[0].PublicIpAddress',
            '--output', 'text'
        )).Text
    }
    if (-not $instancePublicIp -or $instancePublicIp -eq 'None') {
        throw "The instance did not receive a public IP. Check the default VPC subnet settings."
    }
    Write-Host "Temporary public IP: $instancePublicIp"

    Write-Host "Waiting for the instance to start ..."
    Invoke-Aws -Arguments @('ec2', 'wait', 'instance-running', '--region', $Region, '--instance-ids', $instanceId) | Out-Null

    # ----------------------------------------------------- Health check ----
    $healthUrl = "http://$instancePublicIp/api/health/"
    $deadline = (Get-Date).AddMinutes(40)
    $healthy = $false
    Write-Host "`nWaiting for the application to finish bootstrapping (5-20 minutes) ..."
    while ((Get-Date) -lt $deadline) {
        try {
            $response = Invoke-WebRequest -Uri $healthUrl -UseBasicParsing -TimeoutSec 10
            if ($response.StatusCode -eq 200 -and $response.Content -match '"status"\s*:\s*"ok"') {
                $healthy = $true
                break
            }
        } catch { }
        Start-Sleep -Seconds 15
        Write-Host "." -NoNewline
    }
    Write-Host ""

    if (-not $healthy) {
        Write-Warning "The application did not become healthy within 40 minutes."
        $log = Get-RemoteBootLog -InstanceId $instanceId -RegionName $Region -Lines 160
        if ($log) {
            Write-Host "--- Remote bootstrap log (tail) ---"
            Write-Host $log
        } else {
            Write-Host "Could not fetch logs via SSM yet. Try:"
            Write-Host "  ssh -i `"$pemPath`" ec2-user@$instancePublicIp 'sudo tail -n 200 /var/log/civicconnect-boot.log'"
        }
        throw "Deployment did not become healthy. Instance $instanceId is still running at http://$instancePublicIp/ for debugging."
    }

    Write-Host "`nAssociating the Elastic IP ..."
    Invoke-Aws -Arguments @('ec2', 'associate-address', '--region', $Region, '--instance-id', $instanceId, '--allocation-id', $allocationId) | Out-Null

    $eipHealthUrl = "http://$publicIp/api/health/"
    $eipHealthy = $false
    for ($attempt = 0; $attempt -lt 12; $attempt++) {
        try {
            $eipResponse = Invoke-WebRequest -Uri $eipHealthUrl -UseBasicParsing -TimeoutSec 10
            if ($eipResponse.StatusCode -eq 200) { $eipHealthy = $true; break }
        } catch { }
        Start-Sleep -Seconds 5
    }
    if (-not $eipHealthy) {
        Write-Warning "The Elastic IP health check did not pass yet; give it another minute."
    }

    Write-Host ""
    Write-Host "=== Deployment complete ===" -ForegroundColor Green
    Write-Host "Frontend : http://$publicIp/"
    Write-Host "API      : http://$publicIp/api/"
    Write-Host "Health   : http://$publicIp/api/health/"
    Write-Host "Admin    : http://$publicIp/admin/"
    Write-Host ""
    Write-Host "Admin user     : $AdminUsername"
    Write-Host "Admin password : $adminPassword"
    Write-Host ""
    Write-Host "Instance : $instanceId ($InstanceType, $Region)"
    Write-Host "Bucket   : s3://$bucketName"
    Write-Host "SSH      : ssh -i `"$pemPath`" ec2-user@$publicIp"
    Write-Host "Logs     : ssh -i `"$pemPath`" ec2-user@$publicIp 'sudo tail -f /var/log/civicconnect-boot.log'"
    Write-Host "Teardown : .\aws\teardown.ps1"
    Write-Host ""
    Write-Host "Notes:"
    Write-Host " - This deployment is HTTP only. Add a domain and TLS before real use."
    Write-Host " - Change the admin password after the first login."
    Write-Host " - Estimated cost: ~`$10-13/month for t3.micro + 20 GB EBS + public IPv4."
    Write-Host "   A new AWS account's free tier may cover most of this."
}
finally {
    if (Test-Path $tempDir) {
        Remove-Item -Recurse -Force $tempDir -ErrorAction SilentlyContinue
    }
}
