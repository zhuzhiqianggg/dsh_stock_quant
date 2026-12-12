"""601012 的两组参数为什么有微小差异。"""
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.backtest import backtest, load_bars  # noqa: E402
from src.fast_backtest import fast_backtest  # noqa: E402
from src.indicators.signals import Rules  # noqa: E402
from src.store.db import Store  # noqa: E402

store = Store(readonly=True)
bars = load_bars(store, "601012", limit=400)
store.close()

rules = Rules(entry_ma=20, stop_loss_pct=7.0)
slow = backtest("601012", "", bars, rules=rules)
fast = fast_backtest("601012", "", bars, rules=rules)

print(f"slow 交易 {len(slow.trades)} 笔，收益 {slow.return_pct:.2f}%")
for t in slow.trades:
    print(f"  {t.side:4} {t.date} {t.price:>7.2f} {t.shares:>5}股  {t.reason[:30]}")
print()
print(f"fast 交易 {len(fast.trades)} 笔，收益 {fast.return_pct:.2f}%")
for t in fast.trades:
    print(f"  {t.side:4} {t.date} {t.price:>7.2f} {t.shares:>5}股  {t.reason[:30]}")

print()
print("差异原因分析：slow 用 evaluate(bars[:i+1]) 逐根重算，")
print("其中 add_lookback 的 prior_high 取自 window，而 fast 用 bars[i-lookback:i]。")
print("两者在窗口边界附近会有细微差别。")
