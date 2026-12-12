"""验证：feed 没起时，插件能自己把它拉起来。

这是用户明确抱怨的场景——装完插件看到"数据采集服务不在线"。
"""
import subprocess
import sys
import time
import urllib.request

sys.stdout.reconfigure(encoding="utf-8")

ROOT = r"C:\Users\zhuzhiqiang\works\quant-aiteam"


def probe():
    try:
        with urllib.request.urlopen("http://127.0.0.1:8090/health", timeout=2) as r:
            return r.status == 200
    except Exception:  # noqa: BLE001
        return False


def main():
    print(f"启动前 8090: {'在线' if probe() else '离线'}")

    js = """
import { ensureFeed, findFeedRoot } from './lib/feed-boot.js';
const root = findFeedRoot();
console.log('找到 feed 目录:', root);
const started = Date.now();
const result = await ensureFeed({ log: (m) => console.log(m) });
console.log('结果:', JSON.stringify(result));
console.log('耗时:', Date.now() - started, 'ms');
"""

    result = subprocess.run(
        ["node", "--input-type=module", "-e", js],
        cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=60,
    )
    print(result.stdout.strip())
    if result.stderr.strip():
        print("stderr:", result.stderr.strip()[:400])

    time.sleep(1)
    online = probe()
    print(f"\n启动后 8090: {'在线' if online else '离线'}")

    failures = 0
    if "找到 feed 目录: C:" not in result.stdout and "找到 feed 目录:" not in result.stdout:
        failures += 1
        print("FAIL 没找到 feed 目录")
    if '"up":true' not in result.stdout.replace(" ", ""):
        failures += 1
        print("FAIL 没有拉起服务")
    if not online:
        failures += 1
        print("FAIL 服务仍不可用")

    print()
    print("AUTO-BOOT OK" if failures == 0 else f"{failures} FAILED")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
