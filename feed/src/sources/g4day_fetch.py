"""下载通达信官方日线增量包。

实测要点（2026-12-12）：
- URL 格式 https://www.tdx.com.cn/products/data/data/g4day/{YYYYMMDD}.zip
- 非交易日返回 404 + text/html，所以必须按日期回退
- 包约 2.7MB，含三个市场共 1 万+ 只当日快照
- HEAD 可先探，比直接 GET 省流量
"""
from __future__ import annotations

import time
from pathlib import Path

import requests

BASE_URL = "https://www.tdx.com.cn/products/data/data/g4day/{date}.zip"

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    "Accept": "*/*",
}

# 包体下限：正常的日线包 2.5MB 左右，小于 1KB 一定是防爬虫 HTML
MIN_BYTES = 1024


class DownloadError(RuntimeError):
    pass


def url_for(date: str) -> str:
    return BASE_URL.format(date=date.replace("-", ""))


def probe(date: str, timeout: int = 10) -> tuple[bool, int]:
    """HEAD 探测某日是否有包。返回 (是否有, 字节数)。"""
    try:
        response = requests.head(url_for(date), timeout=timeout, headers=HEADERS, allow_redirects=True)
    except requests.RequestException:
        return False, 0
    if response.status_code != 200:
        return False, 0
    size = int(response.headers.get("content-length") or 0)
    ctype = response.headers.get("content-type", "")
    if size < MIN_BYTES or "zip" not in ctype:
        return False, size
    return True, size


def find_latest(start: str, max_back: int = 10) -> str | None:
    """从 start 往前找最近一个有包的交易日。

    非交易日（周末、节假日）返回 404，所以要回退。返回 ISO 日期或 None。
    """
    from datetime import date as _date, timedelta

    day = _date.fromisoformat(start.replace("-", "")[:4] + "-" +
                              start.replace("-", "")[4:6] + "-" +
                              start.replace("-", "")[6:8])
    for _ in range(max_back):
        key = day.strftime("%Y%m%d")
        ok, size = probe(key)
        if ok:
            return day.isoformat()
        day -= timedelta(days=1)
        time.sleep(0.15)
    return None


def download(date: str, dest_dir: str | Path, timeout: int = 90) -> Path:
    """下载某日的包到 dest_dir，返回本地路径。已存在则直接复用。"""
    dest_dir = Path(dest_dir)
    dest_dir.mkdir(parents=True, exist_ok=True)
    key = date.replace("-", "")
    out = dest_dir / f"g4day_{key}.zip"
    if out.exists() and out.stat().st_size >= MIN_BYTES:
        return out

    url = url_for(key)
    with requests.get(url, timeout=timeout, headers=HEADERS, stream=True) as response:
        if response.status_code != 200:
            raise DownloadError(f"{url} 返回 HTTP {response.status_code}")
        tmp = out.with_suffix(".part")
        with open(tmp, "wb") as handle:
            for chunk in response.iter_content(1 << 16):
                handle.write(chunk)
        size = tmp.stat().st_size
        if size < MIN_BYTES:
            tmp.unlink(missing_ok=True)
            raise DownloadError(f"{url} 只有 {size} 字节，疑似被拦截")
        tmp.replace(out)
    return out
