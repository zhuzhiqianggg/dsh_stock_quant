"""收盘后采集：给 Windows 计划任务用。

放在计划任务里，每个交易日 15:35 跑一次，自动取当天或最近可用的包。

    python -m src.scheduled

退出码：0 成功，1 失败（计划任务可据此报警）。
"""
from __future__ import annotations

import sys
from datetime import date, datetime
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.collect import collect_one  # noqa: E402
from src.sources.g4day_fetch import find_latest  # noqa: E402
from src.store.db import DEFAULT_DB, Store  # noqa: E402

LOG = Path(__file__).resolve().parent.parent / "data" / "scheduled.log"


def write_log(line: str) -> None:
    LOG.parent.mkdir(parents=True, exist_ok=True)
    with open(LOG, "a", encoding="utf-8") as handle:
        handle.write(line + "\n")


def main() -> int:
    stamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    store = Store(DEFAULT_DB)

    # 用今天去找：如果今天有包就用今天，没有（周末/还没收盘）就往前推到最近交易日。
    # 官方包在收盘后若干分钟才生成，所以 15:35 跑时可能还是昨天的包——
    # 这时 find_latest 会回退，重复导入昨天的包是幂等的，不会产生脏数据。
    target = find_latest(date.today().isoformat(), max_back=10)
    if target is None:
        message = f"{stamp} 找不到可用交易日"
        write_log(message)
        print(message)
        store.close()
        return 1

    result = collect_one(store, target)
    stats = store.stats()
    line = f"{stamp} {'OK' if result['ok'] else 'FAIL'} {target} rows={result['rows']} {result['message']} | 库 {stats['rows']} 条 / {stats['days']} 天"
    write_log(line)
    print(line)
    store.close()
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
