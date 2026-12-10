#!/usr/bin/env bash
# 一键部署 DeepSeek 免费云底座到 Cloudflare Workers AI（免费，零 GPU）
# 前置：Node 18+ 和一个免费的 Cloudflare 账号（GitHub 一键登录，无需信用卡）
set -euo pipefail
cd "$(dirname "$0")"

echo "==> 1/4 检查 npx"
command -v npx >/dev/null || { echo "需要 Node/npx，请先安装 Node 18+"; exit 1; }

echo "==> 2/4 Cloudflare 登录（会打开浏览器；无账号可免费注册）"
npx wrangler login

echo "==> 3/4 设置调用鉴权 Key（防止端点被公开白嫖免费额度）"
read -rsp "设置 ACCESS_KEY（强烈建议；直接回车=公开）: " ACCESS_KEY
echo
if [ -n "${ACCESS_KEY:-}" ]; then
  printf '%s' "$ACCESS_KEY" | npx wrangler secret put ACCESS_KEY
else
  echo "  ! 未设鉴权，端点是公开的，任何人可消耗你的免费额度。"
fi

echo "==> 4/4 部署（Workers AI 用 binding，无需 API Token）"
npx wrangler deploy

echo
echo "✅ 部署完成。端点形如："
echo "   https://agi-engine-deepseek-base.<你的子域>.workers.dev/v1/chat/completions"
echo "模型：@cf/deepseek-ai/deepseek-r1-distill-qwen-32b"
echo
echo "健康检查："
echo "   curl https://agi-engine-deepseek-base.<你的子域>.workers.dev/health"
echo "冒烟测试："
echo "   ./smoke-test.sh https://agi-engine-deepseek-base.<你的子域>.workers.dev [你的ACCESS_KEY]"
echo
echo "填入 App：Settings → 接力通道池 → Custom → 端点填上面 URL，"
echo "   模型填 @cf/deepseek-ai/deepseek-r1-distill-qwen-32b，Key 填 ACCESS_KEY（若设了）"
