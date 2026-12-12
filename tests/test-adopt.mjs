/**
 * 采纳逻辑测试。
 *
 * 核心断言：采纳不等于成交——风控不过就不该进审批链。
 */
import assert from 'node:assert/strict';
import { adoptRequest, agentReview } from '../lib/adopt.js';

let pass = 0, fail = 0;
const check = (label, fn) => {
  try { fn(); pass += 1; console.log('PASS  ' + label); }
  catch (e) { fail += 1; console.log('FAIL  ' + label + '  ' + (e?.message ?? e)); }
};

const ctx = { cash: 50000, positionCount: 1, maxPositions: 5, mode: 'auto' };
const buy = {
  code: '300750', name: '宁德时代', side: 'buy', action: '开仓', shares: 100,
  price: 206.34, rule: 'B1', reason: '上穿 MA20', checks: {}, reject: null,
};
const sell = {
  code: '600519', name: '贵州茅台', side: 'sell', action: '清仓', shares: 100,
  price: 1400, rule: 'S1', reason: '硬止损', checks: {}, reject: null,
};

console.log('=== 正常采纳 ===');
check('买入建议可采纳', () => {
  const r = adoptRequest(buy, ctx);
  assert.equal(r.ok, true);
  assert.equal(r.request.status, 'auto-approved');
  assert.equal(r.request.needsHuman, false);
});
check('卖出建议可采纳', () => {
  const r = adoptRequest(sell, ctx);
  assert.equal(r.ok, true);
});
check('记录带完整要素', () => {
  const r = adoptRequest(buy, ctx);
  assert.ok(r.request.id);
  assert.equal(r.request.code, '300750');
  assert.equal(r.request.shares, 100);
  assert.ok(r.request.reason.includes('MA20'));
});

console.log('\n=== 风控拦截 ===');
check('已被拦的建议不能采纳', () => {
  const r = adoptRequest({ ...buy, reject: '异动超标' }, ctx);
  assert.equal(r.ok, false);
  assert.equal(r.code, 'E_BLOCKED');
});
check('现金不足拦截', () => {
  const r = adoptRequest(buy, { ...ctx, cash: 1000 });
  assert.equal(r.ok, false);
  assert.ok(r.message.includes('资金'), r.message);
});
check('仓位已满拦截', () => {
  const r = adoptRequest(buy, { ...ctx, positionCount: 5 });
  assert.equal(r.ok, false);
  assert.ok(r.message.includes('换仓'), r.message);
});
check('非整手拦截', () => {
  const r = adoptRequest({ ...buy, shares: 150 }, ctx);
  assert.equal(r.ok, false);
  assert.ok(r.message.includes('100'), r.message);
});
check('异动超标拦截', () => {
  const r = adoptRequest({ ...buy, checks: { deviation: 18 } }, ctx);
  assert.equal(r.ok, false);
  assert.ok(r.message.includes('异动'), r.message);
});
check('空建议返回错误', () => {
  assert.equal(adoptRequest(null, ctx).ok, false);
});

console.log('\n=== 审批模式 ===');
check('全自动：买直接放行', () => {
  assert.equal(adoptRequest(buy, { ...ctx, mode: 'auto' }).request.needsHuman, false);
});
check('半自动：买放行、卖要人工', () => {
  assert.equal(adoptRequest(buy, { ...ctx, mode: 'semi' }).request.needsHuman, false);
  assert.equal(adoptRequest(sell, { ...ctx, mode: 'semi' }).request.needsHuman, true);
});
check('人工：都要人点头', () => {
  assert.equal(adoptRequest(buy, { ...ctx, mode: 'manual' }).request.needsHuman, true);
  assert.equal(adoptRequest(sell, { ...ctx, mode: 'manual' }).request.needsHuman, true);
});

console.log('\n=== Agent 复核 ===');
check('正常情况通过', () => {
  const r = agentReview(buy, { sameSectorCount: 0, recentBuyCount24h: 1 });
  assert.equal(r.approved, true);
});
check('两条疑虑不通过', () => {
  const r = agentReview(buy, { sameSectorCount: 3, recentBuyCount24h: 4 });
  assert.equal(r.approved, false);
  assert.ok(r.notes.length >= 2);
});
check('硬止损无需复核直接执行', () => {
  const r = agentReview(sell, { sameSectorCount: 0, recentBuyCount24h: 0 });
  assert.equal(r.approved, true);
  assert.ok(r.notes.some((n) => n.includes('直接执行')));
});

console.log(`\n${fail === 0 ? 'ALL ADOPT TESTS PASSED' : fail + ' FAILED'} (${pass} passed)`);
process.exit(fail === 0 ? 0 : 1);
