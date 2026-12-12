import sys

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, ".")

import duckdb  # noqa: E402

conn = duckdb.connect("data/quant.duckdb", read_only=True)

total = conn.execute("SELECT count(*) FROM daily_bars").fetchone()[0]
print("总行数:", total)
print("指数行数:", conn.execute("SELECT count(*) FROM daily_bars WHERE is_index").fetchone()[0])
print()

print("按市场:")
for market, n in conn.execute(
    "SELECT market, count(*) FROM daily_bars GROUP BY market ORDER BY market"
).fetchall():
    print(f"  {market}: {n}")
print()

# 同一天同一 code 出现多次 = 两个市场的同码被当成一个
dup = conn.execute(
    """
    SELECT code, count(*) AS n
    FROM daily_bars WHERE date = DATE '2026-12-11'
    GROUP BY code HAVING count(*) > 1
    ORDER BY n DESC LIMIT 10
    """
).fetchall()
print("同码重复（HAVING count>1）:", dup if dup else "无")

# 真正的信号：解析出来 10351，库里 10260，差 91。
# 说明有 91 条被 ON CONFLICT 覆盖掉了 —— 也就是同 (code, date) 被写两次。
# 用「同名不同码」和「同码不同名」来间接判断。
rows = conn.execute(
    """
    SELECT code, name, market FROM daily_bars
    WHERE code IN ('000001','399001','600519','300750','899050')
    ORDER BY code
    """
).fetchall()
print("\n关键代码:")
for r in rows:
    print("  ", r)

# 主键设计的问题：code 不含市场，sh000001（上证指数）和 sz000001（平安银行）撞了
print("\n结论检查：000001 在库里是什么?")
for r in conn.execute("SELECT code, name, market, close, is_index FROM daily_bars WHERE code='000001'").fetchall():
    print("  ", r)
conn.close()
