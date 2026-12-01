[CmdletBinding()]
param(
  [string]$EnvFile = '.env.production',
  [string]$ComposeFile = 'docker-compose.prod.yml',
  [string]$ProjectName = 'prowintech-migration-suite-prod',
  [switch]$NonDestructive
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$envPath = [IO.Path]::GetFullPath((Join-Path $root $EnvFile))
$composePath = [IO.Path]::GetFullPath((Join-Path $root $ComposeFile))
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

$required = @(
  'PWT_MS_CREDENTIAL_MASTER_KEY', 'PWT_MS_DB_NAME', 'PWT_MS_DB_USER', 'PWT_MS_DB_PASS',
  'PWT_MS_REDIS_PASSWORD', 'PWT_MS_MINIO_USER', 'PWT_MS_MINIO_PASSWORD',
  'PWT_MS_KEYCLOAK_ADMIN_USER', 'PWT_MS_KEYCLOAK_ADMIN_PASSWORD', 'PWT_MS_KEYCLOAK_HOSTNAME',
  'PWT_MS_KEYCLOAK_ISSUER', 'PWT_MS_KEYCLOAK_JWKS_URI', 'PWT_MS_INTERNAL_AUTH_SECRET',
  'PWT_MS_CORS_ORIGINS', 'PWT_MS_WEB_PUBLIC_URL', 'PWT_MS_GATEWAY_PUBLIC_URL',
  'PWT_MS_KEYCLOAK_PUBLIC_URL', 'PWT_MS_GRAFANA_PASSWORD', 'IMAGE_TAG'
)
foreach ($name in $required) {
  if (-not $values.ContainsKey($name) -or [string]::IsNullOrWhiteSpace($values[$name])) { Fail "Required setting is missing: $name" }
}

if ($values.ContainsKey('IMAGE_TAG') -and ($values.IMAGE_TAG -eq 'latest' -or $values.IMAGE_TAG -match '[\s:]')) { Fail 'IMAGE_TAG must be an immutable release tag or digest, never latest.' }
foreach ($urlName in @('PWT_MS_WEB_PUBLIC_URL','PWT_MS_GATEWAY_PUBLIC_URL','PWT_MS_KEYCLOAK_PUBLIC_URL','PWT_MS_KEYCLOAK_ISSUER','PWT_MS_KEYCLOAK_JWKS_URI')) {
  if ($values.ContainsKey($urlName) -and $values[$urlName] -notmatch '^https://') { Fail "$urlName must use HTTPS for production." }
}

$dockerAvailable = $null -ne (Get-Command docker -ErrorAction SilentlyContinue)
if ($dockerAvailable) { Pass 'Docker CLI is available.' } else { Fail 'Docker CLI is unavailable.' }
if ($dockerAvailable -and (Test-Path -LiteralPath $composePath) -and (Test-Path -LiteralPath $envPath)) {
  & docker compose --project-name $ProjectName --env-file $envPath --file $composePath config --quiet 2>$null
  if ($LASTEXITCODE -eq 0) { Pass 'Production Compose configuration validates.' } else { Fail 'Production Compose configuration did not validate.' }
}

if (Test-Path -LiteralPath $composePath) {
  if ((Get-Content -Raw -LiteralPath $composePath) -match '(?i)(image:|IMAGE_TAG).*latest') { Fail 'Production Compose contains a mutable latest image reference.' } else { Pass 'Production Compose has no latest image reference.' }
}

if (-not $NonDestructive -and $failures.Count -eq 0) {
  & npm run migrate:validate --prefix $root
  if ($LASTEXITCODE -eq 0) { Pass 'Migration registry validation passed.' } else { Fail 'Migration registry validation failed.' }
}
elseif ($NonDestructive) { Write-Host 'Non-destructive mode: migrations, registry, DNS, TLS endpoints, and runtime health were not changed.' }

if ($failures.Count -gt 0) { Write-Host "Preflight failed with $($failures.Count) finding(s). No deployment was performed."; exit 1 }
Write-Host 'Production preflight passed.'
