"""BS 信号：借鉴益盟操盘手的逻辑重做。

旧规则的问题（实测确认）：
    只有 -7% 止损才卖。600519 买入 2026-01-05，2026-01-08 就跌破均线，
    但拖到 01-28 才止损，多亏 6%。

新规则（益盟式）：

    B  买入      上穿 MA20 + 量比达标 + 未触异动红线
    B+ 加仓      持仓中突破前高 + 量能配合
    S  卖出      跌破 MA20（**主要卖出信号**），或触及止损
    S+ 减仓      达到止盈目标，或异动临界

关键改动：
    1. 跌破均线立刻卖 —— 这是最核心的卖出条件，不等止损
    2. 止损作为兜底（万一均线还没破但亏太多）
    3. 命名简化：B / B+ / S / S+，不再用 B1/B2/S1/S2

为什么"跌破均线就卖"更合理：
    均线是趋势的分界。买入的理由是"上穿均线=趋势转强"，
    那么跌破均线=这个理由消失了，就该走。
    等 -7% 止损，等于承认"理由没了还继续持有"——这是纪律缺失。
"""
from __future__ import annotations

from dataclasses import dataclass, field

from .core import Bar, cross, deviation, ma, volume_ratio


@dataclass(frozen=True)
class Rules:
    """信号规则参数。改这里就是改策略。"""

    # --- 买入 ---
    entry_ma: int = 20
    entry_volume_ratio_min: float = 1.5
    entry_deviation_max: float = 16.0

    # --- 加仓 ---
    add_lookback: int = 20
    add_volume_ratio_min: float = 1.2

    # --- 卖出 ---
    # 跌破均线就卖：这是主要卖出信号
    exit_on_ma_break: bool = True
    # 跌破后是否要求连续 N 天确认。0 = 当天跌破就卖（益盟默认）
    exit_confirm_days: int = 0
    # 止损兜底：均线没破但亏太多
    stop_loss_pct: float = 7.0
    # 止盈
    take_profit_pct: float = 12.0
    # 异动
    anomaly_danger: float = 16.0
    anomaly_hard: float = 20.0


@dataclass
class Position:
    cost: float
    shares: int
    opened_at: str | None = None


@dataclass
class Signal:
    """一条买卖信号。

    kind:
        B   买入
        B+  加仓
        S   卖出（跌破均线 / 止损）
        S+  减仓（止盈 / 异动）
    """

    kind: str
    date: str
    price: float
    reason: str
    detail: dict = field(default_factory=dict)

    @property
    def side(self) -> str:
        return "buy" if self.kind.startswith("B") else "sell"

    @property
    def is_exit(self) -> bool:
        return self.kind == "S"


def evaluate(bars: list[Bar], position: Position | None = None, rules: Rules | None = None) -> list[Signal]:
    """在一组 K 线上找出所有 B/S 信号。

    bars 必须按日期升序。返回值按日期升序，同一天最多一个信号。
    优先级：S（跌破均线/止损）> S+（止盈/异动）> B+（加仓）> B（买入）
    —— 先处理风险，再考虑机会。
    """
    rules = rules or Rules()
    if len(bars) < rules.entry_ma + 2:
        return []

    ma_line = ma(bars, rules.entry_ma)
    vratio = volume_ratio(bars, 5)
    dev = deviation(bars, 3)
    closes = [b.close for b in bars]
    crosses = cross(closes, ma_line)

    signals: list[Signal] = []
    holding: Position | None = position
    break_streak = 0   # 连续跌破均线的天数

    for i, bar in enumerate(bars):
        if ma_line[i] is None or vratio[i] is None or dev[i] is None:
            continue

        # ---- 持仓中：先判卖出 ----
        if holding is not None:
            pnl_pct = (bar.close - holding.cost) / holding.cost * 100

            # 1. 跌破均线 —— 这是最重要的卖出信号
            below_ma = bar.close < ma_line[i]
            if below_ma:
                break_streak += 1
            else:
                break_streak = 0

            if rules.exit_on_ma_break and below_ma and break_streak > rules.exit_confirm_days:
                # 区分：是刚跌破（趋势转弱）还是本来就在下面（等止损兜底）
                signals.append(Signal(
                    "S", bar.date, bar.close,
                    f"跌破 MA{rules.entry_ma}（{ma_line[i]:.2f}）→ 买入理由消失，卖出"
                    f"（持仓 {pnl_pct:+.2f}%）",
                    {"ma": round(ma_line[i], 2), "pnl_pct": round(pnl_pct, 2), "why": "ma-break"},
                ))
                holding = None
                break_streak = 0
                continue

            # 2. 止损兜底（均线还没破，但亏太多）
            if pnl_pct <= -rules.stop_loss_pct:
                signals.append(Signal(
                    "S", bar.date, bar.close,
                    f"硬止损：成本 {holding.cost:.2f} → {bar.close:.2f}，亏 {pnl_pct:.2f}%",
                    {"pnl_pct": round(pnl_pct, 2), "why": "stop-loss"},
                ))
                holding = None
                continue

            # 3. 止盈
            if pnl_pct >= rules.take_profit_pct:
                signals.append(Signal(
                    "S+", bar.date, bar.close,
                    f"达到目标：盈 {pnl_pct:.2f}% ≥ {rules.take_profit_pct}%，减半",
                    {"pnl_pct": round(pnl_pct, 2), "why": "take-profit"},
                ))
                continue

            # 4. 异动临界减仓
            if abs(dev[i]) >= rules.anomaly_danger:
                signals.append(Signal(
                    "S+", bar.date, bar.close,
                    f"异动临界：3 日偏离 {dev[i]:+.2f}% ≥ {rules.anomaly_danger}%，减仓避险",
                    {"deviation": round(dev[i], 2), "why": "anomaly"},
                ))
                continue

            # 5. 加仓：突破前高 + 量能
            if i >= rules.add_lookback:
                prior_high = max(b.high for b in bars[i - rules.add_lookback:i])
                if bar.close > prior_high and vratio[i] >= rules.add_volume_ratio_min:
                    signals.append(Signal(
                        "B+", bar.date, bar.close,
                        f"突破 {rules.add_lookback} 日高点 {prior_high:.2f}，量比 {vratio[i]:.2f}，加仓",
                        {"prior_high": round(prior_high, 2), "volume_ratio": round(vratio[i], 2)},
                    ))
                    continue

        # ---- 空仓：判断买入 ----
        else:
            if crosses[i] == "up" and vratio[i] >= rules.entry_volume_ratio_min:
                if abs(dev[i]) >= rules.entry_deviation_max:
                    continue   # 异动超标，不追
                signals.append(Signal(
                    "B", bar.date, bar.close,
                    f"上穿 MA{rules.entry_ma}（{ma_line[i]:.2f}），量比 {vratio[i]:.2f}，"
                    f"3 日偏离 {dev[i]:+.2f}%",
                    {"ma": round(ma_line[i], 2), "volume_ratio": round(vratio[i], 2),
                     "deviation": round(dev[i], 2)},
                ))
                holding = Position(cost=bar.close, shares=0, opened_at=bar.date)
                break_streak = 0
                continue

    return signals


def evaluate_with_holding(bars: list[Bar], position: Position | None, rules: Rules | None = None):
    """回测用：返回 (信号列表, 结束时的持仓)。"""
    rules = rules or Rules()
    signals = evaluate(bars, position, rules)

    holding = position
    for sig in signals:
        if sig.kind in ("B", "B+"):
            holding = Position(cost=sig.price, shares=1, opened_at=sig.date)
        elif sig.is_exit:
            holding = None
    return signals, holding
