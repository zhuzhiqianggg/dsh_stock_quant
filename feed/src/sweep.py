"""参数扫描：在 5 年真实数据上找出这套规则到底有没有救。

问题背景（上一轮实测）：
    600519 近 250 个交易日，8 个信号，4 次买入 4 次止损，全亏。
    "上穿 MA20 + 量比" 这类规则在真实数据上表现很差。

这里不是重新发明策略，而是把现有规则的几个关键参数扫一遍，
用数据回答三个问题：
    1. 参数调到最优能盈利吗？
    2. 如果最优参数也不盈利，说明这类规则本身失效
    3. 止损宽度对结果影响多大？

扫描维度：
    entry_ma      上穿哪条均线：5 / 10 / 20 / 60
    volume_min    量比下限：0.8 / 1.2 / 1.5 / 2.0
    stop_loss     止损百分比：3 / 5 / 7 / 10
    take_profit   止盈百分比：8 / 12 / 20

样本：一批不同风格、且在 8 万资金下买得起的票。
"""
from __future__ import annotations

import itertools
import sys
from dataclasses import dataclass
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.backtest import load_bars  # noqa: E402
from src.fast_backtest import fast_backtest  # noqa: E402
from src.indicators.signals import Rules  # noqa: E402
from src.store.db import Store  # noqa: E402

# 8 万本金、20% 仓位 = 1.6 万预算 => 股价须低于 160 元才买得起一手
MAX_PRICE = 160.0

# 一批不同风格的样本：银行、地产、电力、消费、医药、科技
SAMPLE_CODES = [
    "601012", "002415", "600036", "000651", "601398", "002230",
    "600000", "000002", "600887", "000858", "601088", "600276",
    "002594", "600030", "601668", "000333", "600028", "601899",
    "002304", "600690",
]


@dataclass
class Cell:
    entry_ma: int
    volume_min: float
    stop_loss: float
    take_profit: float
    avg_return: float = 0.0
    median_return: float = 0.0
    wins: int = 0
    total: int = 0
    trades: int = 0

    @property
    def win_rate(self) -> float:
        return (self.wins / self.total * 100) if self.total else 0.0


def load_sample(store: Store):
    """载入样本，过滤掉买不起的票。"""
    out = []
    for code in SAMPLE_CODES:
        bars = load_bars(store, code, limit=1250)   # 5 年
        if len(bars) < 250:
            continue
        if bars[-1].close > MAX_PRICE:
            continue
        name = store.bars(code, limit=1)[0].get("name", "") if bars else ""
        out.append((code, name, bars))
    return out


def main() -> int:
    store = Store(readonly=True)
    sample = load_sample(store)
    store.close()

    if not sample:
        print("没有可用样本")
        return 1

    print(f"样本 {len(sample)} 只（股价 < {MAX_PRICE} 元，5 年数据）")
    print("  " + ", ".join(f"{c}" for c, _, _ in sample[:10]))
    print()

    grid = list(itertools.product(
        [5, 10, 20, 60],        # entry_ma
        [0.8, 1.2, 1.5, 2.0],   # volume_min
        [3.0, 5.0, 7.0, 10.0],  # stop_loss
        [8.0, 12.0, 20.0],      # take_profit
    ))
    print(f"参数组合 {len(grid)} 组 × 样本 {len(sample)} 只 = {len(grid) * len(sample)} 次回测")
    print("开始扫描…\n")

    results: list[Cell] = []
    for i, (ma_n, vol, sl, tp) in enumerate(grid):
        rules = Rules(
            entry_ma=ma_n, entry_volume_ratio_min=vol,
            stop_loss_pct=sl, take_profit_pct=tp,
        )
        cell = Cell(ma_n, vol, sl, tp)
        returns = []
        for code, name, bars in sample:
            r = fast_backtest(code, name, bars, rules=rules)
            returns.append(r.return_pct)
            cell.trades += len(r.trades)
            if r.return_pct > 0:
                cell.wins += 1
        # 没交易的票计 0 收益：不赚不亏也是结果
        cell.total = len(returns)
        cell.avg_return = sum(returns) / len(returns)
        sorted_r = sorted(returns)
        cell.median_return = sorted_r[len(sorted_r) // 2]
        results.append(cell)

        if (i + 1) % 24 == 0:
            print(f"  已完成 {i + 1}/{len(grid)}", flush=True)

    # 按平均收益排序
    results.sort(key=lambda c: c.avg_return, reverse=True)

    print("\n=== 最优 10 组 ===")
    print(f"{'MA':>4}{'量比':>7}{'止损':>6}{'止盈':>6}{'均收益':>9}{'中位':>9}{'胜率':>7}{'交易':>6}")
    print("-" * 58)
    for cell in results[:10]:
        print(f"{cell.entry_ma:>4}{cell.volume_min:>7.1f}{cell.stop_loss:>6.0f}"
              f"{cell.take_profit:>6.0f}{cell.avg_return:>8.2f}%{cell.median_return:>8.2f}%"
              f"{cell.win_rate:>6.0f}%{cell.trades:>6}")

    print("\n=== 最差 5 组 ===")
    for cell in results[-5:]:
        print(f"{cell.entry_ma:>4}{cell.volume_min:>7.1f}{cell.stop_loss:>6.0f}"
              f"{cell.take_profit:>6.0f}{cell.avg_return:>8.2f}%{cell.median_return:>8.2f}%"
              f"{cell.win_rate:>6.0f}%{cell.trades:>6}")

    best = results[0]
    profitable = [c for c in results if c.avg_return > 0]

    print("\n=== 结论 ===")
    print(f"  盈利的参数组: {len(profitable)}/{len(results)}")
    if profitable:
        print(f"  最优: MA{best.entry_ma} 量比>{best.volume_min} 止损{best.stop_loss:.0f}% "
              f"止盈{best.take_profit:.0f}% -> 平均 {best.avg_return:.2f}%")
        print("  注意：这是在同一批样本上挑出来的最优值，存在过拟合风险。")
        print("  验证方式：用另一半样本或不同时间段重跑。")
    else:
        print("  没有任何一组参数能盈利。")
        print("  这不是参数没调好，而是「上穿均线 + 固定止损」这类规则在 A 股样本上失效。")

    # 单因素影响
    print("\n=== 单因素影响（各取所有组合的平均）===")
    for field_name, label in (("entry_ma", "均线周期"), ("volume_min", "量比下限"),
                              ("stop_loss", "止损%"), ("take_profit", "止盈%")):
        buckets: dict = {}
        for cell in results:
            value = getattr(cell, field_name)
            buckets.setdefault(value, []).append(cell.avg_return)
        parts = [f"{k}={sum(v) / len(v):+.2f}%" for k, v in sorted(buckets.items())]
        print(f"  {label:8} " + "  ".join(parts))

    return 0


if __name__ == "__main__":
    sys.exit(main())
