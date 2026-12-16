/**
 * 算法 API 路由 —— 把内核对象方法映射为 /api/v1/* 契约端点。
 * 由 worker.js 调用。内核通过 installStubs + import core.module.mjs 加载（单例，惰性）。
 *
 * 契约（见 internal/docs/BACKEND-ARCHITECTURE-2026-12-16.md）：
 *   请求不含任何 Key/凭据字段（白名单校验，违反 400）；
 *   响应统一 { ok, schema, data, error, boundary }；
 *   输出经 SurvivalGuard 脱敏（防内部代号回灌，宪法 v4.0 A6/I9）。
 */
// 引导模块必须先执行：安装 DOM 桩（ESM 静态 import 按顺序求值，保证 core 顶层代码安全）。
import './bootstrap.mjs';
import * as coreModule from './core.module.mjs';

let K = null; // 内核单例（静态 import 的命名空间对象）
let initErr = null;

export async function getKernel() {
  if (K) return K;
  if (initErr) throw initErr;
  try {
    // 静态 import 已把内核打进 Worker bundle，无需运行时动态解析路径
    // （动态 import('./core.module.mjs') 在 Cloudflare 打包后会被解析到 /bundle/ 而失败）。
    K = coreModule;
    return K;
  } catch (e) {
    initErr = e;
    throw e;
  }
}

// 禁止上行的凭据字段（Key 永不离开浏览器 —— 契约层强制）
const FORBIDDEN_FIELDS = /apikey|api_key|token|authorization|secret|password|credential|私钥|密钥/i;
// 请求字段白名单（按端点）
const SCHEMAS = {
  'brain/run':     { q: 'string', opts: 'object' },
  'brain/status':  {},
  'reason/solve':  { task: ['string','object'], opts: 'object' },
  'reason/recall': { q: 'string', limit: 'number' },
  'knowledge/query': { q: 'string', n: 'number' },
  'math/verify':   { expr: 'string', data: ['object','array'] },
  'trust/gate':    { lines: 'array', profile: 'object' },
  'guard/scan':    { text: 'string' },
  'compile/apply': { corpus: ['array','string'], opts: 'object' },
  'chain/verify':  { chain: ['array','object'] },
};

function validateBody(route, body) {
  if (body && typeof body === 'object') {
    for (const k of Object.keys(body)) {
      if (FORBIDDEN_FIELDS.test(k)) return `拒绝：凭据字段不得上行（${k}）`;
    }
  }
  const schema = SCHEMAS[route] || {};
  for (const [k, type] of Object.entries(schema)) {
    if (body[k] === undefined) continue;
    const types = Array.isArray(type) ? type : [type];
    const actual = Array.isArray(body[k]) ? 'array' : typeof body[k];
    if (!types.includes(actual)) return `字段 ${k} 类型错误：期望 ${types.join('/')}，实际 ${actual}`;
  }
  // 体积闸（防 prompt 膨胀 / DoS）
  const size = JSON.stringify(body || {}).length;
  if (size > 200000) return `请求体过大（${size} > 200000 字符）`;
  return null;
}

// 通用对象调用白名单（渐进剥壳基础设施：前端 Proxy 通过 call 端点调用任意算法对象方法）
// 仅暴露无副作用的纯计算对象；含存储/持久化副作用的对象不开放，避免跨请求状态污染与信息回灌。
const CALLABLE_OBJECTS = new Set([
  'CortexBrain','CognitionBase','ReasoningEngine','ComputeHypergraph','TrustKernel','SurvivalGuard',
  'CostKernel','GuardKernel','ChainKernel','CompileKernel','CapabilityAdapt','NeuralEngine',
  'CognitiveKernel','BrainBus','CapabilityLedger','InstinctLayer','BiomimeticBrainLayer',
  'ResearchCorpus','ResearchAgent','CognitiveEvolution','KnowledgeFeed','KnowledgeVectorIndex',
  'SelfTrainingLayer','TernaryCore','UniversalSemantics','UniversalRecognition','UnknownZone',
  'CognitionPipeline','TernaryCore','HyperPool','SkillMesh',
]);
// 危险方法：有副作用(持久化/存储/网络)或泄露内部状态，禁止远程调用
const DANGEROUS_METHOD = /^(persist|save|load|restore|export|import|init|bootstrap|clear|delete|setItem|removeItem|write|commit)$/i;

const ok = (data, boundary) => ({ ok: true, schema: 'agi-api/1', data: data ?? null, error: null, boundary: boundary || '本机交互 + 服务端确定性计算；非 AGI、非意识；结果可复算但非真理。' });
const err = (msg) => ({ ok: false, schema: 'agi-api/1', data: null, error: String(msg), boundary: null });

// 输出脱敏：用内核 SurvivalGuard 扫描 JSON 串（防代号回灌）
function sanitize(data) {
  try {
    const s = JSON.stringify(data);
    if (K && K.SurvivalGuard && typeof K.SurvivalGuard.scan === 'function') {
      const r = K.SurvivalGuard.scan(s);
      if (r && typeof r.clean === 'string') return JSON.parse(r.clean);
    }
  } catch (e) { /* 脱敏失败不阻断，保留原数据（避免破坏合法结构） */ }
  return data;
}

export async function dispatch(route, body) {
  const v = validateBody(route, body);
  if (v) return { status: 400, payload: err(v) };
  try {
    const k = await getKernel();
    let data;
    switch (route) {
      case 'brain/run': {
        const q = String(body.q || '');
        if (!q) return { status: 400, payload: err('q 不能为空') };
        data = k.CortexBrain.run(q, body.opts || {});
        break;
      }
      case 'brain/status':
        data = k.CortexBrain.status ? k.CortexBrain.status() : { version: k.CortexBrain.VERSION, stages: k.CortexBrain.STAGES };
        break;
      case 'reason/solve':
        data = k.ReasoningEngine.solve(body.task, body.opts || {});
        break;
      case 'reason/recall':
        data = k.ReasoningEngine.recallForChat(String(body.q||''), Number(body.limit)||8);
        break;
      case 'knowledge/query':
        if (!k.HyperPool || typeof k.HyperPool.recall !== 'function') return { status: 501, payload: err('知识检索端点未就绪') };
        data = k.HyperPool.recall(String(body.q||''), Number(body.n)||6);
        break;
      case 'math/verify':
        if (!k.CognitionBase || !k.CognitionBase.math) return { status: 501, payload: err('数学底座未就绪') };
        data = k.CognitionBase.math.verify(body.expr, body.data);
        break;
      case 'trust/gate':
        data = k.TrustKernel.boundaryGate(body.lines || [], body.profile || {});
        break;
      case 'guard/scan':
        data = k.SurvivalGuard.scan(String(body.text||''));
        break;
      case 'compile/apply':
        if (!k.CompileKernel || typeof k.CompileKernel.compile !== 'function') return { status: 501, payload: err('编译内核未就绪') };
        data = k.CompileKernel.compile(body.corpus, body.opts || {});
        break;
      case 'chain/verify':
        if (!k.ChainKernel || typeof k.ChainKernel.verify !== 'function') return { status: 501, payload: err('链路内核未就绪') };
        data = k.ChainKernel.verify(body.chain);
        break;
      case 'call': {
        // 通用对象方法调用：前端薄壳 Proxy 的基础设施
        const objName = String(body.obj || '');
        const method = String(body.method || '');
        if (!CALLABLE_OBJECTS.has(objName)) return { status: 403, payload: err('对象不在可调用白名单：' + objName) };
        if (!/^[A-Za-z_$][\w$]*$/.test(method) || DANGEROUS_METHOD.test(method)) return { status: 403, payload: err('方法被禁止：' + method) };
        const target = k[objName];
        if (!target || typeof target[method] !== 'function') return { status: 404, payload: err('对象方法不存在：' + objName + '.' + method) };
        const args = Array.isArray(body.args) ? body.args : [];
        data = await target[method].apply(target, args);
        break;
      }
      case 'call/batch': {
        // 批量调用：一次请求执行多个纯计算，减少往返（渐进剥壳时一个界面多处取值）
        const calls = Array.isArray(body.calls) ? body.calls : [];
        if (!calls.length || calls.length > 50) return { status: 400, payload: err('批量调用数量须在 1-50') };
        const results = [];
        for (const c of calls) {
          const objName = String(c.obj || ''), method = String(c.method || '');
          if (!CALLABLE_OBJECTS.has(objName) || !/^[A-Za-z_$][\w$]*$/.test(method) || DANGEROUS_METHOD.test(method)) {
            results.push({ ok: false, error: '禁止的调用：' + objName + '.' + method }); continue;
          }
          const target = k[objName];
          if (!target || typeof target[method] !== 'function') { results.push({ ok: false, error: '方法不存在' }); continue; }
          try {
            const args = Array.isArray(c.args) ? c.args : [];
            results.push({ ok: true, value: await target[method].apply(target, args) });
          } catch (ce) { results.push({ ok: false, error: ce && ce.message ? ce.message : String(ce) }); }
        }
        data = { results };
        break;
      }
      default:
        return { status: 404, payload: err('未知端点') };
    }
    return { status: 200, payload: ok(sanitize(data)) };
  } catch (e) {
    return { status: 500, payload: err(e && e.message ? e.message : String(e)) };
  }
}

export function capabilities() {
  const names = ['CortexBrain','CognitionBase','ReasoningEngine','HyperPool','TrustKernel','SurvivalGuard',
    'CompileKernel','ChainKernel','CostKernel','GuardKernel','SkillMesh','ComputeHypergraph','CapabilityAdapt'];
  const modules = names.map(n => ({ id: n, present: !!(K && K[n]) }));
  // 能力增强：补全规模/版本/就绪态，供监控与前端能力探测；均为元数据，不泄露内部算法细节。
  let methodCount = 0;
  if (K) {
    for (const objName of CALLABLE_OBJECTS) {
      const t = K[objName];
      if (t) methodCount += Object.getOwnPropertyNames(t).filter(n => typeof t[n] === 'function').length;
    }
  }
  return {
    kernelVersion: 'v1',
    apiVersion: 'agi-api/1',
    build: 'backend-v2-2026-12-16',
    ready: !!K,
    objectCount: CALLABLE_OBJECTS.size,
    callableMethodCount: methodCount,
    modules,
  };
}
