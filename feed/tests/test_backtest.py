"""回测引擎测试。

费用计算必须是精确的——A 股佣金有 5 元最低收费，小资金下这一项能吃掉利润。
"""
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.backtest import Fees, backtest, round_lot  # noqa: E402
from src.indicators.core import Bar  # noqa: E402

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


def bars_from(closes, volumes=None):
    volumes = volumes or [1_000_000] * len(closes)
    return [
        Bar(date=f"2026-{(i // 28) + 1:02d}-{(i % 28) + 1:02d}", open=c, high=c * 1.01,
            low=c * 0.99, close=c, volume=volumes[i])
        for i, c in enumerate(closes)
    ]


print("=== 费用计算 ===")
f = Fees()
check("买入 5 万：佣金 15 + 过户 0.5", f.of(50000, "buy"), 15.5)
check("卖出 5 万：佣金 15 + 印花 50 + 过户 0.5", f.of(50000, "sell"), 65.5)
# 小资金：佣金最低 5 元
check("买入 1000 元：佣金按下限 5", f.of(1000, "buy"), 5.01)
check("卖出 1000 元：5 + 1 + 0.01", f.of(1000, "sell"), 6.01)
check_true("佣金下限生效（300 元买入要 5 元以上）", f.of(300, "buy") >= 5.0, str(f.of(300, "buy")))
check_true("卖出比买入贵（印花税）", f.of(10000, "sell") > f.of(10000, "buy"))

print("\n=== 整手 ===")
check("199 股取整为 100", round_lot(199), 100)
check("200 股不变", round_lot(200), 200)
check("99 股取整为 0", round_lot(99), 0)

print("\n=== 回测：无信号时应原样返回 ===")
flat = bars_from([10.0] * 30)
r = backtest("T1", "测试", flat, capital=80000)
check("无信号", r.signals, 0)
check("无交易", len(r.trades), 0)
check("期末等于期初", r.end_capital, 80000.0)
check("收益 0%", round(r.return_pct, 2), 0.0)

print("\n=== 回测：一次完整买卖 ===")
# 横盘 25 天 → 放量上穿（B）→ 一路跌破均线（S）
closes = [10.0] * 25 + [10.8, 10.2, 9.6, 9.2, 8.8, 8.4]
vols = [1_000_000] * 25 + [2_500_000] + [1_000_000] * 5
r2 = backtest("T2", "测试2", bars_from(closes, vols), capital=80000)
check_true("产生信号", r2.signals >= 1, str(r2.signals))
check_true("有买入", any(t.side == "buy" for t in r2.trades), str([t.side for t in r2.trades]))
check_true("费用 > 0", r2.fees_total > 0, str(r2.fees_total))
check_true("买入是整手", all(t.shares % 100 == 0 for t in r2.trades),
           str([t.shares for t in r2.trades]))

print("\n=== 回测：亏损场景应亏钱 ===")
# 建仓后一路跌，应该触发跌破均线卖出
closes3 = [10.0] * 25 + [10.8, 10.0, 9.2, 8.6, 8.0, 7.6, 7.2, 7.0, 6.8]
vols3 = [1_000_000] * 25 + [2_500_000] + [1_000_000] * 8
r3 = backtest("T3", "测试3", bars_from(closes3, vols3), capital=80000)
check_true("期末小于期初", r3.end_capital < 80000, f"{r3.end_capital:.0f}")
check_true("收益为负", r3.return_pct < 0, f"{r3.return_pct:.2f}%")

print("\n=== 资金不足时不下单 ===")
r4 = backtest("T4", "测试4", bars_from(closes, vols), capital=50)
check("50 元买不起一手", len(r4.trades), 0)

print("\n=== 单笔仓位不超过设定比例 ===")
r5 = backtest("T5", "测试5", bars_from(closes, vols), capital=80000, lot_pct=0.2)
buys = [t for t in r5.trades if t.side == "buy"]
if buys:
    amount = buys[0].price * buys[0].shares
    check_true("首笔不超过 20% 资金", amount <= 80000 * 0.2 + 0.01, f"{amount:.0f}")

print(f"\n{'ALL BACKTEST TESTS PASSED' if failures == 0 else str(failures) + ' FAILED'}")
sys.exit(0 if failures == 0 else 1)
