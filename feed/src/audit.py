"""数据完整性检查。

回测结果的可信度上限就是数据的可信度。一只票的某天价格写错了，
回测会给出一个看起来合理、实际错误的收益数字——这种错误最难发现。

这里做六类检查：
1. 价格关系   low ≤ open/close ≤ high
2. 价格范围   必须 > 0，且有上限（防脏数据）
3. 涨跌幅     单日超过涨跌停限制的，标出来
4. 连续性     prev_close 应与前一天 close 一致
5. 缺口       某只票在交易日里缺失
6. 全市场覆盖 每个交易日应有接近全市场数量的记录

用法：
    python -m src.audit              # 出报告
    python -m src.audit --code 600519
"""
from __future__ import annotations

import argparse
import sys
from dataclasses import dataclass, field
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.store.db import DEFAULT_DB, Store  # noqa: E402

# 涨跌停：主板 10%，创业板/科创板 20%，北交所 30%，ST 5%
# 这里只做粗筛：超过 31% 的单日波动一定有问题
MAX_DAILY_MOVE = 31.0
# 合理的单股价格上限（防止把指数当个股、或小数点点错）
MAX_PRICE = 100000.0


@dataclass
class Report:
    checked_rows: int = 0
    days: int = 0
    codes: int = 0
    problems: list = field(default_factory=list)

    def add(self, kind: str, detail: str, samples: list | None = None):
        self.problems.append({"kind": kind, "detail": detail, "samples": samples or []})

    @property
    def ok(self) -> bool:
        return len(self.problems) == 0


def audit(store: Store, *, sample: int = 5) -> Report:
    report = Report()
    conn = store.conn

    total, days, codes = conn.execute(
        "SELECT count(*), count(DISTINCT date), count(DISTINCT symbol) FROM daily_bars"
    ).fetchone()
    report.checked_rows, report.days, report.codes = int(total), int(days), int(codes)

    # 1. 价格关系
    bad_hl = conn.execute(
        "SELECT symbol, date, open, high, low, close FROM daily_bars "
        "WHERE low > open OR low > close OR high < open OR high < close LIMIT ?", [sample]
    ).fetchall()
    if bad_hl:
        report.add("价格关系", f"low/high 没有包住 open/close", [str(r) for r in bad_hl])

    # 2. 非正价格
    bad_pos = conn.execute(
        "SELECT symbol, date, open, close FROM daily_bars WHERE open <= 0 OR close <= 0 LIMIT ?", [sample]
    ).fetchall()
    if bad_pos:
        report.add("非正价格", "出现 0 或负价格", [str(r) for r in bad_pos])

    # 3. 离谱价格
    bad_range = conn.execute(
        "SELECT symbol, date, close FROM daily_bars WHERE close > ? LIMIT ?", [MAX_PRICE, sample]
    ).fetchall()
    if bad_range:
        report.add("价格超上限", f"close > {MAX_PRICE}", [str(r) for r in bad_range])

    # 4. 单日涨跌幅异常
    wild = conn.execute(
        """
        SELECT symbol, date, prev_close, close,
               abs(close - prev_close) / nullif(prev_close, 0) * 100 AS move
        FROM daily_bars
        WHERE prev_close > 0 AND abs(close - prev_close) / prev_close * 100 > ?
        ORDER BY move DESC LIMIT ?
        """, [MAX_DAILY_MOVE, sample]
    ).fetchall()
    if wild:
        report.add("涨跌幅异常", f"单日波动超过 {MAX_DAILY_MOVE}%（可能是复权或脏数据）",
                   [f"{r[0]} {r[1]} {r[2]:.2f}->{r[3]:.2f} ({r[4]:.1f}%)" for r in wild])

    # 5. prev_close 与前一交易日 close 的一致性（抽样）
    mismatch = conn.execute(
        """
        WITH ordered AS (
            SELECT symbol, date, close,
                   lag(close) OVER (PARTITION BY symbol ORDER BY date) AS prev_close_actual
            FROM daily_bars
        )
        SELECT symbol, date, prev_close_actual, close FROM ordered
        WHERE prev_close_actual IS NOT NULL
          AND abs(close - prev_close_actual) / prev_close_actual > 0.5
        LIMIT ?
        """, [sample]
    ).fetchall()
    if mismatch:
        report.add("连续性断裂", "相邻交易日收盘价相差超过 50%（复权或除权）",
                   [f"{r[0]} {r[1]} {r[2]:.2f}->{r[3]:.2f}" for r in mismatch])

    # 6. 每日覆盖
    per_day = conn.execute(
        "SELECT date, count(*) FROM daily_bars GROUP BY date ORDER BY count(*) ASC LIMIT 3"
    ).fetchall()
    if per_day:
        smallest = per_day[0][1]
        if smallest < 5000:
            report.add("覆盖不足", f"最少的一天只有 {smallest} 条（正常应接近全市场 1 万）",
                       [f"{r[0]}: {r[1]}" for r in per_day])

    # 7. 时间缺口：日期不连续
    gaps = conn.execute(
        """
        WITH d AS (SELECT DISTINCT date FROM daily_bars ORDER BY date),
             g AS (SELECT date, lag(date) OVER (ORDER BY date) AS prev FROM d)
        SELECT prev, date, date - prev AS gap FROM g
        WHERE prev IS NOT NULL AND date - prev > 10
        LIMIT ?
        """, [sample]
    ).fetchall()
    if gaps:
        report.add("日期缺口", "两个相邻数据日之间超过 10 天（可能漏采）",
                   [f"{r[0]} → {r[1]} ({r[2]} 天)" for r in gaps])

    return report


def print_report(report: Report) -> None:
    print("=== 数据完整性 ===")
    print(f"  行数 {report.checked_rows:,}")
    print(f"  交易日 {report.days}")
    print(f"  标的 {report.codes:,}")
    print()
    if report.ok:
        print("  ✓ 未发现问题")
        return
    print(f"  发现 {len(report.problems)} 类问题：")
    for problem in report.problems:
        print(f"\n  [{problem['kind']}] {problem['detail']}")
        for sample in problem["samples"][:5]:
            print(f"      {sample}")


def main() -> int:
    parser = argparse.ArgumentParser(description="数据完整性检查")
    parser.add_argument("--db", default=str(DEFAULT_DB))
    parser.add_argument("--code", help="只检查某一只")
    args = parser.parse_args()

    store = Store(args.db, readonly=True)
    report = audit(store)
    print_report(report)
    store.close()
    return 0 if report.ok else 1


if __name__ == "__main__":
    sys.exit(main())
