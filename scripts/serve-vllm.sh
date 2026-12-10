#!/usr/bin/env bash
# vLLM 启动器 — 按显存档位切换模型/参数
# 用法：./scripts/serve-vllm.sh 14b   （档位：7b | 14b | 32b）
set -euo pipefail

TIER="${1:-14b}"
PORT="${PORT:-8000}"
HOST="${HOST:-0.0.0.0}"

case "$TIER" in
  7b)
    MODEL="deepseek-ai/DeepSeek-R1-Distill-Qwen-7B"
    SERVED="deepseek-r1-7b"
    EXTRA=(--gpu-memory-utilization 0.90 --max-model-len 16384 --max-num-seqs 32)
    ;;
  14b)
    MODEL="deepseek-ai/DeepSeek-R1-Distill-Qwen-14B-AWQ"
    SERVED="deepseek-r1-14b"
    EXTRA=(--quantization awq --dtype half --gpu-memory-utilization 0.92 --max-model-len 32768 --max-num-seqs 64 --enable-chunked-prefill)
    ;;
  32b)
    MODEL="deepseek-ai/DeepSeek-R1-Distill-Qwen-32B"
    SERVED="deepseek-r1-32b"
    EXTRA=(--tensor-parallel-size 2 --gpu-memory-utilization 0.92 --max-model-len 32768 --max-num-seqs 64)
    ;;
  *)
    echo "未知档位：$TIER（可选 7b | 14b | 32b）" >&2
    exit 1
    ;;
esac

echo "[base] 档位=$TIER 模型=$MODEL served-name=$SERVED 端口=$PORT"
exec python3 -m vllm.entrypoints.openai.api_server \
  --model "$MODEL" \
  --served-model-name "$SERVED" \
  "${EXTRA[@]}" \
  --enforce-eager \
  --host "$HOST" \
  --port "$PORT"
