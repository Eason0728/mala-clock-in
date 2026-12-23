#!/usr/bin/env bash
# 表單簽核 LINE 私訊 v1.2（打卡端，只換 ApvNotify.js）：rollback（用法見 rollback_apv_exec.py 開頭與 README.md）。clasp／node 在 login shell 的路徑裡。
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
export PATH="$HOME/.local/node/bin:$HOME/.local/bin:$PATH"
exec /usr/bin/python3 -I "$HERE/rollback_apv_exec.py" "$@"
