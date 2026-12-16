# AGI Kernel API 契约 v1（算法后端）

> 宪法 v4.0 内外有别的接口层：前端只做交互展示，核心算法在服务端。
> 生产域名：`https://agi-engine-deepseek-base.gewu-quote.workers.dev`（已部署，2026-12-16）。
> 本地联调：`http://localhost:8787`（`node kernel/serve-local.mjs`）。前端用 `AGIKernel.setBase()` 指向对应地址。
> 完整架构见 `agi-engine-landing/internal/docs/BACKEND-ARCHITECTURE-2026-12-16.md`。

## 通用

- 前缀：`/api/v1/`
- 方法：POST（health/capabilities 可 GET）
- 请求头：`Content-Type: application/json`
- **禁止**请求体出现任何凭据字段（apiKey/token/authorization/secret/password/密钥…）——命中即 400。用户 API Key 永不离开浏览器，由前端 LLM Connector 直连模型商。
- 请求体上限：200,000 字符（防 DoS/prompt 膨胀）
- 响应统一：`{ ok, schema:"agi-api/1", data, error, boundary }`
  - `boundary`：诚实边界声明（防欺诈，A4），前端应展示给用户。
  - 输出经服务端 SurvivalGuard 脱敏（防内部代号回灌，A6/I9）。

## 端点

| 路由 | 请求 | data 响应 | 说明 |
|---|---|---|---|
| `brain/run` | `{q, opts:{budget,channel,history}}` | `{text,count,chars,nodes,trace,profile,plan,...}` | CortexBrain 六阶段编排（perceive→route→neural→hyper→recurse→verify） |
| `brain/status` | `{}` | `{version,budget,maxRounds,stages,sources}` | 大脑状态快照 |
| `reason/solve` | `{task, opts}` | `{text,summary,detail,stats}` | 六大推理引擎求解 |
| `reason/recall` | `{q, limit}` | `{lines,count}` | 推理记忆召回 |
| `knowledge/query` | `{q, n}` | `{hits,count}` | HyperPool 知识检索 |
| `math/verify` | `{expr, data}` | `{ok,candidate,boundary}` | 数学公式拟合/验证 |
| `trust/gate` | `{lines, profile}` | `{decision,coverage}` | TrustKernel 诚信判定 |
| `guard/scan` | `{text}` | `{ok,clean,hits,redacted}` | SurvivalGuard 生存红线脱敏 |
| `compile/apply` | `{corpus, opts}` | `{artifacts}` | 语料结构化编译 |
| `chain/verify` | `{chain}` | `{ok,trace}` | 链路验证 |
| `capabilities` | — | `{kernelVersion,modules:[{id,present}]}` | 内核模块清单 |
| `health` | — | `{ok,service}` | 健康检查 |
| `call` | `{obj, method, args:[]}` | 对象方法返回值 | **通用对象调用**（渐进剥壳基础设施）：调用白名单算法对象的方法 |
| `call/batch` | `{calls:[{obj,method,args}]}` | `{results:[{ok,value/error}]}` | 批量调用，1–50 个，减少往返 |

### `call` 通用调用（渐进剥壳）

前端薄壳 Proxy 通过此端点调用后端任一算法对象方法，实现"前端只交互、算法在服务端"。

- **白名单对象**（30+）：CortexBrain / ReasoningEngine / CognitionBase / HyperPool / TrustKernel / SurvivalGuard / NeuralEngine / CognitiveKernel / BrainBus / CapabilityLedger / InstinctLayer / BiomimeticBrainLayer / ResearchCorpus / ResearchAgent / CognitiveEvolution / KnowledgeFeed / KnowledgeVectorIndex / SelfTrainingLayer / TernaryCore / UniversalSemantics / UniversalRecognition / UnknownZone / CognitionPipeline / SkillMesh / ComputeHypergraph / ChainKernel / CompileKernel / GuardKernel / CostKernel / CapabilityAdapt 等。
- **禁止**：非白名单对象（403）、危险方法 `persist/save/load/export/import/init/clear/delete/write/commit`（403）、非法方法名（403）、不存在的方法（404）。
- **安全**：凭据字段顶层拒绝（400）、体积闸 200,000 字符、输出经 SurvivalGuard 脱敏。
- 示例：
  ```bash
  curl -X POST "$BASE/api/v1/call" -H 'Content-Type: application/json' \
    -d '{"obj":"CortexBrain","method":"status"}'
  ```

## 错误码

- 400：参数校验失败 / 凭据字段 / 空查询 / 超体积 / 批量数量越界
- 403：对象不在白名单 / 危险方法 / 非法方法名
- 404：未知端点 / 对象方法不存在
- 500：内核异常（error 字段含信息）
- 501：该算法模块尚未在内核就绪

## 前端客户端

`sdk/agi-kernel-client.js` 暴露全局 `AGIKernel`：

```js
const r = await AGIKernel.brainRun('问题', { budget: 3000 });
if (r.ok) render(r.data.text);
showBoundary(r.boundary);
```

## 本地测试

```
node kernel/test-api.mjs          # API 契约测试（12项）
node kernel/serve-local.mjs 8787  # 本地 HTTP 服务
# 浏览器打开 sdk/thin-client-demo.html
```
