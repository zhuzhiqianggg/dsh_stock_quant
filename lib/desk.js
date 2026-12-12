/**
 * The desk's working data: today's plan, tomorrow's watchlist, position limits,
 * strategy health and the event stream.
 *
 * Everything here is derived state the UI reads. Nothing here decides a trade —
 * the rules engine proposes, the approval chain authorises, the trader records.
 * These are the artefacts a real desk keeps on its wall every morning:
 *
 *   plan        what to do today, with the reason attached to every line
 *   watchlist   what to look at tomorrow, with the condition that triggers it
 *   positions   how much risk is actually on, and which name is over its limit
 *   health      which strategies have stopped working
 *   events      what happened worth telling a human about
 */

import { bookProblems } from './integrity.js';

/** Six dimensions every buy has to justify. Order matters: it is the story. */
export const REASON_DIMS = Object.freeze([
  { id: 'theme', label: '行业题材', weight: 0.20 },
  { id: 'fundamental', label: '基本面', weight: 0.20 },
  { id: 'technical', label: '技术面', weight: 0.18 },
  { id: 'position', label: '股价位置', weight: 0.14 },
  { id: 'anomaly', label: '异动风险', weight: 0.16 },
  { id: 'other', label: '其他风险', weight: 0.12 },
]);

/** Exchange abnormal-move thresholds, checked before any buy. */
export const ANOMALY = Object.freeze({
  /** 3-day cumulative deviation that triggers a suspension review. */
  hardThreshold: 20,
  /** The desk refuses new entries above this: leave room, do not test the line. */
  dangerThreshold: 16,
  /** Two-day acceleration that halves the size. */
  accelerateThreshold: 12,
});

/** Exit criteria. Any one true means sell; they are not scores. */
export const EXIT_RULES = Object.freeze([
  { id: 'stop-loss', label: '硬止损', detail: '亏损 ≥ 7%', action: 'all' },
  { id: 'thesis-broken', label: '论点失效', detail: '买入时的核心逻辑被打破', action: 'all' },
  { id: 'anomaly', label: '异动风险', detail: '3 日累计偏离 ≥ 16%', action: 'all' },
  { id: 'concentration', label: '敞口失控', detail: '单票占比 > 25%', action: 'trim' },
  { id: 'material-bad', label: '消息面致命', detail: 'P2 级长期利空', action: 'all' },
  { id: 'illiquid', label: '流动性枯竭', detail: '日成交额 < 3000 万', action: 'all' },
]);

/** Weighted score for one candidate; used for ranking, never for approval. */
export function scoreReason(dims) {
  let total = 0;
  let used = 0;
  for (const rule of REASON_DIMS) {
    const entry = dims?.[rule.id];
    if (entry === undefined || entry === null || typeof entry.score !== 'number') continue;
    total += entry.score * rule.weight;
    used += rule.weight;
  }
  return used === 0 ? null : Math.round(total / used);
}

/**
 * The anomaly gate. This is the rule the user asked for by name: a name that is
 * about to trip the exchange's abnormal-move review is a risk, not an opportunity.
 */
export function anomalyGate(threeDayPct) {
  const pct = Math.abs(Number(threeDayPct) || 0);
  if (pct >= ANOMALY.hardThreshold) {
    return { state: 'triggered', allow: false, label: `已触发异动（${pct.toFixed(1)}%）`, hint: '交易所将核查停牌，不碰' };
  }
  if (pct >= ANOMALY.dangerThreshold) {
    return { state: 'danger', allow: false, label: `临界（${pct.toFixed(1)}%）`, hint: '距异动红线不足 4 个点，禁止新开仓' };
  }
  if (pct >= ANOMALY.accelerateThreshold) {
    return { state: 'accelerate', allow: true, halfSize: true, label: `加速（${pct.toFixed(1)}%）`, hint: '仓位减半，只减不加' };
  }
  return { state: 'safe', allow: true, label: `安全（${pct.toFixed(1)}%）`, hint: '距异动红线有空间' };
}

/** Turn a plan line into what the UI shows: reasons, scores, and the exit note. */
export function decoratePlanLine(line) {
  const score = scoreReason(line.dims);
  const anomaly = line.anomalyPct === undefined ? null : anomalyGate(line.anomalyPct);
  return { ...line, score, anomaly };
}

/** Which exit rule fires first for one position. Order is deliberate. */
export function firstExitRule(position) {
  const hit = (id) => EXIT_RULES.find((r) => r.id === id);
  if (Number(position.unrealisedPct) <= -7) return hit('stop-loss');
  if (position.thesisBroken === true) return hit('thesis-broken');
  if (Math.abs(Number(position.threeDayPct) || 0) >= ANOMALY.dangerThreshold) return hit('anomaly');
  if (Number(position.weightPct) > 25) return hit('concentration');
  if (position.materialBad === true) return hit('material-bad');
  if (Number(position.turnoverCny) > 0 && Number(position.turnoverCny) < 30_000_000) return hit('illiquid');
  return null;
}

/**
 * Position board: how much risk is on, and what is over a limit.
 *
 * A corrupt book (negative cash, totals that do not add up) is reported as
 * corrupt instead of being turned into percentages. A 5,463% position weight is
 * worse than no number at all: it reads as data.
 */
export function positionBoard(book, { maxSinglePct = 25, maxPositions = 5 } = {}) {
  const integrity = bookProblems(book);
  const acc = book?.account ?? {};
  const equity = Number(acc.totalAssets) || 0;
  if (integrity.ok !== true) {
    return {
      corrupt: true,
      problems: integrity.problems,
      equity, cash: Number(acc.availableCash) || 0, invested: 0, totalPct: 0, cashPct: 0,
      positions: [], count: 0, maxPositions, maxSinglePct, overLimit: [], bySector: {},
    };
  }
  const positions = (book?.positions ?? []).map((p) => {
    const value = Number(p.marketValue ?? (Number(p.shares) * Number(p.lastPrice ?? p.costPrice)));
    const weightPct = equity > 0 ? (value / equity) * 100 : 0;
    return {
      ...p,
      marketValue: value,
      weightPct,
      overLimit: weightPct > maxSinglePct,
      exit: firstExitRule({ ...p, weightPct }),
    };
  });
  const invested = positions.reduce((sum, p) => sum + p.marketValue, 0);
  const totalPct = equity > 0 ? (invested / equity) * 100 : 0;
  // Concentration by sector is only known when positions carry one.
  const bySector = {};
  for (const p of positions) {
    const key = p.sector ?? '未分类';
    bySector[key] = (bySector[key] ?? 0) + p.weightPct;
  }
  return {
    equity,
    cash: Number(acc.availableCash) || 0,
    invested,
    totalPct,
    cashPct: equity > 0 ? ((Number(acc.availableCash) || 0) / equity) * 100 : 0,
    positions,
    count: positions.length,
    maxPositions,
    maxSinglePct,
    overLimit: positions.filter((p) => p.overLimit).map((p) => p.code),
    bySector,
  };
}

/**
 * Strategy health. A strategy that stops working must lose weight automatically;
 * otherwise the desk keeps trading a dead idea because nobody remembered to stop.
 */
export function strategyHealth(stats, { window = 20, minWinRate = 45, minProfitFactor = 1.0 } = {}) {
  return (stats ?? []).map((s) => {
    const winRate = Number(s.winRate) || 0;
    const pf = Number(s.profitFactor) || 0;
    const trades = Number(s.trades) || 0;
    let weight = 1;
    const reasons = [];
    if (trades >= window * 0.4 && winRate < minWinRate) {
      weight *= 0.5;
      reasons.push(`胜率 ${winRate}% 低于 ${minWinRate}%`);
    }
    if (trades >= window * 0.4 && pf < minProfitFactor) {
      weight *= 0.5;
      reasons.push(`盈亏比 ${pf} 低于 ${minProfitFactor}`);
    }
    if (s.consecutiveLosses >= 8) {
      weight = 0;
      reasons.push(`连续 ${s.consecutiveLosses} 笔亏损，暂停`);
    }
    return {
      ...s,
      health: weight === 1 ? 'ok' : weight === 0 ? 'paused' : 'degraded',
      weight,
      reasons,
    };
  });
}

/** Tomorrow's list: what to watch, and the condition that makes it actionable. */
export function watchlist(lines) {
  return (lines ?? [])
    .map((line, index) => ({
      ...line,
      priority: line.priority ?? index + 1,
      actionable: typeof line.trigger === 'string' && line.trigger.trim() !== ''
        && typeof line.invalidate === 'string' && line.invalidate.trim() !== '',
    }))
    .sort((a, b) => a.priority - b.priority);
}

/**
 * Swap pairing: with the position cap full, opening a new name requires closing
 * one. Selling first and buying after is how a good idea turns into a missed
 * entry, so the two legs are approved together.
 */
export function pairSwap({ sell, buy, maxPositions, currentCount }) {
  if (currentCount < maxPositions) return { needed: false };
  if (sell === undefined || buy === undefined) {
    return { needed: true, ok: false, reason: `仓位已满 ${currentCount}/${maxPositions}，开新仓必须先清一只` };
  }
  if (sell.code === buy.code) return { needed: true, ok: false, reason: '换仓的两只不能是同一只' };
  return {
    needed: true,
    ok: true,
    legs: [{ side: 'sell', ...sell }, { side: 'buy', ...buy }],
    note: '两条腿同时审批同时执行，避免卖完买不进',
  };
}
