"""用新图表生成预览：250 根 K 线 + 4 条均线 + 8 个 BS 标记 + 涨停标记。"""
import json
import sys
import urllib.request
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

OUT = Path(r"C:\Users\zhuzhiqiang\works\quant-aiteam\preview")
FEED = "http://127.0.0.1:8090"

CSS = """
body{margin:0;background:#060a0f;color:#e9eef6;
     font-family:ui-sans-serif,system-ui,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.wrap{padding:16px 20px}
.hd{display:flex;align-items:baseline;gap:12px;margin-bottom:10px;flex-wrap:wrap}
.hd b{font-size:15px}
.hd .q{font-size:15px;font-weight:650;font-variant-numeric:tabular-nums}
.hd .t{font-size:10px;color:#f5a524;background:rgba(245,165,36,.14);padding:2px 7px;border-radius:4px}
.legend{display:flex;gap:18px;font-size:11px;color:#98a5b6;margin-top:10px;flex-wrap:wrap;
        background:#0a1017;padding:9px 12px;border-radius:8px;border:1px solid #1a2430}
.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:-1px}
.legend .dia{width:9px;height:9px;transform:rotate(45deg);border-radius:1px}
.sigs{margin-top:12px;display:flex;flex-direction:column;gap:4px}
.sig{display:flex;gap:10px;font-size:11.5px;padding:6px 10px;border-radius:6px;background:#0a0f14;
     border-left:3px solid #2b3947}
.sig[data-k="B1"]{border-left-color:#22c88a}
.sig[data-k="B2"]{border-left-color:#16a34a}
.sig[data-k="S1"]{border-left-color:#ff5a5a}
.sig[data-k="S2"]{border-left-color:#f5a524}
.sig .k{font-weight:700;font-family:ui-monospace,monospace;width:24px}
.sig .d{color:#566274;font-family:ui-monospace,monospace;width:88px}
.sig .p{font-variant-numeric:tabular-nums;width:70px}
.sig .r{color:#98a5b6}
"""

PAGE = """<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>K线 __CODE__</title>
<style>__CSS__</style></head><body>
<div class="wrap">
  <div class="hd">
    <b id="nm"></b><span class="q" id="q"></span>
    <span class="t">日线</span><span style="font-size:11px;color:#566274" id="span"></span>
  </div>
  <div id="chart"></div>
  <div class="legend">
    <span><i style="background:#f0f6fc"></i>MA5</span>
    <span><i style="background:#f5a524"></i>MA10</span>
    <span><i style="background:#4c8dff"></i>MA20</span>
    <span><i style="background:#a78bfa"></i>MA60</span>
    <span><i class="dia" style="background:#ff5a5a"></i>涨停</span>
    <span><i style="background:#22c88a;clip-path:polygon(50% 0,100% 100%,0 100%)"></i>买入 B</span>
    <span><i style="background:#ff5a5a;clip-path:polygon(0 0,100% 0,50% 100%)"></i>卖出 S</span>
  </div>
  <div class="sigs" id="sigs"></div>
</div>
<script>window.__DATA__ = /*__PAYLOAD__*/null;</script>
<script type="module" src="./kline-preview.js"></script>
</body></html>"""

JS = """
import { createChart } from '/quant-aiteam/ui/chart.js';
const data = window.__DATA__;
const h = (t, p, ...c) => {
  const flat = c.flat(Infinity).filter((x) => x != null && x !== false);
  const m = Object.assign({}, p || {});
  if (flat.length === 1) m.children = flat[0];
  else if (flat.length > 1) m.children = flat;
  return { type: t, props: m };
};
const { KLineChart } = createChart({ createElement: h, Fragment: 'div' });

const SVG_CAMEL = new Set(['viewBox', 'preserveAspectRatio']);
const SVG_TAGS = new Set(['svg', 'g', 'line', 'rect', 'text', 'polyline', 'polygon', 'path', 'circle', 'title']);

function render(node) {
  if (node == null || node === false) return document.createTextNode('');
  if (Array.isArray(node)) {
    const frag = document.createDocumentFragment();
    node.forEach((n) => frag.appendChild(render(n)));
    return frag;
  }
  if (typeof node !== 'object') return document.createTextNode(String(node));
  if (typeof node.type === 'function') return render(node.type(node.props));
  const isSvg = SVG_TAGS.has(node.type);
  const el = isSvg ? document.createElementNS('http://www.w3.org/2000/svg', node.type)
                   : document.createElement(node.type);
  for (const [k, v] of Object.entries(node.props || {})) {
    if (k === 'children') continue;
    if (k === 'style' && v && typeof v === 'object') Object.assign(el.style, v);
    else if (v != null) {
      const name = SVG_CAMEL.has(k) ? k : k.replace(/([A-Z])/g, '-$1').toLowerCase();
      el.setAttribute(name, v);
    }
  }
  if (node.props && node.props.children != null) el.appendChild(render(node.props.children));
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
  series.length + ' 根 · ' + series[0].date + ' → ' + last.date + ' · 信号 ' + data.signals.length + ' 个';

const host = document.getElementById('chart');
const width = Math.max(900, Math.floor(host.getBoundingClientRect().width));
host.appendChild(render(KLineChart({ series, signals: data.signals, width, height: 460 })));

const sigs = document.getElementById('sigs');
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
window.__ready = true;
"""


def main():
    code = sys.argv[1] if len(sys.argv) > 1 else "600519"
    limit = sys.argv[2] if len(sys.argv) > 2 else "250"
    with urllib.request.urlopen(f"{FEED}/signals?code={code}&limit={limit}", timeout=15) as r:
        data = json.loads(r.read().decode("utf-8"))

    print(f"{code} {data['name']}: {len(data['series'])} 根, {len(data['signals'])} 个信号")
    ups = [b for b in data["series"] if b.get("limit")]
    print(f"  涨跌停日 {len(ups)} 个")
    for s in data["signals"]:
        print(f"    {s['kind']} {s['date']} {s['price']:.2f}")

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "kline-preview.js").write_text(JS, encoding="utf-8")
    page = (PAGE.replace("__CODE__", code).replace("__CSS__", CSS)
            .replace("/*__PAYLOAD__*/null", json.dumps(data, ensure_ascii=False)))
    (OUT / f"kline-{code}.html").write_text(page, encoding="utf-8")
    print(f"\n已生成 {OUT / f'kline-{code}.html'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
