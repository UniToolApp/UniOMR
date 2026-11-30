#!/usr/bin/env bash
# Build the engine sidecar and place it where Tauri expects it:
#   app/src-tauri/binaries/uniomr-engine-<target-triple>[.exe]
set -euo pipefail
cd "$(dirname "$0")/.."
TRIPLE="$(rustc -vV | sed -n 's/^host: //p')"
python -m PyInstaller --noconfirm --clean --distpath engine/dist --workpath engine/build engine/uniomr-engine.spec
mkdir -p app/src-tauri/binaries
EXT=""; [[ "$TRIPLE" == *windows* ]] && EXT=".exe"
cp "engine/dist/uniomr-engine$EXT" "app/src-tauri/binaries/uniomr-engine-$TRIPLE$EXT"
echo "Sidecar: app/src-tauri/binaries/uniomr-engine-$TRIPLE$EXT"
