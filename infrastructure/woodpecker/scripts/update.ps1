param([switch]$Pull)

. (Join-Path $PSScriptRoot 'common.ps1')

if ($Pull) {
  Invoke-WoodpeckerCompose @('pull')
}

Invoke-WoodpeckerCompose @('up', '-d', '--no-build')
Invoke-WoodpeckerCompose @('ps')
Write-Host 'Woodpecker update completed without removing persistent volumes.'
