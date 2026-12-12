/**
 * 运行开关的测试。
 *
 * 重点：
 *   - 默认全部关闭（装上不跑）
 *   - 开关存在本地文件，不跨机器同步
 *   - 开关打开但环境不全时，如实说"跑不起来"
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_RUNTIME, describeRuntime, readRuntime, writeRuntime } from '../lib/runtime-flags.js';

let pass = 0, fail = 0;
const check = (label, fn) => {
  try { fn(); pass += 1; console.log('PASS  ' + label); }
  catch (e) { fail += 1; console.log('FAIL  ' + label + '  ' + (e?.message ?? e)); }
};

const deskDir = mkdtempSync(join(tmpdir(), 'runtime-'));

console.log('=== 默认值 ===');
check('默认全部关闭', () => {
  assert.equal(DEFAULT_RUNTIME.autoRun, false);
  assert.equal(DEFAULT_RUNTIME.autoTrade, false);
});
check('未落地时不创建文件', () => {
  const r = readRuntime(deskDir);
  assert.equal(r.autoRun, false);
  assert.equal(existsSync(join(deskDir, 'runtime.json')), false);
});

console.log('\n=== 写入与读回 ===');
check('打开自动运行', () => {
  const r = writeRuntime(deskDir, { autoRun: true });
  assert.equal(r.autoRun, true);
  assert.ok(r.updatedAt);
});
check('文件真的写了', () => {
  assert.ok(existsSync(join(deskDir, 'runtime.json')));
});
check('读回来是打开状态', () => {
  assert.equal(readRuntime(deskDir).autoRun, true);
});
check('其他开关不受影响', () => {
  assert.equal(readRuntime(deskDir).autoCollect, true);
  assert.equal(readRuntime(deskDir).autoTrade, false);
});

console.log('\n=== 只改一个不影响别的 ===');
check('打开自动下单', () => {
  writeRuntime(deskDir, { autoTrade: true });
  const r = readRuntime(deskDir);
  assert.equal(r.autoTrade, true);
  assert.equal(r.autoRun, true, 'autoRun 不该被改掉');
});

console.log('\n=== 非法输入 ===');
check('非布尔值被忽略', () => {
  const r = writeRuntime(deskDir, { autoRun: 'yes', autoTrade: 1 });
  assert.equal(r.autoRun, true, '字符串 yes 不该改掉原来的 true');
  assert.equal(r.autoTrade, true, '数字 1 不该改');
});
check('未知字段被忽略', () => {
  const r = writeRuntime(deskDir, { hackTheWorld: true });
  assert.equal(r.hackTheWorld, undefined);
});
check('损坏的文件不会让插件崩溃', () => {
  const bad = mkdtempSync(join(tmpdir(), 'bad-'));
  writeFileSync(join(bad, 'runtime.json'), '{ not json', 'utf-8');
  const r = readRuntime(bad);
  assert.equal(r.autoRun, false);
});

console.log('\n=== 开关 vs 实际能不能跑 ===');
check('全关时说手动模式', () => {
  const d = describeRuntime({ autoRun: false }, { hasDatabase: true, hasFeed: true });
  assert.equal(d.willRun, false);
  assert.ok(d.summary.includes('手动'));
});
check('打开且环境齐全 = 会跑', () => {
  const d = describeRuntime({ autoRun: true }, { hasDatabase: true, hasFeed: true });
  assert.equal(d.willRun, true);
  assert.ok(d.summary.includes('自动运行'));
});
check('打开但没数据库 = 如实说跑不起来', () => {
  const d = describeRuntime({ autoRun: true }, { hasDatabase: false, hasFeed: true });
  assert.equal(d.willRun, false);
  assert.ok(d.blockers.some((b) => b.includes('数据库')), JSON.stringify(d.blockers));
});
check('打开但服务没起 = 如实说', () => {
  const d = describeRuntime({ autoRun: true }, { hasDatabase: true, hasFeed: false });
  assert.equal(d.willRun, false);
  assert.ok(d.blockers.some((b) => b.includes('服务')));
});

console.log('\n=== 文件内容 ===');
check('存的是 JSON 且可读', () => {
  const raw = JSON.parse(readFileSync(join(deskDir, 'runtime.json'), 'utf-8'));
  assert.equal(typeof raw.autoRun, 'boolean');
  assert.equal(typeof raw.updatedAt, 'string');
});

console.log(`\n${fail === 0 ? 'ALL RUNTIME FLAG TESTS PASSED' : fail + ' FAILED'} (${pass} passed)`);
process.exit(fail === 0 ? 0 : 1);

