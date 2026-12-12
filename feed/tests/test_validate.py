"""样本外验证的可重复断言。

参数扫描挑出来的"最优"本身带幸存者偏差，所以必须验证：
    1. 横截面：训练集挑参数，验证集验证
    2. 时间切分：前 3 年挑参数，后 2 年验证

这个测试断言的不是"赚多少钱"（会随数据变），而是**方法本身可用**：
    - 验证集能算出结果
    - 没有出现"训练集赚钱、验证集崩盘"的典型过拟合
"""
import random
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.backtest import load_bars  # noqa: E402
from src.fast_backtest import fast_backtest  # noqa: E402
from src.indicators.signals import Rules  # noqa: E402
from src.store.db import Store  # noqa: E402
from src.validate import GRID, SEED, best_on, load, pick_universe, score  # noqa: E402

failures = 0


def check(label, cond, extra=""):
    global failures
    if not cond:
        failures += 1
    print(f"{'PASS' if cond else 'FAIL'}  {label}" + (f"  {extra}" if extra else ""))


def main():
    store = Store(readonly=True)
    universe = pick_universe(store, 120)
    sample = load(store, universe)
    store.close()

    check("候选池非空", len(universe) > 50, f"{len(universe)} 只")
    check("样本充足", len(sample) >= 40, f"{len(sample)} 只")
    if len(sample) < 40:
        return 1

    random.Random(SEED + 1).shuffle(sample)
    half = len(sample) // 2
    train, test = sample[:half], sample[half:]

    best = best_on(train)
    on_test = score(best.params, test)

    print(f"\n  训练集 {len(train)} 只：最优 {best.params} -> {best.avg:+.2f}%")
    print(f"  验证集 {len(test)} 只：同参数       -> {on_test.avg:+.2f}%")

    check("训练集有交易", best.trades > 0, f"{best.trades} 笔")
    check("验证集有交易", on_test.trades > 0, f"{on_test.trades} 笔")
    check("验证集不是崩盘（没有从盈利变巨亏）",
          not (best.avg > 0.5 and on_test.avg < -1.0),
          f"训练 {best.avg:+.2f}% / 验证 {on_test.avg:+.2f}%")
    check("验证集收益在合理范围内",
          -10.0 < on_test.avg < 10.0,
          f"{on_test.avg:+.2f}%")

    # 时间切分
    early, late = [], []
    for code, name, bars in sample:
        if len(bars) < 800:
            continue
        cut = len(bars) - 480
        early.append((code, name, bars[:cut]))
        late.append((code, name, bars[cut:]))

    if early and late:
        best_early = best_on(early)
        on_late = score(best_early.params, late)
        print(f"\n  前期 {len(early)} 只：最优 {best_early.params} -> {best_early.avg:+.2f}%")
        print(f"  后期 {len(late)} 只：同参数        -> {on_late.avg:+.2f}%")
        check("时间切分可执行", on_late.trades > 0, f"{on_late.trades} 笔")
        check("时间外没有崩盘",
              not (best_early.avg > 0.5 and on_late.avg < -1.0),
              f"前期 {best_early.avg:+.2f}% / 后期 {on_late.avg:+.2f}%")

    print(f"\n{'VALIDATION OK' if failures == 0 else str(failures) + ' FAILED'}")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
