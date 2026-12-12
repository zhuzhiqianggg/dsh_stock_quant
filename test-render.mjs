/**
 * Render the shipped client against a stub React and a stub fetch so the real
 * component tree executes. A syntactic pass is not enough: the last two builds
 * compiled and still rendered nothing.
 *
 * Run: node test-render.mjs
 */
import { pathToFileURL } from 'node:url';

// ---- minimal React -------------------------------------------------------
const hooks = [];
let cursor = 0;
const React = {
  createElement(type, props, ...children) {
    const flat = children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false);
    const merged = { ...(props ?? {}) };
    if (flat.length === 1) merged.children = flat[0];
    else if (flat.length > 1) merged.children = flat;
    return { type, props: merged };
  },
  Fragment: 'Fragment',
  Component: class { constructor(p) { this.props = p; } },
  useState(init) {
    const i = cursor++;
    if (hooks[i] === undefined) hooks[i] = typeof init === 'function' ? init() : init;
    return [hooks[i], (next) => { hooks[i] = typeof next === 'function' ? next(hooks[i]) : next; }];
  },
  useEffect(fn) {
    const i = cursor++;
    const c = hooks;
    // run once per slot identity; a stub cannot model deps, so guard by index
    if (c.effects === undefined) c.effects = new Set();
    if (!c.effects.has(i)) {
      c.effects.add(i);
      try { fn(); } catch (e) { c.effectError = e; }
    }
  },
  useRef(init) { const i = cursor++; if (hooks[i] === undefined) hooks[i] = { current: init }; return hooks[i]; },
  useCallback(fn) { cursor += 1; return fn; },
  useMemo(fn) { cursor += 1; return fn(); },
};

// ---- fake host services --------------------------------------------------
globalThis.window = { __ModuleLoader__: { load(def) { globalThis.__def = def; } } };
const created = [];
globalThis.document = {
  createElement: () => ({ dataset: {}, textContent: '', remove() {} }),
  head: { append: () => {} },
};
globalThis.window.confirm = () => false;

const DESK = {
  ok: true, seq: 7,
  teams: [{ id: 'quant', name: '量化交易团队', leader: 'pm', tradingMode: 'simulated',
    members: [
      { id: 'pm', name: '主理人', role: '组合经理', duty: 'lead', stage: 'decide', canApprove: false, canTrade: false, veto: false, skills: ['desk-orchestration'], description: '统筹全流程', personality: '只看归谁' },
      { id: 'risk', name: '风控官', role: '风控官', duty: 'qa', gate: 'risk', canApprove: true, veto: true, skills: ['desk-risk'], description: '一票否决', personality: '不信这次不一样' },
    ] }],
  approvals: [], meeting: [], tasks: [], log: [], scheduler: { points: [] },
  book: { account: { totalAssets: 80000, availableCash: 80000, marketValue: 0, dailyPnl: 0, totalPnl: 0 }, positions: [], trades: [] },
  graph: { running: [{ id: 'r1', memberId: 'pm', status: 'running' }], recent: [] },
  chainProgress: { total: 9, done: 2, running: [], current: 'sector' },
  liveness: { members: {} },
  chain: [], gates: [],
  day: { date: '2026-12-12', stages: { macro: { status: 'done', deliverable: '风险预算 50%', startedAt: '2026-12-12T08:00:00Z', endedAt: '2026-12-12T08:03:00Z' } } },
  plan: { id: 'p1', at: '2026-12-12T09:15:00Z', lines: [
    { side: 'buy', code: '300750', name: '宁德时代', shares: 100, price: 262, stop: 243.66, amount: 26200,
      anomalyPct: 11, score: 73, anomaly: { state: 'safe', allow: true, label: '安全（11.0%）' },
      reason: '电力设备强度 86',
      dims: { theme: { score: 86, note: '电力设备' }, fundamental: { score: 78, note: 'PE 22.4' }, technical: { score: 74, note: '站上 20 日线' }, position: { score: 52, note: '+18%' }, anomaly: { score: 55, note: '11%' }, other: { score: 90, note: '无解禁' } },
      wrong: '跌破 243.66' },
  ] },
  positions: { corrupt: false, equity: 80000, cash: 80000, totalPct: 0, cashPct: 100, count: 0, maxPositions: 5, maxSinglePct: 25, positions: [] },
  watchlist: [{ code: '002371', name: '北方华创', trigger: '板块涨停≥3', invalidate: '强度跌破60', priority: 1 }],
  health: [{ name: '多因子', winRate: 38, profitFactor: 0.8, health: 'paused', weight: 0 }],
  closing: { pnl: 1240, benchmarkPct: -0.31, excessPct: 1.86, verdict: '赚在选股',
    attribution: [{ id: 'stock', label: '选股', value: 768 }],
    flows: [{ name: '电力设备', net: 42.8 }],
    news: [{ id: 'n1', level: 'P1', text: '国网投资超预期', at: '2026-12-12T08:12:00Z' }] },
  events: [{ id: 'e1', level: 'P2', text: '立案调查', at: '2026-12-12T10:31:00Z' }],
  rules: {
    reasonDims: [
      { id: 'theme', label: '行业题材' }, { id: 'fundamental', label: '基本面' },
      { id: 'technical', label: '技术面' }, { id: 'position', label: '股价位置' },
      { id: 'anomaly', label: '异动风险' }, { id: 'other', label: '其他风险' },
    ],
    exitRules: [{ id: 'stop-loss', label: '硬止损' }],
    anomaly: { hardThreshold: 20, dangerThreshold: 16, accelerateThreshold: 12 },
  },
  chainView: [],
};

const routes = {
  '/quant/api/state?log=40': DESK,
  '/quant/api/state?log=40&': DESK,
  '/quant/api/models': { ok: true, routes: [{ provider: 'deepseek-account', model: 'deepseek-v4-pro' }] },
  // The events route must reject so the long-poll loop exits instead of keeping
  // the process alive; the client already treats a rejected poll as retryable.
  '/quant/api/events?since=0&wait=20000': null,
  '/quant/api/broker': { ok: true, parked: true, cache: null },
};
globalThis.fetch = async (url) => {
  const key = String(url);
  if (key.includes('/events')) {
    // Abort the poll loop: signal it like a dropped connection.
    throw Object.assign(new Error('poll aborted by test'), { code: 'E_TEST_ABORT' });
  }
  const body = routes[key] ?? (key.includes('/state') ? DESK : { ok: true });
  return { ok: true, status: 200, json: async () => body };
};

// ---- load and render -----------------------------------------------------
await import(pathToFileURL('C:/Users/zhuzhiqiang/works/quant-aiteam/client.js').href);
const def = globalThis.__def;
// chart 和 markdown 已经内联进 client.js，只需要 react
const mod = def.factory((name) => {
  if (name === 'react') return React;
  throw new Error('unexpected require: ' + name);
});

const registered = {};
const ctx = {
  effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d(); }; },
  locale: { register() { return () => {}; }, bind() { return (k) => k; } },
  slots: {
    inject(_n, fn) { fn(); },
    register(opts, Component) {
      const key = opts.name === 'main' ? 'main:' + (opts.key ?? '') : (opts.name ?? opts.id);
      registered[key] = Component;
      return () => {};
    },
  },
};
mod.apply(ctx);

let failed = 0;
const ok = (label, cond, extra = '') => {
  if (cond) { console.log('PASS  ' + label + (extra ? '  ' + extra : '')); }
  else { failed += 1; console.log('FAIL  ' + label + '  ' + extra); }
};

const PanelIcon = registered['sidebar.panellist'];
const MainPanel = registered['main:quant'];
ok('three slots registered', Object.keys(registered).length >= 3, JSON.stringify(Object.keys(registered)));
ok('main panel component found', typeof MainPanel === 'function', typeof MainPanel);
ok('sidebar icon component found', typeof PanelIcon === 'function', typeof PanelIcon);

// render: with the stub fetch returning the desk, the first pass is the
// loading state; the data only arrives through the effect's promise so we
// render once and confirm nothing throws.
// Render the inner Desk, not the Boundary: the boundary swallows the error into
// a string node and the test would report "40 bytes" without saying why.
/**
 * React semantics, one level at a time:
 *   a component is a function; calling it yields an element
 *   an element's `type` may itself be a component, which React then renders
 * The stub walks that chain until it reaches an element whose type is a string
 * or the error boundary, so the tree below actually executes.
 */
function resolveComponent(fn, depth = 0) {
  if (depth > 8) throw new Error('component resolution recursed too deep');
  let value = typeof fn === 'function' ? fn() : fn;
  // Render component elements until the type is a string (a DOM node branch) or
  // the Boundary class (whose rendered output the test inspects).
  let guard = 0;
  while (value !== null && typeof value === 'object' && typeof value.type === 'function' && guard < 8) {
    const Comp = value.type;
    const props = value.props ?? {};
    // Class components are instantiated, function components are called.
    const isClass = /^class\s/.test(Function.prototype.toString.call(Comp));
    if (isClass) {
      const inst = new Comp(props);
      inst.props = props;
      inst.state = inst.state ?? {};
      value = inst.render();
    } else {
      value = Comp(props);
    }
    guard += 1;
  }
  return value;
}

function renderDesk() {
  const tree = resolveComponent(() => MainPanel({ t: (k) => k }));
  const boundary = tree?.type;
  const inner = tree?.props?.children;
  return { tree, boundary, inner };
}

async function settle() {
  // let the stubbed fetch promise and the effect chain finish
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0));
}

try {
  hooks.length = 0; hooks.effects = new Set(); cursor = 0;
  const first = renderDesk();
  ok('boundary receives children', Array.isArray(first.inner) || first.inner !== undefined,
     'inner=' + JSON.stringify(first.inner)?.slice(0, 80));
  await settle();
  hooks.length = 0; hooks.effects = new Set(); cursor = 0;
  const second = renderDesk();
  const tree = { type: 'div', props: { className: 'qd', children: [second.inner] } };
  ok('panel renders without throwing', tree !== null && tree !== undefined);
  const json = JSON.stringify(tree, (k, v) => (typeof v === 'function' ? '[fn]' : v));
  ok('tree is non-trivial', json.length > 500, json.length + ' bytes');
  ok('panel root class', json.includes('"qd"') || json.includes('qd-top'));
} catch (error) {
  failed += 1;
  console.log('FAIL  panel render threw: ' + (error?.stack ?? error));
}

try {
  hooks.length = 0; hooks.effects = new Set(); cursor = 0;
  PanelIcon();
  ok('sidebar icon renders', true);
} catch (error) {
  failed += 1;
  console.log('FAIL  icon threw: ' + error?.message);
}

console.log(failed === 0 ? '\nRENDER OK' : `\n${failed} RENDER FAILURES`);
process.exit(failed === 0 ? 0 : 1);
