"""技术指标。

全是纯函数：输入一组 K 线，输出一组数值。没有状态、不读文件、不发请求。
这样才能：(1) 单测；(2) 回测和实盘用同一份代码；(3) 图上画的线和下单用的判断
来自同一个计算。

所有函数对"数据不足"的处理都是返回 None 而不是 0——0 会被误读成真实值。
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Bar:
    """一根日线。价格单位元，volume 单位股。"""

    date: str
    open: float
    high: float
    low: float
    close: float
    volume: int


def ma(bars: list[Bar], n: int) -> list[float | None]:
    """简单移动平均。前 n-1 个位置为 None。"""
    out: list[float | None] = []
    window: list[float] = []
    total = 0.0
    for bar in bars:
        window.append(bar.close)
        total += bar.close
        if len(window) > n:
            total -= window.pop(0)
        out.append(round(total / n, 4) if len(window) == n else None)
    return out


def ema(bars: list[Bar], n: int) -> list[float | None]:
    """指数移动平均。第一根有值，从首根收盘开始递推。"""
    if not bars:
        return []
    k = 2 / (n + 1)
    out: list[float | None] = []
    prev: float | None = None
    for bar in bars:
        prev = bar.close if prev is None else bar.close * k + prev * (1 - k)
        out.append(round(prev, 4))
    return out


def volume_ma(bars: list[Bar], n: int) -> list[float | None]:
    """成交量均线。"""
    out: list[float | None] = []
    window: list[int] = []
    total = 0
    for bar in bars:
        window.append(bar.volume)
        total += bar.volume
        if len(window) > n:
            total -= window.pop(0)
        out.append(round(total / n, 2) if len(window) == n else None)
    return out


def volume_ratio(bars: list[Bar], n: int = 5) -> list[float | None]:
    """量比 = 当日量 / 前 n 日均量。

    注意与行情软件的口径差别：软件盘中的"量比"是按已开盘时间折算的，
    这里用整日量，只适合收盘后判断。盘中要另做时间折算。
    """
    out: list[float | None] = []
    for i, bar in enumerate(bars):
        if i < n:
            out.append(None)
            continue
        prior = [b.volume for b in bars[i - n:i]]
        avg = sum(prior) / n
        out.append(round(bar.volume / avg, 4) if avg > 0 else None)
    return out


def deviation(bars: list[Bar], n: int = 3) -> list[float | None]:
    """n 日累计涨跌幅（%）。用来判断是否接近交易所异动红线。"""
    out: list[float | None] = []
    for i, bar in enumerate(bars):
        if i < n:
            out.append(None)
            continue
        base = bars[i - n].close
        out.append(round((bar.close - base) / base * 100, 4) if base > 0 else None)
    return out


def atr(bars: list[Bar], n: int = 14) -> list[float | None]:
    """平均真实波幅。用于动态止损宽度。"""
    if not bars:
        return []
    trs: list[float] = []
    out: list[float | None] = []
    for i, bar in enumerate(bars):
        if i == 0:
            trs.append(bar.high - bar.low)
        else:
            prev_close = bars[i - 1].close
            trs.append(max(bar.high - bar.low, abs(bar.high - prev_close), abs(bar.low - prev_close)))
        if i < n - 1:
            out.append(None)
        else:
            out.append(round(sum(trs[i - n + 1:i + 1]) / n, 4))
    return out


def cross(series: list[float | None], other: list[float | None]) -> list[str | None]:
    """两条线的穿越。

    返回 "up"（series 上穿 other）、"down"（下穿）、None（未穿越或数据不足）。
    """
    out: list[str | None] = []
    for i in range(len(series)):
        a_now, a_prev = series[i], series[i - 1] if i else None
        b_now, b_prev = other[i], other[i - 1] if i else None
        if None in (a_now, a_prev, b_now, b_prev):
            out.append(None)
            continue
        if a_prev <= b_prev and a_now > b_now:
            out.append("up")
        elif a_prev >= b_prev and a_now < b_now:
            out.append("down")
        else:
            out.append(None)
    return out
