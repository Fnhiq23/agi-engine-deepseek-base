# 零 GPU · 免费云底座（Cloudflare Workers AI 跑 DeepSeek-R1-Distill-32B）

> **没有显卡也能跑 DeepSeek。** 用一个免费的 Cloudflare Worker，调用 Workers AI 免费层的
> **DeepSeek-R1-Distill-Qwen-32B**，包装成 OpenAI 兼容 `/v1/chat/completions`，补 CORS、转发 SSE、
> 鉴权藏在服务端。端点填进 AGI Engine App 的通道池，作为稳定输出底座。

## 为什么选这条路线

我实测排查过其它"免费 DeepSeek"路径，结论如下（2026-12）：

| 路径 | 实测结果 | 结论 |
|---|---|---|
| **Cloudflare Workers AI** | API 可达（真实 401 鉴权响应），免费层原生含 DeepSeek-R1-Distill-32B，10,000 Neurons/天 | ✅ **采用** |
| GitHub Models | **官方已于 2026-07-30 全面退役**，推理 API 不再可用 | ❌ 废弃 |
| 公共 CORS 代理 | 403/520/521 全挂 | ❌ |
| Vercel / HuggingFace 网关 | 401，需各自注册且额度有限 | ❌ |

Cloudflare 是唯一「免费 + 无需 GPU + 无需信用卡 + 原生 DeepSeek + 全球边缘低延迟」的组合。

## 前置（约 3 分钟，全部免费）

1. **Cloudflare 免费账号**：https://dash.cloudflare.com/sign-up
   - 可用 GitHub 一键登录，**无需信用卡**（Workers AI 免费层足够）。

## 部署方式 A：脚本一键（推荐）

```bash
cd cloudflare
chmod +x deploy.sh smoke-test.sh
./deploy.sh
```

脚本会：`wrangler login`（打开浏览器登录）→ 提示设一个 `ACCESS_KEY`（防白嫖）→ `wrangler deploy`。
Workers AI 用 **binding** 绑定，代码里 `env.AI.run(...)`，无需管理 API Token。

完成后端点：

```
https://agi-engine-deepseek-base.<你的子域>.workers.dev/v1/chat/completions
模型：@cf/deepseek-ai/deepseek-r1-distill-qwen-32b
```

## 部署方式 B：网页控制台（不装任何工具）

1. Cloudflare 控制台 → **Workers & Pages → Create → Worker → 命名 → Deploy**。
2. **Edit code** → 把 `cloudflare/worker.js` 全文粘贴覆盖 → Deploy。
3. 进入 Worker → **Settings → Bindings → Add → AI** → 变量名填 `AI` → 保存。
4. （可选）**Settings → Variables and Secrets** → 添加 Secret `ACCESS_KEY`。
5. 端点即 `https://<worker名>.<子域>.workers.dev/v1/chat/completions`。

## 部署方式 C：GitHub Actions 自动部署

fork 本仓 → Settings → Secrets and variables → Actions 添加：
`CLOUDFLARE_API_TOKEN`（权限 Workers Script:Edit）、`CLOUDFLARE_ACCOUNT_ID`、（可选）`ACCESS_KEY` →
推送 `cloudflare/**` 即自动部署。见 `.github/workflows/deploy.yml`。

## 验证

```bash
./smoke-test.sh https://agi-engine-deepseek-base.<子域>.workers.dev [你的ACCESS_KEY]
```

`/health` 返回 `ok:true`、`authMode:"binding"`、`chat/completions` 有中文输出、OPTIONS 返回带 CORS 的 204，即成功。

## 接入 AGI Engine App

1. 打开 https://fnhiq23.github.io/agi-engine-landing/app.html
2. **Settings →「∞ 接力生成 · 免费通道池」**
3. 预设选 **Custom**，填写：
   - 端点：`https://agi-engine-deepseek-base.<子域>.workers.dev/v1/chat/completions`
   - 模型：`@cf/deepseek-ai/deepseek-r1-distill-qwen-32b`
   - Key：部署时设的 `ACCESS_KEY`（用 `X-API-Key` 头发送）；没设则留空
4. 点「添加通道」。接力引擎会把 DeepSeek-R1-Distill-32B 纳入轮换作稳定底座。

## 模型池与容错

Worker 按序轮换，任一路成功即返回：

1. `@cf/deepseek-ai/deepseek-r1-distill-qwen-32b`（主，DeepSeek R1 蒸馏 32B，80K 上下文）
2. `@cf/meta/llama-3.3-70b-instruct-fp8-fast`（R1 额度用尽时切高速轻量模型）
3. `@cf/qwen/qwen2.5-72b-instruct`（再兜底）

命中 429/错误（免费额度用尽）自动切下一个；上下文裁剪为 system + 最近 20 轮。

## 安全说明

- 鉴权用 Workers AI binding 或 Cloudflare Secret，**Token 不进代码、不发前端**。
- 强烈建议设 `ACCESS_KEY`，否则任何人拿到端点都能消耗你的免费额度。
- 免费额度用尽时，App 自动切回 Pollinations / AI Horde 公共通道，不会中断对话。

## 额度参考

- Cloudflare Workers AI：10,000 Neurons/天（免费账户，每天重置）；32B 模型按神经元计费，约够每天数百次中等长度对话。
- Workers：10 万请求/天（免费版）。
- 高并发需求：叠加多个 Cloudflare 账号通道轮换，或升级 Workers AI 付费（按量，仍很便宜）。
