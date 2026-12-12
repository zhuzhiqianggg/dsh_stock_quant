"""新闻采集：把真实消息抓进来分级。

为什么需要分级（P0–P3）：
    "国网投资超预期"和"某论坛说补贴退坡"不是一回事。
    不分级的话，噪音会淹掉真正的信号——这是自己做量化最容易踩的坑。

分级规则（可调）：
    P2  致命：立案调查、退市、大股东减持超 5%、业绩预亏超 50%
    P1  重要：政策落地、中标、增持、板块级利好
    P3  一般：行业数据、机构调研、常规公告
    P0  噪音：未经证实的传闻、股吧讨论
"""
from __future__ import annotations

import hashlib
import re
import sys
import time
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import requests  # noqa: E402

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    "Referer": "https://finance.eastmoney.com/",
}

# 东财新闻接口（公开、无需 key）
EASTMONEY_NEWS = "https://np-listapi.eastmoney.com/comm/web/getFastNewsList"

# 分级只看一件事：**这条消息会不会影响某些股票的价格**。
# "某官员被查"听起来很严重，但如果跟上市公司无关，对交易毫无意义——
# 第一版就是把它判成 P2，结果噪音淹掉了信号。
LEVEL_RULES = [
    # P0 噪音：先判，因为"传闻立案调查"应算噪音而不是致命
    ("P0", ["传闻", "据传", "网传", "股吧", "未证实", "小道消息"]),
    # P2 致命：直接指向上市公司或整个板块的重大利空
    ("P2", ["立案调查", "实施退市", "暂停上市", "业绩预告亏损", "预亏",
            "商誉减值", "大比例减持", "控股股东减持", "停牌核查",
            "财务造假", "被出具否定意见"]),
    # P1 重要：能推动板块或个股的实质性事件
    ("P1", ["中标", "增持", "回购", "国常会", "降准", "降息", "专项债",
            "投资计划", "产能扩张", "获批", "重大合同", "涨价函",
            "业绩预增", "订单", "并购"]),
    ("P3", []),
]

# 与 A 股无关的主题：出现这些词的新闻直接丢掉
# 与 A 股无关的主题。实测东财快讯里混杂大量国际新闻和社会新闻，
# 不加过滤的话事件流一半是"胡塞武装空袭也门"这种对交易毫无意义的条目。
IRRELEVANT = [
    # 娱乐
    "电影", "电影节", "选秀", "明星", "演唱会", "娱乐", "综艺", "星座",
    "美食", "旅游节", "音乐节", "电视剧", "票房",
    # 体育
    "体育", "奥运", "世界杯", "联赛", "夺冠", "球队",
    # 国际时政与军事（对 A 股无直接影响的）
    "空袭", "武装", "联军", "防长", "外长", "总统", "首相", "议会",
    "停火", "谈判", "大使", "制裁", "难民", "选举",
    # 灾害与社会
    "地震", "台风", "洪水", "火灾", "爆炸事件", "灾害应急响应",
    "交通事故", "刑事案件",
    # 科普与生活
    "冷空气", "气温", "天气", "星座", "养生", "旅游",
]

# 干部/官员类新闻：措辞和个股利空一样（"被查"），但对交易毫无意义。
# 真正的个股雷是"公司被查"，不是"某官员被查"。
OFFICIAL_SUBJECT = ["省委", "市委", "县委", "区委", "原常委", "原书记", "原市长",
                    "原主任", "原部长", "原局长", "原董事长（政府", "纪委", "巡视",
                    "干部", "党委书记"]


@dataclass
class NewsItem:
    id: str
    at: str
    level: str
    text: str
    source: str

    def as_event(self) -> dict:
        return {"id": self.id, "at": self.at, "level": self.level,
                "text": self.text, "source": self.source}


# 命中这些词，说明与 A 股有关。白名单比黑名单可靠：
# 黑名单永远列不全"下一条社会新闻长什么样"。
MARKET_KEYWORDS = [
    # 主体
    "A股", "沪深", "上市公司", "股份", "集团", "科技", "能源", "电力",
    "银行", "证券", "基金", "电池", "半导体", "芯片", "储能", "光伏",
    "汽车", "医药", "地产", "消费", "军工", "化工", "钢铁", "有色",
    # 行为
    "涨停", "跌停", "增持", "减持", "回购", "中标", "订单", "营收",
    "净利", "业绩", "产量", "产能", "出口", "进口", "价格", "报价",
    "融资", "并购", "重组", "上市", "IPO", "分红", "解禁",
    # 政策与宏观
    "央行", "降准", "降息", "政策", "国常会", "证监会", "交易所",
    "指数", "板块", "行业", "产业链", "商务部", "发改委", "工信部",
]


def classify(text: str) -> str | None:
    """分级。返回 None 表示与股市无关，应当丢弃。

    判断顺序：
        1. 明显无关的主题（电影/娱乐/体育）-> 丢弃
        2. 噪音词 -> P0
        3. 致命 -> P2
        4. 重要 -> P1
        5. 其余 -> P3
    """
    for word in IRRELEVANT:
        if word in text:
            return None
    # 干部人事类：与个股无关，丢弃
    if any(word in text for word in OFFICIAL_SUBJECT) and "被查" in text:
        return None
    # 白名单：不命中任何股市相关词，说明跟交易无关
    if not any(word in text for word in MARKET_KEYWORDS):
        return None
    for level, words in LEVEL_RULES:
        for word in words:
            if word in text:
                return level
    return "P3"


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", str(text)).strip()


def fetch_eastmoney(limit: int = 50, timeout: int = 10) -> list[NewsItem]:
    """抓东财快讯。失败返回空列表，由调用方决定是否报错。"""
    params = {"client": "web", "biz": "web_724", "fastColumn": "102",
              "sortEnd": "", "pageSize": str(limit), "req_trace": str(int(time.time() * 1000))}
    try:
        response = requests.get(EASTMONEY_NEWS, params=params, headers=HEADERS, timeout=timeout)
        response.raise_for_status()
        body = response.json()
    except Exception:  # noqa: BLE001
        return []

    data = body.get("data") or {}
    rows = data.get("fastNewsList") or []
    out: list[NewsItem] = []
    for row in rows:
        title = _clean(row.get("title") or row.get("digest") or "")
        if not title:
            continue
        raw_time = row.get("showTime") or row.get("updateTime") or ""
        text = title
        digest = _clean(row.get("digest") or "")
        if digest and digest != title:
            text = f"{title}｜{digest}"

        level = classify(text)
        if level is None:
            continue   # 与股市无关，丢弃
        digest_id = hashlib.sha1(f"{raw_time}|{title}".encode("utf-8")).hexdigest()[:16]
        out.append(NewsItem(
            id=f"em-{digest_id}",
            at=str(raw_time).replace(" ", "T") or datetime.now().isoformat(timespec="seconds"),
            level=level,
            text=text[:220],
            source="eastmoney",
        ))
    return out


def main() -> int:
    items = fetch_eastmoney(limit=40)
    if not items:
        print("没有抓到新闻（接口可能变了或被限流）")
        return 1

    by_level: dict[str, int] = {}
    for item in items:
        by_level[item.level] = by_level.get(item.level, 0) + 1

    print(f"抓到 {len(items)} 条，分级：{by_level}\n")
    for item in items:
        if item.level in ("P1", "P2"):
            print(f"  [{item.level}] {item.at}  {item.text[:90]}")

    print()
    print("--- P3 抽样 ---")
    for item in [i for i in items if i.level == "P3"][:5]:
        print(f"  [P3] {item.text[:80]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
