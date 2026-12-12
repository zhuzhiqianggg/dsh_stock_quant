"""核实：K 线可见范围内，B 有没有对应的 S？

用户观察到：图上有 B 但没有 S，且不是因为 K 线到头了。
这意味着 evaluate() 产生了 B1 之后，后续没有再产生 S——持仓状态没被正确推进。

假设：evaluate() 是纯函数，每次从头扫，
      B1 产生后把 holding 置为 Position，但下一根 K 线如果没触发 S，
      循环结束时 holding 还在——这是对的。
      问题是：真实持仓成本 unknown，S1 判断用 (close - cost)/cost，
      而 cost 是我在 B1 时用 bar.close 假设的。
      
      如果 K 线里 B1 之后价格继续涨，就不会有 S1（没跌到止损），
      图中就出现"只有 B 没有 S"。
      
关键：**这不一定是 bug**——B1 买入后如果一路上涨不回头，
      按 -7% 止损永远不该触发。但用户看到"买了不卖"是对的担心。
"""
import json
import sys
import urllib.request

sys.stdout.reconfigure(encoding="utf-8")

with urllib.request.urlopen("http://127.0.0.1:8090/signals?code=600519&limit=250", timeout=15) as r:
    data = json.loads(r.read().decode("utf-8"))

series = data["series"]
first_date = series[0]["date"]
last_date = series[-1]["date"]
print(f"K 线范围: {first_date} → {last_date}  ({len(series)} 根)\n")

signals = sorted(data["signals"], key=lambda x: x["date"])
print(f"信号 {len(signals)} 个：")

bought = None
for s in signals:
    tag = "B" if s["kind"].startswith("B") else "S"
    if tag == "B":
        if bought is not None:
            print(f"  !! 前一个 B ({bought['date']}) 没等到 S，又来了一个 B")
        bought = s
    else:
        bought = None
    print(f"  {tag}  {s['date']}  {s['kind']}  {s['price']:>8.2f}  {s['reason'][:40]}")

if bought is not None:
    last = series[-1]
    pnl = (last["close"] - bought["price"]) / bought["price"] * 100
    print(f"\n  >>> {bought['date']} 买入后到现在 {last['date']} 仍未卖出")
    print(f"      最后收盘 {last['close']:.2f}，浮盈 {pnl:+.2f}%")
    print(f"      为什么没卖：价格没跌破 -7%（成本 {bought['price']:.2f} → 止损线 {bought['price']*0.93:.2f}）")

print("\n=== 检查：这段时间价格最低到过哪 ===")
if bought is not None:
    after = [b for b in series if b["date"] >= bought["date"]]
    lowest = min(b["low"] for b in after)
    stop_line = bought['price'] * 0.93
    print(f"  买入价 {bought['price']:.2f}  止损线 {stop_line:.2f}")
    print(f"  之后最低价 {lowest:.2f}")
    print(f"  {'触及止损' if lowest <= stop_line else '从未触及止损线 → 不卖是正确的'}")
