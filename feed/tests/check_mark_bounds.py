"""验算：8 个标记的坐标是否都落在画布内？

如果 S 点的 y 坐标超出 [0, height]，它就会被裁掉——图上只看到 B 看不到 S。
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

const W = 1200, H = 460;
const tree = KLineChart({ series: data.series, signals: data.signals, width: W, height: H });

const marks = [];
const walk = (n) => {
  if (!n) return;
  if (Array.isArray(n)) { n.forEach(walk); return; }
  if (typeof n !== 'object') return;
  if (n.t === 'polygon') {
    const key = n.p.key || '';
    if (key.startsWith('sig')) {
      const pts = String(n.p.points || '').split(' ').map((pair) => {
        const [x, y] = pair.split(',').map(Number);
        return { x, y };
      });
      const minY = Math.min(...pts.map((p) => p.y));
      const maxY = Math.max(...pts.map((p) => p.y));
      marks.push({ key, minY: +minY.toFixed(1), maxY: +maxY.toFixed(1), fill: n.p.fill });
    }
  }
  walk(n.c);
};
walk(tree);

console.log(JSON.stringify({ W, H, marks, signals: data.signals.map((s) => s.kind + ' ' + s.date) }));
""".replace("CHART_PATH", CHART)


def main():
    with urllib.request.urlopen("http://127.0.0.1:8090/signals?code=600519&limit=250", timeout=15) as r:
        data = json.loads(r.read().decode("utf-8"))

    with tempfile.TemporaryDirectory() as tmp:
        js = Path(tmp) / "check.mjs"
        js.write_text(JS, encoding="utf-8")
        jd = Path(tmp) / "data.json"
        jd.write_text(json.dumps(data), encoding="utf-8")
        result = subprocess.run(["node", str(js), str(jd)], capture_output=True,
                                text=True, encoding="utf-8", timeout=60)

    if result.returncode != 0:
        print(result.stderr[-1500:])
        return 1

    out = json.loads(result.stdout.strip())
    H = out["H"]
    print(f"画布高度 {H}px")
    print(f"信号 {len(out['signals'])} 个，标记 {len(out['marks'])} 个\n")

    problems = 0
    for i, mark in enumerate(out["marks"]):
        kind = out["signals"][i].split()[0]
        inside = 0 <= mark["minY"] and mark["maxY"] <= H
        flag = "OK  " if inside else "OUT!"
        if not inside:
            problems += 1
        print(f"  {flag} {out['signals'][i]:<18} y {mark['minY']:>6.1f} ~ {mark['maxY']:>6.1f}  {mark['fill']}")

    print()
    if problems:
        print(f"{problems} 个标记超出画布 —— 这就是'只看到 B 看不到 S'的原因")
    else:
        print("所有标记都在画布内")
    return 0


if __name__ == "__main__":
    sys.exit(main())
