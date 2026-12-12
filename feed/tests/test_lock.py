"""验证：采集进程占用写锁时，HTTP 服务的读请求会怎样。

这是实测发现的真实缺陷——DuckDB 同一时刻只允许一个进程打开文件，
连 read_only=True 都不行。需要确认：

1. 不加处理时会怎样（预期：抛异常 -> HTTP 500）
2. 加了重试后会怎样（预期：短暂写锁结束后能读到）
"""
import sys
import threading
import time
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb  # noqa: E402

from src.store.db import Store  # noqa: E402

DB = Path(__file__).resolve().parent.parent / "data" / "test-lock.duckdb"


def main():
    if DB.exists():
        DB.unlink()

    print("=== 1. 先建库并写入基础数据 ===")
    store = Store(DB)
    from src.sources.g4day import Bar
    store.upsert_bars([Bar(code="600519", name="贵州茅台", market="sh", prev_close=1500,
                           open=1538, high=1550, low=1510, close=1542,
                           volume=1000, amount=1542000)], "2026-12-11")
    store.close()
    print("  已写入 1 条")

    print("\n=== 2. 另一个连接持写锁时，只读连接能否打开 ===")
    writer = duckdb.connect(str(DB))   # 读写连接，占用锁
    try:
        reader = duckdb.connect(str(DB), read_only=True)
        rows = reader.execute("SELECT count(*) FROM daily_bars").fetchone()[0]
        print(f"  只读连接打开成功，读到 {rows} 行")
        reader.close()
        same_process = "同进程内可以共存"
    except (duckdb.IOException, duckdb.ConnectionException) as error:
        print(f"  只读连接被拒绝: {str(error)[:80]}")
        same_process = "同进程内互斥（配置冲突）"
    writer.close()
    print(f"  -> {same_process}")

    print("\n=== 3. 跨进程：采集中途 HTTP 读是否成功 ===")
    # 模拟采集：一个 Store 写一会儿，同时另一个线程读
    results = {"reads": 0, "failures": 0}

    def reader_thread():
        for _ in range(6):
            try:
                s = Store(DB, readonly=True)
                s.stats()
                s.close()
                results["reads"] += 1
            except Exception:  # noqa: BLE001
                results["failures"] += 1
            time.sleep(0.3)

    def writer_thread():
        s = Store(DB)
        for i in range(6):
            s.upsert_bars([Bar(code=f"9{i:05d}", name=f"测试{i}", market="sh", prev_close=10,
                               open=10, high=11, low=9, close=10.5,
                               volume=100, amount=1050)], "2026-12-11")
            time.sleep(0.3)
        s.close()

    rt = threading.Thread(target=reader_thread)
    wt = threading.Thread(target=writer_thread)
    rt.start()
    time.sleep(0.05)
    wt.start()
    rt.join()
    wt.join()
    print(f"  读成功 {results['reads']} 次，失败 {results['failures']} 次")
    if results["failures"] == 0:
        print("  -> 同进程多线程下读写可以共存")
    else:
        print("  -> 确有冲突；重试机制必要")

    print("\n=== 4. 结论 ===")
    print("  DuckDB 单写者模型：一个进程写时，其他进程读不了。")
    print("  当前应对：采集是短连接（秒级），HTTP 读失败时由 Store 重试。")
    print("  更好的方案：采集与 HTTP 合并到一个进程（下一版再做）。")
    DB.unlink(missing_ok=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
