/**
 * 盯盘 —— 只盯该盯的那几只。
 *
 * 全市场 9794 只里，真正需要每分钟看一眼的只有十来只：
 *
 *   持仓      ≤ 5   要卖：止损、止盈、异动
 *   今日候选  ≤ 5   要买：等触发条件
 *   明日关注  ≤ 5   明天可能买
 *
 * 这个约束不只是省流量，更是省注意力。一个盯盘界面塞进 50 只票，
 * 人就不看了；只放 10 只，每一只的变化才有意义。
 */

/** 盯盘分组。顺序就是重要程度：先看要卖的，再看要买的。 */
export const WATCH_GROUPS = Object.freeze([
  { id: 'holding', label: '持仓', hint: '要卖：止损 / 止盈 / 异动' },
  { id: 'planned', label: '今日候选', hint: '要买：等触发条件' },
  { id: 'tomorrow', label: '明日关注', hint: '明天可能买' },
]);

/**
 * 把账本、今日计划、明日清单汇成一张盯盘表。
 *
 * 同一只票可能同时出现在持仓和候选里（比如"加仓"），按持仓优先，
 * 因为持仓的风险优先级高于新机会。
 */
export function buildWatchlist({ positions = [], plan = null, tomorrow = [], feedQuotes = null } = {}) {
  const seen = new Set();
  const items = [];

  const quoteOf = (code) => {
    if (feedQuotes === null || feedQuotes === undefined) return null;
    return feedQuotes.get?.(code) ?? null;
  };

  // 1. 持仓：最高优先级
  for (const position of positions) {
    if (seen.has(position.code)) continue;
    seen.add(position.code);
    const quote = quoteOf(position.code);
    const cost = Number(position.costPrice) || 0;
    const price = quote?.price ?? Number(position.lastPrice) ?? cost;
    const pnlPct = cost > 0 ? ((price - cost) / cost) * 100 : 0;
    items.push({
      group: 'holding',
      code: position.code,
      name: position.name ?? '',
      shares: Number(position.shares) || 0,
      cost,
      price,
      priceSource: quote ? 'feed' : 'position',
      stale: quote === null,
      pnlPct,
      note: `持仓 ${position.shares} 股 · 成本 ${cost.toFixed(2)}`,
    });
  }

  // 2. 今日计划的候选（买入方向的）
  for (const line of plan?.lines ?? []) {
    if (seen.has(line.code)) continue;
    if (line.side !== 'buy') continue;
    seen.add(line.code);
    const quote = quoteOf(line.code);
    items.push({
      group: 'planned',
      code: line.code,
      name: line.name ?? '',
      shares: Number(line.shares) || 0,
      cost: 0,
      price: (quote?.price ?? Number(line.price)) || 0,
      priceSource: quote ? 'feed' : 'plan',
      stale: quote === null,
      targetPrice: Number(line.price) || 0,
      stop: Number(line.stop) || 0,
      note: line.reason ?? '',
      anomalyPct: line.anomalyPct ?? null,
    });
  }

  // 3. 明日关注
  for (const line of tomorrow) {
    if (seen.has(line.code)) continue;
    seen.add(line.code);
    const quote = quoteOf(line.code);
    items.push({
      group: 'tomorrow',
      code: line.code,
      name: line.name ?? '',
      shares: 0,
      cost: 0,
      price: quote?.price ?? 0,
      priceSource: quote ? 'feed' : 'none',
      stale: quote === null,
      trigger: line.trigger ?? '',
      invalidate: line.invalidate ?? '',
      note: line.trigger ?? '',
    });
  }

  return items;
}

/** 按分组计数，给界面上的标签用。 */
export function watchSummary(items) {
  const out = {};
  for (const group of WATCH_GROUPS) {
    out[group.id] = items.filter((item) => item.group === group.id).length;
  }
  out.total = items.length;
  return out;
}

/**
 * 盯盘需要哪些票 —— 给数据层用，避免每次都拉全市场。
 */
export function watchCodes(items) {
  return [...new Set(items.map((item) => item.code))];
}
