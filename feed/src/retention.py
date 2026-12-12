"""数据保留策略与自动清理。

核心判断（基于实测数据量，见 tests/estimate_size.py）：

    日线     20 年 ≈ 5000 万行 ≈ 6 GB      → 永久保留，永不自动删
    分钟线   1 年 ≈ 6 亿行   ≈ 46 GB      → 滚动保留 90 天
    逐笔    1 年 ≈ 79 亿行   ≈ 2.8 TB     → 只留当日，收盘即清
    日志     很小                          → 保留 30 天

原则：**日线是资产，tick 是耗材。**
自动清理只碰耗材；日线要删必须是人明确发起，并且先备份。

为什么不做"超过阈值就删最旧的日线"：那会在某个下午悄悄删掉你回测要用的数据，
而且删完才发现。宁可报警让人来定。
"""
from __future__ import annotations

import sys
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.store.db import Store  # noqa: E402


@dataclass(frozen=True)
class Retention:
    """各表的保留策略。改这里就是改策略。"""

    # 日线：0 表示永不自动删除
    daily_days: int = 0
    # 分钟线：只留最近 N 个自然日
    minute_days: int = 90
    # 逐笔：0 表示只留当日（次日清理）
    tick_days: int = 1
    # 采集日志
    log_days: int = 30
    # 超过这个体积就报警（GB），不自动删日线
    size_warn_gb: float = 20.0


def _table_exists(conn, name: str) -> bool:
    row = conn.execute(
        "SELECT count(*) FROM information_schema.tables WHERE table_name = ?", [name]
    ).fetchone()
    return bool(row and row[0])


def _count_before(conn, table: str, day_column: str, cutoff: str) -> int:
    if not _table_exists(conn, table):
        return 0
    row = conn.execute(
        f"SELECT count(*) FROM {table} WHERE {day_column} < ?", [cutoff]
    ).fetchone()
    return int(row[0]) if row else 0


def plan(store: Store, rules: Retention, today: str | None = None) -> dict:
    """算清楚"如果现在清理，会删掉什么"，但不执行。

    先看再删：任何清理都先出一份计划，确认删的是耗材而不是资产。
    """
    today = today or date.today().isoformat()
    today_d = date.fromisoformat(today)

    out: dict = {"today": today, "actions": [], "keep": []}

    # 日线：除非策略要求，否则不动
    if rules.daily_days > 0:
        cutoff = (today_d - timedelta(days=rules.daily_days)).isoformat()
        n = _count_before(store.conn, "daily_bars", "date", cutoff)
        out["actions"].append({"table": "daily_bars", "cutoff": cutoff, "rows": n,
                               "why": f"保留 {rules.daily_days} 天"})
    else:
        rows = store.conn.execute("SELECT count(*), count(DISTINCT date) FROM daily_bars").fetchone()
        out["keep"].append({"table": "daily_bars", "rows": int(rows[0]), "days": int(rows[1]),
                            "why": "日线永久保留"})

    # 分钟线
    if _table_exists(store.conn, "minute_bars"):
        cutoff = (today_d - timedelta(days=rules.minute_days)).isoformat()
        n = _count_before(store.conn, "minute_bars", "date", cutoff)
        out["actions"].append({"table": "minute_bars", "cutoff": cutoff, "rows": n,
                               "why": f"保留 {rules.minute_days} 天"})

    # 逐笔
    if _table_exists(store.conn, "ticks"):
        cutoff = (today_d - timedelta(days=rules.tick_days)).isoformat()
        n = _count_before(store.conn, "ticks", "date", cutoff)
        out["actions"].append({"table": "ticks", "cutoff": cutoff, "rows": n,
                               "why": f"只留 {rules.tick_days} 天"})

    # 日志
    if _table_exists(store.conn, "collect_log"):
        cutoff_ts = (today_d - timedelta(days=rules.log_days)).isoformat()
        row = store.conn.execute(
            "SELECT count(*) FROM collect_log WHERE CAST(run_at AS DATE) < ?", [cutoff_ts]
        ).fetchone()
        out["actions"].append({"table": "collect_log", "cutoff": cutoff_ts,
                               "rows": int(row[0]) if row else 0,
                               "why": f"保留 {rules.log_days} 天"})

    return out


def run(store: Store, rules: Retention, today: str | None = None, dry_run: bool = False) -> dict:
    """执行清理。默认 dry_run=True——要删数据得显式传 False。"""
    the_plan = plan(store, rules, today)
    if dry_run:
        the_plan["dry_run"] = True
        return the_plan

    deleted = []
    for action in the_plan["actions"]:
        table, cutoff = action["table"], action["cutoff"]
        if action["rows"] == 0:
            continue
        if table == "collect_log":
            store.conn.execute("DELETE FROM collect_log WHERE CAST(run_at AS DATE) < ?", [cutoff])
        else:
            store.conn.execute(f"DELETE FROM {table} WHERE date < ?", [cutoff])
        deleted.append({"table": table, "rows": action["rows"], "cutoff": cutoff})

    store.conn.execute("CHECKPOINT")
    the_plan["deleted"] = deleted
    the_plan["dry_run"] = False
    return the_plan


def vacuum(store: Store) -> None:
    """压缩：DuckDB 删行后空间不会立刻回收，需要 CHECKPOINT。

    每次清理后调用一次即可。真正的 VACUUM 在 DuckDB 里没有单独命令，
    CHECKPOINT 会把内存中的写集合并进主文件并回收已删空间。
    """
    store.conn.execute("CHECKPOINT")


def size_report(store: Store, rules: Retention) -> dict:
    """体积与新鲜度报告。超过阈值只报警，不删。"""
    stats = store.stats()
    db_path = store.path
    size_gb = db_path.stat().st_size / (1024 ** 3) if db_path.exists() else 0.0
    return {
        "db_path": str(db_path),
        "size_gb": round(size_gb, 3),
        "rows": stats["rows"],
        "days": stats["days"],
        "latest_date": stats["latest_date"],
        "over_warn": size_gb > rules.size_warn_gb,
        "warn_gb": rules.size_warn_gb,
        "note": "超过阈值只报警，不自动删日线——日线是资产",
    }


def main() -> int:
    import argparse

    parser = argparse.ArgumentParser(description="数据保留与清理")
    parser.add_argument("--apply", action="store_true", help="真正执行删除（默认只出计划）")
    parser.add_argument("--vacuum", action="store_true", help="清理后压缩")
    parser.add_argument("--db", default=str(Path(__file__).resolve().parent.parent / "data" / "quant.duckdb"))
    args = parser.parse_args()

    store = Store(args.db)
    rules = Retention()

    print("=== 体积与新鲜度 ===")
    report = size_report(store, rules)
    for key, value in report.items():
        print(f"  {key}: {value}")

    print("\n=== 清理计划 ===")
    result = run(store, rules, dry_run=not args.apply)
    for item in result["keep"]:
        print(f"  保留 {item['table']}: {item['rows']} 行 / {item['days']} 天（{item['why']}）")
    for item in result["actions"]:
        mark = "将删除" if result["dry_run"] else "已删除"
        print(f"  {mark} {item['table']}: {item['rows']} 行（{item['why']}，cutoff {item['cutoff']}）")
    if result["dry_run"]:
        print("\n  （这是计划，未执行。加 --apply 才真删）")

    if args.apply and args.vacuum:
        vacuum(store)
        print("\n已压缩（CHECKPOINT）")

    store.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
