/**
 * 量化台 ↔ quant-feed 的端到端测试。
 *
 * 起一个假宿主拿到真实路由，再对着真实 feed 服务打。
 * 重点验证：feed 挂了时，量化台也必须明确报错，不能显示空图或 0 市值。
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const mod = await import(pathToFileURL('C:/Users/zhuzhiqiang/works/quant-aiteam/index.js').href);
const deskDir = mkdtempSync(join(tmpdir(), 'qdesk-feed-'));
let route = null;
const ctx = {
  webServer: { register(o) { route = o; return () => {}; } },
  tools: { register() { return () => {}; } },
  effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d(); }; },
  get() { return undefined; },
  on() { return () => {}; },
};
mod.apply(ctx, { deskDir });

function call(method, path, body) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200, headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      end(p) { resolve({ status: this.statusCode, body: p === '' ? null : JSON.parse(p) }); },
    };
    const req = {
      method, url: path, headers: {},
      async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(JSON.stringify(body)); },
    };
    Promise.resolve(route.handler(req, res, { signal: { aborted: false } })).catch(reject);
  });
}

let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => {
  if (cond) { pass += 1; console.log('PASS  ' + label + (extra ? '  ' + extra : '')); }
  else { fail += 1; console.log('FAIL  ' + label + '  ' + extra); }
};

// ---- feed up ---------------------------------------------------------------
let r = await call('GET', '/quant/api/feed/health');
ok('健康检查通过', r.status === 200 && r.body.feed?.up === true, JSON.stringify(r.body.feed?.stats ?? {}));
ok('标注非实时', r.body.feed?.realtime === false);

r = await call('GET', '/quant/api/feed/signals?code=600519&limit=60');
ok('取到信号', r.status === 200 && r.body.ok === true);
ok('拿到名称', r.body.name === '贵州茅台', String(r.body.name));
ok('拿到 K 线序列', (r.body.series ?? []).length >= 24, String((r.body.series ?? []).length));
const last = (r.body.series ?? []).at(-1);
ok('最后一根有 MA20', typeof last?.ma20 === 'number', String(last?.ma20));
ok('最后一根有量比', typeof last?.volumeRatio === 'number', String(last?.volumeRatio));
ok('价格是真实的 1542', Math.abs(Number(last?.close) - 1542) < 0.01, String(last?.close));

r = await call('GET', '/quant/api/feed/bars?code=300750&limit=10');
ok('取到日线', r.status === 200 && r.body.count === 10, String(r.body.count));

// ---- error paths -----------------------------------------------------------
r = await call('GET', '/quant/api/feed/signals');
ok('缺 code 返回 400', r.status === 400, String(r.status));

// 999999 是上证综指，存在；123456 才是真的没有。
r = await call('GET', '/quant/api/feed/signals?code=123456');
ok('不存在的代码返回 503', r.status === 503, String(r.status));
ok('错误带原因', String(r.body.message ?? '').length > 0, String(r.body.message).slice(0, 40));

// ---- feed down -------------------------------------------------------------
const saved = process.env.QUANT_FEED_URL;
process.env.QUANT_FEED_URL = 'http://127.0.0.1:59998';
r = await call('GET', '/quant/api/feed/health');
ok('服务挂了 health 不抛', r.status === 200 && r.body.feed?.up === false);
ok('挂了给出原因', String(r.body.feed?.note ?? '').length > 0);

r = await call('GET', '/quant/api/feed/signals?code=600519');
ok('服务挂了 signals 返回 503', r.status === 503, String(r.status));
ok('503 带错误码', r.body.code === 'E_FEED_DOWN', String(r.body.code));

r = await call('POST', '/quant/api/book/mark');
ok('空持仓时 mark 直接返回', r.status === 200 && r.body.updated === 0, String(r.body.message));
process.env.QUANT_FEED_URL = saved;

console.log(`\n${fail === 0 ? 'ALL DESK-FEED TESTS PASSED' : fail + ' FAILED'} (${pass} passed)`);
process.exit(fail === 0 ? 0 : 1);
