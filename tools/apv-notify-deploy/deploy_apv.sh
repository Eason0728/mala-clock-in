#!/usr/bin/env bash
# 表單簽核 LINE 私訊（打卡端）：deploy（用法見 deploy_apv.py 開頭與 README.md）。clasp／node 在 login shell 的路徑裡。
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
export PATH="$HOME/.local/node/bin:$HOME/.local/bin:$PATH"
exec /usr/bin/python3 -I "$HERE/deploy_apv.py" "$@"
