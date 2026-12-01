[CmdletBinding(SupportsShouldProcess)]
param(
  [Parameter(Mandatory = $true)]
  [string] $ApiBaseUrl,

  [string] $Path = '/migration-center/credentials/rotate-master-key',

  [switch] $ConfirmRotation
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if (-not $ConfirmRotation) {
  throw 'Refusing credential rotation. Re-run with -ConfirmRotation after the key ring, backup, and recovery plan have been verified.'
}

$token = [Environment]::GetEnvironmentVariable('PWT_ROTATION_BEARER_TOKEN')
if ([string]::IsNullOrWhiteSpace($token)) {
  throw 'PWT_ROTATION_BEARER_TOKEN is required in the process environment and is never read from a committed file.'
}

$base = $ApiBaseUrl.TrimEnd('/')
$uri = "$base$Path"
$requestId = [Guid]::NewGuid().ToString()
$headers = @{
  Authorization = "Bearer $token"
  'x-request-id' = $requestId
}

if ($PSCmdlet.ShouldProcess($uri, 'rotate encrypted credentials to the active master-key version')) {
  $response = Invoke-RestMethod -Method Post -Uri $uri -Headers $headers -ContentType 'application/json'
  [pscustomobject]@{
    activeKeyVersion = $response.activeKeyVersion
    inspected = $response.inspected
    rotated = $response.rotated
    requestId = $requestId
  }
}
