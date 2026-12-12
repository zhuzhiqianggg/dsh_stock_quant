"""一把跑完 quant-feed 的全部测试。

    python tests/run_all.py

任何一项失败都返回非零，方便接 CI 或计划任务。
"""
import subprocess
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent
SUITES = [
    ("test_g4day.py", "下载 / 解析 / 数据卫生"),
    ("test_http.py", "HTTP 端点与错误处理"),
    ("test_concurrency.py", "并发压力测试"),
    ("test_indicators.py", "指标与 BS 信号"),
    ("test_retention.py", "保留策略与清理"),
    ("test_backtest.py", "回测引擎与费用"),
    ("test_fast_backtest.py", "快慢回测一致性"),
    ("test_validate.py", "样本外验证"),
    ("test_shared.py", "共享连接并发"),
    ("test_lock.py", "DuckDB 单写者约束"),
    ("verify_history.py", "多日连续性与 K 线不变量"),
    ("signals_on_history.py", "真实历史上的信号"),
]


def main() -> int:
    results = []
    for name, label in SUITES:
        path = ROOT / "tests" / name
        if not path.exists():
            results.append((name, label, None, "MISSING"))
            continue
        proc = subprocess.run(
            [sys.executable, str(path)],
            cwd=ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace",
        )
        last = ""
        for line in reversed((proc.stdout or "").splitlines()):
            if line.strip():
                last = line.strip()
                break
        results.append((name, label, proc.returncode, last))

    print()
    print("=" * 72)
    failed = 0
    for name, label, code, last in results:
        ok = code == 0
        if not ok:
            failed += 1
        print(f"{'PASS' if ok else 'FAIL'}  {name:24} {label:28} {last}")
    print("=" * 72)
    print(f"{len(results) - failed}/{len(results)} 套件通过")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
