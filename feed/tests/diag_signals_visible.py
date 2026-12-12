"""8 个信号为什么图上只画了一个？

检查：信号日期是否落在返回的 250 根 K 线范围内。
"""
import json
import sys
import urllib.request

sys.stdout.reconfigure(encoding="utf-8")

with urllib.request.urlopen("http://127.0.0.1:8090/signals?code=600519&limit=250", timeout=15) as r:
    data = json.loads(r.read().decode("utf-8"))

dates = [b["date"] for b in data["series"]]
print(f"K 线范围: {dates[0]} -> {dates[-1]}  ({len(dates)} 根)")
print(f"信号 {len(data['signals'])} 个：")
in_range = 0
for s in data["signals"]:
    inside = dates[0] <= s["date"] <= dates[-1]
    if inside:
        in_range += 1
    print(f"  {s['kind']} {s['date']} {s['price']:.2f}  {'在范围内' if inside else '超出范围'}")
print(f"\n落在范围内: {in_range}/{len(data['signals'])}")
