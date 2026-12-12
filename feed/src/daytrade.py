"""做 T：持仓期间的高抛低吸。

为什么需要（实测背景）：
    600519 一年内 4 次买入、4 次止损，全部亏损。
    问题不在"买错了"——每次买入后确实有过浮盈，只是没落袋就跌回去了。

做 T 就是在持仓不动的前提下，用一部分底仓反复赚差价，把成本降下来。
它不改变"持有多久"的判断，只改变"同样的持仓赚多少"。

两种做法：
    正 T（先买后卖）  盘中低点买、高点卖，需要额外资金，适合有闲钱
    反 T（先卖后买）  盘中高点卖、低点买，用底仓做，不需要额外资金  ← 默认

A 股约束：T+1。今天买的明天才能卖。所以"反 T"是唯一当天能做完整的：
    早上高开先卖一部分底仓 → 盘中回落再买回来 → 股数不变，成本降低。
    卖出的是昨天及以前持有的份额，买回来的是今天的，符合 T+1。
"""
from __future__ import annotations

import sys
from dataclasses import dataclass
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.indicators.core import Bar  # noqa: E402


@dataclass(frozen=True)
class TConfig:
    """做 T 的参数。保守优先——做 T 做不好会亏得比不做更多。"""

    # 只用多少底仓做 T。全仓做 T 一旦判断错，底仓也没了
    position_pct: float = 0.33
    # 高抛阈值：比当日均价高多少才卖
    sell_premium_pct: float = 1.5
    # 低吸阈值：比卖出价低多少才买回
    buyback_discount_pct: float = 1.0
    # 单笔最少股数（A 股一手 100）
    min_lot: int = 100
    # 日内最多做几次，防止过度交易被手续费吃掉
    max_rounds_per_day: int = 1


@dataclass
class TRound:
    """一次完整的做 T：先卖后买。"""

    date: str
    sell_price: float
    buy_price: float
    shares: int
    gross: float        # 毛差价
    fee: float          # 双边费用
    net: float          # 净收益

    @property
    def profit_per_share(self) -> float:
        return round((self.net / self.shares), 4) if self.shares else 0.0


def _fees(amount: float, side: str) -> float:
    commission = max(amount * 0.0003, 5.0)
    stamp = amount * 0.001 if side == "sell" else 0.0
    transfer = amount * 0.00001
    return round(commission + stamp + transfer, 2)


def plan_intraday_t(day_bar: Bar, *, holdings: int, config: TConfig | None = None) -> dict | None:
    """根据一根日线判断这一天该不该做 T，以及怎么做。

    只有日线时，用开盘/最高/最低/收盘估计一个可执行的区间：
        - 高抛价：开盘价上方 sell_premium_pct（保守：不等最高点）
        - 低吸价：高抛价下方 buyback_discount_pct

    真实盘中有了分时数据，这里应该改用分时窗口判断，而不是日线高低点。
    """
    config = config or TConfig()
    if holdings < config.min_lot:
        return None

    t_shares = int(holdings * config.position_pct // config.min_lot) * config.min_lot
    if t_shares < config.min_lot:
        return None

    sell_price = round(day_bar.open * (1 + config.sell_premium_pct / 100), 2)
    # 卖不出去：当天最高价都没到这个价
    if day_bar.high < sell_price:
        return None

    buy_price = round(sell_price * (1 - config.buyback_discount_pct / 100), 2)
    # 买不回来：当天最低价没到这个价
    if day_bar.low > buy_price:
        return None

    return {
        "date": day_bar.date,
        "action": "reverse-T",
        "sell_at": sell_price,
        "buy_at": buy_price,
        "shares": t_shares,
        "note": f"{t_shares} 股：{sell_price:.2f} 高抛 → {buy_price:.2f} 低吸，股数不变",
    }


def backtest_t(bars: list[Bar], *, holdings: int, config: TConfig | None = None) -> dict:
    """在整个持仓期里做 T，统计累计效果。

    `holdings` 是底仓股数，全程不变（做 T 的前提就是不动底仓）。
    """
    config = config or TConfig()
    rounds: list[TRound] = []

    for bar in bars:
        plan = plan_intraday_t(bar, holdings=holdings, config=config)
        if plan is None:
            continue
        shares = plan["shares"]
        sell_amount = plan["sell_at"] * shares
        buy_amount = plan["buy_at"] * shares
        gross = sell_amount - buy_amount
        fee = _fees(sell_amount, "sell") + _fees(buy_amount, "buy")
        net = gross - fee
        if net <= 0:
            continue   # 差价不够付手续费，不做
        rounds.append(TRound(bar.date, plan["sell_at"], plan["buy_at"], shares,
                             round(gross, 2), round(fee, 2), round(net, 2)))
        if len(rounds) >= 400:  # 防御：避免异常数据导致无限累积
            break

    total_net = sum(r.net for r in rounds)
    cost_base = bars[0].close * holdings if bars else 0
    return {
        "rounds": len(rounds),
        "total_net": round(total_net, 2),
        "total_fee": round(sum(r.fee for r in rounds), 2),
        "days": len(bars),
        "cost_reduction_pct": round(total_net / cost_base * 100, 3) if cost_base else 0.0,
        "best": max((r.net for r in rounds), default=0),
        "worst": min((r.net for r in rounds), default=0),
        "details": rounds[:10],
    }


def main() -> int:
    from src.backtest import load_bars
    from src.store.db import Store

    store = Store(readonly=True)
    codes = sys.argv[1:] or ["600519", "300750", "601012", "002415"]
    config = TConfig()

    print(f"做 T 参数：底仓 {config.position_pct:.0%}、高抛 +{config.sell_premium_pct}%、"
          f"低吸 -{config.buyback_discount_pct}%、每日最多 {config.max_rounds_per_day} 次")
    print()
    print(f"{'代码':<8}{'名称':<10}{'持仓天数':>8}{'做T次数':>8}{'净收益':>10}{'降成本':>9}{'手续费':>9}")
    print("-" * 66)

    for code in codes:
        bars = load_bars(store, code, limit=250)
        if len(bars) < 60:
            continue
        name = store.bars(code, limit=1)[0].get("name", "") if bars else ""
        # 假设底仓 1000 股
        result = backtest_t(bars, holdings=1000, config=config)
        print(f"{code:<8}{(name or '')[:8]:<10}{result['days']:>8}{result['rounds']:>8}"
              f"{result['total_net']:>10,.0f}{result['cost_reduction_pct']:>8.2f}%{result['total_fee']:>9,.0f}")

    print()
    print("注：这是用日线高低点估的上界，真实盘中很难每次都吃到理想价位。")
    print("    有了分时数据之后要改用分时窗口，结果会更保守。")

    store.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
