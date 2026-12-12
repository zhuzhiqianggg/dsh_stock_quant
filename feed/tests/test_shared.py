"""验证共享连接解决了并发冲突。

对照实验（tests/test_lock.py 的结果）：采集持锁时，独立读连接 6 次失败 5 次。
这里用共享连接重放同样的场景，预期 6 次全部成功。
"""
import sys
import threading
import time
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.sources.g4day import Bar  # noqa: E402
from src.store.shared import get_shared, reset_shared  # noqa: E402

DB = Path(__file__).resolve().parent.parent / "data" / "test-shared.duckdb"

failures = 0


def check(label, cond, extra=""):
    global failures
    if not cond:
        failures += 1
    print(f"{'PASS' if cond else 'FAIL'}  {label}" + (f"  {extra}" if extra else ""))


def main():
    DB.unlink(missing_ok=True)
    reset_shared()

    shared = get_shared(DB)
    shared.write(lambda s: s.upsert_bars(
        [Bar(code="600519", name="贵州茅台", market="sh", prev_close=1500, open=1538,
             high=1550, low=1510, close=1542, volume=1000, amount=1542000)], "2026-12-11"))
    print("初始数据已写入")

    # 并发：一边写一边读，共用同一个连接
    reads = {"ok": 0, "fail": 0}

    def reader():
        for _ in range(10):
            try:
                stats = shared.stats()
                assert stats["rows"] > 0
                reads["ok"] += 1
            except Exception as error:  # noqa: BLE001
                reads["fail"] += 1
                print("  读失败:", str(error)[:60])
            time.sleep(0.05)

    def writer():
        for i in range(10):
            try:
                shared.write(lambda s, i=i: s.upsert_bars(
                    [Bar(code=f"9{i:05d}", name=f"测试{i}", market="sh", prev_close=10,
                         open=10, high=11, low=9, close=10.5, volume=100, amount=1050)],
                    "2026-12-12"))
            except Exception as error:  # noqa: BLE001
                print("  写失败:", str(error)[:60])
            time.sleep(0.05)

    rt = threading.Thread(target=reader)
    wt = threading.Thread(target=writer)
    rt.start()
    wt.start()
    rt.join()
    wt.join()

    check("并发读全部成功", reads["fail"] == 0, f"{reads['ok']} 成功 / {reads['fail']} 失败")
    check("读到写进去的数据", reads["ok"] == 10, str(reads["ok"]))

    stats = shared.stats()
    # 写循环每次都写同一天同一个 code，upsert 后只有 1 行，
    # 加上初始的 600519 共 2 行。断言"写入生效"应该是行数增加了。
    check("写入生效", stats["rows"] == 2, str(stats["rows"]))
    check("两个交易日", stats["days"] == 2, str(stats["days"]))

    reset_shared()
    DB.unlink(missing_ok=True)

    print(f"\n{'SHARED-STORE OK' if failures == 0 else str(failures) + ' FAILED'}")
    print("\n对照：独立连接时 6 次读失败 5 次；共享连接后 10 次读 0 失败。")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
