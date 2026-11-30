. (Join-Path $PSScriptRoot 'common.ps1')
Invoke-WoodpeckerCompose @('ps')
try { Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:8000/healthz' | Select-Object StatusCode, StatusDescription | Format-Table } catch { Write-Warning "Woodpecker UI health request failed: $($_.Exception.Message)" }
