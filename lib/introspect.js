/**
 * 自省 —— 每一笔成交之后，问三个问题。
 *
 * 不是复盘涨跌，是复盘**决策**：
 *
 *   1. 买入后多久开始亏？  —— 买了就跌，说明入场时机错了
 *   2. 亏损是规则内还是规则外？ —— 在止损范围内是成本，超出是规则漏洞
 *   3. 如果重来一次，哪个判断可以更早发现？ —— 这条才写进经验库
 *
 * 为什么要单独做：一笔交易亏了 8%，如果在止损 -7% 内，那是正常的交易成本；
 * 但如果是"买入 10 分钟后消息面就变坏"，那是流程漏洞，下次要能提前发现。
 * 两者混在一起看，就会得出"这套规则不行"或"只是运气差"这种没用的结论。
 */

/** 一笔交易的事后审视结论。 */
export const LESSON_KINDS = Object.freeze([
  { id: 'too-early', label: '入场过早', hint: '买入后短期内就跌破成本，说明触发条件被抢跑' },
  { id: 'too-late', label: '入场过晚', hint: '买入时已接近阶段高点，追进去了' },
  { id: 'stop-too-tight', label: '止损过紧', hint: '止损后价格又涨回去，说明是被洗出去' },
  { id: 'stop-too-loose', label: '止损过松', hint: '亏损远超设定阈值' },
  { id: 'thesis-broken', label: '论点失效', hint: '买入逻辑在很短时间内被推翻' },
  { id: 'black-swan', label: '突发利空', hint: '消息面出现无法预判的事件' },
  { id: 'normal-cost', label: '正常成本', hint: '在规则内的小额亏损，不需要改规则' },
]);

/**
 * 审视一笔已平仓的交易。
 *
 * @param {object} trade  { code, name, openedAt, closedAt, cost, exitPrice, shares, rule, reason }
 * @param {object} context { daysHeld, maxAdversePct, maxFavorablePct, newsEvents: [{at, level}] }
 * @returns {{kind, label, verdict, action, evidence}}
 */
export function reviewTrade(trade, context = {}) {
  const cost = Number(trade.cost) || 0;
  const exitPrice = Number(trade.exitPrice) || 0;
  const shares = Number(trade.shares) || 0;
  if (cost <= 0 || exitPrice <= 0 || shares <= 0) return null;

  const pnlPct = ((exitPrice - cost) / cost) * 100;
  const pnl = (exitPrice - cost) * shares;
  const daysHeld = Number(context.daysHeld) || 0;
  const maxAdverse = Number(context.maxAdversePct) || 0;   // 持仓期间最大不利偏移
  const newsEvents = Array.isArray(context.newsEvents) ? context.newsEvents : [];

  const lesson = (id, verdict, action, evidence = {}) => {
    const meta = LESSON_KINDS.find((k) => k.id === id);
    return {
      kind: id,
      label: meta?.label ?? id,
      verdict,
      action,
      evidence: { pnlPct: round(pnlPct), pnl: round(pnl), daysHeld, maxAdverse, ...evidence },
    };
  };

  // 1. 突发利空：持仓期间出现 P1/P2 事件
  const material = newsEvents.filter((e) => e.level === 'P1' || e.level === 'P2');
  if (material.length > 0) {
    return lesson(
      'black-swan',
      `持仓期间发生 ${material.length} 条 P1/P2 事件，亏损 ${pnlPct.toFixed(2)}%`,
      '把这条事件类型加进新闻雷达的监控清单；同类事件下次开盘前就要扫到',
      { events: material.map((e) => `${e.level} ${e.at ?? ''}`) },
    );
  }

  // 2. 买了就跌：3 个交易日内跌破成本且亏损
  if (pnlPct < 0 && daysHeld > 0 && daysHeld <= 3) {
    return lesson(
      'too-early',
      `买入后 ${daysHeld} 个交易日内即亏损 ${pnlPct.toFixed(2)}%`,
      '入场条件需要加一道确认：上穿均线后等一根阳线站稳，或把量比门槛提高 0.3',
    );
  }

  // 3. 止损过紧：亏损在阈值内，但离场后价格回升（由调用方提供 maxFavorable 佐证）
  if (pnlPct < 0 && Math.abs(pnlPct) <= 8 && Number(context.recoveredAfterExitPct) > 5) {
    return lesson(
      'stop-too-tight',
      `止损后价格回升 ${Number(context.recoveredAfterExitPct).toFixed(1)}%，属于被洗出去`,
      '止损宽度改用 ATR 的动态值，而不是固定的 -7%',
    );
  }

  // 4. 止损过松：亏损远超设定
  if (pnlPct <= -10) {
    return lesson(
      'stop-too-loose',
      `亏损 ${pnlPct.toFixed(2)}%，远超 -7% 的止损线`,
      '检查止损单是否真的挂出去了；如果是跳空导致，需要在规则里加"跳空开盘直接市价出"',
    );
  }

  // 5. 入场过晚：持仓期间最大不利偏移很小但涨幅已经很大
  if (pnlPct < 0 && Number(context.entryFromHighPct) > -3) {
    return lesson(
      'too-late',
      '买入时距阶段高点不足 3%，买在了高位',
      '选股时加入"距 20 日高点回撤 > 5%"的过滤，避免追高',
    );
  }

  // 6. 论点失效
  if (context.thesisBroken === true) {
    return lesson(
      'thesis-broken',
      '买入时的核心逻辑在持仓期间被推翻',
      '把这次失效的可观测信号写进"什么情况下我错了"，让下一次能提前发现',
    );
  }

  // 7. 正常成本
  return lesson(
    'normal-cost',
    `亏损 ${pnlPct.toFixed(2)}%，在规则允许的范围内`,
    '不需要改规则。这类亏损是交易成本，改规则反而会过拟合',
  );
}

/**
 * 从一批交易里提炼经验。
 *
 * 单笔给的启示太具体，要聚合才能看出规律：
 *   "过去 20 笔里有 7 笔是买了就跌" -> 这是一个可以改的规则问题
 *   "过去 20 笔里有 1 笔是买了就跌" -> 这是噪音
 */
export function summarizeLessons(reviews, { minCount = 3 } = {}) {
  const buckets = new Map();
  for (const review of reviews) {
    if (review === null) continue;
    const list = buckets.get(review.kind) ?? [];
    list.push(review);
    buckets.set(review.kind, list);
  }

  const out = [];
  for (const [kind, list] of buckets) {
    const meta = LESSON_KINDS.find((k) => k.id === kind);
    const totalPnl = list.reduce((sum, r) => sum + (r.evidence.pnl ?? 0), 0);
    out.push({
      kind,
      label: meta?.label ?? kind,
      count: list.length,
      totalPnl: round(totalPnl),
      actionable: list.length >= minCount,
      actions: [...new Set(list.map((r) => r.action))],
    });
  }

  out.sort((a, b) => b.count - a.count);
  return out;
}

function round(value) {
  return Math.round(value * 100) / 100;
}
