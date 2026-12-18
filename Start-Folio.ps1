$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
  throw 'Install uv from https://docs.astral.sh/uv/ and run again.'
}
uv sync --locked --no-dev --python 3.12
if ($LASTEXITCODE -ne 0) { throw 'Dependency setup failed.' }
uv run --locked --no-dev python fetch_models.py
if ($LASTEXITCODE -ne 0) { throw 'The model download or integrity check failed.' }
if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {throw 'Install Node.js 22 with npm for the voice components.'}
New-Item -ItemType Directory -Force -Path artifacts/cloud-assets | Out-Null
Copy-Item cloud/package*.json artifacts/cloud-assets/
npm.cmd ci --prefix artifacts/cloud-assets --ignore-scripts --no-audit --no-fund
if ($LASTEXITCODE -ne 0) {throw 'Voice dependency setup failed.'}
uv run --locked --no-dev python voice/asr/build.py
if ($LASTEXITCODE -ne 0) {throw 'Speech recognition setup failed.'}
uv run --locked --no-dev python voice/tts/build.py
if ($LASTEXITCODE -ne 0) {throw 'Speech playback setup failed.'}
Write-Host "Open http://127.0.0.1:8765 in your browser. Press Ctrl+C in this terminal to stop."
uv run --locked --no-dev python server.py
