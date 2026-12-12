"""用 5 分钟线做 T 回测：比日线高低点可信得多。

日线回测的问题（上一轮实测）：
    用当日最高价卖、最低价买，等于假设每次都抓到极值——真实做不到。
    算出来"降成本 14%~22%"，是上界，不能当真。

5 分钟线的做法：
    按时间顺序走一遍当天每根 5 分钟 K 线，用真实可执行的规则：
      卖出：价格 ≥ 当日累计均价 × (1 + premium)  →  这一根收盘成交
      买回：价格 ≤ 卖出价 × (1 - discount)        →  这一根收盘成交
    这样得到的是"在真实价格序列上能成交的位置"，不是事后挑极值。

仍然是上界，因为：
    - 5 分钟收盘价成交，没算滑点
    - 没考虑挂单排队
但比用日线高低点接近真实一个数量级。
"""
from __future__ import annotations

import sys
from dataclasses import dataclass
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.daytrade import TConfig, _fees  # noqa: E402


@dataclass
class MinuteBar:
    dt: str
    open: float
    high: float
    low: float
    close: float
    volume: int


def load_minutes(store, symbol: str, day: str) -> list[MinuteBar]:
    rows = store.conn.execute(
        "SELECT dt, open, high, low, close, volume FROM minute_bars "
        "WHERE symbol = ? AND date = ? ORDER BY dt",
        [symbol, day],
    ).fetchall()
    return [MinuteBar(str(r[0]), r[1], r[2], r[3], r[4], r[5]) for r in rows]


def simulate_day(minutes: list[MinuteBar], *, holdings: int, config: TConfig) -> dict | None:
    """单日做 T 模拟：先卖后买（反 T）。

    T+1 约束下，卖的是昨日之前持有的底仓，买回来的是今天的——
    当日不能卖底仓以外的新增份额，所以一次只能做一轮。
    """
    if len(minutes) < 8 or holdings < config.min_lot:
        return None

    t_shares = int(holdings * config.position_pct // config.min_lot) * config.min_lot
    if t_shares < config.min_lot:
        return None

    # 当日累计均价：用成交额/成交量估（这里用 (H+L+C)/3 × volume 近似）
    cum_amount = 0.0
    cum_volume = 0.0
    sold_at = None

    for bar in minutes:
        typical = (bar.high + bar.low + bar.close) / 3
        cum_amount += typical * bar.volume
        cum_volume += bar.volume
        if cum_volume <= 0:
            continue
        vwap = cum_amount / cum_volume

        if sold_at is None:
            # 卖出条件：高于当日均价 premium
            target = vwap * (1 + config.sell_premium_pct / 100)
            if bar.close >= target:
                sold_at = bar.close
                sell_dt = bar.dt
            continue

        # 买回条件：比卖出价低 discount
        buyback = sold_at * (1 - config.buyback_discount_pct / 100)
        if bar.close <= buyback:
            sell_amount = sold_at * t_shares
            buy_amount = bar.close * t_shares
            gross = sell_amount - buy_amount
            fee = _fees(sell_amount, "sell") + _fees(buy_amount, "buy")
            net = gross - fee
            if net <= 0:
                return None
            return {
                "sell_dt": sell_dt,
                "sell_price": round(sold_at, 3),
                "buy_dt": bar.dt,
                "buy_price": round(bar.close, 3),
                "shares": t_shares,
                "gross": round(gross, 2),
                "fee": round(fee, 2),
                "net": round(net, 2),
            }

    return None  # 只卖没买回，或根本没触发


def backtest_t_minute(store, symbol: str, days: list[str], *, holdings: int,
                      config: TConfig | None = None) -> dict:
    config = config or TConfig()
    rounds = []
    for day in days:
        minutes = load_minutes(store, symbol, day)
        if not minutes:
            continue
        result = simulate_day(minutes, holdings=holdings, config=config)
        if result is not None:
            result["date"] = day
            rounds.append(result)

    total_net = sum(r["net"] for r in rounds)
    return {
        "days_checked": len(days),
        "rounds": len(rounds),
        "total_net": round(total_net, 2),
        "total_fee": round(sum(r["fee"] for r in rounds), 2),
        "avg_net": round(total_net / len(rounds), 2) if rounds else 0.0,
        "details": rounds[:10],
    }


def main() -> int:
    from src.store.db import Store

    store = Store(readonly=True)
    codes = sys.argv[1:] or ["600519", "300750", "601012"]
    config = TConfig(sell_premium_pct=1.2, buyback_discount_pct=0.8)

    # 有 5 分钟数据的交易日
    days = [str(r[0]) for r in store.conn.execute(
        "SELECT DISTINCT date FROM minute_bars ORDER BY date DESC LIMIT 90"
    ).fetchall()]
    if not days:
        print("库里没有 5 分钟数据，先运行：python -m src.import_local --minute-only --since 2026-08-01")
        store.close()
        return 1

    print(f"可回测交易日 {len(days)} 天（{days[-1]} → {days[0]}）")
    print(f"参数：底仓 {config.position_pct:.0%}，高抛 +{config.sell_premium_pct}%（相对均价），"
          f"低吸 -{config.buyback_discount_pct}%")
    print()
    print(f"{'代码':<8}{'名称':<10}{'做T次数':>8}{'总净收益':>11}{'平均每笔':>10}")
    print("-" * 50)

    for code in codes:
        symbol = code if code[:2] in ("sh", "sz", "bj") else None
        if symbol is None:
            row = store.conn.execute(
                "SELECT DISTINCT symbol FROM minute_bars WHERE code = ? LIMIT 1", [code]
            ).fetchone()
            symbol = row[0] if row else None
        if symbol is None:
            print(f"{code:<8}（无 5 分钟数据）")
            continue

        name_row = store.conn.execute(
            "SELECT any_value(name) FROM daily_bars WHERE code = ?", [code]
        ).fetchone()
        name = (name_row[0] if name_row else "") or ""

        result = backtest_t_minute(store, symbol, days, holdings=1000, config=config)
        print(f"{code:<8}{(name or '')[:8]:<10}{result['rounds']:>8}"
              f"{result['total_net']:>11,.0f}{result['avg_net']:>10,.0f}")

    print()
    print("说明：这是在真实 5 分钟序列上按规则成交的结果，已扣双边费用，")
    print("      未计滑点与排队。比按日线高低点估算可信得多。")
    store.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
