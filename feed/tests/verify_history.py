"""验证多日历史：K 线连续、价格合理、能支撑指标计算。

这是 T4（指标层）的前置条件——没有连续历史，MA/量比都算不出来。
"""
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.store.db import Store  # noqa: E402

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


def main():
    store = Store(readonly=True)

    stats = store.stats()
    print("=== 库状态 ===")
    print(" ", stats)
    days_count = stats["days"]
    check_true("交易日 >= 5", days_count >= 5, f"{days_count} 天")
    check_true("总行数 > 50000", stats["rows"] > 50000, f"{stats['rows']} 行")

    print("\n=== 交易日列表 ===")
    days = store.dates(limit=10)
    print(" ", days)
    check_true("日期降序", days == sorted(days, reverse=True), str(days[:3]))

    print(f"\n=== 600519 最近 10 根 K 线（库共 {days_count} 天）===")
    bars = store.bars("600519", limit=10)
    for b in bars:
        print(f"  {b['date']}  O{b['open']:.2f} H{b['high']:.2f} L{b['low']:.2f} C{b['close']:.2f} 量{b['volume']}")
    check_true("拿到 K 线", len(bars) >= 5, f"{len(bars)} 根")
    check_true("日期升序", [b["date"] for b in bars] == sorted(b["date"] for b in bars))

    # K 线的基本不变量
    for b in bars:
        ok = b["low"] <= min(b["open"], b["close"]) and b["high"] >= max(b["open"], b["close"])
        check_true(f"{b['date']} H/L 包住 O/C", ok,
                   f"H{b['high']:.2f} L{b['low']:.2f} O{b['open']:.2f} C{b['close']:.2f}")

    # 连续性：今开应与昨收接近（跳空是正常现象，但不应离谱）
    if len(bars) >= 2:
        gaps = []
        for prev, cur in zip(bars, bars[1:]):
            gap = abs(cur["prev_close"] - prev["close"]) / prev["close"]
            gaps.append(gap)
        check_true("prev_close 与昨收一致（误差<0.1%）", all(g < 0.001 for g in gaps),
                   f"最大偏差 {max(gaps)*100:.3f}%")

    print("\n=== 指标可用性预检 ===")
    closes = [b["close"] for b in bars]
    ma5 = sum(closes) / len(closes)
    print(f"  5 日均价 = {ma5:.2f}")
    check_true("能算出 MA5", ma5 > 0, f"{ma5:.2f}")

    vols = [b["volume"] for b in bars]
    print(f"  5 日均量 = {sum(vols)//len(vols):,}")
    check_true("能算出均量", sum(vols) > 0)

    if len(bars) >= 2:
        chg = (closes[-1] - closes[0]) / closes[0] * 100
        print(f"  5 日涨跌 = {chg:+.2f}%")
        check_true("能算出区间涨跌", abs(chg) < 100)

    print("\n=== 全市场覆盖 ===")
    uni = store.universe()
    check_true("个股数 > 9000", len(uni) > 9000, str(len(uni)))

    # 多日覆盖一致性：每天应该都有 1 万上下
    print("\n  每日条数:")
    for day in days:
        n = store.conn.execute("SELECT count(*) FROM daily_bars WHERE date = ?", [day]).fetchone()[0]
        print(f"    {day}: {n}")
        check_true(f"{day} 条数在 9000..11000", 9000 <= n <= 11000, str(n))

    store.close()
    print(f"\n{'ALL HISTORY TESTS PASSED' if failures == 0 else str(failures) + ' FAILED'}")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
