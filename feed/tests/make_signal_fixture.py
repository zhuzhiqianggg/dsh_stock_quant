"""验证 BS 标记能画出来：造一组必然触发 B1 和 S1 的数据。"""
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import json  # noqa: E402

from src.indicators.core import Bar  # noqa: E402
from src.indicators.signals import evaluate  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / "preview"


def main():
    closes = [10.0] * 21 + [10.8] + [9.2] * 3
    vols = [1_000_000] * 21 + [2_000_000, 1_000_000, 1_000_000, 1_000_000]
    bars = [
        Bar(date=f"2026-{11 + (i // 28):02d}-{i % 28 + 1:02d}",
            open=c, high=c * 1.02, low=c * 0.98, close=c, volume=vols[i])
        for i, c in enumerate(closes)
    ]

    from src.indicators.signals import Position
    signals = evaluate(bars, Position(cost=10.8, shares=100))

    series = []
    for i, b in enumerate(bars):
        series.append({
            "date": b.date, "open": b.open, "high": b.high, "low": b.low, "close": b.close,
            "volume": b.volume, "ma20": None, "volumeRatio": None, "deviation3d": None,
        })

    print(f"{len(bars)} 根, {len(signals)} 个信号")
    for s in signals:
        print(f"  {s.kind} {s.date} {s.price:.2f} {s.reason[:60]}")

    data = {
        "ok": True, "code": "TEST01", "name": "测试标的", "count": len(bars),
        "position": None, "series": series,
        "signals": [
            {"kind": s.kind, "side": s.side, "date": s.date, "price": s.price,
             "reason": s.reason, "detail": s.detail}
            for s in signals
        ],
    }
    payload = OUT / "signals-test.json"
    payload.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    print(f"\n已写入 {payload}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
