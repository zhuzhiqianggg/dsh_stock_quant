"""在 24 个交易日的真实历史上跑信号，看看会打出什么。

这是 T4 的最终验证：逻辑对、数据够、能在真实价格上出信号。
"""
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.indicators.core import Bar  # noqa: E402
from src.indicators.signals import evaluate  # noqa: E402
from src.store.db import Store  # noqa: E402


def run(code, name, cost=None):
    store = Store(readonly=True)
    raw = store.bars(code, limit=250)
    store.close()
    if not raw:
        print(f"  {code} {name}: 无数据")
        return []

    bars = [Bar(date=b["date"], open=b["open"], high=b["high"], low=b["low"],
                close=b["close"], volume=int(b["volume"])) for b in raw]
    position = None
    if cost:
        from src.indicators.signals import Position
        position = Position(cost=cost, shares=100)

    signals = evaluate(bars, position)
    span = f"{bars[0].date} → {bars[-1].date}"
    print(f"  {code} {name:8} {len(bars):>3} 根  {span}  收 {bars[-1].close:.2f}  信号 {len(signals)} 个")
    for s in signals:
        print(f"      {s.kind} {s.date}  {s.price:>8.2f}  {s.reason}")
    return signals


print("=== 全市场样本：真实历史信号 ===")
total = 0
for code, name in (("600519", "贵州茅台"), ("300750", "宁德时代"), ("000001", "平安银行"),
                   ("601012", "隆基绿能"), ("002415", "海康威视"), ("300033", "同花顺")):
    total += len(run(code, name))

print(f"\n合计 {total} 个信号")

print("\n=== 带持仓成本时能出卖点 ===")
run("600519", "贵州茅台", cost=1560.0)   # 成本高于现价，应触发止损

print("\n=== 数据充分性 ===")
store = Store(readonly=True)
days = store.conn.execute("SELECT count(DISTINCT date) FROM daily_bars").fetchone()[0]
print(f"  交易日 {days} 天（MA20 需要 ≥21 天）")
print(f"  {'PASS' if days >= 21 else 'FAIL'}  足够算 MA20")
store.close()
