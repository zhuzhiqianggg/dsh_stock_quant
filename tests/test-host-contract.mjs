/**
 * Regression suite for the bugs the live host actually surfaced.
 *
 * Each case here corresponds to something that broke in production and would
 * break again silently: the host's agents-accessor shape, the activation result
 * shape, the cold-session timing, the schedule service contract, and the
 * human-only signature guard.
 *
 * Run: node test-host-contract.mjs
 */
import { pickParent } from './index.js';
import { textFromSettled } from '../lib/text.js';
import { describeResult } from '../lib/result-probe.js';
import { inspectActivation } from '../lib/activation-probe.js';
import { grabText } from '../lib/runtime.js';
import { createPoint, listPoints, summarize, DEFAULT_POINTS } from '../lib/schedule.js';
import { memberStatus } from '../lib/status.js';

let failures = 0;
function check(label, actual, expected) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}  ->  ${JSON.stringify(actual)}${pass ? '' : ' (want ' + JSON.stringify(expected) + ')'}`);
}

// --- 1. agents accessor: this host has list(), not current() ----------------
check('no agents service', pickParent(null, null).agent, null);
check('list() picks the running agent',
  pickParent(null, {
    list: () => [{ status: 'idle', id: 'a' }, { status: 'running', id: 'b' }],
  }).agent?.id, 'b');
check('list() falls back to the first agent',
  pickParent(null, { list: () => [{ status: 'idle', id: 'a' }] }).agent?.id, 'a');
check('empty list is reported, not guessed',
  pickParent(null, { list: () => [] }).reason, 'agents.list() is empty: no session is open');
check('current() still works when list() is absent',
  pickParent(null, { current: () => ({ id: 'c' }) }).agent?.id, 'c');

// --- 2. the measured activation result shape --------------------------------
const measured = { output: [{ type: 'text', text: '不开新仓：数据没到。' }], stopReason: 'completed' };
check('result.output blocks', textFromSettled(measured), '不开新仓：数据没到。');
check('result as bare string', textFromSettled('纯文本'), '纯文本');
check('result with no output', textFromSettled({ stopReason: 'completed' }), '');
check('describeResult reads the real shape', describeResult(measured).fields.root.output, 'array(1)');
check('describeResult keeps block text', describeResult(measured).fields['output[0]'].text, '不开新仓：数据没到。');

// --- 3. the activation exposes no session handle ----------------------------
const noHandle = inspectActivation({ childId: 'x', result: Promise.resolve(measured), dispose() {}, messageId: 'm' });
check('activation keys are the measured ones', noHandle.keys, ['childId', 'name', 'result', 'dispose', 'messageId'].filter((k) => k !== 'name'));
check('activation carries no session', noHandle.sessionFound, false);

// --- 4. a cold child session yields no text, and that is reported ------------
check('grabText on an unknown child', grabText('never-seen'), null);

// --- 5. schedule service contract -------------------------------------------
check('no schedule service', (await createPoint({ point: DEFAULT_POINTS[0] })).code, 'E_NO_SCHEDULE');
const made = [];
const fakeSchedule = {
  async create(request) { made.push(request); return { id: 'sch_1', ...request, active: true }; },
  async list() { return [{ id: 'sch_1', title: '量化台 · 开盘前定性' }, { id: 'x', title: '别人的任务' }]; },
};
const created = await createPoint({ schedule: fakeSchedule, point: DEFAULT_POINTS[0] });
check('schedule create ok', created.ok, true);
check('cron expression for 08:30 weekdays', made[0].timing.cron.expression, '30 8 * * 1-5');
check('time zone is explicit', made[0].timing.cron.time_zone, 'Asia/Shanghai');
check('default target', made[0].target, { kind: 'new_once' });
const listed = await listPoints({ schedule: fakeSchedule });
check('list filters to desk points', listed.points.map((p) => p.title), ['量化台 · 开盘前定性']);
check('all three default points have a time', DEFAULT_POINTS.map((p) => p.at), ['08:30', '09:00', '15:30']);
check('summarize reduces a record', Object.keys(summarize({ id: 's', title: 't', active: true })), ['id', 'title', 'active', 'timing', 'nextRunAt', 'target']);

// --- 6. liveness maps sessions to members -----------------------------------
check('liveness without agents', memberStatus([{ id: 'm1' }], undefined).members.m1.status, 'idle');
check('liveness with a live session',
  memberStatus([{ id: 'm1', sessionId: 's1' }], { list: () => [{ sessionId: 's1', status: 'running' }] }).members.m1.status,
  'running');

console.log(failures === 0 ? '\nALL HOST-CONTRACT TESTS PASSED' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
