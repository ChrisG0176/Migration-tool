. (Join-Path $PSScriptRoot 'common.ps1')

if (-not (Test-Path -LiteralPath $EnvFile)) {
  throw "Missing $EnvFile. Copy .env.example to .env and configure real GitHub OAuth credentials; startup is intentionally fail-closed."
}

$values = @{}
foreach ($line in Get-Content -LiteralPath $EnvFile) {
  if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') { $values[$matches[1]] = $matches[2] }
}

if (-not $values['WOODPECKER_AGENT_SECRET']) {
  $secret = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
  $updated = Get-Content -LiteralPath $EnvFile | ForEach-Object {
    if ($_ -match '^WOODPECKER_AGENT_SECRET=') { "WOODPECKER_AGENT_SECRET=$secret" } else { $_ }
  }
  Set-Content -LiteralPath $EnvFile -Value $updated
  Remove-Variable secret
  $values['WOODPECKER_AGENT_SECRET'] = 'configured'
  Write-Host 'Generated the missing Woodpecker agent secret in the ignored .env file.'
}

foreach ($name in @('WOODPECKER_HOST', 'WOODPECKER_GITHUB_CLIENT', 'WOODPECKER_GITHUB_SECRET', 'WOODPECKER_ADMIN')) {
  if (-not $values[$name]) { throw "$name is missing in $EnvFile. Configure real values before starting Woodpecker." }
}

Invoke-WoodpeckerCompose @('up', '-d')
Invoke-WoodpeckerCompose @('ps')
