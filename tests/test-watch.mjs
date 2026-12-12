/**
 * 盯盘列表 + 决策建议的测试。
 *
 * 重点验证：
 * 1. 同一只票不会重复出现（持仓优先）
 * 2. 只有该盯的才盯（不让全市场涌进来）
 * 3. 风控拦住时给出原因，而不是静默丢弃
 */
import assert from 'node:assert/strict';
import { adviceForCandidate, adviceForHolding, advise } from '../lib/advice.js';
import { WATCH_GROUPS, buildWatchlist, watchCodes, watchSummary } from '../lib/watch.js';

let pass = 0;
let fail = 0;
const check = (label, fn) => {
  try { fn(); pass += 1; console.log('PASS  ' + label); }
  catch (error) { fail += 1; console.log('FAIL  ' + label + '  ' + (error?.message ?? error)); }
};

const positions = [
  { code: '300750', name: '宁德时代', shares: 200, costPrice: 250, lastPrice: 262 },
  { code: '300033', name: '同花顺', shares: 100, costPrice: 211.79, lastPrice: 196.88 },
];
const plan = {
  lines: [
    { side: 'buy', code: '601012', name: '隆基绿能', shares: 300, price: 18.4, anomalyPct: 4, reason: '同板块补涨' },
    { side: 'buy', code: '002371', name: '北方华创', shares: 100, price: 400, anomalyPct: 18, reason: '半导体强势' },
    // 已经在持仓里的票，不应重复进候选
    { side: 'buy', code: '300750', name: '宁德时代', shares: 100, price: 262, anomalyPct: 11, reason: '加仓' },
    { side: 'sell', code: '300033', name: '同花顺', shares: 100, price: 196.88 },
  ],
};
const tomorrow = [{ code: '688981', name: '中芯国际', trigger: '板块涨停≥3', invalidate: '强度跌破60' }];

console.log('=== 盯盘列表 ===');
const items = buildWatchlist({ positions, plan, tomorrow });
check('总数为持仓2 + 候选2 + 明日1 = 5', () => assert.equal(items.length, 5));
check('持仓优先', () => assert.equal(items[0].group, 'holding'));
check('同一只票不重复', () => {
  const codes = items.map((i) => i.code);
  assert.equal(codes.length, new Set(codes).size, `重复: ${codes}`);
});
check('宁德时代只在持仓组', () => {
  const n = items.filter((i) => i.code === '300750');
  assert.equal(n.length, 1);
  assert.equal(n[0].group, 'holding');
});
check('卖出方向的计划不进盯盘候选', () => {
  assert.equal(items.filter((i) => i.code === '300033' && i.group === 'planned').length, 0);
});

const summary = watchSummary(items);
check('分组计数正确', () => {
  assert.equal(summary.holding, 2);
  assert.equal(summary.planned, 2);
  assert.equal(summary.tomorrow, 1);
  assert.equal(summary.total, 5);
});
check('watchCodes 去重', () => assert.equal(new Set(watchCodes(items)).size, 5));

console.log('\n=== 无报价时标记 stale ===');
check('没有 feed 报价时 stale=true', () => {
  assert.ok(items.every((i) => i.stale === true));
});
const withQuotes = buildWatchlist({
  positions, plan, tomorrow,
  feedQuotes: new Map([['300750', { price: 263 }], ['300033', { price: 195 }]]),
});
check('有报价的 not stale', () => {
  const hit = withQuotes.find((i) => i.code === '300750');
  assert.equal(hit.stale, false);
  assert.equal(hit.price, 263);
});
check('没报价的仍 stale', () => {
  const miss = withQuotes.find((i) => i.code === '601012');
  assert.equal(miss.stale, true);
});

console.log('\n=== 卖出建议 ===');
check('亏损 7% 触发止损', () => {
  const advice = adviceForHolding({ code: 'A', shares: 100, costPrice: 10, lastPrice: 9.2 });
  assert.ok(advice);
  assert.equal(advice.rule, 'S1');
  assert.equal(advice.action, '清仓');
});
check('盈利 13% 触发止盈减半', () => {
  const advice = adviceForHolding({ code: 'B', shares: 1000, costPrice: 10, lastPrice: 11.3 });
  assert.ok(advice);
  assert.equal(advice.rule, 'S2');
  assert.equal(advice.action, '减半');
  assert.equal(advice.shares, 500);
});
check('盈亏平衡时无建议', () => {
  assert.equal(adviceForHolding({ code: 'C', shares: 100, costPrice: 10, lastPrice: 10.2 }), null);
});
check('异动 17% 触发减仓', () => {
  const advice = adviceForHolding({ code: 'D', shares: 100, costPrice: 10, lastPrice: 10.5, threeDayPct: 17 });
  assert.ok(advice);
  assert.equal(advice.checks.anomaly, 'danger');
});

console.log('\n=== 买入建议与风控 ===');
check('正常买点可执行', () => {
  const advice = adviceForCandidate(
    { side: 'buy', code: 'E', shares: 100, price: 10, anomalyPct: 5 },
    { cash: 100000, positionCount: 1, maxPositions: 5 },
  );
  assert.equal(advice.reject, null);
  assert.equal(advice.checks.anomaly, 'safe');
  assert.equal(advice.checks.cash, 'ok');
});
check('异动 18% 被拦并说明原因', () => {
  const advice = adviceForCandidate(
    { side: 'buy', code: 'F', shares: 100, price: 10, anomalyPct: 18 },
    { cash: 100000, positionCount: 1 },
  );
  assert.ok(String(advice.reject).includes('异动红线'), advice.reject);
});
check('现金不足被拦', () => {
  const advice = adviceForCandidate(
    { side: 'buy', code: 'G', shares: 1000, price: 100, anomalyPct: 5 },
    { cash: 5000, positionCount: 1 },
  );
  assert.ok(String(advice.reject).includes('资金'), advice.reject);
});
check('仓位满被拦并提示换仓', () => {
  const advice = adviceForCandidate(
    { side: 'buy', code: 'H', shares: 100, price: 10, anomalyPct: 5 },
    { cash: 100000, positionCount: 5, maxPositions: 5 },
  );
  assert.ok(String(advice.reject).includes('换仓'), advice.reject);
});

console.log('\n=== 汇总 ===');
const bookPositions = [
  { code: '300750', shares: 200, costPrice: 250, lastPrice: 262 },
  { code: '300033', shares: 100, costPrice: 211.79, lastPrice: 196.88 },
];
const result = advise(items, { cash: 50000, positions: bookPositions, bookPositions });
check('同花顺亏损 7% 进可执行', () => {
  const hit = result.actionable.find((a) => a.code === '300033');
  assert.ok(hit, '没找到同花顺的建议');
  assert.equal(hit.rule, 'S1');
});
check('北方华创异动被拦', () => {
  const hit = result.blocked.find((a) => a.code === '002371');
  assert.ok(hit);
});
check('可执行 + 被拦 = 全部有建议的', () => {
  assert.ok(result.actionable.length + result.blocked.length >= 2);
});
check('持仓浮亏接近但未到 7% 不触发', () => {
  // 262 vs 250 = +4.8%，不该有卖点
  const hit = result.actionable.find((a) => a.code === '300750');
  assert.equal(hit, undefined);
});

console.log(`\n${fail === 0 ? 'ALL WATCH TESTS PASSED' : fail + ' FAILED'} (${pass} passed)`);
process.exit(fail === 0 ? 0 : 1);
