# AGI Engine · DeepSeek 稳定输出底座

> 自托管开源 DeepSeek 推理服务，为 [AGI Engine App](https://fnhiq23.github.io/agi-engine-landing/app.html) 提供**不受第三方限流约束**的稳定输出通道。
> OpenAI 兼容 `/v1/chat/completions`，直接填进 App 的「接力生成 · 免费通道池」即可作为兜底底座。

## 为什么需要它

App 的默认通道（Pollinations / AI Horde）是零 Key 公共通道，优点是开箱即用，缺点是**匿名限流、队列慢、无 SLA**。当你要长时间、稳定、连续地生成（例如整本书、批量任务），公共通道会被限流拖垮。

本仓解决的就是这一件事：**提供一个 OpenAI 兼容的 DeepSeek 服务**，端点填进 App 的自定义通道池，成为稳定底座。

## 两条部署路线（按你的资源选）

| 路线 | 算力 | 成本 | 模型 | 上手 |
|---|---|---|---|---|
| **A. 免费云底座**（推荐，无 GPU） | 零，Cloudflare 免费层 | 免费，无需信用卡 | DeepSeek-R1-Distill-**32B**（云） | 3 分钟，一个 Worker |
| **B. 自托管底座**（有 GPU） | 6–48 GB 显存 | 电费 | 7B/14B/32B 蒸馏版 | Docker 一条命令 |

> **没有 GPU → 走路线 A**：`cloudflare/` 目录，用 Cloudflare Workers AI 免费层跑 32B，
> 详见 [cloudflare/README.md](cloudflare/README.md)。这是我实测排查后唯一真正可行的免费 DeepSeek 路径。
> 有 GPU 且要完全自控 → 走下面的路线 B。

### 路线 A 快速开始（零 GPU，推荐）

```bash
cd cloudflare && chmod +x deploy.sh smoke-test.sh && ./deploy.sh
```

登录免费 Cloudflare 账号 → 得到一个带 CORS、藏鉴权的 OpenAI 兼容端点 →
填进 App 通道池。完整说明见 [cloudflare/README.md](cloudflare/README.md)。

---

以下为**路线 B：自托管**（有 GPU 时）的说明。

## 三种硬件档位（按显存选）

| 档位 | 模型 | 最低显存 | 量化 | 启动方式 | 适用 |
|---|---|---|---|---|---|
| **入门** | DeepSeek-R1-Distill-Qwen-7B | ~6 GB | Q4 / FP8 | Ollama | 3060/4060，个人验证 |
| **甜点（推荐）** | DeepSeek-R1-Distill-Qwen-14B | ~16 GB | BF16/AWQ | vLLM | 3090/4090，稳定生产 |
| **高配** | DeepSeek-R1-Distill-Qwen-32B | ~24 GB×2 | FP8 | vLLM TP=2 | 双卡，高质量 |

> 满血 DeepSeek-V3/R1 (671B) 需 600 GB+ 显存集群，不在本底座范围。蒸馏版在中文推理/代码上足够作为稳定输出底座。

## 快速开始（vLLM，推荐 14B）

前置：Linux + NVIDIA 驱动 + Docker + NVIDIA Container Toolkit。

```bash
# 1. 拉起 vLLM OpenAI 兼容服务（AWQ 4bit，单卡 24G 内）
docker run -d --gpus all --name deepseek-base \
  --restart unless-stopped \
  -v ~/.cache/huggingface:/root/.cache/huggingface \
  -p 8000:8000 \
  vllm/vllm-openai:latest \
  --model deepseek-ai/DeepSeek-R1-Distill-Qwen-14B-AWQ \
  --served-model-name deepseek-r1-14b \
  --quantization awq --dtype half \
  --gpu-memory-utilization 0.92 \
  --max-model-len 32768 --max-num-seqs 64 \
  --enforce-eager --host 0.0.0.0 --port 8000

# 2. 健康检查
curl http://127.0.0.1:8000/health

# 3. 冒烟测试
curl http://127.0.0.1:8000/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{"model":"deepseek-r1-14b","messages":[{"role":"user","content":"用一句话说明什么是知识图谱"}],"max_tokens":200}'
```

看到 `/health` 返回 `OK`、`chat/completions` 有中文输出，底座就跑起来了。

## 接入 App（关键一步）

1. 打开 App → **Settings →「∞ 接力生成 · 免费通道池」**
2. 预设选 **Custom**，填写：
   - 端点：`https://你的域名或IP:8000/v1/chat/completions`
   - 模型：`deepseek-r1-14b`（与 `--served-model-name` 一致）
   - Key：留空（本机服务无需 Key）
3. 点「添加通道」。此后接力引擎会把它纳入轮换：公共通道限流时自动切到你的稳定底座。

**远程访问**：如需从公网 App 访问本机服务，用 Cloudflare Tunnel / frp / 反向代理 + HTTPS 暴露，切勿直接把裸端口暴露公网。详见 `docs/remote-access.md`。

## 目录

- `docker-compose.yml` — 一键编排（含模型缓存卷、健康检查、资源限制）
- `scripts/serve-vllm.sh` — vLLM 启动参数集中配置（按显存档位切换）
- `scripts/serve-ollama.sh` — Ollama 极简启动（入门档）
- `scripts/smoke-test.sh` — 健康检查 + 冒烟测试
- `docs/hardware.md` — 硬件/量化选型详解
- `docs/remote-access.md` — 安全远程暴露
- `docs/app-integration.md` — App 通道池接入与验证

## 许可与边界

- 模型权重遵循 DeepSeek 官方许可（MIT，含附加条款以官方仓库为准）；本仓只是部署配置，不分发权重。
- vLLM / Ollama 各按其开源许可。
- 本仓与 DeepSeek 官方无隶属关系；模型名、参数以官方仓库为准。
