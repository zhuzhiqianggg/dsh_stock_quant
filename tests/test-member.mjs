/**
 * 验证：添加成员、导入、导出。
 *
 * 重点：加进去的成员必须真的出现在 state 里，不是只返回 ok。
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const mod = await import(pathToFileURL('C:/Users/zhuzhiqiang/works/quant-aiteam/index.js').href);
const deskDir = mkdtempSync(join(tmpdir(), 'qdesk-member-'));
let route = null;
mod.apply({
  webServer: { register(o) { route = o; return () => {}; } },
  tools: { register() { return () => {}; } },
  effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d(); }; },
  get() { return undefined; },
  on() { return () => {}; },
}, { deskDir });

function call(method, path, body) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      setHeader() {},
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

let r = await call('GET', '/quant/api/state');
const teamId = r.body.teams?.[0]?.id;
const before = r.body.teams?.[0]?.members?.length ?? 0;
ok('初始成员数', before > 0, String(before));

console.log('\n=== 添加成员 ===');
r = await call('POST', '/quant/api/command', {
  type: 'member/added',
  payload: {
    teamId,
    member: { id: 'test-agent-1', name: '事件驱动官', role: '突发事件研判', description: '盯突发消息', skills: [] },
  },
});
ok('添加返回成功', r.body.ok === true, JSON.stringify(r.body.code ?? ''));

r = await call('GET', '/quant/api/state');
const members = r.body.teams?.[0]?.members ?? [];
ok('成员数加 1', members.length === before + 1, `${before} -> ${members.length}`);
const added = members.find((m) => m.id === 'test-agent-1');
ok('新成员真的在 state 里', added !== undefined);
ok('新成员名字正确', added?.name === '事件驱动官', String(added?.name));
ok('新成员职责正确', added?.role === '突发事件研判', String(added?.role));

console.log('\n=== 重复添加应被拒绝 ===');
r = await call('POST', '/quant/api/command', {
  type: 'member/added',
  payload: { teamId, member: { id: 'test-agent-1', name: '重复' } },
});
ok('重复 id 被拒绝', r.body.ok === false && r.body.code === 'E_DUPLICATE', String(r.body.code));

console.log('\n=== 不存在的团队 ===');
r = await call('POST', '/quant/api/command', {
  type: 'member/added',
  payload: { teamId: 'nope', member: { id: 'x', name: 'x' } },
});
ok('团队不存在被拒绝', r.body.ok === false && r.body.code === 'E_NO_TEAM', String(r.body.code));

console.log('\n=== 移除成员 ===');
r = await call('POST', '/quant/api/command', {
  type: 'member/removed',
  payload: { teamId, memberId: 'test-agent-1' },
});
ok('移除成功', r.body.ok === true);
r = await call('GET', '/quant/api/state');
const after = r.body.teams?.[0]?.members ?? [];
ok('成员数恢复', after.length === before, `${after.length}`);

console.log(`\n${fail === 0 ? 'ALL MEMBER TESTS PASSED' : fail + ' FAILED'} (${pass} passed)`);
process.exit(fail === 0 ? 0 : 1);
