/**
 * The public trading book: account, positions, orders, trades, and a daily
 * equity curve.
 *
 * One place the whole desk reads from, so no two members ever quote different
 * numbers. Two writers, and only two:
 *
 *   sync   — pulls the account from the trading client (the user's own CLI) and
 *            replaces positions/account with what the client says, keeping a
 *            snapshot of every sync so yesterday's numbers are never lost
 *   trade  — every fill the desk causes is appended here, and a trade always
 *            moves cash and the position it touched
 *
 * Money math is integer cents. A float 0.1 + 0.2 bug in a position book is the
 * kind of thing that makes a reconciliation fail at 23:00 and nobody knows why.
 */

import { checkFill } from './pretrade.js';

export const BOOK_VERSION = 1;

/**
 * Last line of defence: the book refuses a fill it cannot fund or deliver.
 * Throwing here is deliberate — a silently accepted bad fill corrupts every
 * number downstream (measured 2026-12-12: a 200-share buy on an 80k account
 * produced a 5463% position and the position board believed it).
 */

/** A-share and convertible-bond cost model. Every fee is a rule with a reason. */
export const FEES = Object.freeze({
  /** Commission: 0.03%, minimum 5 yuan per order. Negotiable, so it is config. */
  commissionRate: 0.0003,
  commissionMin: 5.0,
  /** Stamp duty: 0.1% on the sell side only (A-share). Convertible bonds: 0. */
  stampDutySell: 0.001,
  /** Transfer fee: 0.001% both sides, Shanghai only in practice, applied on both. */
  transferRate: 0.00001,
  /** Slippage allowance used by the paper engine, 0.1% of notional. */
  slippage: 0.001,
});

const CENT = 100;

export function cents(yuan) {
  const value = Number(yuan);
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * CENT);
}

export function yuan(value) {
  return Math.round(Number(value) || 0) / CENT;
}

/** Fee breakdown for one fill. `side` is 'buy' | 'sell'. */
export function fees({ price, shares, side, isBond = false }) {
  const notional = cents(price) * Number(shares);
  const commission = Math.max(Math.round(notional * FEES.commissionRate), Math.round(FEES.commissionMin * CENT));
  const stampDuty = side === 'sell' && !isBond ? Math.round(notional * FEES.stampDutySell) : 0;
  const transfer = Math.round(notional * FEES.transferRate);
  return {
    notional: notional / CENT,
    commission: commission / CENT,
    stampDuty: stampDuty / CENT,
    transfer: transfer / CENT,
    total: (commission + stampDuty + transfer) / CENT,
  };
}

export function blankBook({ capitalCny = 80000 } = {}) {
  return {
    version: BOOK_VERSION,
    /** Source of truth for cash and positions. */
    account: {
      totalAssets: capitalCny,
      availableCash: capitalCny,
      marketValue: 0,
      totalPnl: 0,
      dailyPnl: 0,
      initialCapital: capitalCny,
      updatedAt: null,
      source: 'seed',
    },
    positions: [],
    orders: [],
    trades: [],
    /** One row per trading day: close equity and the day's P&L. */
    equityCurve: [],
    /** Every successful sync, so a bad import can be traced and rolled back. */
    syncs: [],
    /** Cumulative realised P&L and win/loss counts. */
    stats: { realisedPnl: 0, wins: 0, losses: 0, trades: 0, tradeDays: 0 },
  };
}

/** Current mark for one position: cost, market value, unrealised P&L. */
export function positionView(position, price) {
  const shares = Number(position.shares) || 0;
  const cost = cents(position.costPrice);
  const last = price !== undefined && price !== null ? cents(price) : cents(position.lastPrice ?? position.costPrice);
  const marketValue = (last * shares) / CENT;
  const costValue = (cost * shares) / CENT;
  return {
    ...position,
    lastPrice: last / CENT,
    marketValue,
    costValue,
    unrealisedPnl: marketValue - costValue,
    unrealisedPct: costValue === 0 ? 0 : ((marketValue - costValue) / costValue) * 100,
  };
}

/**
 * Apply one fill to the book. Pure: takes a book, returns a new one.
 * Buys add to the position at a weighted cost; sells realise P&L and drop the
 * position when it reaches zero. Both move cash by notional + fees.
 */
export function applyFill(book, fill) {
  const verdict = checkFill(book, fill);
  if (verdict.ok !== true) {
    const error = new Error(verdict.message);
    error.code = verdict.code;
    error.detail = verdict.detail ?? null;
    throw error;
  }
  const next = structuredClone(book);
  const shares = Number(fill.shares) || 0;
  const price = Number(fill.price) || 0;
  const side = fill.side === 'sell' ? 'sell' : 'buy';
  const isBond = Boolean(fill.isBond);
  const cost = fees({ price, shares, side, isBond });

  const index = next.positions.findIndex((entry) => entry.code === fill.code);
  let realised = 0;

  if (side === 'buy') {
    if (index >= 0) {
      const held = next.positions[index];
      const totalShares = held.shares + shares;
      const totalCost = (cents(held.costPrice) * held.shares + cents(price) * shares) / totalShares;
      next.positions[index] = {
        ...held,
        shares: totalShares,
        costPrice: totalCost / CENT,
        lastPrice: price,
      };
    } else {
      next.positions.push({
        code: fill.code,
        name: fill.name ?? fill.code,
        shares,
        costPrice: price,
        lastPrice: price,
        openedAt: fill.at ?? new Date().toISOString(),
        isBond,
      });
    }
    next.account.availableCash = yuan(cents(next.account.availableCash) - cents(cost.notional) - cents(cost.total));
  } else {
    if (index >= 0) {
      const held = next.positions[index];
      const sold = Math.min(shares, held.shares);
      realised = (cents(price) - cents(held.costPrice)) * sold / CENT - cost.total;
      const left = held.shares - sold;
      if (left <= 0) next.positions.splice(index, 1);
      else next.positions[index] = { ...held, shares: left, lastPrice: price };
    }
    next.account.availableCash = yuan(cents(next.account.availableCash) + cents(cost.notional) - cents(cost.total));
  }

  const trade = {
    id: fill.id ?? `trd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    at: fill.at ?? new Date().toISOString(),
    code: fill.code,
    name: fill.name ?? fill.code,
    side,
    shares,
    price,
    amount: cost.notional,
    fees: cost.total,
    feeBreakdown: { commission: cost.commission, stampDuty: cost.stampDuty, transfer: cost.transfer },
    realisedPnl: side === 'sell' ? yuan(realised) : 0,
    orderId: fill.orderId ?? null,
    approvalId: fill.approvalId ?? null,
    mode: fill.mode ?? 'simulated',
    note: fill.note ?? '',
  };
  next.trades.push(trade);

  next.account.marketValue = next.positions.reduce(
    (sum, entry) => sum + cents(entry.lastPrice ?? entry.costPrice) * entry.shares / CENT, 0);
  next.account.totalAssets = yuan(cents(next.account.availableCash) + cents(next.account.marketValue));
  next.account.totalPnl = yuan(cents(next.account.totalAssets) - cents(next.account.initialCapital));
  next.account.updatedAt = trade.at;
  next.account.source = 'trades';

  next.stats.trades += 1;
  if (side === 'sell') {
    next.stats.realisedPnl = yuan(cents(next.stats.realisedPnl) + cents(trade.realisedPnl));
    if (trade.realisedPnl > 0) next.stats.wins += 1;
    else if (trade.realisedPnl < 0) next.stats.losses += 1;
  }
  return next;
}

/**
 * Replace the book's account and positions with what the trading client reports.
 * Trades are never rewritten by a sync — they are the desk's own record.
 */
export function applySync(book, snapshot, { source = 'client' } = {}) {
  const next = structuredClone(book);
  const account = snapshot?.account ?? {};
  const holdings = Array.isArray(snapshot?.holdings) ? snapshot.holdings : [];

  // A read that failed must not erase the position book: keep what we have and
  // mark the snapshot incomplete, so the desk never trades on an empty book.
  if (payloadIncomplete(snapshot)) {
    next.account = {
      ...next.account,
      ...(Number(account.totalAssets ?? account.total_assets ?? 0) > 0
        ? { totalAssets: Number(account.totalAssets ?? account.total_assets) } : {}),
      updatedAt: new Date().toISOString(),
      source: source + ':partial',
    };
    next.syncs.push({
      at: next.account.updatedAt, source, ok: false,
      positions: next.positions.length, kept: true,
      totalAssets: next.account.totalAssets, availableCash: next.account.availableCash,
      message: snapshot?.message ?? '持仓未能读取，已保留上一份持仓',
    });
    if (next.syncs.length > 60) next.syncs.splice(0, next.syncs.length - 60);
    return next;
  }

  next.positions = holdings
    .map((row) => ({
      code: String(row.code ?? row.stock_code ?? '').trim(),
      name: String(row.name ?? row.stock_name ?? '').trim(),
      availableShares: Number(row.availableShares ?? row.available_shares ?? row.shares ?? 0) || 0,
      shares: Number(row.shares ?? row.stock_count ?? 0) || 0,
      costPrice: Number(row.costPrice ?? row.cost_price ?? 0) || 0,
      lastPrice: Number(row.lastPrice ?? row.current_price ?? row.cost_price ?? 0) || 0,
      openedAt: row.openedAt ?? null,
      isBond: /^(11|12|13)/.test(String(row.code ?? row.stock_code ?? '')),
    }))
    .filter((row) => row.code !== '' && row.shares > 0);

  const marketValue = next.positions.reduce(
    (sum, entry) => sum + cents(entry.lastPrice) * entry.shares / CENT, 0);
  const cash = account.availableCash ?? account.available_cash ?? 0;
  // The client's total includes frozen cash the desk cannot spend; a holdings
  // snapshot carries its own market value. Use whichever the client reported
  // and only fall back to cash + computed value when neither is present.
  const clientMarketValue = account.marketValue ?? account.stockMarketValue ?? account.stock_market_value;
  next.account = {
    ...next.account,
    totalAssets: Number(account.totalAssets ?? account.total_assets ?? 0) || yuan(cents(cash) + cents(clientMarketValue ?? marketValue)),
    availableCash: Number(cash) || 0,
    marketValue: clientMarketValue !== undefined ? Number(clientMarketValue) : yuan(marketValue),
    totalPnl: Number(account.totalPnl ?? account.total_profit_loss ?? 0) || 0,
    dailyPnl: Number(account.dailyPnl ?? account.daily_profit_loss ?? 0) || 0,
    updatedAt: new Date().toISOString(),
    source,
  };

  next.syncs.push({
    at: next.account.updatedAt,
    source,
    positions: next.positions.length,
    totalAssets: next.account.totalAssets,
    availableCash: next.account.availableCash,
    ok: snapshot?.ok !== false,
    message: snapshot?.message ?? '',
  });
  if (next.syncs.length > 60) next.syncs.splice(0, next.syncs.length - 60);
  return next;
}

/** True when the client returned cash but no usable holdings list. */
export function payloadIncomplete(snapshot) {
  if (snapshot === null || snapshot === undefined) return true;
  // An explicit failure from the client is the only true signal here: a real
  // empty account legitimately reports zero holdings, and treating that as a
  // failure would freeze the book on a flat account forever.
  if (snapshot.holdingsOk === false) return true;
  return !Array.isArray(snapshot.holdings);
}

/** Close the day: append the equity point and stamp the trade day. */
export function closeDay(book, date) {
  const next = structuredClone(book);
  const at = next.account.totalAssets;
  const existing = next.equityCurve.findIndex((row) => row.date === date);
  const previous = next.equityCurve[existing >= 0 ? existing - 1 : next.equityCurve.length - 1];
  const row = {
    date,
    totalAssets: at,
    dayPnl: previous === undefined ? 0 : yuan(cents(at) - cents(previous.totalAssets)),
  };
  if (existing >= 0) next.equityCurve[existing] = row;
  else next.equityCurve.push(row);
  if (!next.stats.tradeDays || next.stats.tradeDays < next.equityCurve.length) {
    next.stats.tradeDays = next.equityCurve.length;
  }
  return next;
}
