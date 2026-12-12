"""快速回测：一次算完所有指标，顺序遍历生成信号。

慢在哪（实测）：
    backtest() 对第 i 根 K 线调用 evaluate(bars[:i+1])，
    而 evaluate 内部又把整个窗口的 MA / 量比 / 偏离全部重算一遍。
    1250 根 K 线 → 约 78 万次窗口计算 → 单只票要十几秒。
    192 组参数 × 20 只样本 = 3840 次，跑不完。

这里把指标一次性算完（O(n)），再顺序遍历（O(n)），总数 O(n)。
同一份规则逻辑，只是不再重复计算。
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.backtest import Fees, Result, Trade, round_lot  # noqa: E402
from src.indicators.core import Bar, cross, deviation, ma, volume_ratio  # noqa: E402
from src.indicators.signals import Rules  # noqa: E402


def fast_backtest(
    code: str,
    name: str,
    bars: list[Bar],
    *,
    capital: float = 80000.0,
    rules: Rules | None = None,
    fees: Fees | None = None,
    lot_pct: float = 0.2,
) -> Result:
    """与 backtest() 语义相同，但只扫一遍。

    规则与 signals.evaluate() 完全一致：
      B   上穿 MA{entry_ma} + 量比达标 + 3 日偏离未超红线
      B+  突破前 N 日高点 + 量能配合（持仓时）
      S   跌破均线（主要），或亏损 ≥ stop_loss_pct（兜底）
      S+  盈利 ≥ take_profit_pct，或偏离 ≥ anomaly_danger
    """
    rules = rules or Rules()
    fees = fees or Fees()
    result = Result(code=code, name=name, signals=0, start_capital=capital)

    if len(bars) < rules.entry_ma + 2:
        result.end_capital = capital
        return result

    # 一次性算出所有序列
    ma_line = ma(bars, rules.entry_ma)
    vratio = volume_ratio(bars, 5)
    dev = deviation(bars, 3)
    closes = [b.close for b in bars]
    crosses = cross(closes, ma_line)

    cash = capital
    shares = 0
    cost = 0.0

    for i, bar in enumerate(bars):
        if ma_line[i] is None or vratio[i] is None or dev[i] is None:
            continue

        signal = None
        if shares > 0:
            pnl_pct = (bar.close - cost) / cost * 100
            # 跌破均线立刻卖 —— 这是新规则的核心，快版必须和慢版一致
            if rules.exit_on_ma_break and bar.close < ma_line[i]:
                signal = ("S", f"跌破 MA（{ma_line[i]:.2f}）")
            elif pnl_pct <= -rules.stop_loss_pct:
                signal = ("S", f"硬止损 {pnl_pct:.2f}%")
            elif pnl_pct >= rules.take_profit_pct:
                signal = ("S+", f"止盈 {pnl_pct:.2f}%")
            elif abs(dev[i]) >= rules.anomaly_danger:
                signal = ("S+", f"异动 {dev[i]:.1f}%")
            elif i >= rules.add_lookback:
                prior_high = max(b.high for b in bars[i - rules.add_lookback:i])
                if bar.close > prior_high and vratio[i] >= rules.add_volume_ratio_min:
                    signal = ("B+", "突破前高")
        else:
            if crosses[i] == "up" and vratio[i] >= rules.entry_volume_ratio_min \
                    and abs(dev[i]) < rules.entry_deviation_max:
                signal = ("B", "上穿均线")

        if signal is None:
            continue
        kind, reason = signal
        result.signals += 1

        if kind in ("B", "B+") and shares == 0:
            budget = cash * lot_pct
            lot = round_lot(budget / bar.close)
            if lot <= 0:
                continue
            amount = lot * bar.close
            if amount > cash:
                continue
            fee = fees.of(amount, "buy")
            cash -= amount + fee
            shares = lot
            cost = (amount + fee) / lot
            result.trades.append(Trade(code, "buy", bar.date, bar.close, lot, fee, reason))

        elif kind == "S" and shares > 0:
            amount = shares * bar.close
            fee = fees.of(amount, "sell")
            cash += amount - fee
            pnl = (bar.close - cost) * shares - fee
            result.trades.append(Trade(code, "sell", bar.date, bar.close, shares, fee, reason, round(pnl, 2)))
            if pnl >= 0:
                result.wins += 1
            else:
                result.losses += 1
            shares = 0
            cost = 0.0

        elif kind == "S+" and shares > 0:
            lot = round_lot(shares / 2)
            if lot <= 0:
                continue
            amount = lot * bar.close
            fee = fees.of(amount, "sell")
            cash += amount - fee
            pnl = (bar.close - cost) * lot - fee
            result.trades.append(Trade(code, "sell", bar.date, bar.close, lot, fee, reason, round(pnl, 2)))
            if pnl >= 0:
                result.wins += 1
            else:
                result.losses += 1
            shares -= lot

    end_value = cash + shares * (bars[-1].close if bars else 0)
    result.end_capital = round(end_value, 2)
    result.fees_total = round(sum(t.fee for t in result.trades), 2)
    return result
