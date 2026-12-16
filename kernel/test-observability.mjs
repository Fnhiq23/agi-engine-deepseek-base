/**
 * 后端能力增强（backend v2）专项测试。
 * 直接调用 worker.js 的 fetch handler（模拟 env），验证：
 *   1) 所有响应携带可观测头 X-Request-Id / X-Response-Time-Ms / Server-Timing；
 *   2) 客户端透传 X-Request-Id 被尊重（格式非法则重新生成）；
 *   3) /api/v1/meta 轻量、字段完整、GET 可达、不触发内核初始化；
 *   4) capabilities 增强字段（apiVersion/build/ready/objectCount/callableMethodCount）；
 *   5) 错误语义：405 方法不允许 / 400 凭据字段拒绝 / 404 未知端点；
 *   6) brain/run + call 回归仍正常。
 * 用法：node kernel/test-observability.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Node18 无全局 crypto.randomUUID 时补齐（Worker 运行时原生支持）。
if (!(globalThis.crypto && globalThis.crypto.randomUUID)) {
  globalThis.crypto = { randomUUID: () => 'req-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10) };
}
// worker.js 为 .js 且无 type:module，Node18 按 CJS 解析会失败。
// 复制为同目录临时 .mjs（保证 './kernel/api.mjs' 相对路径不变）后加载。
const tmpWorker = path.join(__dirname, '..', 'worker.__obs_test.mjs');
fs.copyFileSync(path.join(__dirname, '..', 'worker.js'), tmpWorker);
const worker = (await import('file://' + tmpWorker)).default;
process.on('exit', () => { try { fs.unlinkSync(tmpWorker); } catch (_) {} });

let pass = 0, fail = 0;
const ok = (name, cond, detail) => {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? ' :: ' + detail : '')); }
};

const BASE = 'https://unit.test';
const env = { AI: null }; // 无 AI binding，纯测 API 路由与可观测性
const ctx = { waitUntil() {}, passThroughOnException() {} };

async function req(path, opts = {}) {
  const headers = Object.assign({}, opts.headers || {});
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const r = new Request(BASE + path, {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body)) : undefined,
  });
  const resp = await worker.fetch(r, env, ctx);
  let data = null;
  try { data = await resp.json(); } catch (_) {}
  return { resp, data };
}

console.log('=== 后端可观测性专项测试 (backend v2) ===');

// 1) 可观测响应头
{
  const { resp } = await req('/health');
  ok('health 200', resp.status === 200);
  ok('X-Request-Id 存在', !!resp.headers.get('X-Request-Id'));
  ok('X-Response-Time-Ms 存在且非负数字', (() => {
    const v = resp.headers.get('X-Response-Time-Ms');
    return v !== null && !isNaN(Number(v)) && Number(v) >= 0;
  })());
  ok('Server-Timing 存在', /total;dur=\d+/.test(resp.headers.get('Server-Timing') || ''));
  ok('CORS 头存在', resp.headers.get('Access-Control-Allow-Origin') === '*');
}

// 2) 请求 ID 透传 + 非法格式重新生成
{
  const { resp } = await req('/health', { headers: { 'X-Request-Id': 'trace-abc123' } });
  ok('合法 X-Request-Id 透传', resp.headers.get('X-Request-Id') === 'trace-abc123');
  const { resp: resp2 } = await req('/health', { headers: { 'X-Request-Id': 'bad id with spaces!!' } });
  ok('非法 X-Request-Id 被替换为新 ID', /^(req-|[\da-f-]{8,})/i.test(resp2.headers.get('X-Request-Id') || '') && resp2.headers.get('X-Request-Id') !== 'bad id with spaces!!');
}

// 3) meta 端点
{
  const { resp, data } = await req('/api/v1/meta');
  ok('meta GET 200', resp.status === 200);
  ok('meta ok=true', data && data.ok === true);
  ok('meta 含 build', data && /backend-v2/.test(data.build || ''));
  ok('meta 含 schema agi-api/1', data && data.schema === 'agi-api/1');
  ok('meta endpoints 含 call/call-batch', data && Array.isArray(data.endpoints) && data.endpoints.includes('call') && data.endpoints.includes('call/batch'));
  ok('meta 不泄露 modules（轻量）', data && data.modules === undefined);
  ok('meta 可观测头齐全', !!resp.headers.get('X-Request-Id') && !!resp.headers.get('X-Response-Time-Ms'));
  const { resp: rp } = await req('/api/v1/meta', { method: 'POST', body: {} });
  ok('meta POST 允许（只读端点不强制 GET）', rp.status === 200);
}

// 4) capabilities 增强字段
{
  const { resp, data } = await req('/api/v1/capabilities');
  ok('capabilities 200', resp.status === 200);
  ok('capabilities apiVersion', data && data.apiVersion === 'agi-api/1');
  ok('capabilities build', data && /backend-v2/.test(data.build || ''));
  ok('capabilities ready=true', data && data.ready === true);
  ok('capabilities objectCount>0', data && data.objectCount > 0, 'got=' + (data && data.objectCount));
  ok('capabilities callableMethodCount>0', data && data.callableMethodCount > 0, 'got=' + (data && data.callableMethodCount));
}

// 5) 错误语义
{
  const { resp: r405 } = await req('/api/v1/brain/run', { method: 'DELETE' });
  ok('DELETE brain/run -> 405', r405.status === 405);
  const { resp: r400, data: d400 } = await req('/api/v1/brain/run', { method: 'POST', body: { q: 'x', apiKey: 'should-be-rejected' } });
  ok('凭据字段 apiKey -> 400', r400.status === 400);
  ok('400 响应带 requestId', d400 && !!d400.requestId || !!r400.headers.get('X-Request-Id'));
  const { resp: r404 } = await req('/api/v1/no-such-route', { method: 'POST', body: {} });
  ok('未知端点 -> 404', r404.status === 404);
}

// 6) 功能回归
{
  const { resp, data } = await req('/api/v1/brain/run', { method: 'POST', body: { q: '认知科学与人工智能的预测编码', opts: { budget: 2000 } } });
  ok('brain/run 200', resp.status === 200);
  ok('brain/run ok=true 且有数据', data && data.ok === true && data.data !== null);
  const { resp: rc, data: dc } = await req('/api/v1/call', { method: 'POST', body: { obj: 'CortexBrain', method: 'status' } });
  ok('call 200', rc.status === 200);
  ok('call ok=true', dc && dc.ok === true);
}

console.log('\nRESULT: PASS=' + pass + ' FAIL=' + fail + ' TOTAL=' + (pass + fail));
process.exit(fail === 0 ? 0 : 1);
