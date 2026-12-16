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
 * ------------------------------------------------------------------
 */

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
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key',
  'Access-Control-Max-Age': '86400',
};

const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS, ...extra },
  });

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
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS });
    }

    const url = new URL(request.url);
    if (url.pathname === '/health' || url.pathname === '/') {
      return json({
        ok: true,
        service: 'agi-engine-deepseek-base',
        provider: 'OVH DeepSeek (primary) + Cloudflare Workers AI (fallback)',
        primary: 'DeepSeek-V4.1-Flash-1017 (real DeepSeek, no key)',
        models: [OVH.models[0], ...FALLBACK_POOL],
        authMode: env.AI ? 'binding+ovh' : 'ovh',
        note: 'OpenAI-compatible. Primary = real DeepSeek; auto-fallback to CF workers AI on rate limit.',
      });
    }
    // ===== 算法后端 API（宪法 v4.0：核心资产在服务端，前端只做交互展示）=====
    // 路径：/api/v1/<route>。Key 永不离开浏览器——契约层拒绝凭据字段。
    if (url.pathname.startsWith('/api/v1/')) {
      const route = url.pathname.slice('/api/v1/'.length);
      // health/capabilities 为只读探针，允许 GET；其余需 body 的端点才要求 POST。
      const readOnly = route === 'health' || route === 'capabilities';
      if (request.method !== 'POST' && !(readOnly && request.method === 'GET')) {
        return json({ error: 'Method not allowed' }, 405);
      }
      try {
        if (route === 'health') {
          return json({ ok: true, service: 'agi-kernel-api', schema: 'agi-api/1' });
        }
        if (route === 'capabilities') {
          const { capabilities } = await import('./kernel/api.mjs');
          // 惰性初始化以报告模块就绪状态
          const { getKernel } = await import('./kernel/api.mjs');
          try { await getKernel(); } catch (e) {}
          return json(capabilities(), 200, { 'X-Powered-By': 'agi-kernel-api' });
        }
        let body = {};
        try { body = await request.json(); }
        catch (e) { return json({ ok:false, schema:'agi-api/1', data:null, error:'Invalid JSON body', boundary:null }, 400); }
        const { dispatch } = await import('./kernel/api.mjs');
        const result = await dispatch(route, body);
        return json(result.payload, result.status, { 'X-Powered-By': 'agi-kernel-api' });
      } catch (e) {
        return json({ ok:false, schema:'agi-api/1', data:null,
          error:'kernel init failed: ' + (e && e.message ? e.message : String(e)), boundary:null }, 500);
      }
    }
    // ===== 模型代理（Key 由前端直连场景使用；此处为免费兜底通道）=====
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

    // 可选调用鉴权（默认关闭，避免公开白嫖额度时可开启）
    if (env.ACCESS_KEY) {
      const provided = request.headers.get('X-API-Key') || '';
      const bearer = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
      if (provided !== env.ACCESS_KEY && bearer !== env.ACCESS_KEY) {
        return json({ error: 'Invalid API key' }, 401);
      }
    }

    let body;
    try { body = await request.json(); }
    catch (e) { return json({ error: 'Invalid JSON body' }, 400); }

    const messages = normalizeMessages(body);
    const stream = !!body.stream;
    const maxTokens = Math.min(Number(body.max_tokens) || 4096, 16384);
    const temperature = typeof body.temperature === 'number' ? body.temperature : 0.7;
    const wantModel = String(body.model || '').trim();
    const lastErrs = [];

    // ---------- 通道 1：OVH 真 DeepSeek ----------
    for (const dm of OVH.models) {
      try {
        const r = await fetch(OVH.endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: dm,
            messages,
            stream,
            max_tokens: maxTokens,
            temperature,
          }),
        });
        if (!r.ok) {
          lastErrs.push(`ovh:${dm} -> HTTP ${r.status}`);
          try { await r.body?.cancel(); } catch (_) {}
          continue; // 限流/错误 -> 降级
        }
        return await passthroughOpenAI(r, dm, stream);
      } catch (e) {
        lastErrs.push(`ovh:${dm} -> ${String(e && e.message || e)}`);
        // 网络错误 -> 降级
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
          return json(toOpenAI(aiResult, model), 200, { 'X-Served-Model': model, 'X-Powered-By': 'agi-engine-deepseek-base' });
        } catch (e) {
          lastErrs.push(`${model} -> ${String(e && e.message || e)}`);
          continue;
        }
      }
    }

    return json({ error: '所有通道均不可用', detail: lastErrs }, 502);
  },
};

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
