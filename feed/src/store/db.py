"""DuckDB 存储层。

设计约束：
- **单写者**：只有采集进程写，HTTP 读接口用只读连接。避免并发写锁。
- **幂等**：按 (code, date) 主键 upsert，重复导入同一天的包不会产生脏数据。
- **可选覆盖**：官方包是当日快照，重导应当覆盖当日旧值（修正数据源修订）。

表结构刻意保持窄：一张日线表、一张采集日志表。分时等实时数据有了再加。
"""
from __future__ import annotations

from pathlib import Path

import duckdb
import pyarrow as pa

DEFAULT_DB = Path(__file__).resolve().parent.parent.parent / "data" / "quant.duckdb"

SCHEMA = """
CREATE TABLE IF NOT EXISTS daily_bars (
    symbol      VARCHAR NOT NULL,   -- market + code, e.g. sh600519 / sz000001
    code        VARCHAR NOT NULL,   -- bare 6-digit code
    market      VARCHAR NOT NULL,
    date        DATE    NOT NULL,
    name        VARCHAR,
    prev_close  DOUBLE,
    open        DOUBLE,
    high        DOUBLE,
    low         DOUBLE,
    close       DOUBLE,
    volume      BIGINT,
    amount      DOUBLE,
    is_index    BOOLEAN DEFAULT FALSE,
    ingested_at TIMESTAMP DEFAULT now(),
    PRIMARY KEY (symbol, date)
);

CREATE TABLE IF NOT EXISTS collect_log (
    run_at   TIMESTAMP DEFAULT now(),
    task     VARCHAR,
    ok       BOOLEAN,
    rows     INTEGER,
    message  VARCHAR
);

CREATE INDEX IF NOT EXISTS idx_daily_date ON daily_bars(date);
CREATE INDEX IF NOT EXISTS idx_daily_code ON daily_bars(code);
CREATE INDEX IF NOT EXISTS idx_daily_symbol ON daily_bars(symbol);
"""


class Store:
    """一个薄封装。

    **DuckDB 的并发限制（实测踩过）**：
    同一时刻只能有一个进程以读写方式打开数据库；其他进程即使 read_only=True
    也会被拒绝（"另一个程序正在使用此文件"）。也就是说，采集进程在写的时候，
    HTTP 服务读不了——这不是可以忽略的细节，是架构约束。

    应对：
    - 短连接：采集进程写完立刻关，不长期持有
    - 读写放在同一个进程里，由这个进程统一对外提供读接口
    - 如果真的需要"边采边读"，把采集和 HTTP 合到一个进程里（见 server.py 的说明）

    现在采用第一种：采集是批量的、秒级完成，HTTP 读失败时重试即可。
    """

    # 打开失败时的重试：写进程可能只占用几百毫秒
    OPEN_RETRIES = 5
    OPEN_RETRY_DELAY = 0.4

    def __init__(self, path: str | Path = DEFAULT_DB, *, readonly: bool = False):
        self.path = Path(path)
        self.readonly = readonly
        # DuckDB 的连接不允许多线程同时执行语句。
        # 这个锁把"用连接"串行化——不是性能选择，是正确性要求。
        # 实测不加锁时：多线程下部分请求报 ResourceInUseException。
        import threading
        self._lock = threading.RLock()
        if not readonly:
            self.path.parent.mkdir(parents=True, exist_ok=True)
        self.conn = self._open_with_retry()
        if not readonly:
            self.conn.execute(SCHEMA)

    def locked(self):
        """持锁执行的一组操作。用法：

            with store.locked():
                rows = store.conn.execute(...).fetchall()
        """
        return self._lock

    def _open_with_retry(self):
        import time

        last_error = None
        for attempt in range(self.OPEN_RETRIES):
            try:
                return duckdb.connect(str(self.path), read_only=self.readonly)
            except duckdb.IOException as error:
                last_error = error
                if "already open" not in str(error) and "正在使用" not in str(error):
                    raise
                if attempt < self.OPEN_RETRIES - 1:
                    time.sleep(self.OPEN_RETRY_DELAY)
        raise last_error

    # ---------------------------------------------------------------- write
    def upsert_bars(self, bars, trading_date: str) -> int:
        """写入一天的日线，同 (symbol, date) 覆盖。返回写入条数。

        实现说明：最初用 `executemany` 逐条 INSERT ... ON CONFLICT，实测 1 万条
        要 73 秒（每次都要走一遍冲突检查）。改成两步：

          1. 用一个只在本次事务内存在的临时表装数据（列式批量写入，毫秒级）
          2. 一条 DELETE + 一条 INSERT ... SELECT 从临时表合并

        对"一天一个快照"这种按日整体替换的场景，这比逐条 upsert 快两个数量级，
        语义也更直白：今天的包就是要整体覆盖今天的数据。
        """
        if not bars:
            return 0

        rows = [
            (f"{b.market}{b.code}", b.code, b.market, trading_date, b.name, b.prev_close,
             b.open, b.high, b.low, b.close, b.volume, b.amount, b.is_index)
            for b in bars
        ]

        columns = [
            "symbol", "code", "market", "date", "name", "prev_close", "open", "high",
            "low", "close", "volume", "amount", "is_index",
        ]

        self.conn.execute("BEGIN TRANSACTION")
        try:
            # 用 Arrow 表注册：DuckDB 与 Arrow 之间零拷贝，比 executemany 快一个数量级，
            # 也不需要先建临时表再插。
            table = pa.table({name: [row[i] for row in rows] for i, name in enumerate(columns)})
            self.conn.register("staging_bars", table)
            self.conn.execute("DELETE FROM daily_bars WHERE date = ?", [trading_date])
            self.conn.execute("""
                INSERT INTO daily_bars
                    (symbol, code, market, date, name, prev_close, open, high, low, close,
                     volume, amount, is_index, ingested_at)
                SELECT symbol, code, market, date, name, prev_close, open, high, low, close,
                       volume, amount, is_index, now()
                FROM staging_bars
            """)
            self.conn.unregister("staging_bars")
            self.conn.execute("COMMIT")
        except Exception:
            self.conn.execute("ROLLBACK")
            raise
        return len(rows)

    def merge_bars(self, bars, trading_date: str) -> int:
        """按主键合并写入：同 (symbol, date) 覆盖，其余保留。

        **与 upsert_bars 的区别很重要**：
            upsert_bars  先 DELETE 当天全部再插入 —— 适合"一个包就是当天全量"
            merge_bars   只按主键冲突覆盖 —— 适合"分批导入同一整天"

        实测教训：用 upsert_bars 分批导入本地历史，10,173,992 条最后只剩
        518,898 条——每一批都把上一批当天的数据删了。600519 从应有的 1275 条
        变成 25 条。
        """
        if not bars:
            return 0

        rows = [
            (f"{b.market}{b.code}", b.code, b.market, trading_date, b.name, b.prev_close,
             b.open, b.high, b.low, b.close, b.volume, b.amount, b.is_index)
            for b in bars
        ]
        columns = [
            "symbol", "code", "market", "date", "name", "prev_close", "open", "high",
            "low", "close", "volume", "amount", "is_index",
        ]

        self.conn.execute("BEGIN TRANSACTION")
        try:
            table = pa.table({name: [row[i] for row in rows] for i, name in enumerate(columns)})
            self.conn.register("staging_merge", table)
            self.conn.execute("""
                INSERT INTO daily_bars
                    (symbol, code, market, date, name, prev_close, open, high, low, close,
                     volume, amount, is_index, ingested_at)
                SELECT symbol, code, market, date, name, prev_close, open, high, low, close,
                       volume, amount, is_index, now()
                FROM staging_merge
                ON CONFLICT (symbol, date) DO UPDATE SET
                    name = CASE WHEN EXCLUDED.name <> '' THEN EXCLUDED.name ELSE daily_bars.name END,
                    prev_close = EXCLUDED.prev_close,
                    open = EXCLUDED.open,
                    high = EXCLUDED.high,
                    low = EXCLUDED.low,
                    close = EXCLUDED.close,
                    volume = EXCLUDED.volume,
                    amount = EXCLUDED.amount,
                    is_index = EXCLUDED.is_index,
                    ingested_at = now()
            """)
            self.conn.unregister("staging_merge")
            self.conn.execute("COMMIT")
        except Exception:
            self.conn.execute("ROLLBACK")
            raise
        return len(rows)

    def log(self, task: str, ok: bool, rows: int, message: str = "") -> None:
        self.conn.execute(
            "INSERT INTO collect_log (task, ok, rows, message) VALUES (?, ?, ?, ?)",
            [task, ok, rows, message],
        )

    # ----------------------------------------------------------------- read
    def latest_date(self) -> str | None:
        row = self.conn.execute("SELECT max(date) FROM daily_bars").fetchone()
        return str(row[0]) if row and row[0] else None

    def dates(self, limit: int = 400) -> list[str]:
        with self._lock:
            rows = self.conn.execute(
                "SELECT DISTINCT date FROM daily_bars ORDER BY date DESC LIMIT ?", [limit]
            ).fetchall()
            return [str(r[0]) for r in rows]

    def bars(self, code: str, limit: int = 250) -> list[dict]:
        with self._lock:
            """取一只标的的日线（升序）。

            `code` 可以是裸代码 `600519`，也可以是带市场前缀的 `sh600519`。
            裸代码可能匹配到两只（如 000001 平安银行 vs 上证指数），此时优先返回
            非指数的那个——查个股的人远比查指数的人多。
            """
            if code[:2] in ("sh", "sz", "bj") and code[2:].isdigit():
                symbol = code
            else:
                row = self.conn.execute(
                    "SELECT symbol FROM daily_bars WHERE code = ? ORDER BY is_index ASC LIMIT 1", [code]
                ).fetchone()
                if row is None:
                    return []
                symbol = row[0]
            rows = self.conn.execute(
                """
                SELECT code, date, name, open, high, low, close, volume, amount, prev_close, symbol
                FROM daily_bars WHERE symbol = ? ORDER BY date DESC LIMIT ?
                """,
                [symbol, limit],
            ).fetchall()
            cols = ["code", "date", "name", "open", "high", "low", "close", "volume", "amount", "prev_close", "symbol"]
            out = []
            for row in reversed(rows):
                item = {}
                for col, value in zip(cols, row):
                    item[col] = str(value) if col == "date" else value
                out.append(item)
            return out

    def universe(self, date: str | None = None, include_index: bool = False) -> list[dict]:
        with self._lock:
            day = date or self.latest_date()
            if day is None:
                return []
            sql = "SELECT code, name, market, close, volume, amount, symbol FROM daily_bars WHERE date = ?"
            if not include_index:
                sql += " AND is_index = FALSE"
            rows = self.conn.execute(sql, [day]).fetchall()
            cols = ["code", "name", "market", "close", "volume", "amount", "symbol"]
            return [dict(zip(cols, row)) for row in rows]

    def stats(self) -> dict:
        with self._lock:
            total = self.conn.execute("SELECT count(*) FROM daily_bars").fetchone()[0]
            days = self.conn.execute("SELECT count(DISTINCT date) FROM daily_bars").fetchone()[0]
            last = self.conn.execute("SELECT max(ingested_at) FROM daily_bars").fetchone()[0]
            return {
                "rows": int(total),
                "days": int(days),
                "latest_date": self.latest_date(),
                "last_ingest": str(last) if last else None,
            }

    def close(self) -> None:
        self.conn.close()
