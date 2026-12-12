"""回测：用真实的 evaluate() 在历史数据上跑一遍，看这套规则到底赚不赚钱。

这不是另写一套策略逻辑——它调用的就是实盘用的同一个 `evaluate()`。
如果这里赚钱、实盘不赚，那问题在数据或执行；如果这里就不赚，规则本身要改。

费用按 A 股实际口径算：佣金万三（最低 5 元）、卖出印花税千一、过户费十万分之一。
"""
from __future__ import annotations

import sys
from dataclasses import dataclass, field
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.indicators.core import Bar  # noqa: E402
from src.indicators.signals import Position, Rules, evaluate  # noqa: E402


@dataclass(frozen=True)
class Fees:
    """A 股费用。commission 有最低收费，这一点对小资金影响很大。"""

    commission_rate: float = 0.0003
    commission_min: float = 5.0
    stamp_duty_rate: float = 0.001      # 仅卖出
    transfer_rate: float = 0.00001      # 双向

    def of(self, amount: float, side: str) -> float:
        commission = max(amount * self.commission_rate, self.commission_min)
        transfer = amount * self.transfer_rate
        stamp = amount * self.stamp_duty_rate if side == "sell" else 0.0
        return round(commission + transfer + stamp, 2)


@dataclass
class Trade:
    code: str
    side: str
    date: str
    price: float
    shares: int
    fee: float
    reason: str
    pnl: float | None = None


@dataclass
class Result:
    code: str
    name: str
    signals: int
    trades: list = field(default_factory=list)
    start_capital: float = 0.0
    end_capital: float = 0.0
    fees_total: float = 0.0
    wins: int = 0
    losses: int = 0

    @property
    def return_pct(self) -> float:
        if self.start_capital <= 0:
            return 0.0
        return (self.end_capital - self.start_capital) / self.start_capital * 100

    @property
    def win_rate(self) -> float:
        total = self.wins + self.losses
        return self.wins / total * 100 if total > 0 else 0.0


def round_lot(shares: float) -> int:
    """A 股 100 股一手，向下取整。"""
    return int(shares // 100) * 100


def backtest(code: str, name: str, bars: list[Bar], *, capital: float = 80000.0,
             rules: Rules | None = None, fees: Fees | None = None, lot_pct: float = 0.2) -> Result:
    """单只票的完整回测。

    每一根 K 线问一次 evaluate()：现在该买还是该卖？
    信号来了就按规定仓位下单，用收盘价成交，扣双边费用。
    """
    rules = rules or Rules()
    fees = fees or Fees()
    result = Result(code=code, name=name, signals=0, start_capital=capital)

    cash = capital
    shares = 0
    cost = 0.0
    entry_fee = 0.0

    for i in range(len(bars)):
        window = bars[: i + 1]
        position = Position(cost=cost, shares=shares) if shares > 0 else None
        signals = evaluate(window, position, rules)
        if not signals:
            continue

        # 只看当天产生的信号（evaluate 是全程重算，取最后一条）
        signal = signals[-1]
        if signal.date != bars[i].date:
            continue
        result.signals += 1

        if signal.side == "buy" and shares == 0:
            # 建仓：按资金的 lot_pct 买入
            budget = cash * lot_pct
            lot = round_lot(budget / signal.price)
            if lot <= 0:
                continue
            amount = lot * signal.price
            if amount > cash:
                continue
            fee = fees.of(amount, "buy")
            cash -= amount + fee
            shares = lot
            cost = (amount + fee) / lot
            entry_fee = fee
            result.trades.append(Trade(code, "buy", signal.date, signal.price, lot, fee, signal.reason))

        elif signal.kind == "S" and shares > 0:
            amount = shares * signal.price
            fee = fees.of(amount, "sell")
            cash += amount - fee
            pnl = (signal.price - cost) * shares - fee
            result.trades.append(Trade(code, "sell", signal.date, signal.price, shares, fee, signal.reason, round(pnl, 2)))
            if pnl >= 0:
                result.wins += 1
            else:
                result.losses += 1
            shares = 0
            cost = 0.0
            entry_fee = 0.0

        elif signal.kind == "S+" and shares > 0:
            # 减半
            lot = round_lot(shares / 2)
            if lot <= 0:
                continue
            amount = lot * signal.price
            fee = fees.of(amount, "sell")
            cash += amount - fee
            pnl = (signal.price - cost) * lot - fee
            result.trades.append(Trade(code, "sell", signal.date, signal.price, lot, fee, signal.reason, round(pnl, 2)))
            if pnl >= 0:
                result.wins += 1
            else:
                result.losses += 1
            shares -= lot

    # 收尾：还持仓就按最后收盘价估
    end_value = cash + shares * (bars[-1].close if bars else 0)
    result.end_capital = round(end_value, 2)
    result.fees_total = round(sum(t.fee for t in result.trades), 2)
    return result


def load_bars(store, code: str, limit: int = 250) -> list[Bar]:
    raw = store.bars(code, limit=limit)
    return [Bar(date=b["date"], open=b["open"], high=b["high"], low=b["low"],
                close=b["close"], volume=int(b["volume"])) for b in raw]


def main() -> int:
    from src.store.db import Store

    store = Store(readonly=True)
    codes = sys.argv[1:] or ["600519", "300750", "000001", "601012", "002415"]
    if not codes:
        codes = []

    print(f"{'代码':<8}{'名称':<10}{'K线':>5}{'信号':>5}{'交易':>5}{'期末':>12}{'收益':>9}{'胜率':>7}{'费用':>8}")
    print("-" * 72)
    total_return = 0.0
    count = 0
    for code in codes:
        bars = load_bars(store, code)
        if len(bars) < 25:
            continue
        name = store.bars(code, limit=1)[0].get("name", "") if bars else ""
        r = backtest(code, name, bars)
        total_return += r.return_pct
        count += 1
        print(f"{r.code:<8}{(r.name or '')[:8]:<10}{len(bars):>5}{r.signals:>5}{len(r.trades):>5}"
              f"{r.end_capital:>12,.0f}{r.return_pct:>8.2f}%{r.win_rate:>6.0f}%{r.fees_total:>8.0f}")

    if count:
        print("-" * 72)
        print(f"平均收益 {total_return / count:.2f}%   样本 {count} 只")

    store.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())