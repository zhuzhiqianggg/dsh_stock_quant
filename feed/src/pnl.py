"""统计 K 线上 B/S 信号的收益。

用户定的规则（比"收盘价成交"更贴近真实，也比"极值成交"更保守）：

    买入价 = 当天 (最高价 + 最低价) / 2
    卖出价 = 当天 (最高价 + 最低价) / 2

为什么不选最低点买、最高点卖：
    那是事后诸葛，真实交易做不到——你无法知道今天的最低点和最高点在哪。
    取中间价，等于假设在当天的平均波动位置成交，是更诚实的估计。

费用按 A 股实际口径：佣金万三（最低 5 元）、卖出印花税千一、过户费十万分之一。
"""
from __future__ import annotations

import sys
from dataclasses import dataclass
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.indicators.core import Bar  # noqa: E402


@dataclass
class Pair:
    """一次完整的买入-卖出。"""

    buy_date: str
    buy_price: float      # 中间价
    sell_date: str
    sell_price: float     # 中间价
    shares: int
    kind_buy: str
    kind_sell: str
    gross: float
    fee: float
    net: float

    @property
    def pnl_pct(self) -> float:
        cost = self.buy_price * self.shares
        return (self.net / cost * 100) if cost > 0 else 0.0

    @property
    def days(self) -> int:
        from datetime import date
        try:
            a = date.fromisoformat(self.buy_date)
            b = date.fromisoformat(self.sell_date)
            return (b - a).days
        except Exception:  # noqa: BLE001
            return 0


def _fees(amount: float, side: str) -> float:
    commission = max(amount * 0.0003, 5.0)
    stamp = amount * 0.001 if side == "sell" else 0.0
    transfer = amount * 0.00001
    return round(commission + stamp + transfer, 2)


def mid_price(bar: Bar) -> float:
    """当天最高价和最低价的中间价。"""
    return round((bar.high + bar.low) / 2, 3)


def analyze(bars: list[Bar], signals: list, *, capital: float = 80000.0,
            lot_pct: float = 0.2, auto_capital: bool = True) -> dict:
    """按中间价规则统计所有买卖配对的收益。

    bars 和 signals 必须来自同一个时间窗口（图上显示的那段）。
    """
    by_date = {b.date: b for b in bars}

    # 单只票独立统计：如果本金买不起一手，把资金提到"够买一手 + 20% 余量"。
    # 这样每只票都能算出"如果专门做它，能赚多少"，
    # 而不会被 8 万本金这个组合级约束挡住。
    if auto_capital and bars:
        typical = max(mid_price(b) for b in bars[:60]) if len(bars) >= 60 else mid_price(bars[0])
        one_lot = typical * 100
        if capital * lot_pct < one_lot:
            capital = round(one_lot / lot_pct / 10000) * 10000
            capital = max(capital, 10000)

    pairs: list[Pair] = []
    # 用本金作为循环基数：每笔都按"本金 × 仓位比例"算，
    # 而不是递减的现金——否则第二次买入就没钱了，配对会断。
    cash = capital
    open_trade = None

    for signal in sorted(signals, key=lambda s: s.date):
        bar = by_date.get(signal.date)
        if bar is None:
            continue
        price = mid_price(bar)

        if signal.side == "buy" and open_trade is None:
            # 按资金比例买，但至少买一手——否则茅台这种一手 14 万的票
            # 在 8 万本金 + 20% 仓位下永远买不起，配对数为 0，
            # 图上明明有 B 和 S 却统计不出收益。
            budget = capital * lot_pct
            lot = int(budget / price // 100) * 100
            if lot <= 0 and cash >= price * 100:
                lot = 100          # 预算不够一手，但账户买得起，就买一手
            if lot <= 0 or price * lot > cash:
                continue
            open_trade = {"date": signal.date, "price": price, "shares": lot, "kind": signal.kind}
            cash -= price * lot + _fees(price * lot, "buy")

        elif signal.side == "sell" and open_trade is not None:
            held = open_trade["shares"]
            # S+ 是减仓：卖一半；S 是清仓：全卖。
            # 之前只认"全部卖出"，所以减仓信号永远配不上，配对数为 0。
            sell_shares = held if signal.kind == "S" else max(100, (held // 2 // 100) * 100)
            sell_shares = min(sell_shares, held)
            if sell_shares <= 0:
                continue

            amount = price * sell_shares
            buy_amount = open_trade["price"] * sell_shares
            fee = _fees(amount, "sell") + _fees(buy_amount, "buy")
            gross = (price - open_trade["price"]) * sell_shares
            net = gross - fee
            cash += amount - _fees(amount, "sell")
            pairs.append(Pair(
                buy_date=open_trade["date"], buy_price=open_trade["price"],
                sell_date=signal.date, sell_price=price, shares=sell_shares,
                kind_buy=open_trade["kind"], kind_sell=signal.kind,
                gross=round(gross, 2), fee=round(fee, 2), net=round(net, 2),
            ))
            open_trade["shares"] -= sell_shares
            if open_trade["shares"] <= 0:
                open_trade = None

    # 还持仓的按最后一根中间价估
    holding = None
    if open_trade is not None and bars:
        last = bars[-1]
        price = mid_price(last)
        shares = open_trade["shares"]
        unrealised = (price - open_trade["price"]) * shares
        holding = {
            "date": open_trade["date"], "price": open_trade["price"],
            "shares": shares, "last": price,
            "unrealised": round(unrealised, 2),
            "unrealised_pct": round(unrealised / (open_trade["price"] * shares) * 100, 2),
        }

    wins = [p for p in pairs if p.net > 0]
    losses = [p for p in pairs if p.net <= 0]
    total_net = sum(p.net for p in pairs)
    total_fee = sum(p.fee for p in pairs)

    # 最大回撤（按累计净收益）
    curve = []
    acc = 0.0
    for p in pairs:
        acc += p.net
        curve.append(acc)
    peak = 0.0
    max_dd = 0.0
    for v in curve:
        peak = max(peak, v)
        max_dd = min(max_dd, v - peak)

    return {
        "pairs": pairs,
        "pair_count": len(pairs),
        "wins": len(wins),
        "losses": len(losses),
        "win_rate": round(len(wins) / len(pairs) * 100, 1) if pairs else 0.0,
        "total_net": round(total_net, 2),
        "total_fee": round(total_fee, 2),
        "avg_net": round(total_net / len(pairs), 2) if pairs else 0.0,
        "avg_pct": round(sum(p.pnl_pct for p in pairs) / len(pairs), 2) if pairs else 0.0,
        "best": round(max((p.net for p in pairs), default=0.0), 2),
        "worst": round(min((p.net for p in pairs), default=0.0), 2),
        "max_drawdown": round(max_dd, 2),
        "avg_days": round(sum(p.days for p in pairs) / len(pairs), 1) if pairs else 0.0,
        "holding": holding,
        "capital": capital,
        "return_pct": round(total_net / capital * 100, 2) if capital > 0 else 0.0,
        "rule": "买卖均按当日 (最高价+最低价)/2 成交，已扣双边费用",
        "capital_note": "单只独立统计，资金已调整到能买一手" if auto_capital else "按给定本金",
    }


def main() -> int:
    from src.backtest import load_bars
    from src.indicators.signals import Rules, evaluate
    from src.store.db import Store

    codes = sys.argv[1:] or ["600519", "300750", "601012", "002415"]
    store = Store(readonly=True)

    print(f"{'代码':<8}{'名称':<10}{'配对':>5}{'胜率':>7}{'总净收益':>11}{'平均':>9}{'回撤':>9}")
    print("-" * 62)
    all_net = 0.0
    all_pairs = 0

    for code in codes:
        bars = load_bars(store, code, limit=250)
        if len(bars) < 60:
            continue
        name_row = store.conn.execute(
            "SELECT any_value(name) FROM daily_bars WHERE code = ?", [code]).fetchone()
        name = (name_row[0] if name_row else "") or ""
        signals = evaluate(bars, None, Rules())
        r = analyze(bars, signals)
        all_net += r["total_net"]
        all_pairs += r["pair_count"]
        print(f"{code:<8}{(name or '')[:8]:<10}{r['pair_count']:>5}{r['win_rate']:>6.0f}%"
              f"{r['total_net']:>11,.0f}{r['avg_net']:>9,.0f}{r['max_drawdown']:>9,.0f}")

    print("-" * 62)
    print(f"{'合计':<18}{all_pairs:>5}{'':>7}{all_net:>11,.0f}")
    print()
    print("规则：买卖均按当日 (最高价+最低价)/2 成交，已扣双边费用")
    store.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
