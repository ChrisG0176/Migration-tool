param([Parameter(Mandatory = $true)][string]$Destination)
. (Join-Path $PSScriptRoot 'common.ps1')
$destinationPath = [IO.Path]::GetFullPath($Destination)
New-Item -ItemType Directory -Force -Path $destinationPath | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
foreach ($volume in @('prowintech-woodpecker-server-data', 'prowintech-woodpecker-server-config', 'prowintech-woodpecker-agent-config')) {
  $archive = Join-Path $destinationPath "$volume-$stamp.tar.gz"
  & docker run --rm -v "${volume}:/source:ro" -v "${destinationPath}:/backup" alpine:3.20 tar -czf "/backup/$(Split-Path -Leaf $archive)" -C /source .
  if ($LASTEXITCODE -ne 0) { throw "Backup failed for $volume" }
  if (-not (Test-Path -LiteralPath $archive -PathType Leaf) -or (Get-Item -LiteralPath $archive).Length -le 0) { throw "Backup archive was empty for $volume" }
}
$files = [ordered]@{}
foreach ($file in Get-ChildItem -LiteralPath $destinationPath -File -Filter "*$stamp.tar.gz") {
  $files[$file.Name] = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
}
$metadata = [ordered]@{
  timestamp = (Get-Date).ToUniversalTime().ToString('o')
  project = $ProjectName
  files = $files
}
$metadata | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $destinationPath "backup-$stamp.json") -Encoding utf8
Write-Host "Woodpecker volumes backed up to $destinationPath"
