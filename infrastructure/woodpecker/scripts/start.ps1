. (Join-Path $PSScriptRoot 'common.ps1')
Invoke-WoodpeckerCompose @('up', '-d')
Invoke-WoodpeckerCompose @('ps')
