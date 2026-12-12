"""核实：B 和 S 是否配对？

用户观察：图上有 B 但没有对应的 S，买了之后没人卖。
这是严重逻辑问题——如果买完不止损，会一直亏到天荒地老。

检查三件事：
1. 每个 B 之后有没有对应的 S
2. 持仓到最后一个交易日还没卖的，算不算"漏了卖"
3. 资金曲线是不是因为"一直持有"而失真
"""
import json
import sys
import urllib.request

sys.stdout.reconfigure(encoding="utf-8")

with urllib.request.urlopen("http://127.0.0.1:8090/signals?code=600519&limit=250", timeout=15) as r:
    data = json.loads(r.read().decode("utf-8"))

signals = data["signals"]
print(f"信号 {len(signals)} 个：\n")

# 按时间排序，逐个配对
bought = None
unpaired = []
for s in sorted(signals, key=lambda x: x["date"]):
    if s["kind"].startswith("B"):
        if bought is not None:
            unpaired.append(bought)
            print(f"  [未卖] {bought['date']} {bought['kind']} {bought['price']:.2f}  <-- 下一个 B 出现前没卖")
        bought = s
        print(f"  B     {s['date']} {s['kind']:<2} {s['price']:>8.2f}  {s['reason'][:34]}")
    else:
        if bought is None:
            print(f"  S     {s['date']} {s['kind']:<2} {s['price']:>8.2f}  <- 没有对应持仓（异常）")
        else:
            pnl = (s["price"] - bought["price"]) / bought["price"] * 100
            print(f"  S     {s['date']} {s['kind']:<2} {s['price']:>8.2f}  平仓 {pnl:+.2f}%  {s['reason'][:30]}")
            bought = None

if bought is not None:
    unpaired.append(bought)
    last = data["series"][-1]
    floating = (last["close"] - bought["price"]) / bought["price"] * 100
    print(f"\n  [持仓中] {bought['date']} 买入 {bought['price']:.2f}")
    print(f"           至今未卖，最后一根 {last['date']} 收盘 {last['close']:.2f} 浮盈 {floating:+.2f}%")

print()
print(f"=== 结论 ===")
print(f"  未平仓的买入: {len(unpaired)} 个")
if unpaired:
    print("  -> 确实存在'买了不管卖'的情况")
else:
    print("  -> 每个 B 都有对应的 S")
