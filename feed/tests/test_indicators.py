"""指标与信号的单元测试。

每个断言都要么基于公式推导，要么基于人工可验的算例。
不写"看起来对"的宽松断言。
"""
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.indicators.core import Bar, atr, cross, deviation, ma, volume_ratio  # noqa: E402
from src.indicators.signals import Position, Rules, evaluate  # noqa: E402

failures = 0


def check(label, actual, expected):
    global failures
    ok = actual == expected
    if not ok:
        failures += 1
    print(f"{'PASS' if ok else 'FAIL'}  {label}  ->  {actual!r}" + ("" if ok else f"  (want {expected!r})"))


def check_true(label, cond, extra=""):
    global failures
    if not cond:
        failures += 1
    print(f"{'PASS' if cond else 'FAIL'}  {label}" + (f"  {extra}" if extra else ""))


def bars_from(closes, volumes=None, highs=None, lows=None, start=1):
    volumes = volumes or [1_000_000] * len(closes)
    highs = highs or [c * 1.01 for c in closes]
    lows = lows or [c * 0.99 for c in closes]
    return [
        Bar(date=f"2026-11-{start + i:02d}", open=c, high=highs[i], low=lows[i], close=c, volume=volumes[i])
        for i, c in enumerate(closes)
    ]


print("=== MA ===")
b = bars_from([10, 11, 12, 13, 14])
check("MA3 前两个为 None", ma(b, 3)[:2], [None, None])
check("MA3 第三个 = (10+11+12)/3", ma(b, 3)[2], 11.0)
check("MA3 第四个 = (11+12+13)/3", ma(b, 3)[3], 12.0)
check("MA3 第五个 = (12+13+14)/3", ma(b, 3)[4], 13.0)
check("数据不足全 None", ma(bars_from([10]), 5), [None])

print("\n=== 量比 ===")
vols = [100, 100, 100, 100, 100, 300]
vr = volume_ratio(bars_from([10] * 6, volumes=vols), 5)
check("前 5 天为 None", vr[:5], [None] * 5)
check("第 6 天 = 300/100 = 3.0", vr[5], 3.0)

print("\n=== 偏离度 ===")
b2 = bars_from([100, 105, 110, 115])
check("前 3 天为 None", deviation(b2, 3)[:3], [None] * 3)
check("第 4 天相对第 1 天 = +15%", deviation(b2, 3)[3], 15.0)

print("\n=== 穿越 ===")
series = [10, 11, 12, 9, 8]
other = [10.5] * 5
c = cross(series, other)
check("i=0 无前值", c[0], None)
check("i=1 上穿（10<10.5 且 11>10.5）", c[1], "up")
check("i=2 已在上方，不算穿越", c[2], None)
check("i=3 下穿", c[3], "down")
check("i=4 已下方，不算穿越", c[4], None)

print("\n=== ATR ===")
b3 = bars_from([10, 11, 12], highs=[10.5, 11.5, 12.5], lows=[9.5, 10.5, 11.5])
a = atr(b3, 2)
check("ATR2 第一个 None", a[0], None)
check_true("ATR2 有正值", a[1] is not None and a[1] > 0, str(a[1]))

print("\n=== B 正常建仓 ===")
# 25 天横盘 10 元，第 26 天放量涨到 10.8 → 上穿 MA20（≈10.03），3 日偏离 = 8% < 16%
closes_ok = [10.0] * 25 + [10.8]
bars_ok = bars_from(closes_ok, volumes=[1_000_000] * 25 + [2_000_000])
b1 = [s for s in evaluate(bars_ok) if s.kind == "B"]
check("产生 1 个 B1", len(b1), 1)
if b1:
    check_true("B1 带可读理由", "上穿 MA20" in b1[0].reason, b1[0].reason[:50])
    check("B1 价格 = 收盘价", b1[0].price, 10.8)

print("\n=== B 被异动红线拦截 ===")
# 同一天既要上穿、又要 3 日偏离超标：横盘后单日涨 20%
# 3 日偏离 = (12-10)/10 = 20% ≥ 16%，应拒绝建仓
closes_hot = [10.0] * 25 + [12.0]
bars_hot = bars_from(closes_hot, volumes=[1_000_000] * 25 + [2_000_000])
sig_hot = evaluate(bars_hot)
check("异动超标时不产生 B1",
      len([s for s in sig_hot if s.kind == "B"]), 0)
check_true("确认当天偏离确实超标",
           deviation(bars_hot, 3)[-1] >= 16, f"偏离 {deviation(bars_hot, 3)[-1]}%")

print("\n=== S 硬止损 ===")
closes_s = [10.0] * 25 + [9.2]   # -8%
pos = Position(cost=10.0, shares=100, opened_at="2026-11-01")
s1 = [s for s in evaluate(bars_from(closes_s), pos) if s.kind == "S"]
check("产生 1 个 S1", len(s1), 1)
if s1:
    check_true("S1 写明亏损幅度", "-8.00%" in s1[0].reason, s1[0].reason[:60])

print("\n=== S+ 止盈 ===")
closes_tp = [10.0] * 25 + [11.5]   # +15% ≥ 12%
s2 = [s for s in evaluate(bars_from(closes_tp), Position(cost=10.0, shares=100)) if s.kind == "S+"]
check("产生 1 个 S2", len(s2), 1)

print("\n=== 数据不足 ===")
check("少于 MA 周期返回空", evaluate(bars_from([10, 11])), [])

print("\n=== 信号唯一性 ===")
sig_p = evaluate(bars_from([10.0] * 25 + [9.2]), Position(cost=10.0, shares=100))
dates = [s.date for s in sig_p]
check("同一天最多一个信号", len(dates), len(set(dates)))

print("\n=== 空仓时不应有卖点 ===")
sells_empty = [s for s in evaluate(bars_ok) if s.side == "sell"]
check("空仓无卖点", len(sells_empty), 0)

print("\n=== 跌破均线立即卖出（新规则核心）===")
# 25 天横盘 10 元 -> 上穿买入 -> 3 天后跌破均线
closes_break = [10.0] * 25 + [10.8, 10.6, 10.4, 9.8]
bars_break = bars_from(closes_break, volumes=[1_000_000] * 25 + [2_000_000, 1_000_000, 1_000_000, 1_000_000])
sig_break = evaluate(bars_break)
kinds = [s.kind for s in sig_break]
check_true("先买后卖", "B" in kinds and "S" in kinds, str(kinds))
sells = [s for s in sig_break if s.kind == "S"]
if sells:
    check_true("卖出理由写明跌破均线", "跌破 MA" in sells[0].reason, sells[0].reason[:44])
    check_true("不等 -7% 止损", "止损" not in sells[0].reason, sells[0].reason[:44])

print(f"\n{'ALL INDICATOR TESTS PASSED' if failures == 0 else str(failures) + ' FAILED'}")
sys.exit(0 if failures == 0 else 1)
