"""通达信官方数据包解析。

格式由实测锁定（2026-12-12，用 600519 收盘 1542.00 与上证 3629.10 双向验证）：

    g4day_{YYYYMMDD}.zip  内含 6 个文件
        {sh,sz,bj}{YYMMDD}.cod   代码表，150 字节/条
        {sh,sz,bj}{YYMMDD}.md1   行情快照，512 字节/条，与 cod 逐条对应

    cod 记录布局（偏移为实测值，见 quant-data/tdx_cod_layout.py 的字节转储）
        @0   char[6]  代码，ASCII
        @24  u32      内部序号
        @40  char[16] 名称，GBK
        @132 char[4]  交易所标记（ASH / SZS ...）

    md1 记录布局
        @0   u32  内部序号
        @4   f64  prev_close
        @12  f64  open
        @20  f64  high
        @28  f64  low
        @36  f64  close
        @56  u32  volume（股）
        @72  f64  amount（元）

这个包是**当日收盘快照**，不含历史。历史要靠每日累积，或用 tdx 协议的历史分时接口。
"""
from __future__ import annotations

import struct
import zipfile
from dataclasses import dataclass
from pathlib import Path

COD_RECORD = 150
MD1_RECORD = 512

COD_CODE = 0
COD_NAME = 40
COD_NAME_LEN = 16

# 指数码段：sh 000/999 是主指数，880 是通达信板块指数（不要）；sz 399 是指数
INDEX_PREFIX = {"sh": ("000", "999"), "sz": ("399",), "bj": ()}

# zip 内文件名后缀：{market}{YYMMDD}.{ext}
MARKETS = ("sh", "sz", "bj")


@dataclass(frozen=True)
class Bar:
    """一根日线。价格单位元，volume 单位股，amount 单位元。"""

    code: str
    name: str
    market: str
    prev_close: float
    open: float
    high: float
    low: float
    close: float
    volume: int
    amount: float
    is_index: bool = False


def _decode_name(raw: bytes) -> str:
    """解码 GBK 名称，在字符边界上截断。

    名称字段只有 16 字节，而 ETF 全称常常超过 8 个汉字（"上证中盘ETF易方达"
    需要 18 字节）。直接 decode(errors="replace") 会把被切成半个的末字变成
    U+FFFD，实测 9794 条里有 396 条（4%）踩到这个。

    做法：先尝试严格解码（绝大多数名称一次成功）；失败说明末尾被截断，此时
    从尾部逐字节回退，直到剩下的字节能被完整解码。截断是数据源的字段宽度造成
    的，不是解析错误——但半个字符必须丢掉，不能变成乱码。

    注意：早期版本用 while + for/else 写这个回退，break 的位置让索引不前进，
    整个解析卡死；这里改成有明确上界的尾回退，不可能死循环。
    """
    name_bytes = raw.split(b"\x00", 1)[0]
    if not name_bytes:
        return ""

    try:
        return name_bytes.decode("gbk").strip()
    except UnicodeDecodeError:
        pass

    # 末尾被截断：最多回退 3 个字节就能落到完整字符边界上
    for trim in range(1, 4):
        candidate = name_bytes[: len(name_bytes) - trim]
        if not candidate:
            return ""
        try:
            return candidate.decode("gbk").strip()
        except UnicodeDecodeError:
            continue
    return ""


def parse_market(cod: bytes, md1: bytes, market: str, *, include_index: bool = False) -> list[Bar]:
    """解析一个市场的 cod+md1 一对文件。

    跳过停牌（open 或 close 为 0）与无成交（volume 为 0）的占位记录，
    否则会把一整批 0 价的垃圾写进库。
    """
    count = min(len(cod) // COD_RECORD, len(md1) // MD1_RECORD)
    out: list[Bar] = []
    for i in range(count):
        base = i * COD_RECORD
        code = cod[base:base + 6].decode("ascii", errors="replace")
        if len(code) != 6 or not code.isdigit():
            continue

        is_index = code[:3] in INDEX_PREFIX.get(market, ())
        if is_index and not include_index:
            continue

        rec = md1[i * MD1_RECORD:(i + 1) * MD1_RECORD]
        prev, open_, high, low, close = struct.unpack_from("<5d", rec, 4)
        volume = struct.unpack_from("<I", rec, 56)[0]
        amount = struct.unpack_from("<d", rec, 72)[0]

        if open_ <= 0 or close <= 0 or volume <= 0:
            continue

        out.append(Bar(
            code=code,
            name=_decode_name(cod[base + COD_NAME: base + COD_NAME + COD_NAME_LEN]),
            market=market,
            prev_close=prev,
            open=open_,
            high=high,
            low=low,
            close=close,
            volume=int(volume),
            amount=float(amount),
            is_index=is_index,
        ))
    return out


def parse_zip(path: str | Path, *, include_index: bool = False) -> list[Bar]:
    """解析一个 g4day zip，返回三个市场的全部日线。"""
    path = Path(path)
    # g4day_20261211.zip → 20261211 → 后缀 261211
    stamp = path.stem.split("_")[-1]
    suffix = stamp[2:] if len(stamp) == 8 else stamp

    bars: list[Bar] = []
    with zipfile.ZipFile(path) as zf:
        names = set(zf.namelist())
        for market in MARKETS:
            cod_name = f"{market}{suffix}.cod"
            md1_name = f"{market}{suffix}.md1"
            if cod_name not in names or md1_name not in names:
                continue
            bars.extend(parse_market(zf.read(cod_name), zf.read(md1_name), market, include_index=include_index))
    return bars


def trading_date_of(path: str | Path) -> str:
    """从文件名取交易日期，返回 ISO 格式 YYYY-MM-DD。"""
    stamp = Path(path).stem.split("_")[-1]
    if len(stamp) != 8 or not stamp.isdigit():
        raise ValueError(f"文件名里没有可识别的日期: {path}")
    return f"{stamp[:4]}-{stamp[4:6]}-{stamp[6:]}"
