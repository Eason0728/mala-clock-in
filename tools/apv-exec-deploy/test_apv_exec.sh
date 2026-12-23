#!/usr/bin/env bash
# 上線包假跑（假 clasp、暫存目錄、假 git；不碰 Google、不碰正式資料夾）。
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
export PATH="$HOME/.local/node/bin:$HOME/.local/bin:$PATH"
exec /usr/bin/python3 -I "$HERE/test/fake_go.test.py" "$@"
