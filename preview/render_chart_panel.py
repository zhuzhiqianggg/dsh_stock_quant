"""把插件里的 K 线面板单独渲染出来，看它在真实组件链里长什么样。

关键：ChartPanel 是异步请求的，离线渲染时如果 fetch 不返回，就只能渲染"加载中"。
用户说"K 线页面空白"——很可能就是卡在加载态，或者数据格式对不上。
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

OUT = Path(__file__).resolve().parent.parent / "preview"

JS = r"""
import { readFileSync, writeFileSync } from 'node:fs';

const p = JSON.parse(readFileSync(process.argv[2], 'utf8'));

// ---- 最小 React ----
const hooks = [];
let cursor = 0;
const React = {
  createElement(type, props, ...children) {
    const flat = children.flat(Infinity).filter((c) => c != null && c !== false);
    const m = Object.assign({}, props ?? {});
    if (flat.length === 1) m.children = flat[0];
    else if (flat.length > 1) m.children = flat;
    return { type, props: m };
  },
  Fragment: 'FRAGMENT',
  Component: class { constructor(pp) { this.props = pp; this.state = {}; } },
  useState(init) {
    const i = cursor++;
    if (hooks[i] === undefined) hooks[i] = typeof init === 'function' ? init() : init;
    return [hooks[i], (n) => { hooks[i] = typeof n === 'function' ? n(hooks[i]) : n; }];
  },
  useEffect() { cursor += 1; },
  useRef(init) { const i = cursor++; if (hooks[i] === undefined) hooks[i] = { current: init }; return hooks[i]; },
  useCallback(fn) { cursor += 1; return fn; },
};

const SIGNALS = p.signals;
globalThis.window = { __ModuleLoader__: { load(d) { globalThis.__def = d; } }, confirm: () => false };
globalThis.document = { createElement: () => ({ dataset: {}, textContent: '', remove() {} }), head: { append() {} } };

// 记录 fetch 了什么，并同步返回
const fetched = [];
globalThis.fetch = async (url) => {
  const key = String(url);
  fetched.push(key);
  if (key.includes('/events')) throw new Error('abort');
  if (key.includes('/feed/signals')) return { ok: true, status: 200, json: async () => SIGNALS };
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

await import(p.chartUrl);
await import(p.clientUrl + '?' + Date.now());
const def = globalThis.__def;
const mod = def.factory((n) => { if (n === 'react') return React; throw new Error(n); });

const reg = {};
mod.apply({
  effect(fn) { const d = fn(); return () => d && d(); },
  locale: { register() { return () => {}; }, bind() { return (k) => k; } },
  slots: { inject(_n, fn) { fn(); }, register(o, C) { reg[o.name ?? o.id] = C; return () => {}; } },
});

const SVG_CAMEL = new Set(['viewBox', 'preserveAspectRatio']);
const SVG_TAGS = new Set(['svg','g','line','rect','text','polyline','polygon','path','circle','ellipse','title','defs']);
const REACT_ATTR = { className: 'class', htmlFor: 'for' };

function esc(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

function render(n) {
  if (n == null || n === false || n === true) return '';
  if (Array.isArray(n)) return n.map(render).join('');
  if (typeof n === 'string' || typeof n === 'number') return esc(n);
  if (typeof n !== 'object') return '';
  if (typeof n.type === 'function') {
    const C = n.type;
    const isClass = /^class\s/.test(Function.prototype.toString.call(C));
    try {
      return render(isClass ? new C(n.props ?? {}).render() : C(n.props ?? {}));
    } catch (e) {
      return '<div style="color:#ff5a5a">ERROR: ' + esc(e.message) + '</div>';
    }
  }
  if (n.type === 'FRAGMENT') return render(n.props.children);
  let attrs = '';
  for (const [k, v] of Object.entries(n.props ?? {})) {
    if (k === 'children' || v == null || k.startsWith('on') || k === 'key' || k === 'ref') continue;
    if (k === 'style' && typeof v === 'object') {
      attrs += ' style="' + esc(Object.entries(v).map(([a, b]) => a.replace(/([A-Z])/g,'-$1').toLowerCase() + ':' + b).join(';')) + '"';
      continue;
    }
    const name = REACT_ATTR[k] ?? (SVG_CAMEL.has(k) ? k : k.replace(/([A-Z])/g,'-$1').toLowerCase());
    attrs += ' ' + name + '="' + esc(v) + '"';
  }
  const tag = n.type;
  const kids = render(n.props?.children);
  if (['br','img','input','hr'].includes(tag)) return '<' + tag + attrs + '>';
  return '<' + tag + attrs + '>' + kids + '</' + tag + '>';
}

// 单渲染 ChartPanel：从 Desk 的 flowView 里拿不到，直接构造等价调用
// 用整棵树渲染，再看 .qd-chart 部分
hooks.length = 0; hooks.effects = new Set(); cursor = 0;
let tree = reg['main']({ t: (k) => k });
let guard = 0;
while (tree && typeof tree === 'object' && typeof tree.type === 'function' && guard < 10) {
  const C = tree.type;
  const isClass = /^class\s/.test(Function.prototype.toString.call(C));
  tree = isClass ? new C(tree.props ?? {}).render() : C(tree.props ?? {});
  guard += 1;
}
const html = render(tree);

writeFileSync(p.outPath, '<!doctype html><html lang="zh"><head><meta charset="utf-8">'
  + '<style>' + p.css + '</style></head><body style="margin:0;background:#060a0f">' + html + '</body></html>', 'utf8');

console.log(JSON.stringify({ ok: true, len: html.length, fetched: fetched.slice(0, 5) }));
"""


def main():
    client = Path(r"C:\Users\zhuzhiqiang\works\quant-aiteam\client.js").read_text(encoding="utf-8")
    start = client.find("const CSS = `")
    end = client.find("`;", start)
    css = client[start + len("const CSS = `"):end]

    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:8090/signals?code=600519&limit=250", timeout=15) as r:
        signals = json.loads(r.read().decode("utf-8"))

    payload = {
        "signals": signals, "css": css,
        "chartUrl": "file:///C:/Users/zhuzhiqiang/works/quant-aiteam/ui/chart.js",
        "clientUrl": "file:///C:/Users/zhuzhiqiang/works/quant-aiteam/client.js",
        "outPath": str(OUT / "chart-in-panel.html"),
    }

    with tempfile.TemporaryDirectory() as tmp:
        js = Path(tmp) / "r.mjs"
        d = Path(tmp) / "p.json"
        js.write_text(JS, encoding="utf-8")
        d.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        res = subprocess.run(["node", str(js), str(d)], capture_output=True, text=True,
                             encoding="utf-8", timeout=90)

    if res.returncode != 0:
        print(res.stderr[-2000:])
        return 1
    print(res.stdout.strip())
    return 0


if __name__ == "__main__":
    sys.exit(main())
