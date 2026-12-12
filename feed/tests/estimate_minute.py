"""先算清楚 5 分钟线入库要多大，再决定怎么导。"""
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

VIPDOC = Path(r"C:\new_tdx64\vipdoc")
RECORD = 32

total_files = 0
total_bytes = 0
max_records = 0
for market in ("sh", "sz", "bj"):
    folder = VIPDOC / market / "fzline"
    if not folder.is_dir():
        continue
    files = [p for p in folder.iterdir() if p.suffix == ".lc5"]
    size = sum(p.stat().st_size for p in files)
    records = size // RECORD
    total_files += len(files)
    total_bytes += size
    max_records = max(max_records, max((p.stat().st_size // RECORD for p in files), default=0))
    print(f"{market}: {len(files)} 文件  {size/1024/1024:6.1f} MB  {records:>10,} 条")

print()
print(f"合计 {total_files} 文件  {total_bytes/1024/1024/1024:.2f} GB  {total_bytes//RECORD:,} 条")
print(f"单个文件最多 {max_records:,} 条 5 分钟线")

# DuckDB 存 5 分钟线的体量估算：每行约 60 字节（symbol+dt+ohlc+amount+volume）
rows = total_bytes // RECORD
print()
print("=== 入库规模预估 ===")
print(f"  行数      {rows:,}")
print(f"  每行约    60 字节")
print(f"  预计体积  {rows * 60 / 1024 / 1024 / 1024:.1f} GB")
print()
print("  保留策略里 minute_days=90，实际会压缩，但首次全量导入仍然很大。")
print("  建议：先只导最近 90 天的，够做 T 回测了。")
