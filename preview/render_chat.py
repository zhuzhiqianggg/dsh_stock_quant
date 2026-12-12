"""渲染群聊页面看效果（QQ/微信风格 + Markdown）。"""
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

let cursor = 0;
let hooks = [];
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
    if (hooks[i] === undefined) {
      if (i === 0) hooks[i] = { phase: 'ready', data: p.desk, error: null };
      else hooks[i] = typeof init === 'function' ? init() : init;
    }
    return [hooks[i], () => {}];
  },
  useEffect() { cursor += 1; },
  useRef(init) { const i = cursor++; if (hooks[i] === undefined) hooks[i] = { current: init }; return hooks[i]; },
  useCallback(fn) { cursor += 1; return fn; },
};

globalThis.window = { __ModuleLoader__: { load(d) { globalThis.__def = d; } }, confirm: () => false };
globalThis.document = { createElement: () => ({ dataset: {}, textContent: '', remove() {} }), head: { append() {} } };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) });

const { createChart } = await import(p.chartUrl);
const { renderMarkdown, MARKDOWN_CSS } = await import(p.mdUrl);
await import(p.clientUrl + '?' + Date.now());
const def = globalThis.__def;
const mod = def.factory((n) => {
  if (n === 'react') return React;
  if (n === './ui/chart.js') return { createChart };
  if (n === './ui/markdown.js') return { renderMarkdown, MARKDOWN_CSS };
  throw new Error(n);
});

let Main = null;
mod.apply({
  effect(fn) { const d = fn(); return () => d && d(); },
  locale: { register() { return () => {}; }, bind() { return (k) => k; } },
  slots: { inject(_n, fn) { fn(); }, register(o, C) { if (o.name === 'main') Main = C; return () => {}; } },
});

const SVG_TAGS = new Set(['svg','g','line','rect','text','polyline','polygon','path',
                          'circle','ellipse','title','defs','linearGradient','stop','tspan']);
const REACT_ATTR = { className: 'class', htmlFor: 'for' };
function esc(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function render(n) {
  if (n == null || n === false || n === true) return '';
  if (Array.isArray(n)) return n.map(render).join('');
  if (typeof n === 'string' || typeof n === 'number') return esc(n);
  if (typeof n !== 'object') return '';
  if (typeof n.type === 'function') {
    const C = n.type;
    const isClass = /^class\s/.test(Function.prototype.toString.call(C));
    try { return render(isClass ? new C(n.props ?? {}).render() : C(n.props ?? {})); }
    catch (e) { return '<div style="color:#ff5a5a">ERR: ' + esc(e.message) + '</div>'; }
  }
  if (n.type === 'FRAGMENT') return render(n.props.children);
  let attrs = '';
  for (const [k, v] of Object.entries(n.props ?? {})) {
    if (k === 'children' || v == null || k.startsWith('on') || k === 'key' || k === 'ref') continue;
    if (k === 'style' && typeof v === 'object') {
      attrs += ' style="' + esc(Object.entries(v).map(([a, b]) => a.replace(/([A-Z])/g,'-$1').toLowerCase() + ':' + b).join(';')) + '"';
      continue;
    }
    if (k === 'dangerouslySetInnerHTML') { continue; }
    const name = REACT_ATTR[k] ?? k;
    attrs += ' ' + name + '="' + esc(v) + '"';
  }
  let kids;
  if (n.props && n.props.dangerouslySetInnerHTML) {
    kids = n.props.dangerouslySetInnerHTML.__html || '';
  } else {
    kids = render(n.props?.children);
  }
  const tag = n.type;
  if (['br','img','input','hr'].includes(tag)) return '<' + tag + attrs + '>';
  return '<' + tag + attrs + '>' + kids + '</' + tag + '>';
}

hooks = []; cursor = 0;
let tree = Main({ t: (k) => k });
let guard = 0;
while (tree && typeof tree === 'object' && typeof tree.type === 'function' && guard < 14) {
  const C = tree.type;
  const isClass = /^class\s/.test(Function.prototype.toString.call(C));
  tree = isClass ? new C(tree.props ?? {}).render() : C(tree.props ?? {});
  guard += 1;
}
const html = render(tree);
const full = '<!doctype html><html lang="zh"><head><meta charset="utf-8"><style>' + p.css + '</style></head>'
  + '<body style="margin:0;background:#060a0f">' + html + '</body></html>';
writeFileSync(p.outPath, full, 'utf8');
console.log(JSON.stringify({ ok: true, len: html.length }));
"""


def main():
    import re

    client_path = OUT.parent / "client.js"
    client = client_path.read_text(encoding="utf-8")
    # 把默认 nav 临时改成 chat，渲染完还原
    patched = re.sub(r"const \[nav, setNav\] = React\.useState\('\w+'\)",
                     "const [nav, setNav] = React.useState('chat')", client, count=1)
    start = client.find("const CSS = MARKDOWN_CSS + `")
    end = client.find("`;", start)
    css = client[start + len("const CSS = MARKDOWN_CSS + `"):end]

    import subprocess as sp
    md = sp.run(["node", "--input-type=module", "-e",
                 "import('file:///C:/Users/zhuzhiqiang/works/quant-aiteam/ui/markdown.js')"
                 ".then(m => process.stdout.write(m.MARKDOWN_CSS))"],
                capture_output=True, text=True, encoding="utf-8", timeout=30)
    css = md.stdout + css

    desk = json.loads((OUT / "desk-fixture.json").read_text(encoding="utf-8"))
    # 加几条带 Markdown 的群聊消息
    desk["meeting"] = [
        {"by": "pm", "byName": "主理人", "at": "2026-12-12T15:57:00Z",
         "text": "## 今日复盘\n\n**结论**：不交易。\n\n- 风险预算已用完\n- 板块确认未通过\n\n> 明日重来"},
        {"by": "macro", "byName": "宏观分析师", "at": "2026-12-12T15:57:30Z",
         "text": "### 宏观研判（第 1/9 步）\n\n**数据源**：无实时行情，基于日线推断。\n\n| 项目 | 判断 |\n|---|---|\n| 市场环境 | 偏弱 |\n| 风险预算 | 20% |\n\n用 `python -m src.backtest` 可复核。"},
        {"by": "risk", "byName": "风控官", "at": "2026-12-12T15:58:00Z",
         "text": "**不同意动用剩余仓位。** 理由：\n\n1. 单票已占 24.6%，逼近 25% 上限\n2. 大盘缩量 8.2%\n\n---\n\n建议明日观察。"},
        {"by": "introspector", "byName": "自省官", "at": "2026-12-12T15:59:00Z",
         "text": "### 经验教训\n\n上一笔教训：\n\n```\n买入 2026-01-05 @1426\n跌破均线 2026-01-08 @1412.30\n```\n\n**动作**：跌破均线立即卖出，不再等止损。"},
    ]

    payload = {
        "desk": desk,
        "css": css,
        "chartUrl": "file:///C:/Users/zhuzhiqiang/works/quant-aiteam/ui/chart.js",
        "mdUrl": "file:///C:/Users/zhuzhiqiang/works/quant-aiteam/ui/markdown.js",
        "clientUrl": "file:///C:/Users/zhuzhiqiang/works/quant-aiteam/client.js",
        "outPath": str(OUT / "chat.html"),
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
        print(res.stderr[-1800:])
        return 1
    print(res.stdout.strip())
    return 0


if __name__ == "__main__":
    sys.exit(main())
