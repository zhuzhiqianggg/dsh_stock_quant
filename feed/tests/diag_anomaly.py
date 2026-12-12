"""异动拦截为什么没生效：构造单日暴涨的 K 线，逐步看每个判断。

closes = [10]*25 + [10.5, 12.5]  → 最后一天 3 日偏离 = (12.5-10)/10 = 25%，远超 16%
应被 entry_deviation_max 拦住，但实际产生了 B1。
"""
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.indicators.core import Bar, deviation, ma, volume_ratio  # noqa: E402
from src.indicators.signals import evaluate  # noqa: E402

closes = [10.0] * 25 + [10.5, 12.5]
vols = [1_000_000] * 25 + [2_000_000, 2_000_000]
bars = [
    Bar(date=f"2026-11-{i+1:02d}", open=c, high=c * 1.01, low=c * 0.99, close=c, volume=vols[i])
    for i, c in enumerate(closes)
]

dev = deviation(bars, 3)
ma20 = ma(bars, 20)
vr = volume_ratio(bars, 5)

print("最后 4 天的指标：")
for i in range(len(bars) - 4, len(bars)):
    print(f"  {bars[i].date}  close={bars[i].close:.2f}  "
          f"MA20={ma20[i]}  量比={vr[i]}  3日偏离={dev[i]}")

print()
sigs = evaluate(bars)
print("产生的信号：")
for s in sigs:
    print(f"  {s.kind} {s.date} {s.price:.2f}  {s.reason}")

print()
print("检查：最后一天的 dev 是否 >= 16？", dev[-1] >= 16 if dev[-1] else None)
