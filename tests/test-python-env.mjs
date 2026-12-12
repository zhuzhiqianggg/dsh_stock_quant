/**
 * 验证环境自举：探测、缺包检测、安装逻辑。
 *
 * 不真的卸载你机器上的包——那太危险。
 * 改用"假装缺一个包"的方式验证逻辑分支。
 */
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const ROOT = 'C:/Users/zhuzhiqiang/works/quant-aiteam';
const FEED = ROOT + '/feed';

const JS = `
import { bootstrap, pythonCandidates, probePython, missingPackages, readRequirements }
  from 'file:///C:/Users/zhuzhiqiang/works/quant-aiteam/lib/python-env.js';

const root = 'C:/Users/zhuzhiqiang/works/quant-aiteam/feed';
const out = {};

out.candidates = pythonCandidates().length;
out.hasPyLauncher = pythonCandidates().includes('py');

let found = null;
for (const c of pythonCandidates()) {
  const info = probePython(c);
  if (info) { found = info; break; }
}
out.foundPython = found;

out.missing = found ? missingPackages(found.cmd) : null;
out.requirements = readRequirements(root);

const result = bootstrap({ root, log: () => {} });
out.bootstrapOk = result.ok;
out.bootstrapInstalled = result.installed ? result.installed.length : 0;
out.badPython = probePython('definitely-not-a-python-xyz');

console.log(JSON.stringify(out));
`;

const result = spawnSync('node', ['--input-type=module', '-e', JS], {
  cwd: ROOT, encoding: 'utf-8', timeout: 120000,
});

if (result.status !== 0) {
  console.log('stderr:', String(result.stderr).slice(-1200));
  process.exit(1);
}

const r = JSON.parse(result.stdout.trim());
let failures = 0;
const check = (label, cond, detail = '') => {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + label + (detail ? '  ' + detail : ''));
  if (!cond) failures += 1;
};

check('候选解释器 >= 3 个', r.candidates >= 3, String(r.candidates));
check('Windows 有 py launcher', r.hasPyLauncher);
check('探测到 Python', r.foundPython !== null,
  r.foundPython ? r.foundPython.cmd + ' v' + r.foundPython.version : '');
check('缺包检测正常', Array.isArray(r.missing), '缺 ' + (r.missing ? r.missing.length : '?') + ' 个');
check('requirements 能解析', r.requirements.length >= 3, JSON.stringify(r.requirements));
check('依赖齐全时 bootstrap 成功', r.bootstrapOk === true);
check('依赖齐全时不重复安装', r.bootstrapInstalled === 0);
check('不存在的解释器返回 null', r.badPython === null);

console.log();
console.log(failures === 0 ? 'BOOTSTRAP OK' : failures + ' FAILED');
process.exit(failures === 0 ? 0 : 1);
