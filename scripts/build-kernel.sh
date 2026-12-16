#!/usr/bin/env bash
# 算法内核一键构建（宪法 v4.0：核心算法本地生成，不进公开仓库）
# 前置：agi-engine-landing/app.html 存在（内核来源）
# 用法: bash scripts/build-kernel.sh [app.html 路径]
set -euo pipefail
cd "$(dirname "$0")/.."
APP="${1:-../agi-engine-landing/app.html}"
if [ ! -f "$APP" ]; then echo "找不到 app.html: $APP" >&2; exit 1; fi

echo "① 提取核心算法内核（app.html → kernel/core.*）"
node kernel/extract-core.mjs "$APP"

echo "② 语法检查"
node --check kernel/core.module.mjs

echo "③ API 契约测试（12 项）"
node kernel/test-api.mjs

echo "✓ 内核构建完成。kernel/core.* 已 gitignore（不下发公开仓库）。"
echo "  下一步：npx wrangler deploy（会把内核打包进 Worker，仅服务端执行）"
