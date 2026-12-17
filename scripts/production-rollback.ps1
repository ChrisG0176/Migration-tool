[CmdletBinding(SupportsShouldProcess)]
param(
  [Parameter(Mandatory = $true)][string]$ReleaseReference,
  [Parameter(Mandatory = $true)][switch]$ConfirmRollback,
  [string]$EnvFile = '.env.production',
  [string]$ComposeFile = 'docker-compose.prod.yml',
  [string]$ProjectName = 'prowintech-migration-suite-prod',
  [string]$ReleaseManifest = 'artifacts/release/image-manifest.txt',
  [string]$AuditDirectory = 'artifacts/production-deployments'
)

$ErrorActionPreference = 'Stop'
if (-not $ConfirmRollback) { throw 'Rollback changes running services. Re-run with -ConfirmRollback after an authorised rollback decision.' }
if ($ReleaseReference -notmatch '^[0-9a-fA-F]{40,64}$') { throw 'ReleaseReference must be the 40-64 character Git commit SHA recorded in the release digest manifest.' }

$root = Split-Path -Parent $PSScriptRoot
$envPath = [IO.Path]::GetFullPath((Join-Path $root $EnvFile))
$composePath = [IO.Path]::GetFullPath((Join-Path $root $ComposeFile))
$manifestPath = [IO.Path]::GetFullPath((Join-Path $root $ReleaseManifest))
$auditPath = [IO.Path]::GetFullPath((Join-Path $root $AuditDirectory))
$preflightPath = [IO.Path]::GetFullPath((Join-Path $root 'scripts/production-preflight.ps1'))
if (-not (Test-Path -LiteralPath $envPath -PathType Leaf)) { throw "Environment file not found: $EnvFile" }
if (-not (Test-Path -LiteralPath $composePath -PathType Leaf)) { throw "Compose file not found: $ComposeFile" }
if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) { throw "Release digest manifest not found: $ReleaseManifest" }
if (-not (Test-Path -LiteralPath $preflightPath -PathType Leaf)) { throw 'Production preflight script is missing.' }

$manifestLines = Get-Content -LiteralPath $manifestPath
$manifest = $manifestLines -join "`n"
$values = @{}
foreach ($line in Get-Content -LiteralPath $envPath) {
  if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') { $values[$Matches[1]] = $Matches[2].Trim().Trim("'").Trim('"') }
}
if (-not $values.ContainsKey('IMAGE_REPOSITORY_PREFIX') -or $values.IMAGE_REPOSITORY_PREFIX -notmatch '^[A-Za-z0-9._/-]+$') { throw 'IMAGE_REPOSITORY_PREFIX is missing or invalid in the production environment.' }
if (-not ($manifestLines -contains ('release=' + $ReleaseReference))) { throw 'Release digest manifest does not match the requested rollback SHA.' }
$manifestImages = @{}
foreach ($line in $manifestLines) {
  if ($line -match '^image=(\S+)\s+id=\S+\s+repoDigests=(.+)$') { $manifestImages[$Matches[1]] = $Matches[2] }
}
$services = @('gateway','discovery','topology','migration','dns','ad-migration','vm-migration','cloud-migration','install-wizard','ai-runbook','troubleshoot','reports','auth','hyperv-migration','standalone-migration','validation','risk-analysis','dependency','planning','migration-center','web')
foreach ($service in $services) {
  $expectedImage = "$($values.IMAGE_REPOSITORY_PREFIX)-$service`:$ReleaseReference"
  if (-not $manifestImages.ContainsKey($expectedImage) -or $manifestImages[$expectedImage] -notmatch 'sha256:') { throw "Release digest manifest has no immutable digest for: $service" }
}

# Reuse the centralized fail-closed gate before preparing any rollback state.
# Run it in a child PowerShell process because the preflight script exits nonzero
# on findings; no Compose mutation occurs until it passes.
& pwsh -NoLogo -NoProfile -File $preflightPath -EnvFile $EnvFile -ComposeFile $ComposeFile -ProjectName $ProjectName -ReleaseManifest $ReleaseManifest -ImageTag $ReleaseReference -NonDestructive
if ($LASTEXITCODE -ne 0) { throw 'Production preflight failed; rollback was not attempted.' }

$lines = Get-Content -LiteralPath $envPath
$updated = foreach ($line in $lines) {
  if ($line -match '^\s*IMAGE_TAG=') { "IMAGE_TAG=$ReleaseReference" } else { $line }
}
$tempEnv = Join-Path ([IO.Path]::GetTempPath()) ("pwt-production-rollback-{0}.env" -f ([guid]::NewGuid().ToString('N')))
try {
  Set-Content -LiteralPath $tempEnv -Value $updated -Encoding utf8
  foreach ($service in $services) {
    & docker manifest inspect "$($values.IMAGE_REPOSITORY_PREFIX)-$service`:$ReleaseReference" *> $null
    if ($LASTEXITCODE -ne 0) { throw "The requested release image for $service was not found in the registry. No deployment was changed." }
  }
  & docker compose --project-name $ProjectName --env-file $tempEnv --file $composePath config --quiet 2>$null
  if ($LASTEXITCODE -ne 0) { throw 'Rollback Compose configuration did not validate. No deployment was changed.' }
  if ($PSCmdlet.ShouldProcess($ProjectName, "redeploy immutable release $ReleaseReference")) {
    New-Item -ItemType Directory -Force -Path $auditPath | Out-Null
    $audit = [ordered]@{ timestamp = (Get-Date).ToUniversalTime().ToString('o'); project = $ProjectName; releaseReference = $ReleaseReference; operator = $env:USERNAME; databaseSchemaDowngrade = $false }
    $audit | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $auditPath ("rollback-{0}.json" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))) -Encoding utf8
    & docker compose --project-name $ProjectName --env-file $tempEnv --file $composePath up -d --no-build
    if ($LASTEXITCODE -ne 0) { throw 'Rollback deployment failed.' }
    $statusJson = & docker compose --project-name $ProjectName --env-file $tempEnv --file $composePath ps --all --format json
    if ($LASTEXITCODE -ne 0) { throw 'Rollback health/status verification failed.' }
    $statusRows = @($statusJson | ConvertFrom-Json)
    if ($statusRows.Count -eq 0) { throw 'Rollback health/status verification returned no services.' }
    $notRunning = @($statusRows | Where-Object { $_.State -notmatch '^running$' })
    $notHealthy = @($statusRows | Where-Object { $_.Health -and $_.Health -notmatch '^healthy$' })
    if ($notRunning.Count -gt 0) { throw "Rollback left non-running services: $($notRunning.Name -join ', ')" }
    if ($notHealthy.Count -gt 0) { throw "Rollback left unhealthy services: $($notHealthy.Name -join ', ')" }
    $statusRows | Format-Table Name, State, Health | Out-String | Write-Host
    Write-Host 'Rollback completed. Database schemas were not downgraded and persistent data was not removed.'
  }
}
finally { Remove-Item -LiteralPath $tempEnv -Force -ErrorAction SilentlyContinue }
