[CmdletBinding()]
param(
  [string]$EnvFile = '.env.production',
  [string]$ComposeFile = 'docker-compose.prod.yml',
  [string]$ProjectName = 'prowintech-migration-suite-prod',
  [string]$ReleaseManifest = 'artifacts/release/image-manifest.txt',
  [string]$ImageTag,
  [switch]$NonDestructive
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$envPath = [IO.Path]::GetFullPath((Join-Path $root $EnvFile))
$composePath = [IO.Path]::GetFullPath((Join-Path $root $ComposeFile))
$manifestPath = [IO.Path]::GetFullPath((Join-Path $root $ReleaseManifest))
$failures = [System.Collections.Generic.List[string]]::new()

function Fail([string]$Message) { [void]$failures.Add($Message); Write-Host "FAIL: $Message" -ForegroundColor Red }
function Pass([string]$Message) { Write-Host "PASS: $Message" -ForegroundColor Green }

if (-not (Test-Path -LiteralPath $envPath -PathType Leaf)) { Fail "Production environment file is missing: $EnvFile" }
if (-not (Test-Path -LiteralPath $composePath -PathType Leaf)) { Fail "Production Compose file is missing: $ComposeFile" }

$values = @{}
if (Test-Path -LiteralPath $envPath -PathType Leaf) {
  foreach ($line in Get-Content -LiteralPath $envPath) {
    if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') { $values[$Matches[1]] = $Matches[2].Trim().Trim("'").Trim('"') }
  }
}

# A deployment must preflight the exact release reference it will deploy. The
# protected deployment pipeline passes this explicitly so a stale IMAGE_TAG in
# .env.production cannot validate one release while Compose deploys another.
if (-not [string]::IsNullOrWhiteSpace($ImageTag)) { $values['IMAGE_TAG'] = $ImageTag }

$required = @(
  'PWT_MS_CREDENTIAL_MASTER_KEY', 'PWT_MS_DB_NAME', 'PWT_MS_DB_USER', 'PWT_MS_DB_PASS',
  'PWT_MS_REDIS_PASSWORD', 'PWT_MS_MINIO_USER', 'PWT_MS_MINIO_PASSWORD',
  'PWT_MS_KEYCLOAK_ADMIN_USER', 'PWT_MS_KEYCLOAK_ADMIN_PASSWORD', 'PWT_MS_KEYCLOAK_HOSTNAME',
  'PWT_MS_KEYCLOAK_ISSUER', 'PWT_MS_KEYCLOAK_JWKS_URI', 'PWT_MS_INTERNAL_AUTH_SECRET',
  'PWT_MS_CORS_ORIGINS', 'PWT_MS_WEB_PUBLIC_URL', 'PWT_MS_GATEWAY_PUBLIC_URL',
  'PWT_MS_KEYCLOAK_PUBLIC_URL', 'PWT_MS_GRAFANA_PASSWORD', 'IMAGE_TAG', 'IMAGE_REPOSITORY_PREFIX'
)
foreach ($name in $required) {
  if (-not $values.ContainsKey($name) -or [string]::IsNullOrWhiteSpace($values[$name])) { Fail "Required setting is missing: $name" }
  elseif ($values[$name] -match '(?i)^(change[-_ ]?me|replace[-_ ]?me|todo|example|placeholder|validation-only|your[-_].*)$') { Fail "Required setting is still a placeholder: $name" }
}

if ($values.ContainsKey('IMAGE_TAG') -and $values.IMAGE_TAG -notmatch '^[0-9a-fA-F]{40,64}$') { Fail 'IMAGE_TAG must be the 40-64 character Git commit SHA.' }
if ($values.ContainsKey('IMAGE_REPOSITORY_PREFIX')) {
  if ($values.IMAGE_REPOSITORY_PREFIX -match '(?i)^change_me_') { Fail 'IMAGE_REPOSITORY_PREFIX is still a placeholder.' }
  elseif ($values.IMAGE_REPOSITORY_PREFIX -notmatch '^[A-Za-z0-9._/-]+$') { Fail 'IMAGE_REPOSITORY_PREFIX contains invalid characters.' }
}
foreach ($urlName in @('PWT_MS_WEB_PUBLIC_URL','PWT_MS_GATEWAY_PUBLIC_URL','PWT_MS_KEYCLOAK_PUBLIC_URL','PWT_MS_KEYCLOAK_ISSUER','PWT_MS_KEYCLOAK_JWKS_URI')) {
  if ($values.ContainsKey($urlName) -and $values[$urlName] -notmatch '^https://') { Fail "$urlName must use HTTPS for production." }
}

$dockerAvailable = $null -ne (Get-Command docker -ErrorAction SilentlyContinue)
$dockerRuntimeAvailable = $false
if ($dockerAvailable) {
  Pass 'Docker CLI is available.'
  & docker info *> $null
  if ($LASTEXITCODE -eq 0) {
    $dockerRuntimeAvailable = $true
    Pass 'Docker daemon/API is available.'
  } else {
    Fail 'Docker daemon/API is unavailable.'
  }
} else { Fail 'Docker CLI is unavailable.' }
if ($dockerAvailable -and (Test-Path -LiteralPath $composePath) -and (Test-Path -LiteralPath $envPath)) {
  & docker compose --project-name $ProjectName --env-file $envPath --file $composePath config --quiet 2>$null
  if ($LASTEXITCODE -eq 0) { Pass 'Production Compose configuration validates.' } else { Fail 'Production Compose configuration did not validate.' }
}

if (Test-Path -LiteralPath $composePath) {
  if ((Get-Content -Raw -LiteralPath $composePath) -match '(?i)(image:|IMAGE_TAG).*latest') { Fail 'Production Compose contains a mutable latest image reference.' } else { Pass 'Production Compose has no latest image reference.' }
}

$services = @('gateway','discovery','topology','migration','dns','ad-migration','vm-migration','cloud-migration','install-wizard','ai-runbook','troubleshoot','reports','auth','hyperv-migration','standalone-migration','validation','risk-analysis','dependency','planning','migration-center','web')
if ($failures.Count -eq 0 -and $values.ContainsKey('IMAGE_TAG') -and -not [string]::IsNullOrWhiteSpace($values.IMAGE_TAG) -and $dockerRuntimeAvailable) {
  $registryFailures = 0
  foreach ($service in $services) {
    $image = "$($values.IMAGE_REPOSITORY_PREFIX)-$service`:$($values.IMAGE_TAG)"
    & docker manifest inspect $image *> $null
    if ($LASTEXITCODE -ne 0) { $registryFailures++; Fail "Registry image is unavailable: $service" }
  }
  if ($registryFailures -eq 0) { Pass 'All production application images are available in the registry.' }
}

if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
  Fail "Release digest manifest is missing: $ReleaseManifest"
}
else {
  $manifestLines = Get-Content -LiteralPath $manifestPath
  $manifest = $manifestLines -join "`n"
  if (-not ($manifestLines -contains ('release=' + [string]$values.IMAGE_TAG))) { Fail 'Release digest manifest does not match IMAGE_TAG.' }
  $manifestImages = @{}
  foreach ($line in $manifestLines) {
    if ($line -match '^image=(\S+)\s+id=\S+\s+repoDigests=(.+)$') { $manifestImages[$Matches[1]] = $Matches[2] }
  }
  foreach ($service in $services) {
    $expectedImage = "$($values.IMAGE_REPOSITORY_PREFIX)-$service`:$($values.IMAGE_TAG)"
    if (-not $manifestImages.ContainsKey($expectedImage) -or $manifestImages[$expectedImage] -notmatch 'sha256:') { Fail "Release digest manifest has no immutable digest for: $service" }
  }
  if ($failures.Count -eq 0) { Pass 'Release digest manifest matches the requested immutable release.' }
}

$monitoringFiles = @(
  (Join-Path $root 'infrastructure/prometheus/prometheus.yml'),
  (Join-Path $root 'infrastructure/prometheus/rules/pwt-workers.yml'),
  (Join-Path $root 'infrastructure/grafana/provisioning/dashboards/netforge-overview.json')
)
foreach ($file in $monitoringFiles) {
  if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { Fail "Monitoring configuration is missing: $([IO.Path]::GetRelativePath($root, $file))" }
}
$monitoringMissing = @($monitoringFiles | Where-Object { -not (Test-Path -LiteralPath $_ -PathType Leaf) })
if ($monitoringMissing.Count -eq 0) { Pass 'Prometheus rules and Grafana dashboard configuration are present.' }

$proxyConfig = Join-Path $root 'infrastructure/nginx/conf.d/prowintech.conf'
if (-not (Test-Path -LiteralPath $proxyConfig -PathType Leaf)) { Fail 'TLS reverse-proxy configuration is missing.' }
elseif ((Get-Content -Raw -LiteralPath $proxyConfig) -notmatch 'ssl_certificate') { Fail 'TLS reverse-proxy configuration has no certificate directives.' }
else { Pass 'TLS reverse-proxy configuration is present; certificate material remains host-managed.' }

if (-not (Test-Path -LiteralPath (Join-Path $root 'scripts/backup-production.ps1') -PathType Leaf) -and
    -not (Test-Path -LiteralPath (Join-Path $root 'scripts/backup-production.sh') -PathType Leaf) -and
    -not (Test-Path -LiteralPath (Join-Path $root 'infrastructure/backup') -PathType Container)) {
  Fail 'Production backup configuration or automation is missing.'
}
else { Pass 'Production backup configuration is present.' }

foreach ($urlName in @('PWT_MS_WEB_PUBLIC_URL','PWT_MS_GATEWAY_PUBLIC_URL','PWT_MS_KEYCLOAK_PUBLIC_URL')) {
  if ($values.ContainsKey($urlName) -and -not [string]::IsNullOrWhiteSpace($values[$urlName])) {
    try {
      $uri = [Uri]$values[$urlName]
      if ($uri.Scheme -ne 'https') { Fail "$urlName must use HTTPS for production." }
      elseif ($uri.Host -notin @('localhost','127.0.0.1')) {
        if (Get-Command Resolve-DnsName -ErrorAction SilentlyContinue) {
          Resolve-DnsName -Name $uri.Host -ErrorAction Stop | Out-Null
          Pass "DNS resolves for $urlName."
        } else { Fail "DNS resolver is unavailable; cannot verify $urlName." }
      }
    } catch { Fail "$urlName is not a valid HTTPS URL or DNS lookup failed." }
  }
}

if ($failures.Count -eq 0) {
  & npm run migrate:validate --prefix $root
  if ($LASTEXITCODE -eq 0) { Pass 'Migration registry validation passed.' } else { Fail 'Migration registry validation failed.' }
}
elseif ($NonDestructive) { Write-Host 'Non-destructive mode: migrations, registry, DNS, TLS endpoints, and runtime health were not changed.' }

if ($failures.Count -gt 0) { Write-Host "Preflight failed with $($failures.Count) finding(s). No deployment was performed."; exit 1 }
Write-Host 'Production preflight passed.'
