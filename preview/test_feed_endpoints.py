"""在同一进程内验证惰性拉起：起服务 → 立刻查询 → 确认能拿到数据。

这是能验证的最小闭环。跨进程存活受宿主限制，不在本测试范围。
"""
import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(r"C:\Users\zhuzhiqiang\works\quant-aiteam")


def probe():
    try:
        with urllib.request.urlopen("http://127.0.0.1:8090/health", timeout=2) as r:
            return json.loads(r.read().decode("utf-8"))
    except Exception:  # noqa: BLE001
        return None


def main():
    subprocess.run(["taskkill", "/F", "/IM", "python.exe"], capture_output=True, timeout=15)
    time.sleep(2)

    before = probe()
    print(f"启动前: {'在线' if before else '离线'}")

    # 直接后台起服务（不经过 Node），然后立刻验证能用
    proc = subprocess.Popen(
        [sys.executable, "-u", "-m", "src.http.server"],
        cwd=r"C:\Users\zhuzhiqiang\works\quant-feed",
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    print(f"已启动服务 PID {proc.pid}")

    health = None
    for i in range(15):
        time.sleep(1)
        health = probe()
        if health is not None:
            print(f"  {i + 1} 秒后就绪")
            break

    if health is None:
        print("FAIL 服务没起来")
        return 1

    print(f"PASS 服务可用，库 {health['db']['rows']:,} 行")

    # 验证各接口
    checks = [
        ("/feed/signals?code=600519&limit=60", lambda d: len(d.get("signals", [])) >= 0 and d.get("count", 0) > 0),
        ("/news?limit=5", lambda d: d.get("count", 0) > 0),
        ("/health", lambda d: d.get("db", {}).get("rows", 0) > 1_000_000),
    ]
    failures = 0
    for path, check in checks:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:8090{path}", timeout=15) as r:
                body = json.loads(r.read().decode("utf-8"))
            ok = check(body)
            print(f"{'PASS' if ok else 'FAIL'} {path}")
            if not ok:
                failures += 1
        except Exception as error:  # noqa: BLE001
            failures += 1
            print(f"FAIL {path}  {error}")

    proc.terminate()
    print()
    print("FEED ENDPOINTS OK" if failures == 0 else f"{failures} FAILED")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
