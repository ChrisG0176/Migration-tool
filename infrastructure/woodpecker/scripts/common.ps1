$ErrorActionPreference = 'Stop'
$ScriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$WoodpeckerRoot = Split-Path -Parent $ScriptRoot
$ComposeFile = Join-Path $WoodpeckerRoot 'docker-compose.yml'
$EnvFile = Join-Path $WoodpeckerRoot '.env'
$ProjectName = 'prowintech-woodpecker'

function Invoke-WoodpeckerCompose {
  param([Parameter(Mandatory = $true)][string[]]$Arguments)
  if (-not (Test-Path -LiteralPath $ComposeFile)) { throw "Missing dedicated Compose file: $ComposeFile" }
  $composeArgs = @('--project-name', $ProjectName, '--file', $ComposeFile)
  if (Test-Path -LiteralPath $EnvFile) { $composeArgs += @('--env-file', $EnvFile) }
  & docker compose @composeArgs @Arguments
  if ($LASTEXITCODE -ne 0) { throw "docker compose failed with exit code $LASTEXITCODE" }
}
