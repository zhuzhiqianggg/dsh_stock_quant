"""在真实历史数据上跑信号，人工核对合理性。

5 天太短算不出 MA20，所以这里：
1. 先用真实数据确认它能被载入、能算指标
2. 再用「合成 60 天 + 真实最后 5 天」验证信号能在真实价格上产生

这是 T4 的最后一环：逻辑对不等于数据上跑得通。
"""
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.indicators.core import Bar, deviation, ma, volume_ratio  # noqa: E402
from src.indicators.signals import evaluate  # noqa: E402
from src.store.db import Store  # noqa: E402


def load_bars(store, code) -> list[Bar]:
    raw = store.bars(code, limit=250)
    return [Bar(date=b["date"], open=b["open"], high=b["high"], low=b["low"],
                close=b["close"], volume=int(b["volume"])) for b in raw]


def main():
    store = Store(readonly=True)
    print("=== 真实数据载入 ===")
    for code, name in (("600519", "贵州茅台"), ("300750", "宁德时代"), ("000001", "平安银行")):
        bars = load_bars(store, code)
        print(f"  {code} {name}: {len(bars)} 根  {bars[0].date} → {bars[-1].date}  收 {bars[-1].close}")
    store.close()

    print("\n=== 5 天数据能算什么 ===")
    bars = load_bars(Store(readonly=True), "600519")
    ma20 = ma(bars, 20)
    dev = deviation(bars, 3)
    vr = volume_ratio(bars, 5)
    print(f"  MA20: {ma20}")
    print(f"  3日偏离: {dev}")
    print(f"  量比: {vr}")
    print("  → 5 天不足以算 MA20 / 量比（返回 None 是正确行为）")

    print("\n=== 合成 60 天 + 真实 5 天末段 ===")
    # 构造：横盘 60 天在 1500，最后接真实 5 天
    real = load_bars(Store(readonly=True), "600519")
    synth = [
        Bar(date=f"2026-10-{i+1:02d}", open=1500, high=1515, low=1485, close=1500, volume=2_000_000)
        for i in range(60)
    ]
    combined = synth + real
    signals = evaluate(combined)
    print(f"  合成 {len(synth)} 天 + 真实 {len(real)} 天 = {len(combined)} 根")
    print(f"  产生 {len(signals)} 个信号")
    for s in signals:
        print(f"    {s.kind} {s.date}  {s.price:.2f}  {s.reason}")

    print("\n=== 指标合理性检查 ===")
    ma20c = ma(combined, 20)
    last_ma = [v for v in ma20c if v is not None][-1]
    last_close = combined[-1].close
    print(f"  最后 MA20 = {last_ma:.2f}")
    print(f"  最后收盘 = {last_close:.2f}")
    ok = abs(last_close - last_ma) / last_ma < 0.15
    print(f"  {'PASS' if ok else 'FAIL'}  收盘与 MA20 偏差 <15%（真实价格没有离谱跳空）")

    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
