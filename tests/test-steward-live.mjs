/**
 * 实测系统管家：起一个假宿主，看启动时巡检报了什么。
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const mod = await import(pathToFileURL('C:/Users/zhuzhiqiang/works/quant-aiteam/index.js').href);
const deskDir = mkdtempSync(join(tmpdir(), 'steward-'));
let route = null;

const logs = [];
const origLog = console.log;
const origWarn = console.warn;
console.log = (...a) => { logs.push(a.join(' ')); origLog(...a); };
console.warn = (...a) => { logs.push(a.join(' ')); origWarn(...a); };

mod.apply({
  webServer: { register(o) { route = o; return () => {}; } },
  tools: { register() { return () => {}; } },
  effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d(); }; },
  get() { return undefined; },
  on() { return () => {}; },
}, { deskDir });

// 等管家巡检完（feed 自举最多 15 秒）
await new Promise((r) => setTimeout(r, 18000));

console.log = origLog;
console.warn = origWarn;

const stewardLogs = logs.filter((l) => l.includes('[quant'));
console.log('\n=== 启动日志 ===');
for (const line of stewardLogs) console.log('  ' + line);

// 读 /steward 接口
const result = await new Promise((resolve) => {
  const res = {
    statusCode: 200, setHeader() {},
    end(p) { resolve(JSON.parse(p)); },
  };
  const req = { method: 'GET', url: '/quant/api/steward', headers: {}, async *[Symbol.asyncIterator]() {} };
  Promise.resolve(route.handler(req, res, { signal: { aborted: false } })).catch((e) => resolve({ ok: false, error: String(e) }));
});

console.log('\n=== /steward 接口 ===');
console.log('  ok:', result.ok);
const results = result.results ?? {};
for (const [key, value] of Object.entries(results)) {
  console.log(`  ${key.padEnd(12)} ${value.ok ? '✓ 正常' : '✗ ' + (value.detail ?? '异常')}`);
}
console.log('  待处理动作:', (result.actions ?? []).length);
console.log('  需要你操作:', (result.needsUser ?? []).map((n) => n.label).join(', ') || '无');

let failures = 0;
const check = (label, cond, extra = '') => {
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) failures += 1;
};

console.log('\n=== 判定 ===');
check('/steward 接口有返回', result.ok === true);
check('巡检结果非空', Object.keys(results).length >= 5, `${Object.keys(results).length} 项`);
check('报告了服务状态', 'service' in results);
check('报告了数据库状态', 'database' in results);
check('报告了客户端状态', 'client' in results);
check('启动日志里有管家输出', stewardLogs.some((l) => l.includes('管家')));

console.log();
console.log(failures === 0 ? 'STEWARD LIVE OK' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
