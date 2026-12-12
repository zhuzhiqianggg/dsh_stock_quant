"""单一归属的 Store：采集与 HTTP 共用一个连接。

为什么需要这个（实测数据，见 tests/test_lock.py）：

    DuckDB 同一时刻只允许一个进程打开数据库文件，连 read_only=True 都不行。
    采集进程在写时，HTTP 的只读请求 6 次里 5 次失败。

    这对用户意味着：采集一跑，盯盘台就报"数据不可用"。不可接受。

解法：**谁写谁负责读**。采集和 HTTP 放在同一个进程里，共用一条连接：

    ┌─ quant-feed 进程 ─────────────────┐
    │  DuckDB 连接（唯一）               │
    │    ├─ 采集线程：按计划写入         │
    │    └─ HTTP 线程：只读查询          │
    └───────────────────────────────────┘

DuckDB 连接本身是线程安全的（内部有锁），所以一个连接可以被两个线程用。
写操作串行执行即可，读操作可以并发。
"""
from __future__ import annotations

import sys
import threading
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.store.db import DEFAULT_DB, Store  # noqa: E402


class SharedStore:
    """一个进程内唯一的 DuckDB 连接，读写共用。"""

    def __init__(self, path: str | Path = DEFAULT_DB):
        self.path = Path(path)
        self._lock = threading.RLock()
        self._store = Store(self.path)
        self._conn = self._store.conn

    @property
    def conn(self):
        return self._conn

    def read(self, fn):
        """在读锁里执行一个查询函数。DuckDB 连接线程安全，读可以并发。"""
        with self._lock:
            return fn(self._store)

    def write(self, fn):
        """写操作串行化：同一时刻只有一个写入者。"""
        with self._lock:
            return fn(self._store)

    def stats(self):
        with self._lock:
            return self._store.stats()

    def close(self):
        with self._lock:
            self._store.close()


_shared: SharedStore | None = None
_shared_lock = threading.Lock()


def get_shared(path: str | Path = DEFAULT_DB) -> SharedStore:
    """进程内单例。第一次调用时打开，之后复用。"""
    global _shared
    with _shared_lock:
        if _shared is None:
            _shared = SharedStore(path)
        return _shared


def reset_shared() -> None:
    """测试用：关掉并允许重新打开。"""
    global _shared
    with _shared_lock:
        if _shared is not None:
            _shared.close()
            _shared = None
