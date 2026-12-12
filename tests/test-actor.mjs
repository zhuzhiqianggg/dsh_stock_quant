/**
 * Who counts as the human?
 *
 * The bug this fixes: the HTTP route hard-coded actor 'ui', so the desk UI's own
 * request was treated as non-human and could never sign an approval — the guard
 * blocked exactly the caller it was meant to admit. The fix is not to trust the
 * body's `by` field (an agent could send `by: 'human'`), but to trust a header
 * the browser UI attaches and that is checked before the body is read.
 */
import { resolveActor } from '../lib/actor.js';

let failures = 0;
function check(label, actual, expected) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}  ->  ${JSON.stringify(actual)}${pass ? '' : ' (want ' + JSON.stringify(expected) + ')'}`);
}

check('desk UI header', resolveActor({ 'x-quant-desk': 'ui' }), 'human');
check('header case-insensitive value', resolveActor({ 'x-quant-desk': 'UI' }), 'human');
check('array header value', resolveActor({ 'x-quant-desk': ['ui'] }), 'human');
check('no header', resolveActor({}), 'ui');
check('agent tool / script', resolveActor({ 'content-type': 'application/json' }), 'ui');
check('bogus header value', resolveActor({ 'x-quant-desk': 'yes' }), 'ui');
check('missing headers object', resolveActor(undefined), 'ui');

console.log(failures === 0 ? '\nALL ACTOR TESTS PASSED' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
