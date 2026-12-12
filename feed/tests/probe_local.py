"""摸清通达信本地文件的格式。

.day ：日线，32 字节/条
.lc5 ：5 分钟线，32 字节/条（字段顺序不同）

两个都用整数存储价格（分），需要除以 100。
"""
import struct
import sys
from datetime import date, timedelta
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

VIPDOC = Path(r"C:\new_tdx64\vipdoc")


def read_day(path: Path, limit: int = 5):
    raw = path.read_bytes()
    n = len(raw) // 32
    out = []
    for i in range(max(0, n - limit), n):
        chunk = raw[i * 32:(i + 1) * 32]
        # 通达信 .day: date(u32) open(u32) high(u32) low(u32) close(u32) amount(f32) vol(u32) reserved(u32)
        d, o, h, lo, c, amount, vol, _ = struct.unpack("<IIIIIfII", chunk)
        out.append({
            "date": d,
            "open": o / 100, "high": h / 100, "low": lo / 100, "close": c / 100,
            "amount": round(amount, 2), "volume": vol,
        })
    return out


def read_lc5(path: Path, limit: int = 3):
    raw = path.read_bytes()
    n = len(raw) // 32
    out = []
    for i in range(max(0, n - limit), n):
        chunk = raw[i * 32:(i + 1) * 32]
        # .lc5: date(u16) time(u16) open(f32) high(f32) low(f32) close(f32) amount(f32) vol(u32) reserved(u32)
        d, t, o, h, lo, c, amount, vol, _ = struct.unpack("<HHfffffII", chunk)
        year = d // 2048 + 2004
        month = (d % 2048) // 100
        day = (d % 2048) % 100
        hour, minute = divmod(t, 60)
        out.append({
            "dt": f"{year:04d}-{month:02d}-{day:02d} {hour:02d}:{minute:02d}",
            "open": round(o, 2), "high": round(h, 2), "low": round(lo, 2), "close": round(c, 2),
            "amount": round(amount, 2), "volume": vol,
        })
    return out


def main():
    print("=== 日线 .day ===")
    for code, market in (("600519", "sh"), ("300750", "sz"), ("000001", "sz")):
        path = VIPDOC / market / "lday" / f"{market}{code}.day"
        if not path.exists():
            print(f"  {code}: 文件不存在")
            continue
        n = path.stat().st_size // 32
        rows = read_day(path, 3)
        print(f"  {market}{code}: {n} 条")
        for r in rows:
            print(f"    {r['date']}  O{r['open']} H{r['high']} L{r['low']} C{r['close']} V{r['volume']}")

    print("\n=== 5 分钟线 .lc5 ===")
    path = VIPDOC / "sh" / "fzline" / "sh600519.lc5"
    if path.exists():
        n = path.stat().st_size // 32
        print(f"  sh600519.lc5: {n} 条")
        for r in read_lc5(path, 3):
            print(f"    {r['dt']}  O{r['open']} H{r['high']} L{r['low']} C{r['close']} V{r['volume']}")
    else:
        print("  文件不存在")


if __name__ == "__main__":
    main()
