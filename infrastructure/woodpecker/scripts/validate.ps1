. (Join-Path $PSScriptRoot 'common.ps1')
docker version | Out-Host
docker compose version | Out-Host
Invoke-WoodpeckerCompose @('config')
Write-Host 'Woodpecker Compose configuration is valid.'
