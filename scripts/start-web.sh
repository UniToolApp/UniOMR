#!/usr/bin/env bash
# Run UniOMR as a local website (this computer only) and open the browser.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f app/dist/index.html ] || (cd app && npm install && npm run build)
cd engine && exec python -m uniomr --web "$@"
