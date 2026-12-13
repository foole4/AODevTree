param([ValidateRange(1,65535)][int]$Port = 7778)
$ErrorActionPreference = 'Stop'
$server = Join-Path $PSScriptRoot 'server.py'
if (Get-Command py -ErrorAction SilentlyContinue) {
    & py -3 $server --port $Port
} elseif (Get-Command python -ErrorAction SilentlyContinue) {
    & python $server --port $Port
} else {
    throw 'Install 64-bit Python 3.10+ or open index.html for offline mode.'
}
exit $LASTEXITCODE
