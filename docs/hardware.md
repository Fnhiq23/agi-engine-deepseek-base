# 硬件与量化选型

蒸馏版是 R1 的知识蒸馏产物，体积远小于 671B 满血版，在中文推理/代码上足够作为稳定输出底座。显存是主要约束。

## 显存对照（来自实测社区数据，2026-12）

| 模型 | 量化 | 约需显存 | 代表显卡 |
|---|---|---|---|
| R1-Distill-Qwen-7B | Q4_K_M / FP8 | ~5-6 GB | RTX 3060/4060 8G |
| R1-Distill-Qwen-14B | Q4_K_M | ~9 GB | RTX 4070 Ti 12G |
| R1-Distill-Qwen-14B | BF16 / AWQ | ~16 GB | RTX 3090/4090 24G |
| R1-Distill-Qwen-32B | Q4_K_M | ~20 GB | RTX 4090 24G（紧） |
| R1-Distill-Qwen-32B | FP8, TP=2 | ~24 GB×2 | 双 4090/A10 |
| DeepSeek-V3/R1 671B | FP8 专家 | ~600 GB+ | A100/H100 集群 |

## 关键参数解释

- `--gpu-memory-utilization 0.92`：分配 92% 显存给 KV Cache，留余量防 OOM。消费卡别设 1.0。
- `--max-model-len`：上下文长度。越长越占 KV Cache；14B/24G 建议 32768，够长文续写。
- `--kv-cache-dtype fp8`：FP8 KV Cache 可省一半显存，换更长上下文（vLLM 支持时开启）。
- `--enforce-eager`：消费卡跳过 CUDA Graph 捕获，省 1-2 GB 显存，牺牲微秒级延迟——稳定优先时开启。
- `--max-num-seqs`：连续批处理并发上限，防突发流量冲垮 KV Cache。
- `--quantization awq`：AWQ 4bit 量化，14B 压到 ~10 GB，质量损失小。

## 选哪个

- **只想验证链路 / 显存 < 12G**：7B + Ollama，五分钟跑通。
- **稳定生产、单张 24G 卡**：14B AWQ + vLLM（推荐，`docker-compose.yml` 默认）。
- **追求质量、双卡**：32B FP8 + TP=2。

> 满血 671B 不是本底座目标——成本高、运维重，且作为 App 兜底通道属于过度配置。

## 许可

权重遵循 DeepSeek 官方许可（MIT + 附加条款），商用前核对官方仓库 `deepseek-ai/DeepSeek-R1` 的 LICENSE。本仓不分发任何权重。
