#!/usr/bin/env bash
# Build the engine (one-folder PyInstaller build) and place it where the
# Tauri bundle picks it up as a resource: app/src-tauri/engine-bin/
set -euo pipefail
cd "$(dirname "$0")/.."
python -m PyInstaller --noconfirm --clean --distpath engine/dist --workpath engine/build engine/uniomr-engine.spec
rm -rf app/src-tauri/engine-bin
cp -r engine/dist/uniomr-engine app/src-tauri/engine-bin
echo "Engine: app/src-tauri/engine-bin/"
