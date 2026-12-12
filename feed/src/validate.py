"""样本外验证：最优参数是真本事还是过拟合。

上一轮把 192 组参数在同一批 18 只票上跑，挑出最优（+2.02%）。
同一批数据挑最优，本身就带幸存者偏差——必须用没参与挑选的数据验证。

方法：
    1. 用全部 9568 只票里随机抽 200 只（股价 <160 元的），分成两组
       训练集 100 只 / 验证集 100 只
    2. 只在训练集上挑最优参数
    3. 把挑出的参数拿到验证集上跑
    4. 如果验证集也赚钱，说明参数有泛化能力；如果崩了，就是过拟合

再加一个时间切分：用前 3 年挑参数，后 2 年验证。
这是更严格的样本外测试——同一只票的不同时间段。
"""
from __future__ import annotations

import itertools
import random
import sys
from dataclasses import dataclass
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.backtest import load_bars  # noqa: E402
from src.fast_backtest import fast_backtest  # noqa: E402
from src.indicators.signals import Rules  # noqa: E402
from src.store.db import Store  # noqa: E402

MAX_PRICE = 160.0
SEED = 20261212

GRID = list(itertools.product(
    [5, 10, 20, 60],        # entry_ma
    [1.2, 1.5, 2.0, 2.5],   # volume_min
    [3.0, 5.0, 7.0, 10.0],  # stop_loss
    [8.0, 12.0, 20.0],      # take_profit
))


@dataclass
class Score:
    params: tuple
    avg: float
    median: float
    trades: int
    samples: int


def pick_universe(store: Store, count: int) -> list[str]:
    """从库里随机挑一批买得起的票。"""
    rows = store.conn.execute("""
        SELECT d.symbol, d.close
        FROM daily_bars d
        JOIN (SELECT max(date) AS mx FROM daily_bars) m ON d.date = m.mx
        WHERE d.is_index = FALSE AND d.close > 2 AND d.close < ?
          AND d.volume > 500000
    """, [MAX_PRICE]).fetchall()
    codes = [r[0] for r in rows]
    random.Random(SEED).shuffle(codes)
    return codes[:count]


def load(store: Store, symbols: list[str], bars_limit: int = 1250) -> list[tuple]:
    out = []
    for symbol in symbols:
        code = symbol[2:] if symbol[:2] in ("sh", "sz", "bj") else symbol
        bars = load_bars(store, code, limit=bars_limit)
        if len(bars) < 250:
            continue
        out.append((code, "", bars))
    return out


def score(params: tuple, sample: list[tuple]) -> Score:
    ma_n, vol, sl, tp = params
    rules = Rules(entry_ma=ma_n, entry_volume_ratio_min=vol,
                  stop_loss_pct=sl, take_profit_pct=tp)
    returns = []
    trades = 0
    for code, name, bars in sample:
        r = fast_backtest(code, name, bars, rules=rules)
        returns.append(r.return_pct)
        trades += len(r.trades)
    if not returns:
        return Score(params, 0.0, 0.0, 0, 0)
    ordered = sorted(returns)
    return Score(params, sum(returns) / len(returns), ordered[len(ordered) // 2], trades, len(returns))


def best_on(sample: list[tuple]) -> Score:
    scores = [score(p, sample) for p in GRID]
    scores.sort(key=lambda s: s.avg, reverse=True)
    return scores[0]


def describe(score_obj: Score) -> str:
    ma_n, vol, sl, tp = score_obj.params
    return (f"MA{ma_n} 量比>{vol} 止损{sl:.0f}% 止盈{tp:.0f}%  "
            f"平均{score_obj.avg:+.2f}%  中位{score_obj.median:+.2f}%  "
            f"交易{score_obj.trades}  样本{score_obj.samples}")


def main() -> int:
    store = Store(readonly=True)
    universe = pick_universe(store, 200)
    print(f"候选池 {len(universe)} 只（股价 < {MAX_PRICE} 元）")

    sample = load(store, universe)
    print(f"可用样本 {len(sample)} 只\n")

    if len(sample) < 40:
        print("样本不足")
        store.close()
        return 1

    random.Random(SEED + 1).shuffle(sample)
    half = len(sample) // 2
    train = sample[:half]
    test = sample[half:]
    print(f"=== 横截面检验 ===")
    print(f"  训练集 {len(train)} 只 / 验证集 {len(test)} 只\n")

    best = best_on(train)
    print(f"  训练集最优：{describe(best)}")
    on_test = score(best.params, test)
    print(f"  验证集表现：{describe(on_test)}")
    print()

    # 默认参数作为基准
    baseline = score((20, 1.5, 7.0, 12.0), test)
    print(f"  默认参数（MA20/量比1.5/止损7%/止盈12%）在验证集：{describe(baseline)}")
    print()

    verdict_cross = "泛化" if on_test.avg > 0 else "过拟合"
    print(f"  -> 横截面结论：{verdict_cross}")
    if best.avg > 0 and on_test.avg < best.avg * 0.5:
        print(f"     训练集 {best.avg:+.2f}% 到验证集 {on_test.avg:+.2f}%，衰减明显")

    # ---- 时间切分 ----
    print(f"\n=== 时间切分检验 ===")
    # 前 3 年 vs 后 2 年
    early = []
    late = []
    for code, name, bars in sample:
        if len(bars) < 800:
            continue
        cut = len(bars) - 480
        early.append((code, name, bars[:cut]))
        late.append((code, name, bars[cut:]))
    print(f"  前期 {len(early)} 只（每种票的前 {len(early[0][2]) if early else 0} 根）")
    print(f"  后期 {len(late)} 只（后 {len(late[0][2]) if late else 0} 根）\n")

    if early and late:
        best_early = best_on(early)
        print(f"  前期最优：{describe(best_early)}")
        on_late = score(best_early.params, late)
        print(f"  后期表现：{describe(on_late)}")
        verdict_time = "泛化" if on_late.avg > 0 else "过拟合"
        print(f"\n  -> 时间结论：{verdict_time}")

    # ---- 总结 ----
    print(f"\n{'=' * 60}")
    print("结论")
    print(f"{'=' * 60}")
    cross_ok = on_test.avg > 0
    print(f"  横截面样本外：{'赚钱' if cross_ok else '亏钱'}（{on_test.avg:+.2f}%）")
    if early and late:
        time_ok = on_late.avg > 0
        print(f"  时间段样本外：{'赚钱' if time_ok else '亏钱'}（{on_late.avg:+.2f}%）")
        if cross_ok and time_ok:
            print("\n  两项都通过，参数有泛化能力，值得进一步验证。")
        else:
            print("\n  至少一项没通过。上一轮的最优参数是挑出来的，不是找到的。")
            print("  继续调参没有意义——需要换策略思路。")
    else:
        print("\n  时间切分样本不足，只完成了横截面检验。")

    store.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
