#!/usr/bin/env bash
# Ollama 极简启动器 — 入门档，五分钟跑通
# 前置：安装 Ollama（https://ollama.com）
set -euo pipefail

MODEL="${MODEL:-deepseek-r1:14b}"
PORT="${PORT:-11434}"

echo "[base] Ollama 拉取并运行：$MODEL"
ollama pull "$MODEL"

# Ollama 默认在 /v1 暴露 OpenAI 兼容接口
export OLLAMA_HOST="0.0.0.0:${PORT}"
echo "[base] OpenAI 兼容端点：http://127.0.0.1:${PORT}/v1/chat/completions"
echo "[base] 模型 ID 填：${MODEL}"
exec ollama serve
