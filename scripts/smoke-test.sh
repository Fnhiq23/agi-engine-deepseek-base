#!/usr/bin/env bash
# 健康检查 + 冒烟测试
# 用法：BASE=http://127.0.0.1:8000 MODEL=deepseek-r1-14b ./scripts/smoke-test.sh
set -euo pipefail

BASE="${BASE:-http://127.0.0.1:8000}"
MODEL="${MODEL:-deepseek-r1-14b}"

echo "[test] 健康检查 $BASE/health ..."
HEALTH=$(curl -s -o /tmp/ds_health.txt -w '%{http_code}' "$BASE/health" || echo 000)
echo "  HTTP $HEALTH : $(cat /tmp/ds_health.txt 2>/dev/null | head -c 80)"

echo "[test] 对话冒烟 $BASE/v1/chat/completions ..."
curl -s "$BASE/v1/chat/completions" \
  -H 'Content-Type: application/json' \
  -d "{\"model\":\"$MODEL\",\"messages\":[{\"role\":\"user\",\"content\":\"用一句话说明什么是知识图谱\"}],\"max_tokens\":200}" \
  -o /tmp/ds_chat.json -w '  HTTP %{http_code}\n'

python3 - <<'PY'
import json
try:
    d=json.load(open('/tmp/ds_chat.json'))
    ch=(d.get('choices') or [{}])[0]
    c=(ch.get('message') or {}).get('content','')
    print('  finish_reason:', ch.get('finish_reason'))
    print('  content:', c[:200] if c else '<空>')
    print('  RESULT:', 'PASS' if c.strip() else 'FAIL')
except Exception as e:
    print('  RESULT: FAIL', e)
PY
