/**
 * AGI Kernel Client —— 前端薄客户端调用算法后端的统一封装。
 *
 * 设计（宪法 v4.0 内外有别）：
 *  - 前端不再包含任何核心算法，只发交互数据、收计算结果；
 *  - 本文件不含 Key 处理——用户 API Key 由 LLM Connector 本地管理，永不出浏览器；
 *  - 所有请求经本客户端，契约层（服务端）会拒绝任何凭据字段。
 *
 * 用法：
 *   import { kernel } from './agi-kernel-client.js';
 *   const r = await kernel.brainRun('知识检索测试', { budget: 2000 });
 *   if (r.ok) render(r.data.text);
 */
(function (root) {
  'use strict';
  // 默认跟随同源（前端与 Worker 同域部署时无需配置）。
  // 前后端分离部署时，必须在页面里调用 AGIKernel.setBase('https://<你的worker域名>')。
  // 注意：不要用占位域名——未部署时任何硬编码地址都会静默失败。
  const DEFAULT_BASE = null;
  let base = null;

  function setBase(url) { base = url || null; }
  function endpoint() {
    if (base) return base.replace(/\/$/, '');
    // 同源部署优先：若前端与 Worker 同域，走 /api/v1
    try {
      const w = root.location && root.location.origin;
      if (w && /^https?:/.test(w)) return w;
    } catch (e) {}
    return DEFAULT_BASE;
  }

  async function call(route, body, opts) {
    opts = opts || {};
    const url = endpoint() + '/api/v1/' + route;
    const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), opts.timeout || 30000) : null;
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {}),
        signal: ctrl ? ctrl.signal : undefined,
      });
      const data = await resp.json();
      return data && typeof data === 'object' ? data
        : { ok: false, schema: 'agi-api/1', data: null, error: 'HTTP ' + resp.status, boundary: null };
    } catch (e) {
      return { ok: false, schema: 'agi-api/1', data: null,
        error: (e && e.name === 'AbortError') ? '请求超时' : String(e && e.message || e), boundary: null };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const kernel = {
    setBase,
    brainRun:    (q, opts) => call('brain/run', { q, opts: opts || {} }),
    brainStatus: ()       => call('brain/status', {}),
    reasonSolve: (task, opts) => call('reason/solve', { task, opts: opts || {} }),
    reasonRecall:(q, limit)   => call('reason/recall', { q, limit: limit || 8 }),
    knowledge:   (q, n)   => call('knowledge/query', { q, n: n || 6 }),
    mathVerify:  (expr, data) => call('math/verify', { expr, data }),
    trustGate:   (lines, profile) => call('trust/gate', { lines, profile }),
    guardScan:   (text)   => call('guard/scan', { text }),
    compile:     (corpus, opts) => call('compile/apply', { corpus, opts: opts || {} }),
    chainVerify: (chain)  => call('chain/verify', { chain }),
    capabilities: ()      => call('capabilities', {}),
    health:      ()       => call('health', {}),
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = { kernel };
  root.AGIKernel = kernel;
})(typeof window !== 'undefined' ? window : globalThis);
