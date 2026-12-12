"""用户指出的信号逻辑问题：

1. B1 买入后，S1 要等很久才出现——期间价格已经跌破均线了
   跌破均线本身就是卖点，为什么非要等到 -7% 止损？
2. 为什么叫 B1 而不是 B？命名不直观。
3. 益盟操盘手的 BS 逻辑：均线跌破就卖，不等止损

核实当前逻辑：B1 之后价格跌破 MA20，信号层做了什么？
"""
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.backtest import load_bars  # noqa: E402
from src.indicators.core import ma  # noqa: E402
from src.indicators.signals import Position, Rules, evaluate  # noqa: E402
from src.store.db import Store  # noqa: E402

store = Store(readonly=True)
bars = load_bars(store, "600519", limit=250)
store.close()

ma20 = ma(bars, 20)
signals = evaluate(bars, None, Rules())
by_date = {s.date: s for s in signals}

print("逐日观察：B1 之后价格与 MA20 的关系\n")
print(f"{'日期':<12}{'收盘':>9}{'MA20':>9}{'关系':>8}  信号")
print("-" * 56)

bought_at = None
for i, bar in enumerate(bars):
    m = ma20[i]
    if m is None:
        continue
    rel = "上方" if bar.close > m else "跌破"
    sig = by_date.get(bar.date)
    mark = f"  <<< {sig.kind} {sig.reason[:26]}" if sig else ""

    # 只在关键节点打印：买入后、首次跌破、卖出
    show = False
    if sig:
        show = True
        if sig.kind.startswith("B"):
            bought_at = i
    if bought_at is not None and i > bought_at:
        # 买入后第一次跌破均线
        prev = ma20[i - 1] if i > 0 else None
        if prev is not None and bars[i - 1].close > prev and bar.close <= m:
            show = True
            mark += "   <-- 跌破均线！逻辑上这里该卖"
    if show:
        print(f"{bar.date:<12}{bar.close:>9.2f}{m:>9.2f}{rel:>8}{mark}")

print()
print("=== 统计 ===")
print(f"  总信号 {len(signals)} 个")
kinds = {}
for s in signals:
    kinds[s.kind] = kinds.get(s.kind, 0) + 1
print(f"  按类型 {kinds}")

print()
print("=== 问题确认 ===")
print("  当前规则：只有 -7% 止损才会卖（S1）")
print("  均线跌破没有对应信号 —— 用户观察到的'等很久才卖'就是这样来的")
