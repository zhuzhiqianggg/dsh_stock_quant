/**
 * 系统管家的测试。
 *
 * 重点验证那条分界线：
 *   能自己修的（装依赖、起服务、跑采集）→ 自动做
 *   必须用户来的（装通达信、授权交易）→ 清晰说明，不假装成功
 */
import assert from 'node:assert/strict';
import { CHECKS, planRepairs, stewardPrompt, summarize } from '../lib/steward.js';

let pass = 0, fail = 0;
const check = (label, fn) => {
  try { fn(); pass += 1; console.log('PASS  ' + label); }
  catch (e) { fail += 1; console.log('FAIL  ' + label + '  ' + (e?.message ?? e)); }
};

console.log('=== 巡检项定义 ===');
check('六个巡检项', () => assert.equal(CHECKS.length, 6));
check('每项都有修复动作', () => {
  for (const c of CHECKS) assert.ok(c.fix, `${c.id} 没有 fix`);
});
check('明确哪些需要用户参与', () => {
  const userNeeded = CHECKS.filter((c) => c.needsUser).map((c) => c.id);
  assert.ok(userNeeded.includes('database'), '通达信导入应该标为用户参与');
  assert.ok(userNeeded.includes('client'), '交易客户端应该标为用户参与');
  assert.ok(!userNeeded.includes('deps'), '装依赖不该需要用户参与');
});

console.log('\n=== 全新安装：什么都没配 ===');
const fresh = summarize({
  pythonOk: false, depsOk: false, db: null, service: false,
  clientEnabled: false, tdxPath: null,
});
check('Python 异常', () => assert.equal(fresh.results.python.ok, false));
check('数据库缺失', () => assert.equal(fresh.results.database.ok, false));

const freshPlan = planRepairs(fresh.results);
check('有阻塞项', () => assert.equal(freshPlan.blocked, true));
check('列出要修的动作', () => assert.ok(freshPlan.actions.length >= 3));
check('分别告诉用户要做什么', () => {
  const asks = freshPlan.needsUser.map((n) => n.id);
  assert.ok(asks.includes('database'), `实际 ${JSON.stringify(asks)}`);
});

console.log('\n=== 环境齐全，服务没起 ===');
const svcDown = summarize({
  pythonOk: true, depsOk: true, db: { rows: 1000000, latest_date: new Date().toISOString().slice(0, 10) },
  service: false, clientEnabled: false, tdxPath: 'C:\\new_tdx64',
});
check('服务是唯一阻塞项', () => {
  const blockers = planRepairs(svcDown.results).actions.map((a) => a.id);
  assert.deepEqual(blockers, ['service']);
});
check('服务可以自动拉起（不需要问用户）', () => {
  const plan = planRepairs(svcDown.results);
  assert.ok(!plan.needsUser.some((n) => n.id === 'service'));
});

console.log('\n=== 数据陈旧 ===');
const stale = summarize({
  pythonOk: true, depsOk: true,
  db: { rows: 1000000, latest_date: '2020-01-01' },
  service: true, clientEnabled: false, tdxPath: 'C:\\new_tdx64',
});
check('陈旧被识别', () => assert.equal(stale.results.freshness.ok, false));
check('陈旧触发采集动作', () => {
  const plan = planRepairs(stale.results);
  assert.ok(plan.actions.some((a) => a.id === 'freshness'));
});
check('陈旧不阻塞', () => {
  // 数据陈旧是 warning，不该算 blocked（前提是其他 blocker 都 ok）
  const plan = planRepairs({ ...stale.results, client: { ok: false } });
  const hasBlocker = plan.actions.some((a) => {
    const def = CHECKS.find((c) => c.id === a.id);
    return def?.weight === 'blocker';
  });
  assert.equal(hasBlocker, false);
});

console.log('\n=== 一切正常 ===');
const healthy = summarize({
  pythonOk: true, depsOk: true,
  db: { rows: 10000000, latest_date: new Date().toISOString().slice(0, 10) },
  service: true, clientEnabled: true, tdxPath: 'C:\\new_tdx64',
});
check('没有要修的动作', () => assert.equal(planRepairs(healthy.results).actions.length, 0));
check('不阻塞', () => assert.equal(planRepairs(healthy.results).blocked, false));

console.log('\n=== 空数据库（有文件但没数据）===');
const emptyDb = summarize({
  pythonOk: true, depsOk: true, db: { rows: 0, latest_date: null },
  service: true, clientEnabled: false, tdxPath: null,
});
check('空库被识别为阻塞', () => assert.equal(emptyDb.results.database.ok, false));
check('空库提示装通达信', () => {
  const plan = planRepairs(emptyDb.results);
  const db = plan.needsUser.find((n) => n.id === 'database');
  assert.ok(db?.ask.includes('通达信'), String(db?.ask));
});

console.log('\n=== 管家提示词 ===');
const prompt = stewardPrompt({
  root: 'C:\\works\\quant\\feed',
  python: 'python 3.12',
  results: svcDown.results,
});
check('包含职责边界', () => assert.ok(prompt.includes('不产生任何交易观点')));
check('包含环境信息', () => assert.ok(prompt.includes('quant\\feed')));
check('包含巡检结果', () => assert.ok(prompt.includes('数据服务进程')));
check('包含约束', () => assert.ok(prompt.includes('修不好就说修不好')));

console.log(`\n${fail === 0 ? 'ALL STEWARD TESTS PASSED' : fail + ' FAILED'} (${pass} passed)`);
process.exit(fail === 0 ? 0 : 1);
