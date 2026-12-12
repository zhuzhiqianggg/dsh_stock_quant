/**
 * Exercise the new desk endpoints against a live fake host.
 * Run: node smoke-desk.mjs
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const mod = await import(pathToFileURL('C:/Users/zhuzhiqiang/works/quant-aiteam/index.js').href);
const deskDir = mkdtempSync(join(tmpdir(), 'qdesk5-'));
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
      statusCode: 200, headers: {},
      setHeader(k, v) { this.headers[k] = v; },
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

// seed a plan + a book
const plan = {
  id: 'p1', at: new Date().toISOString(),
  lines: [
    { side: 'buy', code: '300750', name: '宁德时代', shares: 200, price: 262, stop: 243.66, anomalyPct: 11,
      dims: { theme: { score: 86 }, fundamental: { score: 78 }, technical: { score: 74 }, position: { score: 52 }, anomaly: { score: 55 }, other: { score: 90 } } },
    { side: 'sell', code: '300033', name: '同花顺', shares: 100, price: 196.88, anomalyPct: 3,
      dims: { theme: { score: 20 }, fundamental: { score: 25 }, technical: { score: 18 }, position: { score: 30 }, anomaly: { score: 80 }, other: { score: 40 } } },
  ],
};
let r = await call('POST', '/quant/api/command', { type: 'plan/published', payload: { plan } });
ok('publish plan', r.body.ok === true);
r = await call('POST', '/quant/api/command', { type: 'book/filled', payload: { fill: { code: '300750', name: '宁德时代', side: 'buy', shares: 200, price: 262 } } });
ok('book fill', r.body.ok === true);
r = await call('POST', '/quant/api/command', { type: 'strategy/stats', payload: { stats: [{ name: '多因子', winRate: 38, profitFactor: 0.8, trades: 20, consecutiveLosses: 8 }] } });
ok('strategy stats', r.body.ok === true);
r = await call('POST', '/quant/api/command', { type: 'watchlist/published', payload: { lines: [{ code: '002371', trigger: '板块涨停>=3', invalidate: '强度跌破60', priority: 1 }] } });
ok('watchlist', r.body.ok === true);

// the aggregate day endpoint
r = await call('GET', '/quant/api/day');
const day = r.body;
ok('GET /day', r.status === 200 && day.ok === true);
ok('day carries the plan', day.plan !== null && day.plan.lines.length === 2);
ok('plan line scored', typeof day.plan.lines[0].score === 'number', 'score=' + day.plan.lines[0].score);
ok('anomaly gated', day.plan.lines[0].anomaly.state === 'safe', day.plan.lines[0].anomaly.label);
ok('positions board', day.positions.count === 1, 'total=' + day.positions.totalPct.toFixed(1) + '%');
ok('health demoted', day.health[0].health === 'paused', 'weight=' + day.health[0].weight);
ok('watchlist actionable', day.watchlist[0].actionable === true);
ok('rules carried', Array.isArray(day.rules.reasonDims) && day.rules.reasonDims.length === 6);

// single line
r = await call('GET', '/quant/api/plan/line?code=300750');
ok('plan line lookup', r.status === 200 && r.body.line.code === '300750');
r = await call('GET', '/quant/api/plan/line?code=NOPE');
ok('plan line 404', r.status === 404);

// anomaly gate
for (const [pct, state, allow] of [[5, 'safe', true], [12, 'accelerate', true], [16, 'danger', false], [21, 'triggered', false]]) {
  r = await call('GET', `/quant/api/anomaly?pct=${pct}`);
  ok(`anomaly ${pct}%`, r.body.state === state && r.body.allow === allow, r.body.label);
}

// swap pairing
r = await call('GET', '/quant/api/swap?buy=601012');
ok('swap not needed (1/5)', r.body.needed === false);
r = await call('GET', '/quant/api/swap?buy=601012&sell=300750');
ok('swap accepted', r.body.needed === false || r.body.ok === true);

// state exposes the same slices
r = await call('GET', '/quant/api/state?log=5');
ok('state has plan', r.body.plan !== null);
ok('state has positions', r.body.positions !== undefined);
ok('state has rules', r.body.rules !== undefined);

console.log(`\n${fail === 0 ? 'ALL DESK SMOKE TESTS PASSED' : fail + ' FAILED'} (${pass} passed)`);
process.exit(fail === 0 ? 0 : 1);
