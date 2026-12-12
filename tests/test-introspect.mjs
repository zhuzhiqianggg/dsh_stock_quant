/**
 * 自省逻辑测试。
 *
 * 重点：同样的亏损幅度，原因不同，结论必须不同。
 *   买了就跌 -> 改入场条件
 *   规则内小亏 -> 不要改规则（改了就是过拟合）
 */
import assert from 'node:assert/strict';
import { reviewTrade, summarizeLessons } from '../lib/introspect.js';

let pass = 0, fail = 0;
const check = (label, fn) => {
  try { fn(); pass += 1; console.log('PASS  ' + label); }
  catch (e) { fail += 1; console.log('FAIL  ' + label + '  ' + (e?.message ?? e)); }
};

const base = { code: '600519', name: '贵州茅台', cost: 100, exitPrice: 92, shares: 100 };

console.log('=== 买入后立即下跌 ===');
check('3 天内亏损 -> 入场过早', () => {
  const r = reviewTrade(base, { daysHeld: 2 });
  assert.equal(r.kind, 'too-early');
  assert.ok(r.action.includes('确认'), r.action);
});

console.log('\n=== 持仓久了才亏 ===');
check('持仓 10 天小亏 -> 正常成本（不改规则）', () => {
  const r = reviewTrade({ ...base, exitPrice: 96 }, { daysHeld: 10 });
  assert.equal(r.kind, 'normal-cost');
  assert.ok(r.verdict.includes('规则允许'));
});

console.log('\n=== 突发利空 ===');
check('持仓期间有 P2 事件 -> 突发利空', () => {
  const r = reviewTrade(base, {
    daysHeld: 5,
    newsEvents: [{ at: '2026-12-12T10:00:00Z', level: 'P2' }],
  });
  assert.equal(r.kind, 'black-swan');
  assert.ok(r.action.includes('新闻雷达'), r.action);
});

console.log('\n=== 止损过紧 ===');
check('止损后回升 -> 被洗出去', () => {
  const r = reviewTrade({ ...base, exitPrice: 94 }, { daysHeld: 8, recoveredAfterExitPct: 8 });
  assert.equal(r.kind, 'stop-too-tight');
  assert.ok(r.action.includes('ATR'), r.action);
});

console.log('\n=== 止损过松 ===');
check('亏 12% -> 止损没执行', () => {
  const r = reviewTrade({ ...base, exitPrice: 88 }, { daysHeld: 10 });
  assert.equal(r.kind, 'stop-too-loose');
});

console.log('\n=== 追高 ===');
check('买在距高点 2% 处 -> 入场太晚', () => {
  const r = reviewTrade({ ...base, exitPrice: 97 }, { daysHeld: 12, entryFromHighPct: -2 });
  assert.equal(r.kind, 'too-late');
});

console.log('\n=== 参数校验 ===');
check('成本为 0 返回 null', () => assert.equal(reviewTrade({ ...base, cost: 0 }), null));
check('数量为 0 返回 null', () => assert.equal(reviewTrade({ ...base, shares: 0 }), null));

console.log('\n=== 聚合 ===');
const reviews = [
  reviewTrade(base, { daysHeld: 2 }),
  reviewTrade(base, { daysHeld: 3 }),
  reviewTrade(base, { daysHeld: 1 }),
  reviewTrade({ ...base, exitPrice: 96 }, { daysHeld: 10 }),
];
check('3 笔入场过早可行动', () => {
  const summary = summarizeLessons(reviews, { minCount: 3 });
  const early = summary.find((s) => s.kind === 'too-early');
  assert.ok(early, '没找到 too-early');
  assert.equal(early.count, 3);
  assert.equal(early.actionable, true);
});
check('1 笔正常成本不可行动', () => {
  const summary = summarizeLessons(reviews, { minCount: 3 });
  const normal = summary.find((s) => s.kind === 'normal-cost');
  assert.equal(normal.actionable, false);
});
check('按出现次数排序', () => {
  const summary = summarizeLessons(reviews, { minCount: 3 });
  assert.ok(summary[0].count >= summary[summary.length - 1].count);
});

console.log(`\n${fail === 0 ? 'ALL INTROSPECT TESTS PASSED' : fail + ' FAILED'} (${pass} passed)`);
process.exit(fail === 0 ? 0 : 1);
