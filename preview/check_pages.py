"""逐个页面核对（改用最直接的办法）：临时改默认 nav，渲染一次，还原。

绕开在测试里模拟 useState 索引的问题——直接改源码里的初始值，
渲染完再改回来。虽然笨，但结论可靠。
"""
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent
CLIENT = ROOT / "client.js"
OUT = ROOT / "preview"

JS = r"""
import { readFileSync } from 'node:fs';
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
globalThis.fetch = async (url) => {
  const k = String(url);
  if (k.includes('/events')) throw new Error('abort');
  if (k.includes('/feed/signals')) return { ok: true, status: 200, json: async () => p.signals };
  if (k.includes('/watch')) return { ok: true, status: 200, json: async () => p.watch };
  if (k.includes('/models')) return { ok: true, status: 200, json: async () => ({ ok: true, routes: [] }) };
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

await import(p.chartUrl);
await import(p.clientUrl + '?' + Date.now());
const mod = globalThis.__def.factory((n) => { if (n === 'react') return React; throw new Error(n); });

let Main = null;
mod.apply({
  effect(fn) { const d = fn(); return () => d && d(); },
  locale: { register() { return () => {}; }, bind() { return (k) => k; } },
  slots: {
    inject(_n, fn) { fn(); },
    register(o, C) { if (o.name === 'main') Main = C; return () => {}; },
  },
});

function textOf(n) {
  if (n == null || n === false || n === true) return '';
  if (Array.isArray(n)) return n.map(textOf).join(' ');
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (typeof n !== 'object') return '';
  if (typeof n.type === 'function') {
    const C = n.type;
    const isClass = /^class\s/.test(Function.prototype.toString.call(C));
    try { return textOf(isClass ? new C(n.props ?? {}).render() : C(n.props ?? {})); }
    catch (e) { return 'ERR:' + e.message; }
  }
  if (n.type === 'FRAGMENT') return textOf(n.props.children);
  return textOf(n.props?.children);
}

hooks = []; cursor = 0;
let tree = Main({ t: (k) => k });
let guard = 0;
while (tree && typeof tree === 'object' && typeof tree.type === 'function' && guard < 20) {
  const C = tree.type;
  const isClass = /^class\s/.test(Function.prototype.toString.call(C));
  try { tree = isClass ? new C(tree.props ?? {}).render() : C(tree.props ?? {}); }
  catch (e) { tree = { type: 'div', props: { children: 'ERR: ' + e.message } }; break; }
  guard += 1;
}
const text = textOf(tree).replace(/\s+/g, ' ').trim();
console.log(JSON.stringify({ len: text.length, text: text.slice(0, 400) }));
"""

PAGES = [
    ("flow", "主流程图"),
    ("watch", "盯盘台"),
    ("book", "持仓与账本"),
    ("orders", "委托与成交"),
    ("events", "事件流"),
    ("chat", "群聊"),
    ("team", "成员与配置"),
    ("rules", "规则与阈值"),
]


def main():
    desk = json.loads((OUT / "desk-fixture.json").read_text(encoding="utf-8"))
    payload = {
        "desk": desk,
        "watch": {"ok": True, "feedUp": True,
                  "summary": {"holding": 1, "planned": 1, "tomorrow": 0, "total": 2},
                  "items": [{"group": "holding", "code": "600519", "name": "贵州茅台", "shares": 100,
                             "cost": 1600, "price": 1542, "stale": False, "pnlPct": -3.6}],
                  "actionable": [], "blocked": [], "cash": 0, "positionCount": 1, "maxPositions": 5},
        "signals": {"ok": True, "code": "600519", "name": "贵州茅台", "count": 0,
                    "series": [], "signals": []},
        "chartUrl": "file:///C:/Users/zhuzhiqiang/works/quant-aiteam/ui/chart.js",
        "clientUrl": "file:///C:/Users/zhuzhiqiang/works/quant-aiteam/client.js",
    }

    original = CLIENT.read_text(encoding="utf-8")
    pattern = re.compile(r"const \[nav, setNav\] = React\.useState\('(\w+)'\)")
    match = pattern.search(original)
    if match is None:
        print("找不到 nav 的初始值")
        return 1

    results = []
    try:
        for nav_id, label in PAGES:
            patched = pattern.sub(f"const [nav, setNav] = React.useState('{nav_id}')", original, count=1)
            CLIENT.write_text(patched, encoding="utf-8")

            with tempfile.TemporaryDirectory() as tmp:
                js = Path(tmp) / "c.mjs"
                d = Path(tmp) / "p.json"
                js.write_text(JS, encoding="utf-8")
                d.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
                res = subprocess.run(["node", str(js), str(d)], capture_output=True,
                                     text=True, encoding="utf-8", timeout=60)
            if res.returncode != 0:
                results.append((nav_id, label, 0, res.stderr.strip()[-120:]))
                continue
            info = json.loads(res.stdout.strip())
            results.append((nav_id, label, info["len"], info["text"]))
    finally:
        CLIENT.write_text(original, encoding="utf-8")
        print("client.js 已还原\n")

    failures = 0
    print(f"{'页面':<12}{'字符':>7}  内容预览")
    print("-" * 78)
    for nav_id, label, length, text in results:
        if length < 60:
            failures += 1
            mark = "FAIL"
        else:
            mark = "OK  "
        print(f"{mark} {label:<8}{length:>7}  {text[:44]}")

    print()
    print("ALL PAGES HAVE CONTENT" if failures == 0 else f"{failures} 个页面内容过少")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
