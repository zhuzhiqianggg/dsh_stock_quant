/**
 * Pre-trade checks. A fill that the account cannot fund must never reach the
 * book: a paper buy of 200 shares at 250 on an 80,000 account produced a
 * position at 5463% of equity, and every downstream number inherited the lie.
 *
 * These run in `applyFill` itself, not at the call site, because the call site
 * is the part that keeps being forgotten.
 */
import { fees } from './book.js';

/**
 * @returns {{ok: boolean, code?: string, message?: string, detail?: object}}
 */
export function checkFill(book, fill) {
  const shares = Number(fill.shares) || 0;
  const price = Number(fill.price) || 0;
  const code = String(fill.code ?? '').trim();
  const side = fill.side === 'sell' ? 'sell' : 'buy';

  if (code === '') return { ok: false, code: 'E_NO_CODE', message: '缺少证券代码' };
  if (!(shares > 0)) return { ok: false, code: 'E_SIZE', message: '数量必须大于 0' };
  if (!(price > 0)) return { ok: false, code: 'E_PRICE', message: '价格必须大于 0' };

  // A-share lots: 100 shares; convertible bonds: 10 张.
  const isBond = fill.isBond === true || /^(11|12|13)/.test(code);
  const lot = isBond ? 10 : 100;
  if (shares % lot !== 0) {
    return { ok: false, code: 'E_LOT', message: `${isBond ? '可转债' : 'A股'}必须按 ${lot} 的整数倍成交，收到 ${shares}` };
  }

  if (side === 'buy') {
    const cost = fees({ price, shares, side, isBond });
    // Parenthesise: `Number(x) || 0 > n` evaluates as `Number(x) || (0 > n)`,
    // which is always truthy for a positive balance. That precedence bug let an
    // unfundable buy through.
    const cash = (Number(book?.account?.availableCash) || 0);
    const need = cost.notional + cost.total;
    if (need > cash + 0.005) {
      return {
        ok: false,
        code: 'E_INSUFFICIENT_CASH',
        message: `可用资金不足：需要 ${need.toFixed(2)} 元，只有 ${cash.toFixed(2)} 元`,
        detail: { need, cash },
      };
    }
    return { ok: true, cost };
  }

  // Selling requires the shares to exist and be sellable (T+1: available).
  const held = (book?.positions ?? []).find((p) => p.code === code);
  if (held === undefined) {
    return { ok: false, code: 'E_NO_POSITION', message: `没有 ${code} 的持仓，无法卖出` };
  }
  const sellable = Number(held.availableShares ?? held.shares) || 0;
  if (shares > sellable) {
    return {
      ok: false,
      code: 'E_NO_SHARES',
      message: `可卖 ${sellable} 股，不足以卖出 ${shares} 股（T+1 限制）`,
      detail: { sellable, requested: shares },
    };
  }
  return { ok: true };
}
