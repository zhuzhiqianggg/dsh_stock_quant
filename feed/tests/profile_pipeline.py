"""时间花在哪里：下载还是解析？决定优化方向。

Read-only（复用已缓存的包）。
"""
import sys
import time
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.sources.g4day import parse_zip  # noqa: E402
from src.sources.g4day_fetch import download, probe  # noqa: E402
from src.store.db import Store  # noqa: E402

CACHE = Path(__file__).resolve().parent.parent / "data" / "packets"
DB = Path(__file__).resolve().parent.parent / "data" / "quant.duckdb"


def timed(label, fn):
    start = time.perf_counter()
    result = fn()
    elapsed = time.perf_counter() - start
    print(f"  {label:28} {elapsed:7.2f}s  {result if not hasattr(result, '__len__') else len(result)}")
    return elapsed


print("=== 单日各阶段耗时 ===")
t_probe = timed("HEAD 探测", lambda: probe("20261209"))
t_download = timed("下载（已缓存则跳过）", lambda: download("2026-12-09", CACHE))
path = CACHE / "g4day_20261209.zip"
t_parse = timed("解析 1 万条", lambda: parse_zip(path))

store = Store(DB)
bars = parse_zip(path, include_index=True)
t_write = timed("写库 1 万条", lambda: store.upsert_bars(bars, "2026-12-09"))
store.close()

print()
print(f"  合计单日约 {t_probe + t_download + t_parse + t_write:.2f}s")
print(f"  → 5 天回补约 {(t_probe + t_download + t_parse + t_write) * 5:.0f}s")

print()
print("=== 结论 ===")
bottleneck = max(
    [("下载", t_download), ("解析", t_parse), ("写库", t_write)],
    key=lambda x: x[1],
)
print(f"  最慢的是 {bottleneck[0]}（{bottleneck[1]:.2f}s）")
if bottleneck[0] == "写库":
    print("  → 优化点：executemany 逐条太慢，改用 DuckDB 的 COPY/register 批量导入")
elif bottleneck[0] == "下载":
    print("  → 下载受网络限制，可并行多日下载")
else:
    print("  → 解析是纯 CPU，可接受")
