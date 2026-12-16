/**
 * 本地算法 API 服务器（仅用于测试薄客户端契约；生产用 Cloudflare Worker）。
 * 用法: node kernel/serve-local.mjs [port]  然后浏览器打开 sdk/thin-client-demo.html
 */
import http from 'http';
import { installStubs } from './browser-stubs.mjs';
installStubs(globalThis);
const { dispatch, capabilities, getKernel } = await import('./api.mjs');
await getKernel();
const PORT = Number(process.argv[2]) || 8787;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return; }
  const u = new URL(req.url, 'http://localhost');
  const send = (obj, status=200) => { res.writeHead(status, { ...CORS, 'Content-Type':'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  if (!u.pathname.startsWith('/api/v1/')) { send({ error:'not found' }, 404); return; }
  const route = u.pathname.slice('/api/v1/'.length);
  try {
    if (route === 'capabilities') { send({ ok:true, schema:'agi-api/1', data:capabilities(), error:null, boundary:null }); return; }
    if (route === 'health') { send({ ok:true, service:'agi-kernel-local' }); return; }
    let body=''; for await (const c of req) body+=c;
    let parsed={}; try{ parsed=body?JSON.parse(body):{}; }catch(e){ send({ok:false,error:'bad json'},400); return; }
    const r = await dispatch(route, parsed);
    send(r.payload, r.status);
  } catch(e) { send({ ok:false, error:String(e&&e.message||e) }, 500); }
}).listen(PORT, () => console.log(`算法 API 本地服务: http://localhost:${PORT}/api/v1/brain/run`));
