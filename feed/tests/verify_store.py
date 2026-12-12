import sys

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, ".")

from src.store.db import Store  # noqa: E402

s = Store(readonly=True)

print("=== 库状态 ===")
print(" ", s.stats())
print()

print("=== 市场分布 ===")
rows = s.conn.execute(
    "SELECT market, count(*), sum(CASE WHEN is_index THEN 1 ELSE 0 END) "
    "FROM daily_bars WHERE date = DATE '2026-12-11' GROUP BY market ORDER BY market"
).fetchall()
for market, total, idx in rows:
    print(f"  {market}: 共 {total}，其中指数 {idx}")

print()
print("=== 关键标的存在性 ===")
checks = [
    ("sh600519", "贵州茅台"),
    ("sz300750", "宁德时代"),
    ("sh000001", "上证指数"),
    ("sz000001", "平安银行"),
    ("sz399001", "深证成指"),
    ("bj899050", "北证50"),
]
for symbol, name in checks:
    row = s.conn.execute("SELECT name, close FROM daily_bars WHERE symbol = ? AND date = DATE '2026-12-11'", [symbol]).fetchone()
    mark = "OK  " if row else "MISS"
    print(f"  {mark} {symbol} {row[0] if row else '-':10} {row[1] if row else ''}")

print()
print("=== bars() 裸代码消歧 ===")
for code in ("600519", "000001", "300750"):
    bars = s.bars(code, limit=1)
    if bars:
        b = bars[0]
        print(f"  {code} -> {b['symbol']} {b['name']} 收 {b['close']}")
    else:
        print(f"  {code} -> 空")

print()
print("=== 全市场 ===")
u = s.universe()
print(f"  个股 {len(u)} 只（不含指数）")
u_all = s.universe(include_index=True)
print(f"  含指数 {len(u_all)} 只")
s.close()
