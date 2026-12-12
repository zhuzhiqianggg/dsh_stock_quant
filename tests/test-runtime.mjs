/**
 * Exercise the member runtime against a fake host, including the fast path that
 * broke once: `activation.result` settles to an object whose text must be taken
 * from the settled copy, not re-read off the activation handle.
 *
 * Run: node test-runtime.mjs
 */
import { convene, resolveProvider, activationText, extractAssistantText, followUp } from '../lib/runtime.js';

let failures = 0;
function check(label, actual, expected) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}  ->  ${JSON.stringify(actual)}${pass ? '' : ' (want ' + JSON.stringify(expected) + ')'}`);
}

// --- honest failure modes ---------------------------------------------------
check('no subagents', (await convene({ subagents: undefined, parent: null })).code, 'E_NO_SUBAGENTS');
check('no parent', (await convene({
  subagents: { startActivation() {} }, parent: null,
})).code, 'E_NO_PARENT');

// --- provider resolution ----------------------------------------------------
check('provider falls back to spawn', resolveProvider({}), 'spawn');
check('provider picks a registered name', resolveProvider({
  list: () => ['a', 'b'],
  getProvider: (name) => (name === 'b' ? {} : undefined),
}), 'b');

// --- the full convene path --------------------------------------------------
const parent = { id: 'parent-1' };
let seenSpec = null;
const subagents = {
  list: () => ['spawn'],
  getProvider: (name) => (name === 'spawn' ? { name: 'spawn' } : undefined),
  async startActivation(spec) {
    seenSpec = spec;
    return {
      childId: 'child-1',
      messageId: 'm-1',
      result: Promise.resolve({ output: '风控意见：缩量下跌，今日不开新仓。' }),
      dispose() {},
    };
  },
};
const flushed = [];
const sessions = { get: (id) => ({ id }), flush: async (session) => { flushed.push(session.id); } };

const started = Date.now();
const run = await convene({
  subagents, sessions, parent, provider: 'spawn', cwd: 'C:/tmp',
  label: 'quant:守拙', prompt: '你是守拙',
  agentOptions: { provider: 'deepseek-account', model: 'deepseek-v4-pro' },
});
const elapsed = Date.now() - started;

check('convene ok', run.ok, true);
check('convene text from result fast path', run.text, '风控意见：缩量下跌，今日不开新仓。');
check('convene finished fast (no 180s poll)', elapsed < 3000, true);
check('childId returned', run.childId, 'child-1');
check('child session flushed', flushed, ['child-1']);

check('delivery is caller', seenSpec.delivery, 'caller');
check('parent arrives flat', seenSpec.parent === parent, true);
check('parent arrives nested', seenSpec.request.parent === parent, true);
check('prompt is a content block list', Array.isArray(seenSpec.request.prompt) && seenSpec.request.prompt[0].type, 'text');
check('agentOptions carried', seenSpec.request.agentOptions, { provider: 'deepseek-account', model: 'deepseek-v4-pro' });
check('signal present', typeof seenSpec.signal?.aborted, 'boolean');

// --- no text at all: must not hang -----------------------------------------
const t0 = Date.now();
const empty = await activationText({ result: Promise.resolve({}), handle: null }, { timeoutMs: 300 });
check('empty result returns empty string', empty, '');
check('empty result does not hang', Date.now() - t0 < 2000, true);

// --- event-stream fallback --------------------------------------------------
const fakeSession = {
  snapshotEvents: () => [
    { type: 'assistant/attempt', data: { stream: [{ text: '部分' }] } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '完整回复' }] } } },
  ],
};
check('event stream fallback', await activationText({ handle: { agent: { session: fakeSession } } }, { timeoutMs: 500 }), '完整回复');
check('extract prefers message over stream', extractAssistantText([
  { type: 'assistant/attempt', data: { stream: [{ text: 'a' }] } },
  { type: 'assistant/message', data: { message: { content: [{ text: 'b' }] } } },
]), 'b');

// --- the measured host shape: { output: [ { type: 'text', text } ] } ---------
check('real result shape', await activationText({
  result: Promise.resolve({ output: [{ type: 'text', text: '不开新仓：数据没到。' }], stopReason: 'completed' }),
}, { timeoutMs: 500 }), '不开新仓：数据没到。');
check('multi-block result joined', await activationText({
  result: Promise.resolve({ output: [{ type: 'text', text: 'A' }, { type: 'text', text: 'B' }] }),
}, { timeoutMs: 500 }), 'A\nB');
check('result without output is empty', await activationText({
  result: Promise.resolve({ stopReason: 'completed' }),
}, { timeoutMs: 500 }), '');

// --- follow-up refuses a member with no session -----------------------------
check('followUp without session', (await followUp({ subagents, parent, sessionId: '' })).code, 'E_NO_SESSION');

console.log(failures === 0 ? '\nALL RUNTIME TESTS PASSED' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
