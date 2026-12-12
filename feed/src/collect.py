"""采集入口：把某一天的 g4day 包落进库。

这是 quant-feed 唯一的写入路径。命令行：

    python -m src.collect              # 采最近一个交易日
    python -m src.collect 20261211     # 采指定日期
    python -m src.collect --backfill 20 # 回溯补 20 个交易日
"""
from __future__ import annotations

import argparse
import sys
from datetime import date, timedelta
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.sources.g4day import parse_zip, trading_date_of  # noqa: E402
from src.sources.g4day_fetch import DownloadError, download, find_latest  # noqa: E402
from src.store.db import DEFAULT_DB, Store  # noqa: E402

CACHE_DIR = Path(__file__).resolve().parent.parent / "data" / "packets"


def collect_one(store: Store, iso_date: str, *, include_index: bool = True) -> dict:
    """采一天。返回结果字典，失败不抛，交给调用方记录。"""
    try:
        path = download(iso_date, CACHE_DIR)
    except DownloadError as error:
        store.log("g4day", False, 0, str(error))
        return {"ok": False, "date": iso_date, "rows": 0, "message": str(error)}

    bars = parse_zip(path, include_index=include_index)
    if not bars:
        message = f"{iso_date} 解析出 0 条，包可能损坏"
        store.log("g4day", False, 0, message)
        return {"ok": False, "date": iso_date, "rows": 0, "message": message}

    written = store.upsert_bars(bars, trading_date_of(path))
    store.log("g4day", True, written, f"{path.name}")
    return {"ok": True, "date": iso_date, "rows": written, "message": path.name}


def previous_trading_days(start: str, count: int) -> list[str]:
    """向前取 count 个"可能有包"的日期（含周末，由探测过滤）。"""
    day = date.fromisoformat(start)
    return [(day - timedelta(days=i)).isoformat() for i in range(count * 2)]


def main() -> int:
    parser = argparse.ArgumentParser(description="采集通达信日线")
    parser.add_argument("date", nargs="?", help="YYYYMMDD 或 YYYY-MM-DD；省略则取最近交易日")
    parser.add_argument("--backfill", type=int, default=0, help="从该日期往前补 N 个交易日")
    parser.add_argument("--db", default=str(DEFAULT_DB))
    args = parser.parse_args()

    store = Store(args.db)
    print(f"数据库: {args.db}")

    if args.date:
        raw = args.date.replace("-", "")
        target = f"{raw[:4]}-{raw[4:6]}-{raw[6:8]}"
    else:
        target = find_latest(date.today().isoformat())
        if target is None:
            print("找不到可用交易日")
            return 1
        print(f"最近交易日: {target}")

    if args.backfill > 0:
        want = args.backfill
        done = 0
        for candidate in previous_trading_days(target, want):
            if done >= want:
                break
            result = collect_one(store, candidate)
            mark = "OK  " if result["ok"] else "SKIP"
            print(f"  {mark} {candidate}  {result['rows']:>5} 条  {result['message']}")
            if result["ok"]:
                done += 1
        print(f"实际补齐 {done} 个交易日")
    else:
        result = collect_one(store, target)
        if not result["ok"]:
            print(f"失败: {result['message']}")
            return 1
        print(f"写入 {result['rows']} 条")

    print(f"库状态: {store.stats()}")
    store.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
