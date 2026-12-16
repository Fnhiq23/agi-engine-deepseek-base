/**
 * AGI Engine · DeepSeek 免费云底座（Cloudflare Worker）
 * ------------------------------------------------------------------
 * 目标：给 AGI Engine App 提供一个「稳定、免费、真 DeepSeek」的保险底座。
 *
 * 通道策略（按顺序 tries）：
 *   1) OVHcloud AI Endpoints —— 真正的 DeepSeek-V4.1-Flash-1017（推理模型），
 *      免 key / 免注册 / OpenAI 兼容。服务端转发，绕过 CORS 与浏览器限制。
 *      限制 2 req/min/IP，但 Worker 全球出口 IP 分散；限流(429)即降级。
 *   2) Cloudflare Workers AI binding —— env.AI.run()，跑 llama-3.3-70b 兜底，
 *      OVH 限流或不可用时无缝接管，保证"永不断"。免费每日 neurons。
 *
 * 对外保持 OpenAI /v1/chat/completions 兼容（含 SSE 流式），App 无需改动。
 *
 * 可观测性增强（backend v2）：
 *   - 每个响应统一注入 X-Request-Id / X-Response-Time-Ms / Server-Timing；
 *   - 结构化 JSON 访问日志（route/status/ms/served/error），不记录任何用户内容或凭据；
 *   - 只读 /api/v1/meta 端点提供版本/拓扑/端点清单，供监控与能力探测。
 * ------------------------------------------------------------------
 */

// 后端构建标识（能力增强发布时递增；与前端 app.html 的 build vN 无关）。
const BACKEND_BUILD = 'backend-v2-2026-12-16';

// OVH 真 DeepSeek（首选）。更多免 key 模型见 /v1/models。
const OVH = {
  endpoint: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions',
  models: [
    'DeepSeek-V4.1-Flash-1017', // 真 DeepSeek，带 reasoning
  ],
};

// Workers AI 兜底池（第一个为主）。
const FALLBACK_POOL = [
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/qwen/qwen2.5-72b-instruct',
  '@cf/deepseek-ai/deepseek-r1-distill-qwen-32b',
];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key, X-Request-Id',
  'Access-Control-Max-Age': '86400',
  'Access-Control-Expose-Headers': 'X-Request-Id, X-Response-Time-Ms, Server-Timing, X-Served-Model, X-Powered-By',
};

// ---- 可观测性工具 -----------------------------------------------------
function requestId() {
  try { if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (_) {}
  return 'req-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

/** 统一 json 响应，附带可观测响应头（rid 由调用方透传）。 */
const json = (obj, status = 200, extra = {}, rid = null, t0 = 0) => {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    ...CORS,
    ...(rid ? { 'X-Request-Id': rid } : {}),
    ...(t0 ? { 'X-Response-Time-Ms': String(Date.now() - t0) } : {}),
    ...extra,
  };
  if (rid && t0) headers['Server-Timing'] = 'total;dur=' + (Date.now() - t0);
  return new Response(JSON.stringify(obj), { status, headers });
};

/** 结构化访问日志：只记元数据，绝不记录请求体 / 用户内容 / 凭据。 */
function accessLog(meta) {
  try {
    console.log(JSON.stringify(Object.assign({ svc: 'agi-engine-deepseek-base', build: BACKEND_BUILD }, meta)));
  } catch (_) {}
}

/** 给流式/透传响应补可观测头（不触碰 body）。 */
function withObs(resp, rid, t0) {
  const h = new Headers(resp.headers);
  for (const [k, v] of Object.entries(CORS)) { try { h.set(k, v); } catch (_) {} }
  if (rid) h.set('X-Request-Id', rid);
  if (t0) h.set('X-Response-Time-Ms', String(Date.now() - t0));
  if (rid && t0) h.set('Server-Timing', 'total;dur=' + (Date.now() - t0));
  return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers: h });
}

// kernel/api.mjs 惰性单例：Worker 热实例内只 import 一次，避免每请求动态解析开销。
let _apiModule = null;
async function apiModule() {
  if (!_apiModule) _apiModule = await import('./kernel/api.mjs');
  return _apiModule;
}

function normalizeMessages(body) {
  let messages = Array.isArray(body.messages) ? body.messages : [];
  const system = messages.filter(m => m && m.role === 'system').slice(0, 1);
  const rest = messages.filter(m => m && m.role !== 'system').slice(-20);
  return [...system, ...rest];
}

/** 透传上游 OpenAI 兼容响应（非流解析、流直接转发 body） */
async function passthroughOpenAI(r, servedModel, wantStream) {
  if (wantStream && r.body) {
    const h = new Headers(r.headers);
    for (const [k, v] of Object.entries(CORS)) h.set(k, v);
    h.set('Content-Type', 'text/event-stream');
    h.set('X-Served-Model', servedModel);
    h.set('X-Powered-By', 'agi-engine-deepseek-base');
    return new Response(r.body, { status: 200, headers: h });
  }
  const data = await r.json();
  return json(data, 200, { 'X-Served-Model': servedModel, 'X-Powered-By': 'agi-engine-deepseek-base' });
}

export default {
  async fetch(request, env, ctx) {
    const t0 = Date.now();
    // 支持客户端透传 X-Request-Id（端到端链路追踪）；无则生成。
    let rid = '';
    try { rid = request.headers.get('X-Request-Id') || ''; } catch (_) {}
    if (!/^[\w.\-]{1,64}$/.test(rid)) rid = requestId(); // 校验格式，防注入
    const url = new URL(request.url);
    const route = url.pathname;
    let status = 200;
    let served = '';
    try {
      const resp = await handle(request, env, ctx, url, rid, t0);
      status = resp.status;
      served = resp.headers.get('X-Served-Model') || '';
      // OPTIONS 已带完整 CORS，无需重复包装；其余统一补头。
      if (request.method === 'OPTIONS') return resp;
      return withObs(resp, rid, t0);
    } catch (e) {
      status = 500;
      accessLog({ rid, route, method: request.method, status, ms: Date.now() - t0, error: String(e && e.message || e) });
      return json({ ok: false, error: 'internal error', requestId: rid }, 500, {}, rid, t0);
    } finally {
      accessLog({ rid, route, method: request.method, status, ms: Date.now() - t0, served });
    }
  },
};

async function handle(request, env, ctx, url, rid, t0) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }

  if (url.pathname === '/health' || url.pathname === '/') {
    return json({
      ok: true,
      service: 'agi-engine-deepseek-base',
      build: BACKEND_BUILD,
      provider: 'OVH DeepSeek (primary) + Cloudflare Workers AI (fallback)',
      primary: 'DeepSeek-V4.1-Flash-1017 (real DeepSeek, no key)',
      models: [OVH.models[0], ...FALLBACK_POOL],
      authMode: env.AI ? 'binding+ovh' : 'ovh',
      note: 'OpenAI-compatible. Primary = real DeepSeek; auto-fallback to CF workers AI on rate limit.',
    }, 200, {}, rid, t0);
  }

  // ===== 算法后端 API（宪法 v4.0：核心资产在服务端，前端只做交互展示）=====
  // 路径：/api/v1/<route>。Key 永不离开浏览器——契约层拒绝凭据字段。
  if (url.pathname.startsWith('/api/v1/')) {
    const route = url.pathname.slice('/api/v1/'.length);
    // 只读探针允许 GET：health / capabilities / meta（meta 不初始化内核，保持轻量）。
    const readOnly = route === 'health' || route === 'capabilities' || route === 'meta';
    if (request.method !== 'POST' && !(readOnly && request.method === 'GET')) {
      return json({ error: 'Method not allowed' }, 405, {}, rid, t0);
    }
    try {
      if (route === 'health') {
        return json({ ok: true, service: 'agi-kernel-api', schema: 'agi-api/1', build: BACKEND_BUILD }, 200, {}, rid, t0);
      }
      if (route === 'meta') {
        // 轻量能力探测：不加载 2.4MB 内核，只返回拓扑与端点清单。
        return json({
          ok: true, schema: 'agi-api/1', build: BACKEND_BUILD,
          service: 'agi-kernel-api',
          endpoints: ['health', 'capabilities', 'meta', 'brain/run', 'brain/status', 'reason/solve',
            'reason/recall', 'knowledge/query', 'math/verify', 'trust/gate', 'guard/scan',
            'compile/apply', 'chain/verify', 'call', 'call/batch'],
          transport: { kernelApi: '/api/v1/*', chatCompat: '/v1/chat/completions' },
          aiBinding: !!env.AI,
          note: 'Kernel API is deterministic & offline-computable; no Key is ever accepted. Chat endpoints are OpenAI-compatible.',
        }, 200, { 'X-Powered-By': 'agi-kernel-api' }, rid, t0);
      }
      const { capabilities, dispatch } = await apiModule();
      if (route === 'capabilities') {
        // 惰性初始化以报告模块就绪状态
        try { const gm = await apiModule(); await gm.getKernel(); } catch (e) {}
        return json(capabilities(), 200, { 'X-Powered-By': 'agi-kernel-api' }, rid, t0);
      }
      let body = {};
      try { body = await request.json(); }
      catch (e) { return json({ ok:false, schema:'agi-api/1', data:null, error:'Invalid JSON body', boundary:null }, 400, {}, rid, t0); }
      const result = await dispatch(route, body);
      return json(result.payload, result.status, { 'X-Powered-By': 'agi-kernel-api' }, rid, t0);
    } catch (e) {
      return json({ ok:false, schema:'agi-api/1', data:null,
        error:'kernel init failed: ' + (e && e.message ? e.message : String(e)), boundary:null }, 500, {}, rid, t0);
    }
  }

  // ===== 模型代理（Key 由前端直连场景使用；此处为免费兜底通道）=====
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405, {}, rid, t0);

  // 可选调用鉴权（默认关闭，避免公开白嫖额度时可开启）
  if (env.ACCESS_KEY) {
    const provided = request.headers.get('X-API-Key') || '';
    const bearer = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (provided !== env.ACCESS_KEY && bearer !== env.ACCESS_KEY) {
      return json({ error: 'Invalid API key' }, 401, {}, rid, t0);
    }
  }

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: 'Invalid JSON body' }, 400, {}, rid, t0); }

  const messages = normalizeMessages(body);
  const stream = !!body.stream;
  const maxTokens = Math.min(Number(body.max_tokens) || 4096, 16384);
  const temperature = typeof body.temperature === 'number' ? body.temperature : 0.7;
  const wantModel = String(body.model || '').trim();
  const lastErrs = [];

  // 上游请求超时：防止 OVH 限流/上游挂起拖死整个 Worker（20s 上限）。
  const upstreamSignal = () => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(20000) : undefined;

  // ---------- 通道 1：OVH 真 DeepSeek ----------
  for (const dm of OVH.models) {
    try {
      const r = await fetch(OVH.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: dm, messages, stream, max_tokens: maxTokens, temperature }),
        signal: upstreamSignal(),
      });
      if (!r.ok) {
        lastErrs.push(`ovh:${dm} -> HTTP ${r.status}`);
        try { await r.body?.cancel(); } catch (_) {}
        continue; // 限流/错误 -> 降级
      }
      return await passthroughOpenAI(r, dm, stream);
    } catch (e) {
      lastErrs.push(`ovh:${dm} -> ${String(e && e.message || e)}`);
      // 网络错误/超时 -> 降级
    }
  }

  // ---------- 通道 2：Cloudflare Workers AI 兜底 ----------
  const hasBinding = !!env.AI;
  const hasRest = !!(env.CF_ACCOUNT_ID && env.CF_API_TOKEN);
  if (hasBinding || hasRest) {
    // 如果请求指定了 AI 池里的模型则优先，否则用默认池
    const models = FALLBACK_POOL.includes(wantModel)
      ? [wantModel, ...FALLBACK_POOL.filter(m => m !== wantModel)]
      : FALLBACK_POOL;
    for (const model of models) {
      const params = { messages, stream, max_tokens: maxTokens, temperature };
      try {
        let aiResult;
        if (hasBinding) {
          aiResult = await env.AI.run(model, params);
        } else {
          const ep = `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/ai/run/${model}`;
          const r = await fetch(ep, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${env.CF_API_TOKEN}` },
            body: JSON.stringify(params),
            signal: upstreamSignal(),
          });
          if (!r.ok) { lastErrs.push(`${model} -> HTTP ${r.status}`); try { await r.body?.cancel(); } catch (_) {} continue; }
          if (stream && r.body) {
            return await passthroughOpenAI(r, model, true);
          }
          aiResult = await r.json();
          if (aiResult && aiResult.result) aiResult = aiResult.result;
        }
        if (stream && aiResult && typeof aiResult.pipeTo === 'function') {
          const h = { ...CORS, 'Content-Type': 'text/event-stream', 'X-Served-Model': model, 'X-Powered-By': 'agi-engine-deepseek-base' };
          return new Response(aiResult, { status: 200, headers: h });
        }
        return json(toOpenAI(aiResult, model), 200, { 'X-Served-Model': model, 'X-Powered-By': 'agi-engine-deepseek-base' }, rid, t0);
      } catch (e) {
        lastErrs.push(`${model} -> ${String(e && e.message || e)}`);
        continue;
      }
    }
  }

  return json({ error: '所有通道均不可用', detail: lastErrs, requestId: rid }, 502, {}, rid, t0);
}

/** Workers AI 原生响应 → OpenAI chat.completion 结构 */
function toOpenAI(aiResult, model) {
  const text = String((aiResult && (aiResult.response ?? aiResult.result?.response)) || '');
  const reasoning = String((aiResult && (aiResult.reasoning ?? aiResult.result?.reasoning)) || '');
  const msg = { role: 'assistant', content: text };
  if (reasoning) msg.reasoning_content = reasoning;
  return {
    id: 'chatcmpl-' + Date.now(),
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, message: msg, finish_reason: 'stop' }],
    usage: aiResult && aiResult.usage ? aiResult.usage : undefined,
  };
}
