"""核实 K 线数据是否真实、是否够长。"""
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.store.db import Store  # noqa: E402

s = Store(readonly=True)
c = s.conn

print("=== 库规模 ===")
n, d, sym = c.execute(
    "SELECT count(*), count(DISTINCT date), count(DISTINCT symbol) FROM daily_bars"
).fetchone()
print(f"  行数 {n:,}  交易日 {d}  标的 {sym:,}")
rng = c.execute("SELECT min(date), max(date) FROM daily_bars").fetchone()
print(f"  日期范围 {rng[0]} -> {rng[1]}")

print("\n=== 600519 有多少根 ===")
total = c.execute("SELECT count(*) FROM daily_bars WHERE symbol='sh600519'").fetchone()[0]
print(f"  总 {total} 根")

print("\n  最近 10 根：")
for r in c.execute(
    "SELECT date, open, high, low, close, volume FROM daily_bars "
    "WHERE symbol='sh600519' ORDER BY date DESC LIMIT 10"
).fetchall():
    print(f"    {r[0]}  O{r[1]:>8.2f} H{r[2]:>8.2f} L{r[3]:>8.2f} C{r[4]:>8.2f}  V{r[5]:>10,}")

print("\n=== 最近 60 根区间 ===")
r60 = c.execute(
    "SELECT min(low), max(high), min(close), max(close) FROM ("
    "SELECT date, low, high, close FROM daily_bars "
    "WHERE symbol='sh600519' ORDER BY date DESC LIMIT 60)"
).fetchone()
print(f"  最低 {r60[0]:.2f}  最高 {r60[1]:.2f}  收盘 {r60[2]:.2f} ~ {r60[3]:.2f}")

print("\n=== 单日涨跌超过 6% 的日子（近期）===")
for r in c.execute("""
    WITH x AS (
      SELECT date, close, lag(close) OVER (ORDER BY date) AS prev
      FROM daily_bars WHERE symbol='sh600519'
    )
    SELECT date, prev, close, round((close-prev)/prev*100, 2) AS pct
    FROM x WHERE prev > 0 AND abs((close-prev)/prev) > 0.06
    ORDER BY date DESC LIMIT 8
""").fetchall():
    print(f"    {r[0]}  {r[1]:.2f} -> {r[2]:.2f}  {r[3]:+.2f}%")

print("\n=== 涨停标记检查：有多少只票某天涨幅接近 10% ===")
limit_ups = c.execute("""
    WITH x AS (
      SELECT symbol, date, close, lag(close) OVER (PARTITION BY symbol ORDER BY date) AS prev
      FROM daily_bars WHERE date >= DATE '2026-06-01'
    )
    SELECT count(*) FROM x
    WHERE prev > 0 AND (close - prev) / prev * 100 BETWEEN 9.4 AND 10.6
""").fetchone()[0]
print(f"  2026-06 以来涨幅 9.4%~10.6% 的记录：{limit_ups:,} 条")

s.close()
