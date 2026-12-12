"""回补卡住了吗？——从外部观察：库文件大小增长、进程 CPU、包缓存目录。"""
import subprocess
import sys
import time
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent
DB = ROOT / "data" / "quant.duckdb"
PACKETS = ROOT / "data" / "packets"
PID = 26480

size1 = DB.stat().st_size
packets1 = len(list(PACKETS.glob("*.zip")))
print(f"t0: db {size1/1024/1024:.1f} MB, 包 {packets1} 个")
time.sleep(20)
size2 = DB.stat().st_size
packets2 = len(list(PACKETS.glob("*.zip")))
print(f"t+20s: db {size2/1024/1024:.1f} MB (+{(size2-size1)/1024/1024:.1f}), 包 {packets2} 个 (+{packets2-packets1})")

try:
    out = subprocess.run(["tasklist", "/FI", f"PID eq {PID}", "/FO", "CSV", "/NH"],
                         capture_output=True, text=True, timeout=10)
    print("进程:", out.stdout.strip()[:120])
except Exception as error:  # noqa: BLE001
    print("查进程失败:", error)

# 最近的包文件时间
recent = sorted(PACKETS.glob("*.zip"), key=lambda p: p.stat().st_mtime, reverse=True)[:3]
for p in recent:
    print(f"  {p.name}  {time.strftime('%H:%M:%S', time.localtime(p.stat().st_mtime))}")

print()
if size2 - size1 > 1_000_000:
    print("结论：仍在写入，正常推进")
elif packets2 > packets1:
    print("结论：仍在下载新包，正常推进")
else:
    print("结论：20 秒内没有增长，可能卡住")
