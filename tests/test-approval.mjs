/**
 * The approval chain, tested against the bugs the live desk actually hit.
 *
 * Two regressions started here:
 *   1. the fold re-read the team policy instead of the approval's own signers, so
 *      `[].every()` was true and ONE signature closed an order;
 *   2. the HTTP route hard-coded actor 'ui', so the desk UI could never sign.
 *
 * Run: node test-approval.mjs
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DeskStore } from '../lib/store.js';
import { dispatch } from '../lib/http.js';

let failures = 0;
function check(label, actual, expected) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}  ->  ${JSON.stringify(actual)}${pass ? '' : ' (want ' + JSON.stringify(expected) + ')'}`);
}

const hub = { broadcast() {} };
const fresh = () => new DeskStore({ dir: mkdtempSync(join(tmpdir(), 'apr-')) });
const open = (store, id, required, kind = 'order') => dispatch(store, hub, {
  type: 'approval/requested',
  payload: { approval: { id, teamId: 'quant', kind, subject: 'x', required, veto: ['mem_risk'], decisions: [], status: 'pending' } },
}, 'agent');
const decide = (store, id, by, verdict, note = 'note', actor = 'agent') => dispatch(store, hub, {
  type: 'approval/decided', payload: { approvalId: id, by, verdict, note },
}, actor);

// --- the two-signer order chain ---------------------------------------------
{
  const store = fresh();
  await open(store, 'o1', ['mem_risk', 'human']);
  const risk = await decide(store, 'o1', 'mem_risk', 'approve');
  check('one of two signatures stays pending', risk.approval.status, 'pending');
  const human = await decide(store, 'o1', 'human', 'approve', '人已核对', 'human');
  check('both signatures approved', human.approval.status, 'approved');
  check('both decisions recorded', human.approval.decisions.map((d) => d.by).sort(), ['human', 'mem_risk']);
}

// --- the empty-required regression ------------------------------------------
{
  const store = fresh();
  await open(store, 'o2', []);
  check('no signers is not a free pass', (await decide(store, 'o2', 'mem_pm', 'approve')).code, 'E_NO_SIGNERS');
}

// --- a signature from an unrelated member does not count --------------------
{
  const store = fresh();
  await open(store, 'o3', ['mem_risk', 'human']);
  const other = await decide(store, 'o3', 'mem_intel', 'approve');
  check('unrelated signer leaves it pending', other.approval.status, 'pending');
}

// --- the human gate ---------------------------------------------------------
{
  const store = fresh();
  await open(store, 'o4', ['mem_risk', 'human']);
  check('agent cannot sign as human', (await decide(store, 'o4', 'human', 'approve', 'x', 'agent')).code, 'E_HUMAN_ONLY');
  check('desk UI can sign as human', (await decide(store, 'o4', 'human', 'approve', 'x', 'human')).ok, true);
}

// --- veto -------------------------------------------------------------------
{
  const store = fresh();
  await open(store, 'o5', ['mem_risk', 'human']);
  check('veto needs a reason', (await decide(store, 'o5', 'mem_risk', 'veto', '')).code, 'E_VETO_NEEDS_REASON');
  const veto = await decide(store, 'o5', 'mem_risk', 'veto', '单票超集中度 R-03');
  check('veto lands', veto.approval.status, 'vetoed');
  check('veto keeps the reason', veto.approval.veto.reason, '单票超集中度 R-03');
  check('a vetoed approval is closed', (await decide(store, 'o5', 'human', 'approve', 'x', 'human')).code, 'E_CLOSED');
}

// --- reject -----------------------------------------------------------------
{
  const store = fresh();
  await open(store, 'o6', ['mem_risk', 'human'], 'plan');
  const rejected = await decide(store, 'o6', 'mem_risk', 'reject', '证据不可复现');
  check('reject lands', rejected.approval.status, 'rejected');
}

// --- verdict validation -----------------------------------------------------
{
  const store = fresh();
  await open(store, 'o7', ['mem_risk']);
  check('bad verdict refused', (await decide(store, 'o7', 'mem_risk', 'maybe')).code, 'E_VERDICT');
}

// --- the plan chain (risk + backtest, no human) -----------------------------
{
  const store = fresh();
  await open(store, 'o8', ['mem_risk', 'mem_backtest'], 'plan');
  check('plan after risk', (await decide(store, 'o8', 'mem_risk', 'approve')).approval.status, 'pending');
  check('plan after backtest', (await decide(store, 'o8', 'mem_backtest', 'approve')).approval.status, 'approved');
}

console.log(failures === 0 ? '\nALL APPROVAL TESTS PASSED' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
