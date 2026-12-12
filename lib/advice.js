/**
 * 决策层 —— 把"信号"变成"建议"。
 *
 * 信号（Signal）是纯数学结果：上穿 MA20、亏损 8%。它不带立场。
 * 建议（Advice）是能被人读、被人批、被 Agent 复核的东西：
 *
 *   这只票该买还是该卖？买多少？为什么？过不过风控？
 *
 * 中间这一层是关键。没有它，信号只躺在库里；跳过它直接下单，
 * 风控就没地方插进来。
 *
 * 设计原则：**建议不自作主张**。它只回答"按规则该怎么做"，
 * 至于"要不要真的做"，留给 Agent 复核和人的审批。
 */
import { ANOMALY } from './desk.js';

/** 一条建议的全部要素。缺任何一个都不该往下走。 */
export function makeAdvice({
  code, name, side, action, shares, price, rule, reason,
  confidence = null, checks = {}, reject = null,
}) {
  return { code, name, side, action, shares, price, rule, reason, confidence, checks, reject };
}

/**
 * 持仓 → 卖出建议。
 *
 * 触发优先级与 signals.js 一致：硬止损 > 止盈 > 异动减仓 > 论点失效。
 * 这里不复算价格指标，只用持仓的浮盈浮亏和已知的偏离度——
 * 因为 K 线形态的判断已经在 evaluate() 里做过了。
 */
export function adviceForHolding(position, rules = {}) {
  const stopLossPct = rules.stopLossPct ?? 7;
  const takeProfitPct = rules.takeProfitPct ?? 12;
  const anomalyDanger = rules.anomalyDanger ?? ANOMALY.dangerThreshold;

  const cost = Number(position.costPrice) || 0;
  const price = Number(position.lastPrice) || cost;
  const shares = Number(position.shares) || 0;
  if (cost <= 0 || shares <= 0) return null;

  const pnlPct = ((price - cost) / cost) * 100;

  // 1. 硬止损
  if (pnlPct <= -stopLossPct) {
    return makeAdvice({
      code: position.code, name: position.name ?? '', side: 'sell', action: '清仓',
      shares, price, rule: 'S1',
      reason: `硬止损：成本 ${cost.toFixed(2)} → 现价 ${price.toFixed(2)}，亏 ${pnlPct.toFixed(2)}% ≤ -${stopLossPct}%`,
      checks: { stopLoss: 'triggered', pnlPct: round(pnlPct) },
    });
  }

  // 2. 止盈
  if (pnlPct >= takeProfitPct) {
    const half = Math.max(1, Math.floor(shares / 2 / 100) * 100);
    return makeAdvice({
      code: position.code, name: position.name ?? '', side: 'sell', action: '减半',
      shares: half, price, rule: 'S2',
      reason: `达到第一目标：盈 ${pnlPct.toFixed(2)}% ≥ ${takeProfitPct}%，减半锁定利润`,
      checks: { takeProfit: 'triggered', pnlPct: round(pnlPct) },
    });
  }

  // 3. 异动临界
  const deviation = Number(position.threeDayPct);
  if (Number.isFinite(deviation) && Math.abs(deviation) >= anomalyDanger) {
    return makeAdvice({
      code: position.code, name: position.name ?? '', side: 'sell', action: '减仓',
      shares: Math.max(1, Math.floor(shares / 2 / 100) * 100), price, rule: 'S2',
      reason: `异动临界：3 日累计偏离 ${deviation.toFixed(2)}% ≥ ${anomalyDanger}%，交易所可能核查`,
      checks: { anomaly: 'danger', deviation: round(deviation) },
    });
  }

  return null;
}

/**
 * 候选 → 买入建议。
 *
 * 一个买点要同时满足：规则给出信号、异动没触红线、现金够、仓位没满。
 * 四条里任何一条不过，建议仍然生成，但 `reject` 写明原因——
 * 让人看到"本来要买，因为 X 没买"，这比静默跳过有价值得多。
 */
export function adviceForCandidate(line, { cash = 0, positionCount = 0, maxPositions = 5 } = {}) {
  if (line === null || line === undefined) return null;
  if (line.side !== 'buy') return null;

  const price = Number(line.price) || 0;
  const shares = Number(line.shares) || 0;
  if (price <= 0 || shares <= 0) return null;

  const amount = price * shares;
  const checks = {};
  let reject = null;

  // 异动红线
  const anomalyPct = Number(line.anomalyPct);
  if (Number.isFinite(anomalyPct)) {
    if (Math.abs(anomalyPct) >= ANOMALY.hardThreshold) {
      checks.anomaly = 'triggered';
      reject = `已触发异动（3 日偏离 ${anomalyPct.toFixed(1)}%），交易所将核查停牌`;
    } else if (Math.abs(anomalyPct) >= ANOMALY.dangerThreshold) {
      checks.anomaly = 'danger';
      reject = `距异动红线不足 4 个点（${anomalyPct.toFixed(1)}% ≥ ${ANOMALY.dangerThreshold}%），禁止新开仓`;
    } else {
      checks.anomaly = 'safe';
    }
  } else {
    checks.anomaly = 'unknown';
  }

  // 现金
  if (!reject) {
    if (amount > cash) {
      checks.cash = 'short';
      reject = `可用资金 ${cash.toFixed(0)} 元，不足 ${amount.toFixed(0)} 元`;
    } else {
      checks.cash = 'ok';
    }
  }

  // 仓位上限
  if (!reject) {
    if (positionCount >= maxPositions) {
      checks.position = 'full';
      reject = `持仓已满 ${positionCount}/${maxPositions}，开新仓须先清一只（走换仓）`;
    } else {
      checks.position = 'ok';
    }
  }

  return makeAdvice({
    code: line.code,
    name: line.name ?? '',
    side: 'buy',
    action: '开仓',
    shares,
    price,
    rule: 'B1',
    reason: line.reason ?? (line.dims?.theme?.note ?? '规则给出买点'),
    confidence: line.score ?? null,
    checks,
    reject,
  });
}

function round(value) {
  return Math.round(value * 100) / 100;
}

/**
 * 一次算出所有建议。
 *
 * 返回：{ actionable, blocked }
 *   actionable  可以往下走的（过风控的）
 *   blocked     被风控拦下的，带原因
 *
 * 分成两组而不是丢弃，是为了让人能看到"本来要买但没买"。
 */
export function advise(watchItems, { cash = 0, positions = [], maxPositions = 5, bookPositions = null } = {}) {
  const holdings = bookPositions ?? positions;
  const actionable = [];
  const blocked = [];

  for (const item of watchItems) {
    let advice = null;

    if (item.group === 'holding') {
      const position = holdings.find((p) => p.code === item.code);
      if (position === undefined) continue;
      advice = adviceForHolding(
        { ...position, lastPrice: item.price, threeDayPct: position.threeDayPct },
        {},
      );
    } else if (item.group === 'planned') {
      advice = adviceForCandidate(
        { side: 'buy', code: item.code, name: item.name, shares: item.shares, price: item.targetPrice ?? item.price, reason: item.note, anomalyPct: item.anomalyPct },
        { cash, positionCount: holdings.length, maxPositions },
      );
    }

    if (advice === null) continue;
    if (advice.reject) blocked.push(advice);
    else actionable.push(advice);
  }

  return { actionable, blocked };
}
