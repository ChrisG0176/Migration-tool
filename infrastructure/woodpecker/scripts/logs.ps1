param([string]$Service = '')
. (Join-Path $PSScriptRoot 'common.ps1')
$args = @('logs', '--tail', '200', '--timestamps')
if ($Service) { $args += $Service }
Invoke-WoodpeckerCompose $args
