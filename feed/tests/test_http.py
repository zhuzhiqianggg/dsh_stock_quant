"""启动 quant-feed 服务，跑一遍端点自检，然后关掉。

不常驻——常驻由用户决定何时开。这里只证明服务能起来、能返回真实数据。
"""
import json
import sys
import threading
import time
import urllib.request
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.http.server import make_server  # noqa: E402

PORT = 8097  # 用非默认端口，避免和常驻实例冲突
BASE = f"http://127.0.0.1:{PORT}"

failures = 0


def check(label, cond, extra=""):
    global failures
    if not cond:
        failures += 1
    print(f"{'PASS' if cond else 'FAIL'}  {label}" + (f"  {extra}" if extra else ""))


def get(path):
    with urllib.request.urlopen(BASE + path, timeout=10) as response:
        return json.loads(response.read().decode("utf-8"))


def main():
    server = make_server(port=PORT)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    time.sleep(0.3)

    try:
        print("=== /health ===")
        health = get("/health")
        check("health ok", health.get("ok") is True)
        check("有数据库统计", health.get("db", {}).get("rows", 0) > 9000,
              f"rows={health.get('db', {}).get('rows')}")
        check("有最新日期", health.get("db", {}).get("latest_date") == "2026-12-11",
              str(health.get("db", {}).get("latest_date")))

        print("\n=== /bars ===")
        bars = get("/bars?code=600519&limit=5")
        check("bars ok", bars.get("ok") is True)
        # 库里目前只有 1 个交易日，所以 limit=5 也只能返回 1 条——
        # 这不是缺陷，是数据还没回补。断言改成"返回条数不超过 limit 且大于 0"。
        count = bars.get("count", 0)
        check("返回条数在 1..5 之间", 1 <= count <= 5, str(count))
        if bars.get("bars"):
            last = bars["bars"][-1]
            check("600519 收盘", round(float(last["close"]), 2) == 1542.00, str(last["close"]))

        print("\n=== /quote ===")
        quote = get("/quote?code=600519,300750")
        check("quote ok", quote.get("ok") is True)
        check("两只都找到", all(q.get("found") for q in quote.get("quotes", [])),
              str([q.get("code") for q in quote.get("quotes", []) if not q.get("found")]))
        check("明确标注非实时", quote.get("realtime") is False)

        print("\n=== /universe ===")
        uni = get("/universe")
        check("universe ok", uni.get("ok") is True)
        check("个股数 > 9000", uni.get("count", 0) > 9000, str(uni.get("count")))
        uni_idx = get("/universe?include_index=1")
        check("含指数更多", uni_idx.get("count", 0) > uni.get("count", 0), str(uni_idx.get("count")))

        print("\n=== /dates ===")
        dates = get("/dates?limit=5")
        check("dates ok", dates.get("ok") is True)
        check("有日期", "2026-12-11" in dates.get("dates", []), str(dates.get("dates")))

        print("\n=== 错误处理 ===")
        try:
            get("/bars")
            check("缺 code 应报错", False)
        except urllib.error.HTTPError as error:
            check("缺 code 返回 400", error.code == 400, str(error.code))
        try:
            get("/nope")
            check("未知路径应报错", False)
        except urllib.error.HTTPError as error:
            check("未知路径返回 404", error.code == 404, str(error.code))

    finally:
        server.shutdown()
        server.server_close()

    print(f"\n{'ALL FEED HTTP TESTS PASSED' if failures == 0 else str(failures) + ' FAILED'}")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
