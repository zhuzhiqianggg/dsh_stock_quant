"""保留策略测试。

关键断言：**日线永不被自动删除**。这是最重要的一条——
清理逻辑写错，删掉的是回测资产。
"""
import sys
import tempfile
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.retention import Retention, plan, run, size_report  # noqa: E402
from src.sources.g4day import Bar  # noqa: E402
from src.store.db import Store  # noqa: E402

failures = 0


def check(label, actual, expected):
    """严格相等。数字与布尔不要混用，混用会掩盖真实的类型错误。"""
    global failures
    ok = actual == expected
    if not ok:
        failures += 1
    print(f"{'PASS' if ok else 'FAIL'}  {label}  ->  {actual!r}" + ("" if ok else f"  (want {expected!r})"))


def check_true(label, cond, extra=""):
    global failures
    if not cond:
        failures += 1
    print(f"{'PASS' if cond else 'FAIL'}  {label}" + (f"  {extra}" if extra else ""))


def seed(store, days: int):
    for i in range(days):
        day = f"2026-11-{i + 1:02d}"
        store.upsert_bars([Bar(code="600519", name="贵州茅台", market="sh", prev_close=1500.0,
                               open=1500.0, high=1510.0, low=1490.0, close=1542.0,
                               volume=1000, amount=1542000.0)], day)


def main():
    tmp = Path(tempfile.mkdtemp()) / "test.duckdb"
    store = Store(tmp)
    seed(store, 10)
    store.conn.execute(
        "INSERT INTO collect_log (run_at, task, ok, rows, message) "
        "VALUES (TIMESTAMP '2020-01-01 10:00:00', 'old', true, 0, 'ancient')"
    )

    rules = Retention(daily_days=0)

    print("=== 日线永不自动删除 ===")
    result = plan(store, rules, today="2026-12-12")
    daily_actions = [a for a in result["actions"] if a["table"] == "daily_bars"]
    check("日线不在清理列表里", len(daily_actions), 0)
    keep = [k for k in result["keep"] if k["table"] == "daily_bars"]
    check("日线被标记为永久保留", len(keep), 1)
    if keep:
        check("保留行数 = 写入行数", keep[0]["rows"], 10)
        check("保留天数 = 10", keep[0]["days"], 10)

    print("\n=== 日志会被清理 ===")
    log_actions = [a for a in result["actions"] if a["table"] == "collect_log"]
    check("日志在清理列表里", len(log_actions), 1)
    if log_actions:
        check("识别出 1 条超期日志", log_actions[0]["rows"], 1)

    print("\n=== dry-run 不删任何东西 ===")
    before = store.conn.execute("SELECT count(*) FROM collect_log").fetchone()[0]
    run(store, rules, today="2026-12-12", dry_run=True)
    after = store.conn.execute("SELECT count(*) FROM collect_log").fetchone()[0]
    check("dry-run 后日志条数不变", after, before)

    print("\n=== apply 删除超期日志，日线不动 ===")
    bars_before = store.conn.execute("SELECT count(*) FROM daily_bars").fetchone()[0]
    run(store, rules, today="2026-12-12", dry_run=False)
    logs_after = store.conn.execute("SELECT count(*) FROM collect_log").fetchone()[0]
    bars_after = store.conn.execute("SELECT count(*) FROM daily_bars").fetchone()[0]
    check_true("超期日志被删", logs_after < before, f"{before} → {logs_after}")
    check("日线一行没少", bars_after, bars_before)

    print("\n=== 体积报告 ===")
    report = size_report(store, rules)
    check_true("报告含 size_gb", "size_gb" in report, str(report.get("size_gb")))
    check("小库不报警", bool(report["over_warn"]), False)
    check("阈值是 20GB", report["warn_gb"], 20.0)

    print("\n=== 缺表时不崩 ===")
    check_true("plan 不因缺分钟线表崩溃", isinstance(plan(store, rules, today="2026-12-12"), dict))
    has_minute = store.conn.execute(
        "SELECT count(*) FROM information_schema.tables WHERE table_name = 'minute_bars'"
    ).fetchone()[0]
    check("本库确实没有 minute_bars 表", has_minute, 0)

    print("\n=== 策略可调：设了 daily_days 就会清理日线 ===")
    aggressive = plan(store, Retention(daily_days=3), today="2026-12-12")
    ag_daily = [a for a in aggressive["actions"] if a["table"] == "daily_bars"]
    check("daily_days=3 时列出日线清理", len(ag_daily), 1)
    if ag_daily:
        # 数据是 2026-11-01..11-10，today=2026-12-12，daily_days=3 →
        # cutoff = 2026-12-09，所有 10 天都早于 cutoff，所以应全部列出。
        check("全部 10 天都在 cutoff 之前", ag_daily[0]["rows"], 10)

    store.close()
    print(f"\n{'ALL RETENTION TESTS PASSED' if failures == 0 else str(failures) + ' FAILED'}")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
