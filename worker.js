/**
 * AGI Engine · DeepSeek 免费云底座（Cloudflare Worker）
 * ------------------------------------------------------------------
 * 用 Cloudflare Workers AI 免费层跑 DeepSeek-R1-Distill-Qwen-32B，
 * 包装成 OpenAI 兼容 /v1/chat/completions，补 CORS、转发 SSE、藏鉴权。
 * 直接填进 AGI Engine App 的接力通道池作为「稳定输出底座」。
 *
 * 免费：Cloudflare Workers AI 每天 10,000 Neurons（免费账户），无需信用卡/GPU。
 * 鉴权：优先用 AI binding（env.AI，部署时绑定，无需管理 API Token）；
 *       也可回退 REST（env.CF_ACCOUNT_ID + env.CF_API_TOKEN）。
 * 保护：可选 env.ACCESS_KEY，防止端点被公开白嫖额度。
 * ------------------------------------------------------------------
 */

// Workers AI 免费模型池（第一个为主）。均为官方免费层可用模型。
const MODEL_POOL = [
  '@cf/deepseek-ai/deepseek-r1-distill-qwen-32b',  // 主：DeepSeek R1 蒸馏 32B
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',      // 兜底：R1 限流时切轻量高速模型
  '@cf/qwen/qwen2.5-72b-instruct',                 // 再兜底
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
        provider: 'Cloudflare Workers AI (free tier)',
        models: MODEL_POOL,
        authMode: env.AI ? 'binding' : (env.CF_API_TOKEN ? 'rest' : 'none'),
        note: 'OpenAI-compatible. Add to AGI Engine App relay channel pool.',
      });
    }
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

    // 可选调用鉴权
    if (env.ACCESS_KEY) {
      const provided = request.headers.get('X-API-Key') || '';
      const bearer = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
      if (provided !== env.ACCESS_KEY && bearer !== env.ACCESS_KEY) {
        return json({ error: 'Invalid API key' }, 401);
      }
    }

    const hasBinding = !!env.AI;
    const hasRest = !!(env.CF_ACCOUNT_ID && env.CF_API_TOKEN);
    if (!hasBinding && !hasRest) {
      return json({ error: '未配置鉴权：请在 wrangler 绑定 AI，或设置 CF_ACCOUNT_ID + CF_API_TOKEN。' }, 500);
    }

    let body;
    try { body = await request.json(); }
    catch (e) { return json({ error: 'Invalid JSON body' }, 400); }

    // 规范化：system + 最近 20 轮，裁剪长度
    let messages = Array.isArray(body.messages) ? body.messages : [];
    const system = messages.filter(m => m && m.role === 'system').slice(0, 1);
    const rest = messages.filter(m => m && m.role !== 'system').slice(-20);
    messages = [...system, ...rest];
    const stream = !!body.stream;
    const maxTokens = Math.min(Number(body.max_tokens) || 2048, 8192);

    const wantModel = String(body.model || '').trim();
    const models = MODEL_POOL.includes(wantModel)
      ? [wantModel, ...MODEL_POOL.filter(m => m !== wantModel)]
      : MODEL_POOL;

    let lastErr = '';
    for (const model of models) {
      const params = {
        messages,
        stream,
        max_tokens: maxTokens,
        temperature: typeof body.temperature === 'number' ? body.temperature : 0.7,
      };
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
          if (!r.ok) { lastErr = `${model} -> HTTP ${r.status}`; try { await r.body?.cancel(); } catch (_) {} continue; }
          if (stream && r.body) {
            const h = new Headers(r.headers);
            for (const [k, v] of Object.entries(CORS)) h.set(k, v);
            h.set('X-Served-Model', model); h.set('X-Powered-By', 'agi-engine-deepseek-base');
            return new Response(r.body, { status: 200, headers: h });
          }
          aiResult = await r.json();
          // REST 返回 {success,result:{response}}，统一成 {response}
          if (aiResult && aiResult.result) aiResult = aiResult.result;
        }

        // binding 流式：返回的是 ReadableStream
        if (stream && aiResult && typeof aiResult.pipeTo === 'function') {
          const h = { ...CORS, 'Content-Type': 'text/event-stream', 'X-Served-Model': model, 'X-Powered-By': 'agi-engine-deepseek-base' };
          return new Response(aiResult, { status: 200, headers: h });
        }

        // 非流式：把 Workers AI 原生 {response} 转成 OpenAI choices 结构
        return json(toOpenAI(aiResult, model), 200, { 'X-Served-Model': model });
      } catch (e) {
        lastErr = `${model} -> ${String(e && e.message || e)}`;
        // Neurons 用尽(429)/模型错误：换下一个
        continue;
      }
    }
    return json({ error: '所有模型均不可用（免费额度可能已用尽）', detail: lastErr }, 502);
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
