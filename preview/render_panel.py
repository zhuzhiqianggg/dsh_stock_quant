"""把插件真实渲染成 HTML，然后截图看。

浏览器进不了 DSH 界面（需要会话凭证），但可以把插件组件树渲染出来，
放进一个静态页面——这能客观回答"插件页面是不是坏的"。

用假 React 执行组件树，把 vnode 转成真实 DOM 元素，写出完整 HTML。
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

OUT = Path(__file__).resolve().parent.parent / "preview"

# 一份完整的 state，结构与 /quant/api/state 一致
DESK = {
    "ok": True, "seq": 9,
    "teams": [{
        "id": "quant", "name": "量化交易团队", "tradingMode": "simulated",
        "members": [
            {"id": "pm", "name": "主理人", "role": "组合经理", "stage": "decide",
             "skills": ["desk-orchestration"], "description": "统筹全流程", "personality": "只看归谁"},
            {"id": "risk", "name": "风控官", "role": "风控官", "gate": "risk",
             "canApprove": True, "veto": True, "skills": ["desk-risk"],
             "description": "一票否决", "personality": "不信这次不一样"},
        ],
    }],
    "approvals": [], "meeting": [], "tasks": [], "log": [], "scheduler": {"points": []},
    "book": {"account": {"totalAssets": 80000, "availableCash": 80000, "marketValue": 0,
                         "dailyPnl": 1240, "totalPnl": 1240}, "positions": [], "trades": []},
    "graph": {"running": [], "recent": []},
    "chainProgress": {"total": 9, "done": 3, "running": [], "current": "screen"},
    "liveness": {"members": {}}, "chain": [], "gates": [],
    "day": {"date": "2026-12-12", "stages": {
        "macro": {"status": "done", "deliverable": "风险预算 50%，可交易时段 09:35-14:45"},
        "theme": {"status": "done", "deliverable": "电力设备 / 半导体 / 低空经济"},
        "sector": {"status": "running", "startedAt": "2026-12-12T08:35:00Z"},
    }},
    "plan": {"id": "p1", "at": "2026-12-12T09:15:00Z", "lines": [
        {"side": "buy", "code": "300750", "name": "宁德时代", "shares": 100, "price": 206.34,
         "stop": 191.9, "amount": 20634, "anomalyPct": 4, "score": 73,
         "anomaly": {"state": "safe", "allow": True, "label": "安全（4.0%）"},
         "reason": "电力设备强度 86，板块第 2 天",
         "dims": {"theme": {"score": 86, "note": "电力设备 · 强度 86"},
                  "fundamental": {"score": 78, "note": "PE 22.4（行业 68 分位）"},
                  "technical": {"score": 74, "note": "站上 20 日线 · 失效 191.90"},
                  "position": {"score": 52, "note": "启动至今 +18%"},
                  "anomaly": {"score": 55, "note": "3 日累计 4% · 安全"},
                  "other": {"score": 90, "note": "无解禁 · 质押 0%"}},
         "wrong": "跌破 191.90 说明板块已转弱"},
    ]},
    "positions": {"corrupt": False, "equity": 80000, "cash": 80000, "totalPct": 0,
                  "cashPct": 100, "count": 0, "maxPositions": 5, "maxSinglePct": 25, "positions": []},
    "watchlist": [{"code": "601012", "name": "隆基绿能", "trigger": "放量站上 19.20",
                   "invalidate": "跌破 17.11", "priority": 1}],
    "health": [{"name": "板块轮动", "winRate": 62, "profitFactor": 1.9, "health": "ok", "weight": 1},
               {"name": "多因子", "winRate": 38, "profitFactor": 0.8, "health": "paused", "weight": 0}],
    "closing": {"pnl": 1240, "benchmarkPct": -0.31, "excessPct": 1.86, "verdict": "赚在选股，不在择时",
                "attribution": [{"id": "stock", "label": "选股", "value": 768},
                                {"id": "timing", "label": "择时", "value": 260}],
                "flows": [{"name": "电力设备", "net": 42.8}, {"name": "白酒", "net": -11.6}],
                "news": [{"id": "n1", "level": "P1", "text": "国网投资计划超预期 12%",
                          "at": "2026-12-12T08:12:00Z"}]},
    "events": [{"id": "e1", "level": "P2", "text": "立案调查", "at": "2026-12-12T10:31:00Z"}],
    "rules": {"reasonDims": [{"id": "theme", "label": "行业题材"}, {"id": "fundamental", "label": "基本面"},
                             {"id": "technical", "label": "技术面"}, {"id": "position", "label": "股价位置"},
                             {"id": "anomaly", "label": "异动风险"}, {"id": "other", "label": "其他风险"}],
              "exitRules": [], "anomaly": {"dangerThreshold": 16}},
}

WATCH = {
    "ok": True, "feedUp": True, "quotesNote": None,
    "summary": {"holding": 1, "planned": 1, "tomorrow": 1, "total": 3},
    "items": [
        {"group": "holding", "code": "600519", "name": "贵州茅台", "shares": 100, "cost": 1600.0,
         "price": 1542.0, "stale": False, "pnlPct": -3.63},
        {"group": "planned", "code": "300750", "name": "宁德时代", "shares": 100, "cost": 0,
         "price": 206.34, "stale": False, "targetPrice": 206.34, "anomalyPct": 4},
        {"group": "tomorrow", "code": "601012", "name": "隆基绿能", "shares": 0, "cost": 0,
         "price": 10.55, "stale": False, "trigger": "放量站上 19.20", "invalidate": "跌破 17.11"},
    ],
    "actionable": [{"code": "300750", "name": "宁德时代", "side": "buy", "action": "开仓",
                    "shares": 100, "price": 206.34, "rule": "B1",
                    "reason": "上穿 MA20（198.50），量比 1.83"}],
    "blocked": [],
    "cash": 60000, "positionCount": 1, "maxPositions": 5,
}

SIGNALS = {
    "ok": True, "code": "600519", "name": "贵州茅台", "count": 60,
    "position": None,
    "series": [
        {"date": f"2026-09-{i + 1:02d}", "open": 1500 + i * 2, "high": 1510 + i * 2,
         "low": 1490 + i * 2, "close": 1505 + i * 2, "volume": 3000000 + i * 10000,
         "ma5": 1502 + i * 2, "ma10": 1498 + i * 2, "ma20": 1490 + i * 2, "ma60": 1470 + i * 2,
         "volumeRatio": 1.2, "deviation3d": 1.5, "limit": None}
        for i in range(30)
    ],
    "signals": [
        {"kind": "B1", "side": "buy", "date": "2026-09-10", "price": 1523.0,
         "reason": "上穿 MA20，量比 2.1", "detail": {}},
        {"kind": "S1", "side": "sell", "date": "2026-09-20", "price": 1544.0,
         "reason": "硬止损 -7%", "detail": {}},
    ],
}

JS = r"""
import { readFileSync, writeFileSync } from 'node:fs';

const payload = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const { desk, watch, signals, css, outPath } = payload;

// ---- 最小 React ----
const hooks = [];
let cursor = 0;
const React = {
  createElement(type, props, ...children) {
    const flat = children.flat(Infinity).filter((c) => c != null && c !== false);
    const merged = Object.assign({}, props ?? {});
    if (flat.length === 1) merged.children = flat[0];
    else if (flat.length > 1) merged.children = flat;
    return { type, props: merged };
  },
  Fragment: 'FRAGMENT',
  Component: class {
    constructor(p) { this.props = p; this.state = {}; }
    setState(s) { Object.assign(this.state, s); }
  },
  useState(init) {
    const i = cursor++;
    if (hooks[i] === undefined) {
      // 第一次渲染时，useDesk 的 state 直接给"已就绪"，跳过加载态
      if (i === 0 && globalThis.__PRESEED__) hooks[i] = globalThis.__PRESEED__;
      else hooks[i] = typeof init === 'function' ? init() : init;
    }
    return [hooks[i], (n) => { hooks[i] = typeof n === 'function' ? n(hooks[i]) : n; }];
  },
  useEffect(fn) { cursor += 1; },
  useRef(init) { const i = cursor++; if (hooks[i] === undefined) hooks[i] = { current: init }; return hooks[i]; },
  useCallback(fn) { cursor += 1; return fn; },
};

// ---- 假 fetch ----
const ROUTES = {
  '/quant/api/state?log=40': desk,
  '/quant/api/watch': watch,
  '/quant/api/models': { ok: true, routes: [] },
};

globalThis.window = { __ModuleLoader__: { load(def) { globalThis.__def = def; } }, confirm: () => false };
const styleTag = { dataset: {}, textContent: '', remove() {} };
globalThis.document = {
  createElement: () => styleTag,
  head: { append() {} },
};
// 让 fetch 同步返回：渲染前把数据准备好，否则只能渲染出"加载中"
const STATE_HOOK = { phase: 'ready', data: desk, error: null };
globalThis.__PRESEED__ = STATE_HOOK;

globalThis.fetch = async (url) => {
  const key = String(url);
  if (key.includes('/events')) throw new Error('poll aborted');
  if (key.includes('/feed/signals')) {
    return { ok: true, status: 200, json: async () => signals };
  }
  const body = ROUTES[key] ?? { ok: true };
  return { ok: true, status: 200, json: async () => body };
};

await import(payload.chartUrl);
const clientPath = payload.clientUrl;
globalThis.__def = null;
await import(clientPath + '?' + Date.now());
const def = globalThis.__def;

const mod = def.factory((name) => {
  if (name === 'react') return React;
  throw new Error('unexpected require: ' + name);
});

const registered = {};
mod.apply({
  effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d(); }; },
  locale: { register() { return () => {}; }, bind() { return (k) => k; } },
  slots: {
    inject(_n, fn) { fn(); },
    register(opts, Component) {
      const key = opts.name === 'main' ? 'main' : (opts.name ?? opts.id);
      registered[key] = Component;
      return () => {};
    },
  },
});

// ---- 渲染到字符串 ----
const SVG_CAMEL = new Set(['viewBox', 'preserveAspectRatio', 'gradientUnits', 'gradientTransform']);
const SVG_TAGS = new Set(['svg', 'g', 'line', 'rect', 'text', 'polyline', 'polygon', 'path',
                          'circle', 'ellipse', 'title', 'defs', 'linearGradient', 'stop', 'tspan']);

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function render(n) {
  if (n == null || n === false || n === true) return '';
  if (Array.isArray(n)) return n.map(render).join('');
  if (typeof n === 'string' || typeof n === 'number') return esc(n);
  if (typeof n !== 'object') return '';
  if (typeof n.type === 'function') {
    const C = n.type;
    const isClass = /^class\s/.test(Function.prototype.toString.call(C));
    try {
      if (isClass) {
        const inst = new C(n.props ?? {});
        inst.props = n.props ?? {};
        return render(inst.render());
      }
      return render(C(n.props ?? {}));
    } catch (e) {
      return '<div style="color:#ff5a5a;padding:8px">RENDER ERROR: ' + esc(e.message) + '</div>';
    }
  }
  if (n.type === 'FRAGMENT') return render(n.props.children);

  const tag = n.type;
  const isSvg = SVG_TAGS.has(tag);
  let attrs = '';
  for (const [k, v] of Object.entries(n.props ?? {})) {
    if (k === 'children' || v == null) continue;
    if (k === 'style' && typeof v === 'object') {
      const cssText = Object.entries(v).map(([p, val]) =>
        p.replace(/([A-Z])/g, '-$1').toLowerCase() + ':' + val).join(';');
      attrs += ` style="${esc(cssText)}"`;
      continue;
    }
    if (k.startsWith('on')) continue;           // 事件在静态渲染里无意义
    if (k === 'key' || k === 'ref') continue;   // React 内部属性
    // className -> class：这是 HTML 属性名映射，不是 camelCase 转 kebab
    const REACT_ATTR = { className: 'class', htmlFor: 'for', tabIndex: 'tabindex' };
    const name = REACT_ATTR[k] ?? (SVG_CAMEL.has(k) ? k : k.replace(/([A-Z])/g, '-$1').toLowerCase());
    attrs += ` ${name}="${esc(v)}"`;
  }
  void isSvg;
  const kids = render(n.props?.children);
  if (['br', 'img', 'input', 'hr'].includes(tag)) return `<${tag}${attrs}>`;
  return `<${tag}${attrs}>${kids}</${tag}>`;
}

function renderPanel(fn) {
  hooks.length = 0;
  hooks.effects = new Set();
  cursor = 0;
  let tree = fn({ t: (k) => k });
  let guard = 0;
  while (tree && typeof tree === 'object' && typeof tree.type === 'function' && guard < 10) {
    const C = tree.type;
    const isClass = /^class\s/.test(Function.prototype.toString.call(C));
    tree = isClass ? new C(tree.props ?? {}).render() : C(tree.props ?? {});
    guard += 1;
  }
  return render(tree);
}

const Panel = registered['main'];
const body = renderPanel(Panel);

writeFileSync(outPath, `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<title>quant team panel</title><style>${css}</style></head>
<body style="margin:0;background:#060a0f">${body}</body></html>`, 'utf8');

console.log(JSON.stringify({ ok: true, length: body.length, out: outPath }));
"""


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    # 从 client.js 里抽出 CSS
    client = Path(r"C:\Users\zhuzhiqiang\works\quant-aiteam\client.js").read_text(encoding="utf-8")
    start = client.find("const CSS = `")
    end = client.find("`;", start)
    css = client[start + len("const CSS = `"):end]

    payload = {
        "desk": DESK,
        "watch": WATCH,
        "signals": SIGNALS,
        "css": css,
        "chartUrl": "file:///C:/Users/zhuzhiqiang/works/quant-aiteam/ui/chart.js",
        "clientUrl": "file:///C:/Users/zhuzhiqiang/works/quant-aiteam/client.js",
        "outPath": str(OUT / "panel.html"),
    }

    with tempfile.TemporaryDirectory() as tmp:
        js = Path(tmp) / "render.mjs"
        data = Path(tmp) / "payload.json"
        js.write_text(JS, encoding="utf-8")
        data.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        result = subprocess.run(["node", str(js), str(data)],
                                capture_output=True, text=True, encoding="utf-8", timeout=90)

    if result.returncode != 0:
        print("stdout:", result.stdout[-2000:])
        print("stderr:", result.stderr[-2500:])
        return 1

    print(result.stdout.strip())
    return 0


if __name__ == "__main__":
    sys.exit(main())
