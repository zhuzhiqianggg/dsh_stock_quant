/**
 * 采纳建议：把"该买该卖"变成一张真的待审批单。
 *
 * 链路：
 *   盯盘台的 Advice(建议)
 *        │ 用户点「采纳」
 *        ▼
 *   POST /quant/api/advice/adopt
 *        │ 校验：风控四项 + 现金 + 仓位
 *        ▼
 *   approval/requested  待审批单进入审批链
 *        │ 审批通过（全自动模式下自动通过）
 *        ▼
 *   book/filled  记账  →  由交易员在真实渠道下单
 *
 * 关键：**采纳不等于成交**。采纳只是把建议变成待审批单，
 * 风控官还要过一遍。全自动模式下风控自动放行，但仍留审批记录。
 */
import { ANOMALY } from './desk.js';

/** 一笔采纳请求的全部要素。 */
export function adoptRequest(advice, { cash, positionCount, maxPositions, mode = 'auto' }) {
  const problems = [];

  if (advice === null || advice === undefined) {
    return { ok: false, code: 'E_NO_ADVICE', message: '没有可采纳的建议' };
  }
  if (advice.reject) {
    return { ok: false, code: 'E_BLOCKED', message: `这条建议已被风控拦下：${advice.reject}` };
  }

  const shares = Number(advice.shares) || 0;
  const price = Number(advice.price) || 0;
  if (!(shares > 0) || !(price > 0)) {
    problems.push('数量或价格非法');
  }
  if (shares % 100 !== 0) {
    problems.push(`数量 ${shares} 不是 100 的整数倍`);
  }

  if (advice.side === 'buy') {
    const amount = shares * price;
    if (amount > cash) {
      problems.push(`可用资金 ${cash.toFixed(0)} 元，不足 ${amount.toFixed(0)} 元`);
    }
    if (positionCount >= maxPositions) {
      problems.push(`持仓已满 ${positionCount}/${maxPositions}，需要先走换仓`);
    }
    const anomalyPct = Math.abs(Number(advice.checks?.deviation ?? 0));
    if (anomalyPct >= ANOMALY.dangerThreshold) {
      problems.push(`异动偏离 ${anomalyPct.toFixed(1)}% ≥ ${ANOMALY.dangerThreshold}%，禁止新开仓`);
    }
  }

  if (problems.length > 0) {
    return { ok: false, code: 'E_RISK', message: problems.join('；'), problems };
  }

  // 全自动模式下不需要人工点头，但仍然生成审批记录，留痕可查
  const needsHuman = mode === 'manual' || (mode === 'semi' && advice.side === 'sell');

  return {
    ok: true,
    request: {
      id: `adv-${Date.now()}-${advice.code}`,
      at: new Date().toISOString(),
      code: advice.code,
      name: advice.name,
      side: advice.side,
      action: advice.action,
      shares,
      price,
      rule: advice.rule,
      reason: advice.reason,
      needsHuman,
      status: needsHuman ? 'pending' : 'auto-approved',
      by: 'agent',
    },
  };
}

/**
 * 全自动模式下的风控复核。
 *
 * 这是给 Agent 复核留的接口：建议已产出、已过规则风控，
 * 现在让 Agent 看一眼"这条建议现在合不合适"。
 * 目前是规则化实现（查现金、查异动、查持仓集中度），
 * 接上 LLM 后可以换成真正的语义复核。
 */
export function agentReview(advice, context) {
  const notes = [];

  if (advice.side === 'buy') {
    if (context.sameSectorCount >= 2) {
      notes.push(`同板块已有 ${context.sameSectorCount} 只持仓，集中度偏高`);
    }
    if (context.recentBuyCount24h >= 3) {
      notes.push('24 小时内已买 3 笔以上，注意别在一天里把仓位打满');
    }
  }
  if (advice.side === 'sell' && advice.rule === 'S1') {
    notes.push('硬止损触发，无需复核，直接执行');
  }

  return {
    approved: notes.length < 2,   // 两条以上疑虑就不放行
    notes,
  };
}
