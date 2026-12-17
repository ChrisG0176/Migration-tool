param(
  [Parameter(Mandatory = $true)][string]$Source,
  [switch]$ConfirmRestore
)

. (Join-Path $PSScriptRoot 'common.ps1')

if (-not $ConfirmRestore) {
  throw 'Restore is destructive. Re-run with -ConfirmRestore after stopping the dedicated Woodpecker project.'
}

$sourcePath = [IO.Path]::GetFullPath($Source)
if (-not (Test-Path -LiteralPath $sourcePath -PathType Container)) {
  throw "Backup directory not found: $sourcePath"
}

$metadataFiles = @(Get-ChildItem -LiteralPath $sourcePath -Filter 'backup-*.json' -File | Sort-Object LastWriteTime -Descending)
if ($metadataFiles.Count -eq 0) { throw 'No backup manifest found; refusing to restore unverified archives.' }
$metadataFile = $metadataFiles[0]
try { $metadata = Get-Content -Raw -LiteralPath $metadataFile.FullName | ConvertFrom-Json -AsHashtable } catch { throw "Backup manifest is invalid: $($metadataFile.Name)" }
if ($metadata.project -ne 'prowintech-woodpecker' -or $null -eq $metadata.files) { throw "Backup manifest is not for the dedicated Woodpecker project: $($metadataFile.Name)" }
foreach ($entry in $metadata.files.GetEnumerator()) {
  if ($entry.Key -notmatch '^prowintech-woodpecker-(server-data|server-config|agent-config)-\d{8}-\d{6}\.tar\.gz$') { throw "Manifest contains an invalid archive name: $($entry.Key)" }
  $archivePath = Join-Path $sourcePath $entry.Key
  if (-not (Test-Path -LiteralPath $archivePath -PathType Leaf)) { throw "Manifest archive is missing: $($entry.Key)" }
  $actualHash = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actualHash -ne ([string]$entry.Value).ToLowerInvariant()) { throw "Checksum mismatch for archive: $($entry.Key)" }
}

$selectedArchives = @{}
foreach ($volume in @('prowintech-woodpecker-server-data', 'prowintech-woodpecker-server-config', 'prowintech-woodpecker-agent-config')) {
  $archives = @($metadata.files.Keys | Where-Object { $_ -like "$volume-*.tar.gz" } | Sort-Object -Descending)
  if ($archives.Count -eq 0) { throw "Manifest contains no archive for $volume" }
  $selectedArchives[$volume] = $archives[0]
}

Invoke-WoodpeckerCompose @('down')

foreach ($volume in @('prowintech-woodpecker-server-data', 'prowintech-woodpecker-server-config', 'prowintech-woodpecker-agent-config')) {
  $archive = $selectedArchives[$volume]
  & docker volume create $volume | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Could not create or inspect volume $volume" }
  & docker run --rm -v "${volume}:/target" -v "${sourcePath}:/backup:ro" alpine:3.20 sh -c "rm -rf /target/* /target/.[!.]* /target/..?*; tar -xzf /backup/$archive -C /target"
  if ($LASTEXITCODE -ne 0) { throw "Restore failed for $volume" }
}

Write-Host "Woodpecker volumes restored from $sourcePath"
Write-Host 'Start the dedicated project with scripts/start.ps1 after reviewing the restored state.'
