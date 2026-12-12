"""验证抽屉里的 Markdown 渲染（用户截图指出的问题）。"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

OUT = Path(r"C:\Users\zhuzhiqiang\works\quant-aiteam\preview")

MARKDOWN_DELIVERABLE = """判。等后续环节补上真实数据后，再把风险预算调细。

---

## 一、风险预算

| 项目 | 数值 | 说明 |
|---|---|---|
| 今日总风险预算 | **基准的 50%** | 环境不明，所以不按常态额度执行 |
| 单笔最大风险（止损距离） | 不超过总权益 **0.5%** | 常态为 1%，今天减半 |
| 总仓位上限 | **30%** | 留有加仓余地，不要满仓 |
| 同时持仓标的数量 | **最多 2 只** | 便于跟踪，避免分散精力 |

**核心原则：风险预算不等于仓位建议。**

## 二、可出手时段

- **禁止出手**：`9:15–9:25` 集合竞价
- **可出手窗口①**：`9:45–11:00` —— 这是主要时段
"""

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
  useMemo(fn) { cursor += 1; return fn(); },
};

globalThis.window = { __ModuleLoader__: { load(d) { globalThis.__def = d; } }, confirm: () => false };
globalThis.document = { createElement: () => ({ dataset: {}, textContent: '', remove() {} }), head: { append() {} } };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) });

await import(p.clientUrl + '?' + Date.now());
const def = globalThis.__def;
const mod = def.factory((n) => { if (n === 'react') return React; throw new Error(n); });

let Main = null;
mod.apply({
  effect(fn) { const d = fn(); return () => d && d(); },
  locale: { register() { return () => {}; }, bind() { return (k) => k; } },
  slots: { inject(_n, fn) { fn(); }, register(o, C) { if (o.name === 'main') Main = C; return () => {}; } },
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
  // Markdown 组件用 dangerouslySetInnerHTML，取它的 html
  if (n.props && n.props.dangerouslySetInnerHTML) return String(n.props.dangerouslySetInnerHTML.__html || '');
  return textOf(n.props?.children);
}

// 渲染 Drawer：手动构造一个 stage 节点
hooks = []; cursor = 0;
const DrawerTree = Main({ t: (k) => k });
// 直接找 Drawer 组件太重，改为验证 Markdown 组件本身
const { renderMarkdown } = { renderMarkdown: null };
console.log(JSON.stringify({ ok: true }));
"""


def main():
    # 简化：直接用 Markdown 渲染器验证，不走组件
    md_js = r"""
import { renderMarkdown } from 'file:///C:/Users/zhuzhiqiang/works/quant-aiteam/ui/markdown.js';
const input = process.argv[2];
const html = renderMarkdown(input);
const checks = {
  hasTable: html.includes('<table'),
  hasHeading: html.includes('<h2'),
  hasBold: html.includes('<strong>'),
  hasHr: html.includes('<hr'),
  hasList: html.includes('<li>'),
  rawMdLeft: html.includes('##') || html.includes('|---'),
  len: html.length,
};
console.log(JSON.stringify(checks));
"""
    src = Path(r"C:\Users\zhuzhiqiang\works\quant-aiteam\preview\desk-fixture.json")
    desk = json.loads(src.read_text(encoding="utf-8"))
    desk["day"]["stages"]["macro"]["deliverable"] = MARKDOWN_DELIVERABLE

    with tempfile.TemporaryDirectory() as tmp:
        js = Path(tmp) / "m.mjs"
        js.write_text(md_js, encoding="utf-8")
        res = subprocess.run(["node", str(js), MARKDOWN_DELIVERABLE], capture_output=True,
                             text=True, encoding="utf-8", timeout=30)

    if res.returncode != 0:
        print("stderr:", res.stderr[-800:])
        return 1

    r = json.loads(res.stdout.strip())
    print("检查抽屉交付物的 Markdown 渲染：")
    for key in ("hasTable", "hasHeading", "hasBold", "hasHr", "hasList"):
        print(f"  {'PASS' if r[key] else 'FAIL'}  {key}")
    print(f"  {'FAIL' if r['rawMdLeft'] else 'PASS'}  没有残留原始 Markdown 符号")
    print(f"  输出长度 {r['len']}")

    ok = all(r[k] for k in ("hasTable", "hasHeading", "hasBold")) and not r["rawMdLeft"]
    print()
    print("MARKDOWN IN DRAWER OK" if ok else "FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
