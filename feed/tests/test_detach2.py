"""验证：ops_bash 结束后进程是否被清理。

这决定了 feed 的启动策略：
  - 如果进程会被清理 -> 插件必须在用到时才拉起，而不是启动时拉起
  - 如果进程能存活 -> 启动时拉起即可
"""
import os
import subprocess
import sys
import time
import urllib.request

sys.stdout.reconfigure(encoding="utf-8")

LOG = r"C:\Users\zhuzhiqiang\works\quant-feed\_detach.log"


def probe():
    try:
        with urllib.request.urlopen("http://127.0.0.1:8090/health", timeout=2) as r:
            return r.status == 200
    except Exception:  # noqa: BLE001
        return False


print(f"启动前: {'在线' if probe() else '离线'}")

# 用最大程度的分离：DETACHED_PROCESS + CREATE_BREAKAWAY_FROM_JOB
DETACHED = 0x00000008
BREAKAWAY = 0x01000000
NOCONSOLE = 0x08000000

flags = DETACHED | BREAKAWAY | NOCONSOLE
print(f"使用标志: 0x{flags:08x}")

try:
    proc = subprocess.Popen(
        [sys.executable, "-u", "-m", "src.http.server"],
        cwd=r"C:\Users\zhuzhiqiang\works\quant-feed",
        creationflags=flags,
        stdout=open(LOG, "wb"),
        stderr=subprocess.STDOUT,
        close_fds=True,
    )
    print(f"已启动 PID {proc.pid}")
except OSError as error:
    print(f"BREAKAWAY 失败（可能不在作业对象里）: {error}")
    proc = subprocess.Popen(
        [sys.executable, "-u", "-m", "src.http.server"],
        cwd=r"C:\Users\zhuzhiqiang\works\quant-feed",
        creationflags=DETACHED | NOCONSOLE,
        stdout=open(LOG, "wb"),
        stderr=subprocess.STDOUT,
    )
    print(f"回退启动 PID {proc.pid}")

for i in range(10):
    time.sleep(1)
    if probe():
        print(f"{i + 1} 秒后: 在线")
        break
else:
    print("10 秒内未就绪")
    try:
        print("日志:", open(LOG, encoding="utf-8", errors="replace").read()[:300])
    except Exception:  # noqa: BLE001
        pass
