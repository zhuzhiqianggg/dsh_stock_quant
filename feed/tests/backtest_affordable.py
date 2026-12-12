"""回测必须尊重"一手买不起"的现实。

8 万本金、20% 单笔仓位 = 1.6 万预算。
贵州茅台一手 14 万、宁德时代一手 2.5 万——这类票根本买不进去。

回测如果不处理这个，会给出两个错误结论：
  1. 把茅台算进组合收益（其实买不了）
  2. 看到"有信号没交易"以为逻辑坏了

正确做法：明确区分「信号」「可交易」「已成交」三个数，
并在报告里写出被资金门槛挡掉的标的。
"""
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.backtest import Fees, backtest, load_bars, round_lot  # noqa: E402
from src.store.db import Store  # noqa: E402


def affordable(price: float, capital: float, lot_pct: float) -> bool:
    """这一手买得起吗。"""
    return round_lot(capital * lot_pct / price) > 0


def main() -> int:
    store = Store(readonly=True)

    # 取一批有代表性的票：贵的、便宜的、大盘的、小盘的
    samples = [
        ("600519", "贵州茅台"), ("300750", "宁德时代"), ("000001", "平安银行"),
        ("601012", "隆基绿能"), ("002415", "海康威视"), ("300033", "同花顺"),
        ("600036", "招商银行"), ("000651", "格力电器"), ("601398", "工商银行"),
        ("002230", "科大讯飞"), ("600000", "浦发银行"), ("000002", "万科A"),
    ]

    capital = 80000.0
    lot_pct = 0.2

    print(f"本金 {capital:,.0f} 元，单笔仓位 {lot_pct:.0%}，预算 {capital * lot_pct:,.0f} 元")
    print()
    print(f"{'代码':<8}{'名称':<10}{'收盘':>9}{'一手':>10}{'可买':>6}{'信号':>5}{'交易':>5}{'收益':>9}")
    print("-" * 68)

    tradable = 0
    skipped = 0
    returns = []

    for code, name in samples:
        bars = load_bars(store, code, limit=250)
        if len(bars) < 30:
            continue
        price = bars[-1].close
        lot_cost = price * 100
        ok = affordable(price, capital, lot_pct)
        result = backtest(code, name, bars, capital=capital, lot_pct=lot_pct)

        mark = "✓" if ok else "✗"
        print(f"{code:<8}{name:<10}{price:>9.2f}{lot_cost:>10,.0f}{mark:>6}"
              f"{result.signals:>5}{len(result.trades):>5}{result.return_pct:>8.2f}%")

        if ok:
            tradable += 1
            returns.append(result.return_pct)
        else:
            skipped += 1

    print("-" * 68)
    print(f"可交易 {tradable} 只 / 资金门槛挡掉 {skipped} 只")
    if returns:
        avg = sum(returns) / len(returns)
        print(f"可交易样本平均收益 {avg:.2f}%")

    print()
    print("=== 结论 ===")
    if skipped > 0:
        print(f"  8 万本金 + 20% 仓位 = 1.6 万预算，"
              f"股价超过 160 元的票一手就买不起。")
        print(f"  这挡掉了 {skipped}/{tradable + skipped} 只样本。")
        print("  实盘选股必须先把「一手买得起」作为硬过滤条件。")

    store.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
