param([Parameter(Mandatory = $true)][string]$Destination)
. (Join-Path $PSScriptRoot 'common.ps1')
$destinationPath = [IO.Path]::GetFullPath($Destination)
New-Item -ItemType Directory -Force -Path $destinationPath | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
foreach ($volume in @('prowintech-woodpecker-server-data', 'prowintech-woodpecker-server-config', 'prowintech-woodpecker-agent-config')) {
  $archive = Join-Path $destinationPath "$volume-$stamp.tar.gz"
  & docker run --rm -v "${volume}:/source:ro" -v "${destinationPath}:/backup" alpine:3.20 tar -czf "/backup/$(Split-Path -Leaf $archive)" -C /source .
  if ($LASTEXITCODE -ne 0) { throw "Backup failed for $volume" }
}
Write-Host "Woodpecker volumes backed up to $destinationPath"
