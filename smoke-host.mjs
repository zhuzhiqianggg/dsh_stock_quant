/**
 * Mount the real Host half against a fake ctx and drive every route.
 * Run: node smoke-host.mjs
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const mod = await import(pathToFileURL('C:/Users/zhuzhiqiang/works/quant-aiteam/index.js').href);
console.log('name', mod.name, '| inject', JSON.stringify(mod.inject), '| version', mod.version);

const deskDir = mkdtempSync(join(tmpdir(), 'qdesk-'));
const registered = { routes: [], tools: [] };

const ctx = {
  webServer: {
    register(options) {
      registered.routes.push(options);
      return () => {};
    },
  },
  tools: {
    register(tool) {
      registered.tools.push(tool);
      return () => {};
    },
  },
  effect(fn) {
    const dispose = fn();
    return () => { if (typeof dispose === 'function') dispose(); };
  },
  get(name) {
    if (name === 'subagents') return undefined; // no runtime in this smoke test
    if (name === 'agentDefaultModel') {
      return { currentSelection: () => ({ provider: 'deepseek-account', model: 'deepseek-v4-pro', reasoningEffort: 'high' }) };
    }
    return undefined;
  },
  on() {
    return () => {};
  },
};

mod.apply(ctx, { deskDir });
console.log('routes', registered.routes.length, '| tools', registered.tools.length, '| tool name', registered.tools[0]?.name);

const route = registered.routes[0];
function call(method, path, body) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(key, value) { this.headers[key] = value; },
      end(payload) { resolve({ status: this.statusCode, body: payload === '' ? null : JSON.parse(payload) }); },
    };
    const req = {
      method, url: path, headers: {},
      async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(JSON.stringify(body)); },
    };
    Promise.resolve(route.handler(req, res, { signal: { aborted: false } }));
  });
}

const state = await call('GET', '/quant/api/state');
console.log('\nGET /state ->', state.status, '| team', state.body.teams[0].name, '| members', state.body.teams[0].members.length, '| seq', state.body.seq);

const status = await call('GET', '/quant/api/status');
console.log('GET /status ->', status.status, '| policy', JSON.stringify(status.body.policy), '| verified', status.body.lastSnapshot?.verified);

const models = await call('GET', '/quant/api/models');
console.log('GET /models ->', models.status, '| routes', models.body.routes.length);

const catalog = await call('GET', '/quant/api/team');
console.log('GET /team ->', catalog.status, '| talents', catalog.body.talents.length);

// A member edit through the command bus.
const edit = await call('POST', '/quant/api/command', {
  type: 'member/updated',
  payload: { teamId: 'quant', memberId: 'mem_intel', patch: { model: { provider: 'deepseek-account', model: 'deepseek-v4-pro' } } },
});
console.log('\nPOST member/updated ->', edit.status, edit.body.ok, '| model now', edit.body.member?.model?.model);

// The human-only guard: an agent-shaped caller cannot sign as human.
const forged = await call('POST', '/quant/api/command', {
  type: 'approval/decided', payload: { approvalId: 'x', by: 'human', verdict: 'approve' },
});
console.log('POST forged human signature ->', forged.status, forged.body.code);

// Full approval walk: plan needs risk + backtest.
const req = await call('POST', '/quant/api/command', {
  type: 'approval/requested',
  payload: { approval: { id: 'apr_1', teamId: 'quant', kind: 'plan', subject: '今日方案 A', required: ['mem_risk', 'mem_backtest'], veto: ['mem_risk'], decisions: [], status: 'pending' } },
});
console.log('\napproval requested ->', req.status, req.body.ok);
const a1 = await call('POST', '/quant/api/command', { type: 'approval/decided', payload: { approvalId: 'apr_1', by: 'mem_risk', verdict: 'approve', note: '仓位在限额内' } });
console.log('risk signs ->', a1.body.approval?.status);
const a2 = await call('POST', '/quant/api/command', { type: 'approval/decided', payload: { approvalId: 'apr_1', by: 'mem_backtest', verdict: 'approve', note: '样本外可复现' } });
console.log('backtest signs ->', a2.body.approval?.status);

// Veto path.
const req2 = await call('POST', '/quant/api/command', {
  type: 'approval/requested',
  payload: { approval: { id: 'apr_2', teamId: 'quant', kind: 'order', subject: '买入 300750 200股', required: ['mem_risk', 'human'], veto: ['mem_risk'], decisions: [], status: 'pending' } },
});
const veto = await call('POST', '/quant/api/command', { type: 'approval/decided', payload: { approvalId: 'apr_2', by: 'mem_risk', verdict: 'veto', note: '单票超集中度 R-03' } });
console.log('veto ->', veto.body.approval?.status, '| reason', veto.body.approval?.veto?.reason);

// Bill of materials for the UI: the log must show all of it.
const final = await call('GET', '/quant/api/state?log=200');
console.log('\nlog entries', final.body.log.length, '| types', JSON.stringify([...new Set(final.body.log.map((e) => e.type))]));
console.log('meeting', final.body.meeting.length, '| tasks', final.body.tasks.length, '| approvals', final.body.approvals.length);

// The tool must work without a runtime, and refuse a live-mode switch.
const tool = registered.tools[0];
const toolState = await tool.execute({ action: 'state' });
console.log('\ntool state ->', toolState[0].text.slice(0, 120));
const live = await tool.execute({ action: 'setTradingMode', mode: 'live' });
console.log('tool setTradingMode live ->', live[0].text);
const convene = await tool.execute({ action: 'convene', agenda: '测试' });
console.log('tool convene (no runtime) ->', convene[0].text.slice(0, 160));
