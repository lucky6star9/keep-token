#!/usr/bin/env bash
# 在独立沙箱里测试插件，不会碰到你正在使用的 magpie、Agent 和登录信息。
set -euo pipefail

MAGPIE_BIN="${MAGPIE_BIN:-magpie}"
PLUGIN_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
sb="$(mktemp -d)"
cleanup() { rm -rf "$sb"; }
trap cleanup EXIT

export HOME="$sb"
export XDG_CONFIG_HOME="$sb/.config"
export XDG_CACHE_HOME="$sb/.cache"
export MAGPIE_ADDR="127.0.0.1:3499"

echo "沙箱目录: $sb"

echo
echo "== magpie plugin add =="
"$MAGPIE_BIN" plugin add "$PLUGIN_DIR" </dev/null

echo
echo "== magpie plugin --json =="
"$MAGPIE_BIN" plugin --json </dev/null

echo
echo "== magpie quota =="
"$MAGPIE_BIN" quota </dev/null || true