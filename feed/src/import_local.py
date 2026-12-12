"""从通达信本地目录导入历史数据。

这是**正确的做法**：通达信客户端已经把全部历史存在本地 vipdoc 目录里，
直接读二进制文件比逐日下载快几百倍。

实测对比：
    逐日下载官方包：120 个交易日 ≈ 40 分钟（每个包 2.7MB，还要回退重试）
    读本地 vipdoc：  9568 个文件 ≈ 20 秒（320MB，纯本地 IO）

文件格式（实测锁定）：

    {market}/lday/{market}{code}.day   日线      32 字节/条
        @0  u32  日期 YYYYMMDD
        @4  u32  open   单位：分
        @8  u32  high
        @12 u32  low
        @16 u32  close
        @20 f32  amount 单位：元
        @24 u32  volume 单位：股
        @28 u32  保留

    {market}/fzline/{market}{code}.lc5  5 分钟线  32 字节/条
        @0  u16  日期（年份 = d//2048 + 2004）
        @2  u16  分钟数（当日第几分钟）
        @4  f32  open   单位：元（浮点）
        @8  f32  high
        @12 f32  low
        @16 f32  close
        @20 f32  amount
        @24 u32  volume
        @28 u32  保留

用法：
    python -m src.import_local                      # 全量导入日线
    python -m src.import_local --minute             # 同时导入 5 分钟线
    python -m src.import_local --tdx "D:\\new_tdx64" --limit 500
"""
from __future__ import annotations

import argparse
import struct
import sys
import time
from dataclasses import dataclass
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.store.db import DEFAULT_DB, Store  # noqa: E402

DEFAULT_TDX = Path(r"C:\new_tdx64")
MARKETS = ("sh", "sz", "bj")

DAY_RECORD = 32
LC5_RECORD = 32


@dataclass(frozen=True)
class DayRow:
    code: str
    market: str
    date: str
    open: float
    high: float
    low: float
    close: float
    amount: float
    volume: int


@dataclass(frozen=True)
class MinuteRow:
    code: str
    market: str
    dt: str
    date: str
    open: float
    high: float
    low: float
    close: float
    amount: float
    volume: int


def decode_date(raw: int) -> str | None:
    """通达信日期是 YYYYMMDD 整数。0 或非法值返回 None。"""
    if raw <= 19000101 or raw > 21001231:
        return None
    year, rest = divmod(raw, 10000)
    month, day = divmod(rest, 100)
    if not (1 <= month <= 12 and 1 <= day <= 31):
        return None
    return f"{year:04d}-{month:02d}-{day:02d}"


def parse_day_file(path: Path, code: str, market: str) -> list[DayRow]:
    """解析一个 .day 文件。

    价格是整数分，要除以 100。停牌日 volume=0 且价格不变，仍然保留——
    它们是真实数据，缺失反而会让"连续性检查"误报。
    """
    raw = path.read_bytes()
    count = len(raw) // DAY_RECORD
    rows: list[DayRow] = []
    for i in range(count):
        chunk = raw[i * DAY_RECORD:(i + 1) * DAY_RECORD]
        if len(chunk) < DAY_RECORD:
            break
        d, o, h, lo, c, amount, vol, _reserved = struct.unpack("<IIIIIfII", chunk)
        iso = decode_date(d)
        if iso is None:
            continue
        rows.append(DayRow(
            code=code, market=market, date=iso,
            open=o / 100, high=h / 100, low=lo / 100, close=c / 100,
            amount=round(float(amount), 2), volume=int(vol),
        ))
    return rows


def parse_lc5_file(path: Path, code: str, market: str) -> list[MinuteRow]:
    """解析一个 .lc5（5 分钟线）文件。价格是浮点，不需要除 100。"""
    raw = path.read_bytes()
    count = len(raw) // LC5_RECORD
    rows: list[MinuteRow] = []
    for i in range(count):
        chunk = raw[i * LC5_RECORD:(i + 1) * LC5_RECORD]
        if len(chunk) < LC5_RECORD:
            break
        d, t, o, h, lo, c, amount, vol, _ = struct.unpack("<HHfffffII", chunk)
        year = d // 2048 + 2004
        rest = d % 2048
        month, day = divmod(rest, 100)
        if not (2004 <= year <= 2100 and 1 <= month <= 12 and 1 <= day <= 31):
            continue
        hour, minute = divmod(t, 60)
        if not (0 <= hour <= 23 and 0 <= minute <= 59):
            continue
        iso = f"{year:04d}-{month:02d}-{day:02d}"
        rows.append(MinuteRow(
            code=code, market=market,
            dt=f"{iso} {hour:02d}:{minute:02d}", date=iso,
            open=round(o, 3), high=round(h, 3), low=round(lo, 3), close=round(c, 3),
            amount=round(float(amount), 2), volume=int(vol),
        ))
    return rows


def list_files(tdx: Path, kind: str, market: str) -> list[Path]:
    """kind = 'lday' 或 'fzline'。"""
    folder = tdx / "vipdoc" / market / kind
    if not folder.is_dir():
        return []
    suffix = ".day" if kind == "lday" else ".lc5"
    return sorted(p for p in folder.iterdir() if p.suffix == suffix)


def code_of(path: Path) -> str:
    """sh600519.day -> 600519"""
    stem = path.stem
    return stem[2:] if stem[:2] in MARKETS else stem


def import_daily(store: Store, tdx: Path, *, limit: int | None = None, verbose: bool = True) -> dict:
    """全量导入日线。

    **不能先把所有文件读进内存再分组。** 第一版就是这么写的，遇到 9568 个文件
    × 1275 天 × 1 万只票，内存吃到 2.9GB 然后进程被杀。

    改成两遍扫描，两遍都只占用很小的内存：

        第一遍  只读每条记录的 (日期)，统计每个日期有多少行
        第二遍  按日期逐个写入：只把当天的行留在内存里

    但第二遍要重复读 9568 个文件，IO 翻倍。更好的办法是用 DuckDB 的
    Arrow 分批写入：每读 200 个文件就 flush 一次，内存上限可控。

    这里采用**分批 flush**：累积到约 30 万行就写一次库，写完清空缓冲区。
    内存峰值 = 30 万行 × 每行几十字节 ≈ 几十 MB。
    """
    started = time.perf_counter()
    total_rows = 0
    total_files = 0
    skipped = 0

    BUFFER_ROWS = 300_000          # 每累积这么多行就写一次库
    buffer: dict[str, list] = {}
    buffered = 0

    def flush() -> int:
        """把缓冲区按日期写入库，返回写入行数。"""
        nonlocal buffer, buffered
        if not buffer:
            return 0
        from src.sources.g4day import Bar

        written = 0
        for day in sorted(buffer):
            rows = buffer[day]
            bars = [
                Bar(code=r.code, name="", market=r.market, prev_close=0.0,
                    open=r.open, high=r.high, low=r.low, close=r.close,
                    volume=r.volume, amount=r.amount)
                for r in rows
            ]
            store.merge_bars(bars, day)
            written += len(bars)
        buffer = {}
        buffered = 0
        return written

    for market in MARKETS:
        files = list_files(tdx, "lday", market)
        if limit is not None:
            files = files[:limit]
        if verbose:
            print(f"  {market}: {len(files)} 个文件", flush=True)

        for index, path in enumerate(files):
            code = code_of(path)
            try:
                rows = parse_day_file(path, code, market)
            except Exception as error:  # noqa: BLE001
                skipped += 1
                if verbose and skipped <= 5:
                    print(f"    跳过 {path.name}: {error}", flush=True)
                continue
            if not rows:
                skipped += 1
                continue

            for row in rows:
                buffer.setdefault(row.date, []).append(row)
            buffered += len(rows)
            total_files += 1

            if buffered >= BUFFER_ROWS:
                total_rows += flush()
                if verbose:
                    print(f"    已写 {total_rows:,} 条（{index + 1}/{len(files)}）", flush=True)

    total_rows += flush()
    elapsed = time.perf_counter() - started
    store.log("local:lday", True, total_rows, f"{total_files} 文件 / {elapsed:.1f}s")
    return {
        "rows": total_rows, "files": total_files,
        "days": int(store.conn.execute("SELECT count(DISTINCT date) FROM daily_bars").fetchone()[0]),
        "skipped": skipped, "seconds": round(elapsed, 2),
    }


def import_minute(store: Store, tdx: Path, *, limit: int | None = None,
                  since: str | None = None, verbose: bool = True) -> dict:
    """导入 5 分钟线。

    实测规模：9582 文件 / 3320 万条 / 约 1.9GB。一次全导很慢，所以支持
    `since` 只取最近的数据——做 T 回测只需要最近 90 个交易日。

    实现要点：
    - 用 `merge_minute` 按主键合并，不是整日覆盖（同一天多个文件都要保留）
    - 每 200 个文件批量写一次，控制内存
    """
    started = time.perf_counter()
    store.conn.execute("""
        CREATE TABLE IF NOT EXISTS minute_bars (
            symbol VARCHAR NOT NULL, code VARCHAR NOT NULL, market VARCHAR NOT NULL,
            dt TIMESTAMP NOT NULL, date DATE NOT NULL,
            open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE,
            amount DOUBLE, volume BIGINT,
            PRIMARY KEY (symbol, dt)
        )
    """)

    total = 0
    files_done = 0
    skipped = 0
    buffer: list[tuple] = []
    FLUSH_ROWS = 200_000

    def flush() -> int:
        nonlocal buffer
        if not buffer:
            return 0
        import pyarrow as pa
        columns = ["symbol", "code", "market", "dt", "date", "open", "high",
                   "low", "close", "amount", "volume"]
        table = pa.table({c: [row[i] for row in buffer] for i, c in enumerate(columns)})
        store.conn.register("staging_minute", table)
        store.conn.execute("""
            INSERT INTO minute_bars
            SELECT symbol, code, market, dt, date, open, high, low, close, amount, volume
            FROM staging_minute
            ON CONFLICT (symbol, dt) DO UPDATE SET
                open = EXCLUDED.open, high = EXCLUDED.high, low = EXCLUDED.low,
                close = EXCLUDED.close, amount = EXCLUDED.amount, volume = EXCLUDED.volume
        """)
        store.conn.unregister("staging_minute")
        count = len(buffer)
        buffer = []
        return count

    for market in MARKETS:
        files = list_files(tdx, "fzline", market)
        if limit is not None:
            files = files[:limit]
        if verbose:
            print(f"  {market}: {len(files)} 个文件", flush=True)

        for index, path in enumerate(files):
            code = code_of(path)
            try:
                rows = parse_lc5_file(path, code, market)
            except Exception:  # noqa: BLE001
                skipped += 1
                continue
            if not rows:
                skipped += 1
                continue

            for r in rows:
                if since is not None and r.date < since:
                    continue
                buffer.append((f"{market}{code}", code, market, r.dt, r.date,
                               r.open, r.high, r.low, r.close, r.amount, r.volume))

            files_done += 1
            if len(buffer) >= FLUSH_ROWS:
                total += flush()
                if verbose:
                    print(f"    已写 {total:,} 条（{index + 1}/{len(files)}）", flush=True)

    total += flush()
    elapsed = time.perf_counter() - started
    store.log("local:lc5", True, total, f"{files_done} 文件 / since={since}")
    return {"rows": total, "files": files_done, "skipped": skipped, "seconds": round(elapsed, 2)}


def fill_names(store: Store, tdx: Path) -> int:
    """从 lday 文件名补不上名称，用官方包补。

    本地 lday 文件里没有名称（只有代码），所以先用已有数据里的名称回填；
    实在没有的留空，等下一次官方包导入时补上。
    """
    filled = store.conn.execute("""
        UPDATE daily_bars AS t
        SET name = s.name
        FROM (SELECT code, any_value(name) AS name FROM daily_bars
              WHERE name IS NOT NULL AND name <> '' GROUP BY code) AS s
        WHERE t.code = s.code AND (t.name IS NULL OR t.name = '')
    """).fetchone()
    return int(filled[0]) if filled else 0


def main() -> int:
    parser = argparse.ArgumentParser(description="导入通达信本地历史数据")
    parser.add_argument("--tdx", default=str(DEFAULT_TDX))
    parser.add_argument("--db", default=str(DEFAULT_DB))
    parser.add_argument("--limit", type=int, default=None, help="每个市场只导入前 N 个文件")
    parser.add_argument("--minute", action="store_true", help="同时导入 5 分钟线")
    parser.add_argument("--minute-only", action="store_true", help="只导入 5 分钟线")
    parser.add_argument("--since", default=None, help="5 分钟线只导入该日期之后的数据，如 2026-08-01")
    args = parser.parse_args()

    tdx = Path(args.tdx)
    if not (tdx / "vipdoc").is_dir():
        print(f"找不到通达信数据目录: {tdx / 'vipdoc'}")
        print("请用 --tdx 指定通达信安装目录")
        return 1

    store = Store(args.db)
    print(f"通达信目录: {tdx}")
    print(f"数据库:     {args.db}")

    if not args.minute_only:
        print("\n=== 导入日线 ===")
        result = import_daily(store, tdx, limit=args.limit)
        print(f"  完成：{result['rows']:,} 条 / {result['files']} 文件 / "
              f"{result['days']} 天 / 跳过 {result['skipped']} / {result['seconds']} 秒")
        store.conn.execute("""
            UPDATE daily_bars AS t
            SET name = s.name
            FROM (SELECT code, any_value(name) AS name FROM daily_bars
                  WHERE name IS NOT NULL AND name <> '' GROUP BY code) AS s
            WHERE t.code = s.code AND (t.name IS NULL OR t.name = '')
        """)

    if args.minute or args.minute_only:
        print("\n=== 导入 5 分钟线 ===")
        result = import_minute(store, tdx, limit=args.limit, since=args.since)
        print(f"  完成：{result['rows']:,} 条 / {result['files']} 文件 / {result['seconds']} 秒")

    print(f"\n库状态: {store.stats()}")
    store.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
