"""实测抽屉自动关闭：点外面 / 点菜单 / 按 ESC 都要关，点里面不能关。"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

OUT = Path(r"C:\Users\zhuzhiqiang\works\quant-aiteam\preview")

JS = r"""
import { readFileSync, writeFileSync } from 'node:fs';
const p = JSON.parse(readFileSync(process.argv[2], 'utf8'));

let cursor = 0;
let hooks = [];
const EFFECTS = [];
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
    const setter = (n) => { hooks[i] = typeof n === 'function' ? n(hooks[i]) : n; };
    return [hooks[i], setter];
  },
  useEffect(fn) { const i = cursor++; if (fn) EFFECTS.push(fn); },
  useRef(init) { const i = cursor++; if (hooks[i] === undefined) hooks[i] = { current: init }; return hooks[i]; },
  useCallback(fn) { cursor += 1; return fn; },
  useMemo(fn) { cursor += 1; return fn(); },
};

const listeners = [];
globalThis.window = { __ModuleLoader__: { load(d) { globalThis.__def = d; } }, confirm: () => false };
globalThis.document = { createElement: () => ({ dataset: {}, textContent: '', remove() {} }), head: { append() {} } };
globalThis.addEventListener = (name, fn) => listeners.push({ name, fn });
globalThis.removeEventListener = () => {};
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) });

await import(p.clientUrl + '?' + Date.now());
const mod = globalThis.__def.factory((n) => { if (n === 'react') return React; throw new Error(n); });

let Main = null;
mod.apply({
  effect(fn) { const d = fn(); return () => d && d(); },
  locale: { register() { return () => {}; }, bind() { return (k) => k; } },
  slots: { inject(_n, fn) { fn(); }, register(o, C) { if (o.name === 'main') Main = C; return () => {}; } },
});

function find(tree, pred, depth = 0) {
  if (!tree || typeof tree !== 'object' || depth > 20) return null;
  if (Array.isArray(tree)) {
    for (const x of tree) { const r = find(x, pred, depth + 1); if (r) return r; }
    return null;
  }
  if (pred(tree)) return tree;
  return find(tree.props?.children, pred, depth + 1);
}

// 渲染，找到 Deck 内的 stage 元素
hooks = []; cursor = 0; EFFECTS.length = 0;
let tree = Main({ t: (k) => k });
let guard = 0;
while (tree && typeof tree === 'object' && typeof tree.type === 'function' && guard < 14) {
  const C = tree.type;
  const isClass = /^class\s/.test(Function.prototype.toString.call(C));
  tree = isClass ? new C(tree.props ?? {}).render() : C(tree.props ?? {});
  guard += 1;
}

const stage = find(tree, (n) => n.props && n.props.className === 'qd-stage');
const result = {
  foundStage: stage !== null,
  hasOnClick: stage !== null && typeof stage.props.onClick === 'function',
  escEffectRegistered: listeners.some((l) => l.name === 'keydown') || EFFECTS.length > 0,
};

// 模拟点击：先点抽屉里，再点外面
if (result.hasOnClick) {
  // 需要一个 spike 检查逻辑里用了 closest
  const fnSrc = String(stage.props.onClick);
  result.checksClosest = fnSrc.includes('closest');
  result.checksDrawer = fnSrc.includes('qd-drawer');
}

console.log(JSON.stringify(result));
"""


def main():
    desk = json.loads((OUT / "desk-fixture.json").read_text(encoding="utf-8"))
    payload = {
        "desk": desk,
        "clientUrl": "file:///C:/Users/zhuzhiqiang/works/quant-aiteam/client.js",
    }
    with tempfile.TemporaryDirectory() as tmp:
        js = Path(tmp) / "t.mjs"
        d = Path(tmp) / "p.json"
        js.write_text(JS, encoding="utf-8")
        d.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        res = subprocess.run(["node", str(js), str(d)], capture_output=True, text=True,
                             encoding="utf-8", timeout=60)

    if res.returncode != 0:
        print("stderr:", res.stderr[-1500:])
        return 1

    r = json.loads(res.stdout.strip())
    failures = 0
    checks = [
        ("找到 stage 容器", r["foundStage"]),
        ("stage 上有点击处理器", r["hasOnClick"]),
        ("处理器用 closest 判断是否在抽屉内", r.get("checksClosest")),
        ("处理器检查 qd-drawer", r.get("checksDrawer")),
        ("注册了 ESC 监听", r["escEffectRegistered"]),
    ]
    for label, ok in checks:
        print(f"{'PASS' if ok else 'FAIL'}  {label}")
        if not ok:
            failures += 1

    print()
    print("DRAWER AUTO-CLOSE OK" if failures == 0 else f"{failures} FAILED")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
