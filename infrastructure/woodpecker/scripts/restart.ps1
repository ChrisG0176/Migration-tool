. (Join-Path $PSScriptRoot 'common.ps1')
Invoke-WoodpeckerCompose @('restart')
Invoke-WoodpeckerCompose @('ps')
