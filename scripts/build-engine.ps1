# Windows: build the engine (one-folder) for the Tauri bundle.
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
python -m PyInstaller --noconfirm --clean --distpath engine/dist --workpath engine/build engine/uniomr-engine.spec
if (Test-Path app/src-tauri/engine-bin) { Remove-Item -Recurse -Force app/src-tauri/engine-bin }
Copy-Item -Recurse engine/dist/uniomr-engine app/src-tauri/engine-bin
Write-Host "Engine: app/src-tauri/engine-bin/"
