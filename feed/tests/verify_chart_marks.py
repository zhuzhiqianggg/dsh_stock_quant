"""验证图表组件：8 个信号是否都画出来了，均线和涨停标记是否存在。

用临时 .mjs 文件跑，避免 -e 与 stdin 在 ESM 里的限制。
"""
import json
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

CHART = "file:///C:/Users/zhuzhiqiang/works/quant-aiteam/ui/chart.js"

JS = """
import { readFileSync } from 'node:fs';
import { createChart } from 'CHART_PATH';

const React = { createElement: (t, p, ...c) => ({ t, p: p || {}, c }), Fragment: 'F' };
const { KLineChart } = createChart(React);
const data = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const tree = KLineChart({ series: data.series, signals: data.signals, width: 1200, height: 380 });

const out = { polygons: 0, polylines: 0, rects: 0, texts: [], limitMarkers: 0, sigMarkers: 0 };
const walk = (n) => {
  if (!n) return;
  if (Array.isArray(n)) { n.forEach(walk); return; }
  if (typeof n !== 'object') return;
  if (n.t === 'polygon') {
    out.polygons += 1;
    const key = n.p.key || '';
    if (key.startsWith('sig')) out.sigMarkers += 1;
    if (key.startsWith('lim')) out.limitMarkers += 1;
  }
  if (n.t === 'polyline') out.polylines += 1;
  if (n.t === 'rect') out.rects += 1;
  if (n.t === 'text' && n.c) out.texts.push(n.c.join(''));
  walk(n.c);
};
walk(tree);
console.log(JSON.stringify(out));
""".replace("CHART_PATH", CHART)


def main():
    with urllib.request.urlopen("http://127.0.0.1:8090/signals?code=600519&limit=250", timeout=15) as r:
        data = json.loads(r.read().decode("utf-8"))

    with tempfile.TemporaryDirectory() as tmp:
        jspath = Path(tmp) / "check.mjs"
        jsonpath = Path(tmp) / "data.json"
        jspath.write_text(JS, encoding="utf-8")
        jsonpath.write_text(json.dumps(data), encoding="utf-8")
        result = subprocess.run(
            ["node", str(jspath), str(jsonpath)],
            capture_output=True, text=True, encoding="utf-8", timeout=60,
        )

    if result.returncode != 0:
        print("stderr:", result.stderr.strip()[:500])
        return 1

    stats = json.loads(result.stdout.strip())
    print(f"K 线 {len(data['series'])} 根，信号 {len(data['signals'])} 个")
    print()
    print(f"  BS 标记     {stats['sigMarkers']} 个")
    print(f"  涨跌停标记  {stats['limitMarkers']} 个")
    print(f"  均线折线    {stats['polylines']} 条")
    print(f"  矩形        {stats['rects']} 个")
    print(f"  文本        {len(stats['texts'])} 个")
    print(f"  图例        {[t for t in stats['texts'] if t.startswith('MA')]}")
    print()

    failures = 0
    if stats["sigMarkers"] != len(data["signals"]):
        failures += 1
        print(f"FAIL  BS 标记数不符：画了 {stats['sigMarkers']}，应有 {len(data['signals'])}")
    else:
        print("PASS  所有信号都画出来了")

    if stats["polylines"] < 4:
        failures += 1
        print(f"FAIL  均线不足 4 条：{stats['polylines']}")
    else:
        print(f"PASS  均线 {stats['polylines']} 条")

    legends = [t for t in stats["texts"] if t.startswith("MA")]
    if len(legends) < 4:
        failures += 1
        print(f"FAIL  图例不足：{legends}")
    else:
        print(f"PASS  图例 {legends}")

    up_days = [b for b in data["series"] if b.get("limit") == "up"]
    if up_days and stats["limitMarkers"] == 0:
        failures += 1
        print(f"FAIL  有 {len(up_days)} 个涨停日但没画标记")
    else:
        print(f"PASS  涨停标记 {stats['limitMarkers']} 个（数据里 {len(up_days)} 个涨停日）")

    print()
    print("CHART OK" if failures == 0 else f"{failures} FAILED")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
