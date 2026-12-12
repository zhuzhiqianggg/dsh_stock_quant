"""为什么有信号却没有交易？逐条追踪 600519 的回测过程。"""
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.backtest import Fees, round_lot  # noqa: E402
from src.indicators.signals import Position, evaluate  # noqa: E402
from src.store.db import Store  # noqa: E402
from src.backtest import load_bars  # noqa: E402

store = Store(readonly=True)
bars = load_bars(store, "600519", limit=250)
store.close()

print(f"K 线 {len(bars)} 根，价格 {bars[0].close:.2f} -> {bars[-1].close:.2f}")
print()

cash = 80000.0
for i in range(len(bars)):
    window = bars[: i + 1]
    signals = evaluate(window, None, None)
    if not signals:
        continue
    last = signals[-1]
    if last.date != bars[i].date:
        continue
    budget = cash * 0.2
    lot = round_lot(budget / last.price)
    amount = lot * last.price
    print(f"{last.date}  {last.kind}  price={last.price:.2f}  "
          f"预算={budget:.0f}  可买={lot} 股  金额={amount:.0f}  cash={cash:.0f}")
    if lot == 0:
        print(f"    -> 一手都买不起（1手={last.price * 100:.0f} 元 > 预算 {budget:.0f}）")
