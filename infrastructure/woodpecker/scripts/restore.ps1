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

Invoke-WoodpeckerCompose @('down')

foreach ($volume in @('prowintech-woodpecker-server-data', 'prowintech-woodpecker-server-config', 'prowintech-woodpecker-agent-config')) {
  $archives = @(Get-ChildItem -LiteralPath $sourcePath -Filter "$volume-*.tar.gz" -File | Sort-Object LastWriteTime -Descending)
  if ($archives.Count -eq 0) { throw "No backup archive found for $volume in $sourcePath" }
  $archive = $archives[0]
  & docker volume create $volume | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Could not create or inspect volume $volume" }
  & docker run --rm -v "${volume}:/target" -v "${sourcePath}:/backup:ro" alpine:3.20 sh -c "rm -rf /target/* /target/.[!.]* /target/..?*; tar -xzf /backup/$($archive.Name) -C /target"
  if ($LASTEXITCODE -ne 0) { throw "Restore failed for $volume" }
}

Write-Host "Woodpecker volumes restored from $sourcePath"
Write-Host 'Start the dedicated project with scripts/start.ps1 after reviewing the restored state.'
