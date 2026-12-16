/**
 * 通用对象调用端点测试（渐进剥壳基础设施）
 * 验证 call / call/batch 能正确调用后端算法对象，且安全边界生效。
 */
import { dispatch, capabilities, getKernel } from './api.mjs';

let pass = 0, fail = 0;
function chk(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS ' + name + (detail ? ' | ' + String(detail).slice(0, 120) : '')); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' | ' + String(detail).slice(0, 120) : '')); }
}

await getKernel();

// T1 单对象调用：CortexBrain.status
{
  const r = await dispatch('call', { obj: 'CortexBrain', method: 'status' });
  chk('T1 call CortexBrain.status', r.status === 200 && r.payload.ok, JSON.stringify(r.payload.data).slice(0, 100));
}
// T2 带参数调用：TernaryCore.add(1,2,3)
{
  const k = await getKernel();
  const hasAdd = k.TernaryCore && typeof k.TernaryCore.add === 'function';
  if (hasAdd) {
    const r = await dispatch('call', { obj: 'TernaryCore', method: 'add', args: [[1, 2, 3]] });
    chk('T2 call TernaryCore.add', r.status === 200 && r.payload.ok, JSON.stringify(r.payload.data));
  } else {
    // 用 UniversalSemantics.stableStringify 作带参调用
    const r = await dispatch('call', { obj: 'UniversalSemantics', method: 'stableStringify', args: [{ b: 2, a: 1 }] });
    chk('T2 call UniversalSemantics.stableStringify', r.status === 200 && r.payload.ok, JSON.stringify(r.payload.data));
  }
}
// T3 非白名单对象被拒
{
  const r = await dispatch('call', { obj: 'localStorage', method: 'getItem', args: ['x'] });
  chk('T3 非白名单对象被拒', r.status === 403 && !r.payload.ok, r.payload.error);
}
// T4 危险方法被拒
{
  const r = await dispatch('call', { obj: 'HyperPool', method: 'persist' });
  chk('T4 危险方法被拒', r.status === 403 && !r.payload.ok, r.payload.error);
}
// T5 方法名注入被拒
{
  const r = await dispatch('call', { obj: 'CortexBrain', method: 'constructor;alert(1)' });
  chk('T5 非法方法名被拒', r.status === 403, r.payload.error);
}
// T6 不存在的方法 404
{
  const r = await dispatch('call', { obj: 'CortexBrain', method: 'noSuchMethod' });
  chk('T6 不存在方法 404', r.status === 404, r.payload.error);
}
// T7 批量调用
{
  const r = await dispatch('call/batch', { calls: [
    { obj: 'CortexBrain', method: 'status' },
    { obj: 'SurvivalGuard', method: 'status' },
    { obj: 'localStorage', method: 'x' },
  ] });
  chk('T7 批量调用部分成功', r.status === 200 && r.payload.data.results.length === 3 && r.payload.data.results[0].ok && !r.payload.data.results[2].ok,
    JSON.stringify(r.payload.data.results.map(x => x.ok)));
}
// T8 批量调用超限被拒
{
  const r = await dispatch('call/batch', { calls: new Array(51).fill({ obj: 'CortexBrain', method: 'status' }) });
  chk('T8 批量超限被拒', r.status === 400, r.payload.error);
}
// T9 capabilities 报告
{
  const c = capabilities();
  chk('T9 capabilities 结构', c.kernelVersion === 'v1' && c.modules.length >= 13 && c.modules.every(m => m.present),
    c.modules.filter(m => m.present).length + '/' + c.modules.length);
}
// T10 凭据字段顶层拒绝仍生效
{
  const r = await dispatch('call', { obj: 'CortexBrain', method: 'status', apiKey: 'x' });
  chk('T10 凭据字段被拒', r.status === 400, r.payload.error);
}

console.log(`\n=== ${pass}/${pass + fail} PASS ===`);
process.exit(fail === 0 ? 0 : 1);
