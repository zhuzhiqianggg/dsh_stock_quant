"""并发压测：多线程同时请求，验证不再出现 connection is busy。

用户报的问题：部分 K 线能出来，部分报
    ResourceInUseException: connection is busy with another call

根因是 ThreadingHTTPServer 多线程 + 共享 DuckDB 连接，连接不允许多线程并发执行。
修法：Store 的公开方法内部加锁。

**这个测试自己起服务**，因为 run_all 里其他测试要求服务是停的
（它们要直连数据库）。
"""
import concurrent.futures
import json
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

BASE = "http://127.0.0.1:8090"
ROOT = Path(__file__).resolve().parent.parent
CODES = ["600519", "300750", "601012", "002415", "600036", "000651",
         "601398", "002230", "600000", "000002"]


def probe(timeout=2):
    try:
        with urllib.request.urlopen(BASE + "/health", timeout=timeout) as r:
            return r.status == 200
    except Exception:  # noqa: BLE001
        return False


def fetch(path):
    start = time.time()
    try:
        with urllib.request.urlopen(BASE + path, timeout=30) as r:
            body = json.loads(r.read().decode("utf-8"))
        return path, time.time() - start, body, None
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")[:200]
        return path, time.time() - start, None, f"HTTP {error.code}: {detail}"
    except Exception as error:  # noqa: BLE001
        return path, time.time() - start, None, f"{type(error).__name__}: {error}"


def main():
    started = None
    if not probe():
        print("服务未运行，自己起一个…")
        started = subprocess.Popen(
            [sys.executable, "-m", "src.http.server"],
            cwd=str(ROOT),
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        for _ in range(30):
            time.sleep(1)
            if probe():
                print("  就绪")
                break
        else:
            print("  服务起不来")
            return 1

    failures = 0
    try:
        print("\n=== 并发 20 个请求（10 只票 × 2）===")
        paths = [f"/signals?code={c}&limit=250" for c in CODES] * 2
        start = time.time()
        with concurrent.futures.ThreadPoolExecutor(max_workers=20) as pool:
            results = list(pool.map(fetch, paths))
        elapsed = time.time() - start

        errors = [(p, e) for p, _, _, e in results if e is not None]
        busy = [e for _, e in errors if "busy" in e.lower() or "ResourceInUse" in e]
        print(f"  总耗时 {elapsed:.2f}s")
        print(f"  成功 {len(results) - len(errors)}/{len(results)}")
        print(f"  connection busy: {len(busy)}")
        for p, e in errors[:3]:
            print(f"    {p}: {e[:110]}")
        failures += len(errors)

        print("\n=== 混合请求（不同端点）===")
        mixed = ["/health", "/signals?code=600519&limit=250", "/dates?limit=10",
                 "/universe?include_index=0", "/news?limit=5"] * 4
        with concurrent.futures.ThreadPoolExecutor(max_workers=20) as pool:
            mixed_results = list(pool.map(fetch, mixed))
        mixed_errors = [(p, e) for p, _, _, e in mixed_results if e is not None]
        mixed_busy = [e for _, e in mixed_errors if "busy" in e.lower()]
        print(f"  成功 {len(mixed_results) - len(mixed_errors)}/{len(mixed_results)}")
        print(f"  connection busy: {len(mixed_busy)}")
        failures += len(mixed_errors)

        print()
        if failures == 0:
            print("CONCURRENCY OK — 无并发错误")
            return 0
        print(f"FAILED — {failures} 个请求失败")
        return 1
    finally:
        if started is not None:
            started.terminate()
            try:
                started.wait(timeout=5)
            except Exception:  # noqa: BLE001
                started.kill()


if __name__ == "__main__":
    sys.exit(main())
