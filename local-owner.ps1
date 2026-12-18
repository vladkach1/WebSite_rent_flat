param([switch]$CopyPassword)

$ErrorActionPreference = 'Stop'
$directory = Join-Path $env:LOCALAPPDATA 'DomaNaDonu'
$file = Join-Path $directory 'owner.xml'
if (-not (Test-Path -LiteralPath $file)) {
    if ($CopyPassword) { throw 'Start the local server first.' }
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
    $bytes = New-Object byte[] 24
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $random.GetBytes($bytes) } finally { $random.Dispose() }
    $secure = ConvertTo-SecureString ([Convert]::ToBase64String($bytes)) -AsPlainText -Force
    $secure | Export-Clixml -LiteralPath $file -NoClobber
}

$key = Import-Clixml -LiteralPath $file
$credential = [System.Net.NetworkCredential]::new('', $key)
if ($CopyPassword) {
    Set-Clipboard -Value $credential.Password
    return
}

$previous = $env:OWNER_PASSWORD
try {
    $env:OWNER_PASSWORD = $credential.Password
    & node (Join-Path $PSScriptRoot 'server.mjs')
} finally {
    $env:OWNER_PASSWORD = $previous
}
