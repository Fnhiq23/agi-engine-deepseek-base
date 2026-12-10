# 接入 AGI Engine App

底座跑起来后，把它加进 App 的接力通道池，成为稳定兜底。

## 步骤

1. 打开 https://fnhiq23.github.io/agi-engine-landing/app.html
2. 进入 **Settings →「∞ 接力生成 · 免费通道池」**
3. 预设下拉选 **Custom**（或 Groq/OpenRouter/Gemini 预设改端点）
4. 填写：
   - **端点**：`http(s)://你的地址:8000/v1/chat/completions`
   - **模型 ID**：`deepseek-r1-14b`（必须与启动参数 `--served-model-name` 一致）
   - **Key**：留空（本机服务无需 Key；若前置鉴权则填对应值）
5. 点「添加通道」。通道列表会显示 `deepseek-r1-14b — 端点 [模型]`。

## 验证接力引擎确实会用它

App 的接力引擎按「可用通道优先 → 冷却换道」调度。要验证底座被纳入：

- 在对话框发一条长文请求（含「长篇/全书/写下去」会触发永动模式）。
- 状态条显示「接力生成 · 第 N 段 · X 字」。
- 若公共通道限流，会自动切到底座；完成后气泡底部显示「通道 xxx」，若为 `deepseek-r1-14b` 即表示底座生效。

## 常见问题

- **CORS 报错**：浏览器直连非同源 HTTP 服务会被拦。用 Cloudflare Tunnel 走 HTTPS，或给代理加 `Access-Control-Allow-Origin`。localhost 同源无此问题。
- **模型 ID 不匹配**：`404 model not found` — 核对 `--served-model-name`。
- **超时**：长文生成要保持连接，反向代理 `proxy_read_timeout` 放宽到 300s、关缓冲。
- **输出被截断**：底座 `max-model-len` 决定单段上限；接力引擎会自动分段续写，无需单条超长。

## 与公共通道的关系

底座是**补充**不是替代：零 Key 公共通道（Pollinations / Horde）开箱即用、免运维，适合轻量对话；底座稳定无限流，适合长文/批量/生产。两者都在通道池里轮换，互为保险。
