/**
 * The rules engine: when to buy, when to sell, how much, and when to stop.
 *
 * This is the part a human would otherwise do by watching a screen and getting
 * nervous. Every rule here is a number with a reason, and every rule returns the
 * evidence it fired on, so a decision can be reviewed after the fact instead of
 * remembered.
 *
 * What it deliberately does NOT do: forecast. It evaluates conditions on data
 * that already exists (price, volume, cost basis, drawdown) and produces an
 * intents list. Turning an intent into money is the trader's job, behind the
 * approval chain.
 *
 * Order of checks matters: exits run before entries. If the day is already
 * bleeding, no new position is opened no matter how good the signal looks.
 */

/** Defaults; every value is overridable per team and auditable in risk-policy.yaml. */
export const RULES = Object.freeze({
  /** Position sizing: risk this fraction of equity per trade, capped. */
  riskPerTradePct: 1.0,
  maxPositionPct: 20,
  maxPositions: 5,
  /** Hard stop: exit when the loss from cost reaches this. */
  stopLossPct: 7,
  /** Take profit in two steps: sell half at +12%, trail the rest. */
  takeProfit1Pct: 12,
  takeProfit1Portion: 0.5,
  /** Trail: after the first target, exit if price falls this far from the high. */
  trailPct: 6,
  /** Time stop: a position that has not worked in N trading days is freed. */
  timeStopDays: 10,
  /** Circuit breakers, checked before anything else. */
  dailyLossHaltPct: 3,
  drawdownHaltPct: 8,
  /** A-share session, Asia/Shanghai. */
  session: { open: '09:30', close: '11:30', open2: '13:00', close2: '15:00' },
  /** Never buy in the first minutes: the opening auction lies. */
  noBuyBefore: '09:35',
  /** No new positions after this. */
  noBuyAfter: '14:45',
  /** Prices within this fraction of the limit are treated as untradable. */
  limitBuffer: 0.002,
});

export function priceLimit(code, name = '') {
  const text = String(name);
  if (/^\*(ST|st)|^\*(ST)/.test(text) || /ST/.test(text.toUpperCase())) return 0.05;
  if (/^(688|689)/.test(code)) return 0.20;
  if (/^(300|301)/.test(code)) return 0.20;
  if (/^(8|4|9)/.test(code) && /^(8|9)/.test(code)) return 0.30;
  return 0.10;
}

function hhmm(date) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** Where are we in the trading day? Drives what may happen at all. */
export function sessionPhase(now, rules = RULES) {
  const t = hhmm(now);
  const day = now.getDay();
  if (day === 0 || day === 6) return 'closed';
  const { open, close, open2, close2 } = rules.session;
  if (t < open) return 'pre';
  if (t < rules.noBuyBefore) return 'opening';
  if (t <= close) return 'morning';
  if (t < open2) return 'lunch';
  if (t <= close2) return t > rules.noBuyAfter ? 'late' : 'afternoon';
  return 'after';
}

function bit(value) {
  return value === true;
}

/**
 * Evaluate one position against the exit rules. Returns the first rule that
 * fires, with the numbers that made it fire.
 */
export function checkExit(position, quote, rules = RULES) {
  const price = Number(quote?.price ?? position.lastPrice ?? 0);
  const cost = Number(position.costPrice ?? 0);
  if (!(price > 0) || !(cost > 0)) return null;
  const plPct = ((price - cost) / cost) * 100;
  const high = Number(position.highSinceOpen ?? position.highWater ?? Math.max(price, cost));

  if (plPct <= -rules.stopLossPct) {
    return {
      action: 'sell', code: position.code, reason: 'stop-loss', all: true,
      evidence: `成本 ${cost} 现价 ${price}，亏 ${plPct.toFixed(2)}% ≤ -${rules.stopLossPct}%`,
      urgency: 'immediate',
    };
  }
  const tookFirst = bit(position.tookProfit1);
  if (!tookFirst && plPct >= rules.takeProfit1Pct) {
    return {
      action: 'sell', code: position.code, reason: 'take-profit-1',
      portion: rules.takeProfit1Portion,
      evidence: `盈 ${plPct.toFixed(2)}% ≥ ${rules.takeProfit1Pct}%，先卖 ${rules.takeProfit1Portion * 100}%`,
      urgency: 'normal',
    };
  }
  if (tookFirst && high > 0) {
    const fromHigh = ((high - price) / high) * 100;
    if (fromHigh >= rules.trailPct) {
      return {
        action: 'sell', code: position.code, reason: 'trailing-stop', all: true,
        evidence: `最高 ${high} 现价 ${price}，回撤 ${fromHigh.toFixed(2)}% ≥ ${rules.trailPct}%`,
        urgency: 'immediate',
      };
    }
  }
  if (position.openedDaysAgo !== undefined && position.openedDaysAgo >= rules.timeStopDays && plPct < 2) {
    return {
      action: 'sell', code: position.code, reason: 'time-stop', all: true,
      evidence: `持有 ${position.openedDaysAgo} 个交易日仍只有 ${plPct.toFixed(2)}%，占用仓位`,
      urgency: 'normal',
    };
  }
  return null;
}

/** Circuit breakers. If any fires, the desk only sells today. */
export function checkBreakers({ equity, dayStartEquity, peakEquity, rules = RULES }) {
  const broke = [];
  if (dayStartEquity > 0) {
    const dayPct = ((equity - dayStartEquity) / dayStartEquity) * 100;
    if (dayPct <= -rules.dailyLossHaltPct) {
      broke.push({ id: 'daily-loss', evidence: `今日亏 ${dayPct.toFixed(2)}% ≤ -${rules.dailyLossHaltPct}%`, effect: 'halt-entries' });
    }
  }
  if (peakEquity > 0) {
    const dd = ((peakEquity - equity) / peakEquity) * 100;
    if (dd >= rules.drawdownHaltPct) {
      broke.push({ id: 'drawdown', evidence: `从峰值回撤 ${dd.toFixed(2)}% ≥ ${rules.drawdownHaltPct}%`, effect: 'halt-all' });
    }
  }
  return broke;
}

/**
 * Position size for a new entry.
 *
 * Two caps, take the smaller:
 *   risk  — how many shares until the stop equals the per-trade risk budget
 *   weight — never more than maxPositionPct of equity in one name
 * Then round down to a whole lot (100 shares; bonds trade in 10s).
 */
export function sizeEntry({ equity, price, stopPrice, isBond = false, rules = RULES }) {
  const perShareRisk = Math.abs(price - stopPrice);
  if (!(equity > 0) || !(price > 0) || !(perShareRisk > 0)) return { shares: 0, reason: 'missing inputs' };
  const riskBudget = equity * (rules.riskPerTradePct / 100);
  const byRisk = Math.floor(riskBudget / perShareRisk);
  const byWeight = Math.floor((equity * (rules.maxPositionPct / 100)) / price);
  const raw = Math.min(byRisk, byWeight);
  const lot = isBond ? 10 : 100;
  const shares = Math.floor(raw / lot) * lot;
  return {
    shares,
    lot,
    byRisk,
    byWeight,
    binding: byRisk <= byWeight ? 'risk' : 'weight',
    riskBudget,
    reason: `${rules.riskPerTradePct}% 的风险预算 ${riskBudget.toFixed(0)} 元 / 每股风险 ${perShareRisk.toFixed(2)} = ${byRisk} 股；单票上限 ${rules.maxPositionPct}% = ${byWeight} 股`,
  };
}

/**
 * The whole day's decision, in one pure function.
 *
 * Inputs are what the desk already has; the output is a plan a human can read
 * and a trader can execute. Exits come first, then breakers gate entries, then
 * candidates are ranked and sized.
 */
export function evaluateDay({
  now = new Date(),
  book,
  quotes = {},
  candidates = [],
  rules = RULES,
} = {}) {
  const phase = sessionPhase(now, rules);
  const positions = Array.isArray(book?.positions) ? book.positions : [];
  const equity = Number(book?.account?.totalAssets ?? 0);
  const dayStart = Number(book?.account?.dayStartEquity ?? equity);
  const peak = Number(book?.account?.peakEquity ?? equity);

  const breakers = checkBreakers({ equity, dayStartEquity: dayStart, peakEquity: peak, rules });
  const halted = breakers.some((entry) => entry.effect === 'halt-all');
  const entriesHalted = halted || breakers.some((entry) => entry.effect === 'halt-entries');

  const exits = [];
  for (const position of positions) {
    const quote = quotes[position.code];
    const hit = checkExit({ ...position, lastPrice: quote?.price ?? position.lastPrice }, quote, rules);
    if (hit !== null) exits.push(hit);
  }

  const tradable = ['morning', 'afternoon', 'late'].includes(phase);
  const entries = [];
  if (tradable && !entriesHalted && phase !== 'late') {
    const held = new Set(positions.map((entry) => entry.code));
    const room = Math.max(0, rules.maxPositions - positions.length);
    const ranked = candidates
      .filter((entry) => !held.has(entry.code))
      .map((entry) => {
        const price = Number(quotes[entry.code]?.price ?? entry.price ?? 0);
        const limit = priceLimit(entry.code, entry.name ?? '');
        const stop = price * (1 - rules.stopLossPct / 100);
        const size = sizeEntry({ equity, price, stopPrice: stop, isBond: entry.isBond, rules });
        return { ...entry, price, stop, limit, size };
      })
      .filter((entry) => entry.price > 0 && entry.size.shares > 0)
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
      .slice(0, room);
    for (const entry of ranked) {
      entries.push({
        action: 'buy', code: entry.code, name: entry.name ?? entry.code,
        shares: entry.size.shares, price: entry.price, stop: entry.stop,
        reason: entry.reason ?? '候选池',
        sizing: entry.size.reason,
        urgency: 'normal',
      });
    }
  }

  return {
    at: now.toISOString(),
    phase,
    tradable,
    halted,
    entriesHalted,
    breakers,
    exits,
    entries,
    heldCount: positions.length,
    equity,
    summary: [
      `时段 ${phase}`,
      halted ? '已熔断：只出不进' : entriesHalted ? '禁止开新仓' : '允许开新仓',
      `持仓 ${positions.length}/${rules.maxPositions}`,
      `卖出信号 ${exits.length}`,
      `买入信号 ${entries.length}`,
    ].join(' · '),
  };
}
