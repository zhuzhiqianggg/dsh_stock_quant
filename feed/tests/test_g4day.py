"""g4day 解析与下载的测试。

断言基于实测值：600519 于 2026-12-11 收盘 1542.00，上证指数 3629.10。
这些数字此前已用新浪接口独立验证过，所以可以作为基准。

跑法：python -m tests.test_g4day
"""
from __future__ import annotations

import sys
import tempfile
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.sources.g4day import parse_zip, trading_date_of  # noqa: E402
from src.sources.g4day_fetch import download, find_latest, probe  # noqa: E402

failures = 0


def check(label, actual, expected):
    global failures
    ok = actual == expected
    if not ok:
        failures += 1
    print(f"{'PASS' if ok else 'FAIL'}  {label}  ->  {actual!r}" + ('' if ok else f'  (want {expected!r})'))


def main():
    print("=== 1. 探测交易日 ===")
    latest = find_latest("2026-12-12", max_back=6)
    check("从 12-12（周六）往前找到交易日", latest, "2026-12-11")

    print("\n=== 2. 下载 ===")
    dest = Path(tempfile.gettempdir()) / "quant-feed-test"
    path = download(latest, dest)
    check("下载成功", path.exists(), True)
    check("文件大小 > 1MB", path.stat().st_size > 1_000_000, True)
    check("从文件名解析日期", trading_date_of(path), "2026-12-11")

    print("\n=== 3. 解析 ===")
    bars = parse_zip(path)
    print(f"  解析出 {len(bars)} 条")
    check("全市场条数 > 9000", len(bars) > 9000, True)

    by_code = {b.code: b for b in bars}
    check("600519 存在", "600519" in by_code, True)
    if "600519" in by_code:
        moutai = by_code["600519"]
        check("600519 名称", moutai.name, "贵州茅台")
        check("600519 收盘", round(moutai.close, 2), 1542.00)
        check("600519 成交量 > 0", moutai.volume > 0, True)
        check("600519 amount/volume 与 close 自洽",
              abs(moutai.amount / moutai.volume - moutai.close) / moutai.close < 0.05, True)

    print("\n=== 4. 指数 ===")
    with_index = parse_zip(path, include_index=True)
    idx = {b.code: b for b in with_index if b.is_index}
    print(f"  指数 {len(idx)} 条")
    check("上证指数 000001 存在", "000001" in idx, True)
    if "000001" in idx:
        check("上证指数收盘", round(idx["000001"].close, 2), 3629.10)

    print("\n=== 5. 数据卫生 ===")
    check("无 0 价记录", all(b.close > 0 for b in bars), True)
    check("无 0 量记录", all(b.volume > 0 for b in bars), True)
    check("无重名空名称", all(b.name != "" for b in bars), True)
    check("名称不是乱码", all("\ufffd" not in b.name for b in bars), True)

    print(f"\n{'ALL G4DAY TESTS PASSED' if failures == 0 else str(failures) + ' FAILED'}")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
