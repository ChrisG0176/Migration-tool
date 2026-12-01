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

Invoke-Compose @('ps', '--status', 'running')
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$pgDump = Join-Path $destinationPath "postgres-$stamp.sql"
& docker compose @compose exec -T postgres sh -c 'pg_dump --format=plain --no-owner --no-privileges -U "$POSTGRES_USER" -d "$POSTGRES_DB"' | Set-Content -LiteralPath $pgDump -Encoding utf8
if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL logical backup failed.' }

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
}

$metadata = [ordered]@{
  timestamp = (Get-Date).ToUniversalTime().ToString('o')
  project = $ProjectName
  files = @(Get-ChildItem -LiteralPath $destinationPath -File | Select-Object -ExpandProperty Name)
  restore = 'Restore requires a separately approved drill against an isolated target; never overwrite production volumes from an unverified archive.'
}
$metadata | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $destinationPath "backup-$stamp.json") -Encoding utf8
Write-Host "Production backup completed in $destinationPath. Secret values were not printed."
