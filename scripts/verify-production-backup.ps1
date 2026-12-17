[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Source,
  [string]$Manifest
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$sourcePath = [IO.Path]::GetFullPath($Source)
if (-not (Test-Path -LiteralPath $sourcePath -PathType Container)) { throw "Backup directory not found: $Source" }

if ([string]::IsNullOrWhiteSpace($Manifest)) {
  $manifestFile = @(Get-ChildItem -LiteralPath $sourcePath -Filter 'backup-*.json' -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1)
  if ($manifestFile.Count -eq 0) { throw 'No backup manifest found.' }
  $manifestPath = $manifestFile[0].FullName
} else {
  $manifestPath = [IO.Path]::GetFullPath((Join-Path $sourcePath $Manifest))
  if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) { throw "Backup manifest not found: $Manifest" }
}

try { $metadata = Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json -AsHashtable } catch { throw "Backup manifest is invalid: $([IO.Path]::GetFileName($manifestPath))" }
if ($metadata.project -ne 'prowintech-migration-suite-prod') { throw 'Backup manifest belongs to a different Compose project.' }
if ($null -eq $metadata.files -or $metadata.files.Count -eq 0) { throw 'Backup manifest contains no file checksums.' }

$expected = @('postgres', 'minio', 'keycloak')
$seen = @{}
foreach ($entry in $metadata.files.GetEnumerator()) {
  if ($entry.Key -notmatch '^(postgres-\d{8}-\d{6}\.sql|minio-\d{8}-\d{6}\.tar\.gz|keycloak-\d{8}-\d{6}\.tar\.gz)$') { throw "Manifest contains an invalid backup filename: $($entry.Key)" }
  $kind = $Matches[1]
  $seen[$kind] = $true
  $filePath = Join-Path $sourcePath $entry.Key
  if (-not (Test-Path -LiteralPath $filePath -PathType Leaf)) { throw "Backup file is missing: $($entry.Key)" }
  if ((Get-Item -LiteralPath $filePath).Length -le 0) { throw "Backup file is empty: $($entry.Key)" }
  $actual = (Get-FileHash -LiteralPath $filePath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne ([string]$entry.Value).ToLowerInvariant()) { throw "Checksum mismatch: $($entry.Key)" }
}
foreach ($kind in $expected) { if (-not $seen.ContainsKey($kind)) { throw "Backup manifest is missing the required $kind artifact." } }

Write-Host "Backup manifest verified: $([IO.Path]::GetFileName($manifestPath))"
Write-Host "Verified artifacts: $($metadata.files.Count); secret values were not read or printed."
