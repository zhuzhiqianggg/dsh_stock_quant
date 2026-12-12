"""测试：能否不用 Selenium，直接请求问财接口？

旧项目的结论是"pywencai 直连被 403"。但那可能只是没带对请求头。
先测最简单的方案，不行再上浏览器。
"""
import json
import sys
from urllib.parse import quote

sys.stdout.reconfigure(encoding="utf-8")

import requests  # noqa: E402

QUERY = "今日涨停"    # 先测最简单的查询

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "zh-CN,zh;q=0.9",
    "Referer": "https://www.iwencai.com/",
    "Origin": "https://www.iwencai.com",
}

ENDPOINTS = [
    ("问财新版", "https://www.iwencai.com/customized/chart/get-robot-data"),
    ("问财旧版", "https://www.iwencai.com/unifiedwap/unified-wap/v2/result/get-robot-data"),
]


def try_endpoint(name, url):
    session = requests.Session()
    session.headers.update(HEADERS)

    # 先访问首页拿 cookie
    try:
        session.get("https://www.iwencai.com/", timeout=10)
    except Exception as error:  # noqa: BLE001
        print(f"  [{name}] 首页访问失败: {type(error).__name__}")
        return False

    payload = {
        "question": QUERY,
        "perpage": 50,
        "page": 1,
        "secondary_intent": "stock",
        "log_info": '{"input_type":"typewrite"}',
        "source": "Ths_iwencai_Xuangu",
        "version": "2.0",
        "query_area": "",
        "block_list": "",
        "add_info": '{"urp":{"scene":1,"company":1,"business":1},'
                    '"contentType":"json","searchInfo":true}',
    }
    try:
        response = session.post(url, json=payload, timeout=15)
        print(f"  [{name}] HTTP {response.status_code}, {len(response.text)} 字节")
        if response.status_code != 200:
            return False
        body = response.json()
        # 找数据
        for path in (
            lambda b: b.get("data", {}).get("answer", [{}])[0]
                      .get("txt", [{}])[0].get("content", {})
                      .get("components", [{}])[0].get("data", {})
                      .get("datas", []),
            lambda b: b.get("data", {}).get("datas", []),
        ):
            try:
                rows = path(body)
                if rows:
                    print(f"    拿到 {len(rows)} 行，首行键: {list(rows[0].keys())[:8]}")
                    return True
            except Exception:  # noqa: BLE001
                continue
        print(f"    没有解析到数据，顶层键: {list(body.keys())[:6]}")
        preview = json.dumps(body, ensure_ascii=False)[:200]
        print(f"    响应预览: {preview}")
        return False
    except Exception as error:  # noqa: BLE001
        print(f"  [{name}] 请求失败: {type(error).__name__}: {str(error)[:80]}")
        return False


print(f"查询: {QUERY}\n")
ok = False
for name, url in ENDPOINTS:
    if try_endpoint(name, url):
        ok = True

print()
print("直连可行" if ok else "直连不行，需要浏览器方案")
