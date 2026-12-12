/**
 * The client must stay parked until the user fixes it.
 *
 * The failure this guards against is not a crash, it is a temptation: a late
 * call site that reads the client "just once to check". So the test asserts on
 * behaviour, not on flags — with the client parked, no route may reach the
 * subprocess layer at all.
 *
 * Run: node test-parked.mjs
 */
import { PARKED, PARKED_REASON, clientEnabled, whenEnabled } from '../lib/parked.js';

let failures = 0;
function check(label, actual, expected) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}  ->  ${JSON.stringify(actual)}${pass ? '' : ' (want ' + JSON.stringify(expected) + ')'}`);
}

check('client off by default', clientEnabled(undefined), false);
check('client off with an empty config', clientEnabled({}), false);
check('an unrelated truthy value does not enable it', clientEnabled({ enabled: 'yes' }), false);
check('explicit true enables it', clientEnabled({ enabled: true }), true);

check('parked code', PARKED.code, 'E_CLIENT_PARKED');
check('parked explains why', typeof PARKED_REASON, 'string');
check('parked reason names the captcha', PARKED_REASON.includes('验证码'), true);

// When parked, the wrapped function must not run at all.
let touched = 0;
const guarded = whenEnabled({ enabled: false }, async () => { touched += 1; return { ok: true }; });
const result = await guarded();
check('wrapped call never ran', touched, 0);
check('wrapped call reports parked', result.code, 'E_CLIENT_PARKED');

// When enabled, it runs normally.
const live = whenEnabled({ enabled: true }, async () => { touched += 1; return { ok: true }; });
await live();
check('enabled call ran', touched, 1);

console.log(failures === 0 ? '\nALL PARKED TESTS PASSED' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
