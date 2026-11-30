# Windows: build the engine sidecar for the Tauri bundle.
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
$triple = (rustc -vV | Select-String "^host: ").ToString().Substring(6).Trim()
python -m PyInstaller --noconfirm --clean --distpath engine/dist --workpath engine/build engine/uniomr-engine.spec
New-Item -ItemType Directory -Force app/src-tauri/binaries | Out-Null
Copy-Item engine/dist/uniomr-engine.exe "app/src-tauri/binaries/uniomr-engine-$triple.exe" -Force
Write-Host "Sidecar: app/src-tauri/binaries/uniomr-engine-$triple.exe"
