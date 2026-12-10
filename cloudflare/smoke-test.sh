#!/usr/bin/env bash
# 部署后冒烟测试：./smoke-test.sh https://xxx.workers.dev [ACCESS_KEY]
set -euo pipefail
BASE="${1:?用法: ./smoke-test.sh https://xxx.workers.dev [ACCESS_KEY]}"
KEY="${2:-}"
MODEL="@cf/deepseek-ai/deepseek-r1-distill-qwen-32b"

echo "==> /health"
curl -s --max-time 30 "$BASE/health"; echo

AUTH_ARGS=()
if [ -n "$KEY" ]; then AUTH_ARGS=(-H "X-API-Key: $KEY"); fi

echo "==> 非流式对话测试"
curl -s --max-time 120 -X POST "$BASE/v1/chat/completions" \
  -H 'Content-Type: application/json' "${AUTH_ARGS[@]}" \
  -d "{\"model\":\"$MODEL\",\"messages\":[{\"role\":\"user\",\"content\":\"用一句话说明什么是知识图谱\"}],\"max_tokens\":300}"; echo

echo "==> CORS 预检测试"
curl -s -o /dev/null -w "OPTIONS -> HTTP %{http_code}\n" -X OPTIONS "$BASE/v1/chat/completions" \
  -H "Origin: https://fnhiq23.github.io" -H "Access-Control-Request-Method: POST"

echo "==> SSE 流式对话测试"
curl -s --max-time 120 -N -X POST "$BASE/v1/chat/completions" \
  -H 'Content-Type: application/json' "${AUTH_ARGS[@]}" \
  -d "{\"model\":\"$MODEL\",\"stream\":true,\"messages\":[{\"role\":\"user\",\"content\":\"回复OK\"}],\"max_tokens\":40}" | head -20; echo
