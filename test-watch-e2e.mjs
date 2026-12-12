/**
 * /quant/api/watch 端到端测试。
 *
 * 起假宿主拿真实路由，喂一份持仓 + 计划 + 明日清单，
 * 验证盯盘列表和决策建议都能正确产出。
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const mod = await import(pathToFileURL('C:/Users/zhuzhiqiang/works/quant-aiteam/index.js').href);
const deskDir = mkdtempSync(join(tmpdir(), 'qdesk-watch-'));
let route = null;
const ctx = {
  webServer: { register(o) { route = o; return () => {}; } },
  tools: { register() { return () => {}; } },
  effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d(); }; },
  get() { return undefined; },
  on() { return () => {}; },
};
mod.apply(ctx, { deskDir });

function call(method, path, body) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      setHeader() {},
      end(p) { resolve({ status: this.statusCode, body: p === '' ? null : JSON.parse(p) }); },
    };
    const req = {
      method, url: path, headers: {},
      async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(JSON.stringify(body)); },
    };
    Promise.resolve(route.handler(req, res, { signal: { aborted: false } })).catch(reject);
  });
}

let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => {
  if (cond) { pass += 1; console.log('PASS  ' + label + (extra ? '  ' + extra : '')); }
  else { fail += 1; console.log('FAIL  ' + label + '  ' + extra); }
};

// 空库：应该返回空列表而不是报错
let r = await call('GET', '/quant/api/watch');
ok('空库也能返回', r.status === 200 && r.body.ok === true);
ok('空库时 total=0', r.body.summary?.total === 0, String(r.body.summary?.total));

// 灌入一笔亏损 8% 的持仓（应触发止损）
r = await call('POST', '/quant/api/command', {
  type: 'book/filled',
  payload: { fill: { code: '300033', name: '同花顺', side: 'buy', shares: 100, price: 210 } },
});
ok('建仓成功', r.body.ok === true, JSON.stringify(r.body.code ?? ''));

// 计划里放一个异动超标的候选
r = await call('POST', '/quant/api/command', {
  type: 'plan/published',
  payload: {
    plan: {
      id: 'p-watch', at: new Date().toISOString(),
      lines: [
        { side: 'buy', code: '601012', name: '隆基绿能', shares: 100, price: 18.4, anomalyPct: 4, reason: '同板块补涨' },
        { side: 'buy', code: '002371', name: '北方华创', shares: 100, price: 400, anomalyPct: 19, reason: '半导体强势' },
        { side: 'sell', code: '300033', name: '同花顺', shares: 100, price: 196 },
      ],
    },
  },
});
ok('计划写入', r.body.ok === true);

r = await call('POST', '/quant/api/command', {
  type: 'watchlist/published',
  payload: { lines: [{ code: '688981', name: '中芯国际', trigger: '板块涨停≥3', invalidate: '强度跌破60', priority: 1 }] },
});
ok('明日清单写入', r.body.ok === true);

// 现在看盯盘
r = await call('GET', '/quant/api/watch');
const body = r.body;
ok('盯盘接口正常', r.status === 200 && body.ok === true);
ok('有持仓项', body.summary?.holding >= 1, String(body.summary?.holding));
ok('有候选项', body.summary?.planned >= 1, String(body.summary?.planned));
ok('有明日项', body.summary?.tomorrow >= 1, String(body.summary?.tomorrow));
ok('总数为三者之和',
  body.summary?.total === body.summary?.holding + body.summary?.planned + body.summary?.tomorrow,
  `${body.summary?.total}`);

const items = body.items ?? [];
ok('每项都有分组', items.every((i) => ['holding', 'planned', 'tomorrow'].includes(i.group)));
ok('每项都有代码', items.every((i) => typeof i.code === 'string' && i.code.length > 0));
ok('同花顺不重复出现',
  items.filter((i) => i.code === '300033').length === 1,
  String(items.filter((i) => i.code === '300033').length));

// 决策
ok('北方华创异动 19% 被拦', (body.blocked ?? []).some((a) => a.code === '002371'),
  JSON.stringify((body.blocked ?? []).map((a) => a.code)));
ok('被拦的带原因', (body.blocked ?? []).every((a) => typeof a.reject === 'string' && a.reject.length > 0));

ok('现金和仓位上限有返回',
  typeof body.cash === 'number' && typeof body.maxPositions === 'number',
  `cash=${body.cash} max=${body.maxPositions}`);

console.log(`\n${fail === 0 ? 'ALL WATCH E2E TESTS PASSED' : fail + ' FAILED'} (${pass} passed)`);
process.exit(fail === 0 ? 0 : 1);
