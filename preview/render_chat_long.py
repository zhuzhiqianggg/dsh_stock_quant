"""用超长文本验证群聊布局：气泡要换行、不溢出、全屏自适应。"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

OUT = Path(__file__).resolve().parent.parent / "preview"

LONG_TEXT = """## 宏观研判（第 1/9 步）

**前置声明**：本轮是**休市日**（2026-12-12 周六），A 股无竞价与连续交易，以下结论不构成任何交易指令，只能作为下周一开盘前的约束集。

### 一、风险预算

| 项目 | 额度 | 说明 |
|---|---|---|
| 单日新增总仓位 | ≤ 20% | 相对现有模拟盘 |
| 单行业暴露 | ≤ 25% | 与风控官阈值一致 |
| 单券最大回撤容忍 | 8% | 触发即降级 |

**今日收入**：0（休市）

### 二、可出手时段

1. `09:15–09:25` 集合竞价 —— 只观察，不参与
2. `09:30–10:00` 观察，不出手
3. `10:00–11:30` 首个可出手窗口
4. `14:45–15:00` 尾盘窗口，用于回撤修复

> 注意：不要在开盘前 5 分钟挂单，盘口太薄容易被扫。

### 三、今日禁止事项

- 禁止动用剩余仓位
- 禁止追高（涨幅 > 7% 不碰）
- 禁止在没有板块确认的情况下单独开仓

```python
# 复核命令
python -m src.backtest 600519
python -m src.sweep
```

任何一条触发，本轮结论作废。"""


def main():
    client_path = OUT.parent / "client.js"
    client = client_path.read_text(encoding="utf-8")

    import re
    patched = re.sub(r"const \[nav, setNav\] = React\.useState\('\w+'\)",
                     "const [nav, setNav] = React.useState('chat')", client, count=1)

    desk = json.loads((OUT / "desk-fixture.json").read_text(encoding="utf-8"))
    desk["meeting"] = [
        {"by": "macro", "byName": "宏观分析师", "at": "2026-12-12T15:57:00Z", "text": LONG_TEXT},
        {"by": "risk", "byName": "风控官", "at": "2026-12-12T15:58:00Z",
         "text": "**不同意。** 理由见上表，单票已占 24.6%，逼近 25% 上限。"},
        {"by": "pm", "byName": "主理人", "at": "2026-12-12T15:59:00Z",
         "text": "那就**等周一**再说。`/plan` 明天重跑。"},
    ]

    # 复用 render_chat 的 JS
    render_js = (OUT / "render_chat.py").read_text(encoding="utf-8")
    start = render_js.find('JS = r"""')
    end = render_js.find('"""', start + 10)
    JS = render_js[start + 9:end]

    css = ""
    s0 = client.find("const CSS = MARKDOWN_CSS + `")
    e0 = client.find("`;", s0)
    body_css = client[s0 + len("const CSS = MARKDOWN_CSS + `"):e0]
    md = subprocess.run(
        ["node", "--input-type=module", "-e",
         "import('file:///C:/Users/zhuzhiqiang/works/quant-aiteam/ui/markdown.js')"
         ".then(m => process.stdout.write(m.MARKDOWN_CSS))"],
        capture_output=True, text=True, encoding="utf-8", timeout=30)
    css = md.stdout + body_css

    payload = {
        "desk": desk, "css": css,
        "chartUrl": "file:///C:/Users/zhuzhiqiang/works/quant-aiteam/ui/chart.js",
        "mdUrl": "file:///C:/Users/zhuzhiqiang/works/quant-aiteam/ui/markdown.js",
        "clientUrl": "file:///C:/Users/zhuzhiqiang/works/quant-aiteam/client.js",
        "outPath": str(OUT / "chat-long.html"),
    }

    client_path.write_text(patched, encoding="utf-8")
    try:
        with tempfile.TemporaryDirectory() as tmp:
            js = Path(tmp) / "c.mjs"
            d = Path(tmp) / "p.json"
            js.write_text(JS, encoding="utf-8")
            d.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            res = subprocess.run(["node", str(js), str(d)], capture_output=True, text=True,
                                 encoding="utf-8", timeout=90)
    finally:
        client_path.write_text(client, encoding="utf-8")

    if res.returncode != 0:
        print(res.stderr[-1500:])
        return 1
    print(res.stdout.strip())
    return 0


if __name__ == "__main__":
    sys.exit(main())
