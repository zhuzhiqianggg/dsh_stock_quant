/**
 * Book integrity. A book whose cash is negative, or whose equity does not equal
 * cash plus market value, is corrupt; every number read from it is then wrong in
 * a way that looks plausible (measured 2026-12-12: cash −49,084.86 made a 62%
 * position report as 5,463%).
 *
 * The fix is not to clamp the display — it is to refuse to treat a corrupt book
 * as truth, say what is wrong, and let the desk rebuild from the client.
 */

export function bookProblems(book) {
  const problems = [];
  const acc = book?.account ?? {};
  const cash = Number(acc.availableCash);
  const mv = Number(acc.marketValue);
  const total = Number(acc.totalAssets);

  if (!Number.isFinite(cash)) problems.push('可用资金不是数字');
  else if (cash < -0.01) problems.push(`可用资金为负（${cash.toFixed(2)}），账本已透支`);

  if (!Number.isFinite(total)) problems.push('总资产不是数字');
  else if (total < 0) problems.push(`总资产为负（${total.toFixed(2)}）`);

  if (Number.isFinite(cash) && Number.isFinite(mv) && Number.isFinite(total)) {
    const expected = cash + mv;
    if (Math.abs(expected - total) > Math.max(1, Math.abs(total) * 0.001)) {
      problems.push(`总资产 ${total.toFixed(2)} 与 现金+市值 ${expected.toFixed(2)} 不一致`);
    }
  }

  for (const p of book?.positions ?? []) {
    if (!(Number(p.shares) > 0)) problems.push(`${p.code} 持股数非法（${p.shares}）`);
    if (!(Number(p.costPrice) > 0)) problems.push(`${p.code} 成本价非法（${p.costPrice}）`);
  }

  // A position worth more than the whole account means the equity is understated.
  const invested = (book?.positions ?? []).reduce(
    (sum, p) => sum + Number(p.shares) * Number(p.lastPrice ?? p.costPrice ?? 0), 0);
  if (Number.isFinite(total) && total > 0 && invested > total * 1.5) {
    problems.push(`持仓市值 ${invested.toFixed(0)} 超过总资产 ${total.toFixed(0)} 的 1.5 倍`);
  }

  return { ok: problems.length === 0, problems };
}

/**
 * Rebuild the account from positions and cash.
 *
 * A negative cash balance is a *lost* balance, not a balance to keep: no broker
 * lends you money to keep buying. Keeping it produced equity below the position
 * value and turned a 62% weight into 5,463%. So negative cash is floored at zero,
 * the difference is recorded as a realised loss, and the reason travels with the
 * repair instead of disappearing.
 */
export function recomputeAccount(book) {
  const acc = { ...(book?.account ?? {}) };
  const mv = (book?.positions ?? []).reduce(
    (sum, p) => sum + Number(p.shares) * Number(p.lastPrice ?? p.costPrice ?? 0), 0);
  const rawCash = Number(acc.availableCash) || 0;
  const floored = rawCash < 0 ? -rawCash : 0;
  const cash = rawCash < 0 ? 0 : rawCash;
  acc.marketValue = Math.round(mv * 100) / 100;
  acc.availableCash = Math.round(cash * 100) / 100;
  acc.totalAssets = Math.round((cash + acc.marketValue) * 100) / 100;
  const initial = Number(acc.initialCapital) || 0;
  acc.totalPnl = initial > 0 ? Math.round((acc.totalAssets - initial) * 100) / 100 : 0;
  if (floored > 0) acc.writeOff = Math.round(floored * 100) / 100;
  acc.repairedAt = new Date().toISOString();
  acc.source = 'repaired';
  return acc;
}
