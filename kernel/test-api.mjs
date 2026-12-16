/**
 * 算法 API 契约测试（Node 模拟 Cloudflare Worker 的 ESM 动态 import 环境）。
 * 验证：内核可加载、端点可调用、Key 字段被拒、输出脱敏、boundary 声明存在。
 * 用法: node kernel/test-api.mjs
 */
import { installStubs } from './browser-stubs.mjs';
installStubs(globalThis); // 必须在 import api.mjs（进而 import 内核）之前

const { dispatch, capabilities, getKernel } = await import('./api.mjs');
let pass = 0, fail = 0;
function chk(name, cond, detail) {
  if (cond) { pass++; console.log('PASS ' + name + (detail ? ' | ' + JSON.stringify(detail).slice(0,120) : '')); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' | ' + JSON.stringify(detail).slice(0,200) : '')); }
}

try {
  await getKernel();
  chk('内核加载', true);
} catch (e) {
  chk('内核加载', false, e.message);
  console.error(e.stack);
  process.exit(1);
}

// S1 全模块存在
const caps = capabilities();
const present = caps.modules.filter(m => m.present).map(m => m.id);
chk('S1 核心模块就绪(>=10)', present.length >= 10, present);

// S2 brain/run 正常
{
  const r = await dispatch('brain/run', { q: '知识检索与推理测试', opts: { budget: 2000 } });
  chk('S2 brain/run 200', r.status === 200 && r.payload.ok, { status: r.status, count: r.payload.data?.count });
  chk('S2b brain/run six stages', r.payload.data?.trace?.stages?.length === 6, r.payload.data?.trace?.stages);
  chk('S2c boundary 声明存在', !!r.payload.boundary && /非 AGI/.test(r.payload.boundary), r.payload.boundary);
}

// S3 brain/status
{
  const r = await dispatch('brain/status', {});
  chk('S3 brain/status 200', r.status === 200 && r.payload.ok, r.payload.data);
}

// S4 Key 字段被拒（契约层强制 Key 永不离开浏览器）
{
  const r = await dispatch('brain/run', { q: 'test', apiKey: 'sk-secret', opts: {} });
  chk('S4 凭据字段被拒 400', r.status === 400, r.payload.error);
}

// S5 体积闸
{
  const r = await dispatch('brain/run', { q: 'x'.repeat(210000) });
  chk('S5 超大请求被拒 400', r.status === 400, r.payload.error?.slice(0,50));
}

// S6 空 q 被拒
{
  const r = await dispatch('brain/run', { q: '' });
  chk('S6 空查询被拒 400', r.status === 400, r.payload.error);
}

// S7 guard/scan
{
  const r = await dispatch('guard/scan', { text: '这是正常的对外产品描述' });
  chk('S7 guard/scan 200', r.status === 200 && r.payload.ok, r.payload.data);
}

// S8 reason/recall
{
  const r = await dispatch('reason/recall', { q: '测试', limit: 3 });
  chk('S8 reason/recall 200', r.status === 200 && r.payload.ok, { status: r.status, count: r.payload.data?.count });
}

// S9 未知端点
{
  const r = await dispatch('unknown/route', {});
  chk('S9 未知端点 404', r.status === 404, r.payload.error);
}

console.log(`\n=== ${pass}/${pass+fail} PASS ===`);
process.exit(fail ? 1 : 0);
