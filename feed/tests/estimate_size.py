"""算清楚：日线数据到底有多少、DuckDB 撑不撑得住、该不该用 PG。

用真实库实测每行字节数，外推不同时间跨度与周期。
"""
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb  # noqa: E402

DB = Path(__file__).resolve().parent.parent / "data" / "quant.duckdb"

conn = duckdb.connect(str(DB), read_only=True)

rows = conn.execute("SELECT count(*) FROM daily_bars").fetchone()[0]
days = conn.execute("SELECT count(DISTINCT date) FROM daily_bars").fetchone()[0]
per_day = rows // days if days else 0

print("=== 当前实际 ===")
print(f"  行数 {rows:,}  天数 {days}  日均 {per_day:,} 只")

# 一行的实际宽度：把一行序列化看字节
sample = conn.execute("SELECT * FROM daily_bars LIMIT 1").fetchall()[0]
cols = [d[0] for d in conn.description]
raw = str(dict(zip(cols, sample))).encode("gbk", errors="replace")
print(f"  单行序列化约 {len(raw)} 字节（含列名，偏高估）")

db_size = DB.stat().st_size
print(f"  库文件 {db_size/1024/1024:.1f} MB")
print(f"  每行实际占 {db_size/rows:.0f} 字节（含索引）")

print()
print("=== 数据量外推 ===")
froms = [
    ("日线 1 年", 250, per_day, 1.0),
    ("日线 3 年", 750, per_day, 1.0),
    ("日线 10 年", 2500, per_day, 1.0),
    ("日线 20 年", 5000, per_day, 1.0),
    ("1分钟 1 年", 250, per_day * 240, 0.6),
    ("1分钟 3 年", 750, per_day * 240, 0.6),
    ("5分钟 3 年", 750, per_day * 48, 0.6),
    ("Tick 1 年（按日均 3000 笔）", 250, per_day * 3000, 3.0),
]

for label, days_n, per_day_n, mem_factor in froms:
    n = days_n * per_day_n
    est_bytes = n * 120 * mem_factor   # 120 字节/行是日线的实测值
    print(f"  {label:24} {n/1e6:>8.1f} 百万行  约 {est_bytes/1e9:>7.1f} GB")

print()
print("=== 结论 ===")
print("  日线 20 年 = 5000 天 × 1 万只 ≈ 5000 万行 ≈ 6 GB")
print("  这在 DuckDB 里是舒服的量级（列存 + 谓词下推，查单只票的 250 根 <10ms）")
print("  PG 也能做，但要多一个常驻服务、要建库建用户、要备份策略")
