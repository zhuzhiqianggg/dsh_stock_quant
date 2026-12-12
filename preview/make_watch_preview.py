"""生成盯盘台预览页：真实 feed 的 K 线 + 一份结构正确的盯盘数据。

用途：不依赖 DSH 会话，客观验证"盯盘台长什么样、数据能不能串起来"。
"""
import json
import sys
import urllib.request
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "preview"
FEED = "http://127.0.0.1:8090"

WATCH = {
    "ok": True,
    "feedUp": True,
    "quotesNote": None,
    "summary": {"holding": 1, "planned": 2, "tomorrow": 2, "total": 5},
    "items": [
        {"group": "holding", "code": "600519", "name": "贵州茅台", "shares": 100, "cost": 1600.0,
         "price": 1542.0, "priceSource": "feed", "stale": False, "pnlPct": -3.625,
         "note": "持仓 100 股 · 成本 1600.00"},
        {"group": "planned", "code": "300750", "name": "宁德时代", "shares": 100, "cost": 0,
         "price": 206.34, "priceSource": "feed", "stale": False, "targetPrice": 206.34,
         "stop": 191.9, "note": "电力设备强度 86，板块第 2 天", "anomalyPct": 4},
        {"group": "planned", "code": "002371", "name": "北方华创", "shares": 100, "cost": 0,
         "price": 0, "priceSource": "none", "stale": True, "targetPrice": 400.0,
         "stop": 372.0, "note": "半导体强势突破", "anomalyPct": 18},
        {"group": "tomorrow", "code": "601012", "name": "隆基绿能", "shares": 0, "cost": 0,
         "price": 10.55, "priceSource": "feed", "stale": False,
         "trigger": "放量站上 19.20", "invalidate": "跌破 17.11", "note": "放量站上 19.20"},
        {"group": "tomorrow", "code": "688981", "name": "中芯国际", "shares": 0, "cost": 0,
         "price": 0, "priceSource": "none", "stale": True,
         "trigger": "板块涨停≥3", "invalidate": "强度跌破 60", "note": "板块涨停≥3"},
    ],
    "actionable": [
        {"code": "300750", "name": "宁德时代", "side": "buy", "action": "开仓", "shares": 100,
         "price": 206.34, "rule": "B1", "confidence": 73,
         "reason": "上穿 MA20（198.50），量比 1.83，3 日偏离 +4.00% 未触红线",
         "checks": {"anomaly": "safe", "cash": "ok", "position": "ok"}, "reject": None},
    ],
    "blocked": [
        {"code": "002371", "name": "北方华创", "side": "buy", "action": "开仓", "shares": 100,
         "price": 400.0, "rule": "B1", "reason": "半导体强势突破",
         "checks": {"anomaly": "danger"},
         "reject": "距异动红线不足 4 个点（18.0% ≥ 16%），禁止新开仓"},
    ],
    "cash": 39000.0,
    "positionCount": 1,
    "maxPositions": 5,
}


def feed(path):
    with urllib.request.urlopen(FEED + path, timeout=10) as response:
        return json.loads(response.read().decode("utf-8"))


def main():
    charts = {}
    for item in WATCH["items"]:
        try:
            data = feed(f"/signals?code={item['code']}&limit=120")
            charts[item["code"]] = data
            print(f"  {item['code']} {item['name']}: {len(data['series'])} 根, {len(data['signals'])} 个信号")
        except Exception as error:  # noqa: BLE001
            print(f"  {item['code']}: 无 K 线 ({error})")

    for advice in WATCH["actionable"]:
        print(f"  可执行: {advice['action']} {advice['code']} {advice['shares']}股")
    for advice in WATCH["blocked"]:
        print(f"  被拦: {advice['code']} · {advice['reject'][:45]}")

    OUT.mkdir(parents=True, exist_ok=True)
    template = (OUT / "watch.template.html").read_text(encoding="utf-8")
    page = (template
            .replace("/*__WATCH__*/null", json.dumps(WATCH, ensure_ascii=False))
            .replace("/*__CHARTS__*/null", json.dumps(charts, ensure_ascii=False)))
    (OUT / "watch.html").write_text(page, encoding="utf-8")
    print(f"\n已生成 {OUT / 'watch.html'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
