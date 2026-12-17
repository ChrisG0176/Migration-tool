[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Destination,
  [string]$EnvFile = '.env.production',
  [string]$ComposeFile = 'docker-compose.prod.yml',
  [string]$ProjectName = 'prowintech-migration-suite-prod'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$destinationPath = [IO.Path]::GetFullPath((Join-Path $root $Destination))
$envPath = [IO.Path]::GetFullPath((Join-Path $root $EnvFile))
$composePath = [IO.Path]::GetFullPath((Join-Path $root $ComposeFile))
if (-not (Test-Path -LiteralPath $envPath -PathType Leaf)) { throw "Environment file not found: $EnvFile" }
if (-not (Test-Path -LiteralPath $composePath -PathType Leaf)) { throw "Compose file not found: $ComposeFile" }
New-Item -ItemType Directory -Force -Path $destinationPath | Out-Null

$compose = @('--project-name', $ProjectName, '--env-file', $envPath, '--file', $composePath)
function Invoke-Compose([string[]]$Arguments) {
  & docker compose @compose @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Docker Compose command failed: $($Arguments -join ' ')" }
}

$requiredServices = @('postgres', 'minio', 'keycloak')
$runningServices = @(& docker compose @compose ps --status running --services)
if ($LASTEXITCODE -ne 0) { throw 'Could not inspect running production services.' }
foreach ($service in $requiredServices) {
  if ($runningServices -notcontains $service) { throw "Required service is not running: $service" }
}
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$pgDump = Join-Path $destinationPath "postgres-$stamp.sql"
& docker compose @compose exec -T postgres sh -c 'pg_dump --format=plain --no-owner --no-privileges -U "$POSTGRES_USER" -d "$POSTGRES_DB"' | Set-Content -LiteralPath $pgDump -Encoding utf8
if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL logical backup failed.' }
if (-not (Test-Path -LiteralPath $pgDump -PathType Leaf) -or (Get-Item -LiteralPath $pgDump).Length -le 0) { throw 'PostgreSQL logical backup was empty.' }

foreach ($spec in @(
  @{ Service = 'minio'; Destination = '/data'; Name = "minio-$stamp.tar.gz" },
  @{ Service = 'keycloak'; Destination = '/opt/keycloak/data'; Name = "keycloak-$stamp.tar.gz" }
)) {
  $container = (& docker compose @compose ps -q $spec.Service).Trim()
  if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($container)) { throw "Could not resolve running container for $($spec.Service)." }
  $volume = (& docker inspect --format "{{range .Mounts}}{{if eq .Destination '$($spec.Destination)'}}{{.Name}}{{end}}{{end}}" $container).Trim()
  if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($volume)) { throw "Could not resolve the data volume for $($spec.Service)." }
  & docker run --rm -v "${volume}:/source:ro" -v "${destinationPath}:/backup" alpine:3.20 tar -czf "/backup/$($spec.Name)" -C /source .
  if ($LASTEXITCODE -ne 0) { throw "Volume backup failed for $($spec.Service)." }
  $archivePath = Join-Path $destinationPath $spec.Name
  if (-not (Test-Path -LiteralPath $archivePath -PathType Leaf) -or (Get-Item -LiteralPath $archivePath).Length -le 0) { throw "Volume backup was empty for $($spec.Service)." }
}

$files = @(Get-ChildItem -LiteralPath $destinationPath -File | Where-Object { $_.Name -notlike 'backup-*.json' })
$checksums = [ordered]@{}
foreach ($file in $files) { $checksums[$file.Name] = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
$metadata = [ordered]@{
  timestamp = (Get-Date).ToUniversalTime().ToString('o')
  project = $ProjectName
  files = $checksums
  restore = 'Restore requires a separately approved drill against an isolated target; never overwrite production volumes from an unverified archive.'
}
$metadata | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $destinationPath "backup-$stamp.json") -Encoding utf8
Write-Host "Production backup completed in $destinationPath. Secret values were not printed."
