"""穿越检测为什么漏判：series=[10,11,12,9,8], other=[10.5,10.5,10.5,10.5,10.5]

i=1: a_prev=10, b_prev=10.5 → a < b；a_now=11 > b_now=10.5 → 应在 i=1 判上穿。
但实现里 i=1 时 a_prev 取 series[0]=10 → 10 <= 10.5 且 11 > 10.5，应该命中。

检查实际返回，定位逻辑错误。
"""
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.indicators.core import cross  # noqa: E402

series = [10, 11, 12, 9, 8]
other = [10.5, 10.5, 10.5, 10.5, 10.5]

print("series:", series)
print("other :", other)
print()

result = cross(series, other)
print("cross 返回:", result)
print()

# 手工推演
for i in range(len(series)):
    a_now = series[i]
    a_prev = series[i - 1] if i else None
    b_now = other[i]
    b_prev = other[i - 1] if i else None
    up = a_prev is not None and a_prev <= b_prev and a_now > b_now
    down = a_prev is not None and a_prev >= b_prev and a_now < b_now
    print(f"  i={i}: a_prev={a_prev} b_prev={b_prev} a_now={a_now} b_now={b_now} "
          f"-> {'UP' if up else 'DOWN' if down else '-'}  实现返回={result[i]}")
