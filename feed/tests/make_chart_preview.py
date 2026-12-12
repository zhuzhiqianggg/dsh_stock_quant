"""把预览页的脚本抽成独立文件——内联 module 在浏览器里不执行，
外部 .js 没有这个问题。"""
import json
import sys
import urllib.request
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent.parent  # works/
OUT = ROOT / "quant-feed" / "preview"
BASE = "http://127.0.0.1:8090"

CSS = """
body{margin:0;background:#060a0f;color:#e9eef6;
     font-family:ui-sans-serif,system-ui,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.wrap{padding:20px 24px}
.hd{display:flex;align-items:baseline;gap:12px;margin-bottom:12px}
.hd b{font-size:15px}
.hd .q{font-size:15px;font-weight:650;font-variant-numeric:tabular-nums}
.hd .t{font-size:10px;color:#f5a524;background:rgba(245,165,36,.14);padding:2px 7px;border-radius:4px}
.sigs{margin-top:14px;display:flex;flex-direction:column;gap:5px}
.sig{display:flex;gap:10px;font-size:11.5px;padding:7px 11px;border-radius:7px;
     background:#0a0f14;border-left:3px solid #2b3947}
.sig[data-k="B1"]{border-left-color:#22c88a}
.sig[data-k="B2"]{border-left-color:#16a34a}
.sig[data-k="S1"]{border-left-color:#ff5a5a}
.sig[data-k="S2"]{border-left-color:#f5a524}
.sig .k{font-weight:700;font-family:ui-monospace,monospace}
.sig .d{color:#566274;font-family:ui-monospace,monospace}
.sig .p{font-variant-numeric:tabular-nums}
.sig .r{color:#98a5b6}
.legend{display:flex;gap:16px;font-size:10.5px;color:#566274;margin-top:8px}
.legend i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:4px}
.none{color:#566274;font-size:11px}
"""

SCRIPT = """import { createChart } from '../../quant-aiteam/ui/chart.js';

const data = window.__DATA__;

const h = (t, p, ...c) => {
  const flat = c.flat(Infinity).filter((x) => x != null && x !== false);
  const merged = Object.assign({}, p || {});
  if (flat.length === 1) merged.children = flat[0];
  else if (flat.length > 1) merged.children = flat;
  return { type: t, props: merged };
};
const React = { createElement: h, Fragment: 'div' };
const { KLineChart } = createChart(React);

// 这些 SVG 属性本身就是 camelCase（由规范定义），转成 kebab-case 就废了。
// 其余的 React 风格 camelCase 才需要转：strokeWidth → stroke-width。
const SVG_CAMEL_ATTRS = new Set([
  'viewBox', 'preserveAspectRatio', 'gradientUnits', 'gradientTransform',
  'patternUnits', 'patternTransform', 'textLength', 'lengthAdjust',
  'markerWidth', 'markerHeight', 'refX', 'refY', 'spreadMethod',
]);

function svgAttrName(name) {
  if (SVG_CAMEL_ATTRS.has(name)) return name;
  return name.replace(/([A-Z])/g, '-$1').toLowerCase();
}

const SVG_TAGS = new Set([
  'svg', 'g', 'line', 'rect', 'text', 'polyline', 'polygon', 'path',
  'circle', 'ellipse', 'title', 'defs', 'linearGradient', 'stop', 'tspan',
]);

function render(node) {
  if (node == null || node === false) return document.createTextNode('');
  if (Array.isArray(node)) {
    const frag = document.createDocumentFragment();
    node.forEach((n) => frag.appendChild(render(n)));
    return frag;
  }
  if (typeof node !== 'object') return document.createTextNode(String(node));
  if (typeof node.type === 'function') return render(node.type(node.props));
  const el = SVG_TAGS.has(node.type)
    ? document.createElementNS('http://www.w3.org/2000/svg', node.type)
    : document.createElement(node.type);
  for (const [k, v] of Object.entries(node.props || {})) {
    if (k === 'children') continue;
    if (k === 'style' && v && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v != null) {
      // SVG 属性是 case-sensitive 的 kebab-case。
      // setAttribute('strokeWidth') 会被转成小写 'strokewidth'，
      // 浏览器不认识，于是线条和文字全部不渲染——实测踩过。
      el.setAttribute(svgAttrName(k), v);
    }
  }
  const kids = node.props && node.props.children;
  if (kids != null) el.appendChild(render(kids));
  return el;
}

const series = data.series;
const last = series[series.length - 1];
const prev = series[series.length - 2] || last;
const chg = last.close - prev.close;
const pct = prev.close ? (chg / prev.close) * 100 : 0;

document.getElementById('nm').textContent = data.code + ' ' + (data.name || '');
const q = document.getElementById('q');
q.textContent = last.close.toFixed(2) + '  ' + (chg >= 0 ? '+' : '') + chg.toFixed(2)
  + ' (' + (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%)';
q.style.color = chg >= 0 ? '#ff5a5a' : '#22c88a';
document.getElementById('span').textContent =
  series.length + ' 根 · ' + series[0].date + ' → ' + last.date;

const chartHost = document.getElementById('chart');
// 按容器的实际像素宽度出图，而不是写死 1180——
// 写死会让 viewBox 比容器小，图挤在左边一半。
const chartWidth = Math.max(640, Math.floor(chartHost.getBoundingClientRect().width));
chartHost.appendChild(
  render(KLineChart({
    series,
    signals: data.signals,
    width: chartWidth,
    height: 380,
    stop: null,
    cost: null,
  })),
);

const sigs = document.getElementById('sigs');
if (!data.signals.length) {
  sigs.innerHTML = '<div class="none">本区间无信号</div>';
} else {
  data.signals.slice().reverse().forEach((s) => {
    const div = document.createElement('div');
    div.className = 'sig';
    div.dataset.k = s.kind;
    div.innerHTML = '<span class="k">' + s.kind + '</span>'
      + '<span class="d">' + s.date + '</span>'
      + '<span class="p">' + s.price.toFixed(2) + '</span>'
      + '<span class="r">' + s.reason + '</span>';
    sigs.appendChild(div);
  });
}
window.__ready = true;
"""

PAGE = """<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>K线 __CODE__</title>
<style>__CSS__</style></head><body>
<div class="wrap">
  <div class="hd"><b id="nm"></b><span class="q" id="q"></span>
    <span class="t">日线 · 收盘价</span>
    <span style="font-size:10.5px;color:#566274" id="span"></span></div>
  <div id="chart"></div>
  <div class="legend">
    <span><i style="background:#22c88a"></i>B1 建仓</span>
    <span><i style="background:#16a34a"></i>B2 加仓</span>
    <span><i style="background:#ff5a5a"></i>S1 清仓</span>
    <span><i style="background:#f5a524"></i>S2 减仓</span>
    <span><i style="background:#4c8dff"></i>MA20</span>
  </div>
  <div class="sigs" id="sigs"></div>
</div>
<script>window.__DATA__ = /*__PAYLOAD__*/null;</script>
<script type="module" src="./chart-preview.js"></script>
</body></html>"""


def main():
    code = sys.argv[1] if len(sys.argv) > 1 else "600519"
    with urllib.request.urlopen(f"{BASE}/signals?code={code}&limit=120", timeout=10) as response:
        data = json.loads(response.read().decode("utf-8"))

    print(f"{code} {data['name']}: {len(data['series'])} 根, {len(data['signals'])} 个信号")
    for signal in data["signals"]:
        print(f"  {signal['kind']} {signal['date']} {signal['price']:.2f} {signal['reason'][:60]}")

    OUT.mkdir(exist_ok=True)
    (OUT / "chart-preview.js").write_text(SCRIPT, encoding="utf-8")
    page = (PAGE
            .replace("__CODE__", code)
            .replace("__CSS__", CSS)
            .replace("/*__PAYLOAD__*/null", json.dumps(data, ensure_ascii=False)))
    (OUT / f"chart-{code}.html").write_text(page, encoding="utf-8")
    print(f"\n已生成 {OUT / f'chart-{code}.html'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
