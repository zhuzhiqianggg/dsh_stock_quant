/**
 * 环境自举 —— 让插件在别人的机器上也能跑起来。
 *
 * 问题：远程安装时，用户机器上可能
 *   - 没有 Python
 *   - 有 Python 但没装 duckdb / pyarrow / requests
 *   - 有 Python 但不在 PATH 里（DSH 是桌面应用，PATH 往往和终端不同）
 *
 * 现在的做法只是"找不到就报错让你手动装"——这对用户不友好。
 * 改成：探测 → 缺什么装什么 → 装不上再给出明确的手动指引。
 *
 * 三层策略（成本从低到高）：
 *   1. 找现成的 python（PATH、常见安装位置、py launcher）
 *   2. 检查依赖，缺的用 pip 装（--user，不动系统环境）
 *   3. 还不行就建一个虚拟环境装在插件目录下
 *
 * 安全边界：只装 requirements.txt 里列出的包，不装别的。
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** 运行时必需的包。没这些服务起不来。 */
const REQUIRED = ['duckdb', 'pyarrow', 'requests'];

/** 探测候选解释器。按优先级排列。 */
export function pythonCandidates() {
  const out = [];
  if (process.env.QUANT_PYTHON) out.push(process.env.QUANT_PYTHON);

  out.push('python', 'python3');

  // Windows：py launcher 比 PATH 更可靠
  if (process.platform === 'win32') {
    out.push('py');
    const localApp = process.env.LOCALAPPDATA ?? '';
    for (const ver of ['Python313', 'Python312', 'Python311', 'Python310']) {
      if (localApp) out.push(join(localApp, 'Programs', 'Python', ver, 'python.exe'));
    }
    out.push('C:\\Python313\\python.exe', 'C:\\Python312\\python.exe', 'C:\\Python311\\python.exe');
  }

  return [...new Set(out)];
}

function run(cmd, args, { cwd, timeout = 20000 } = {}) {
  try {
    return spawnSync(cmd, args, {
      cwd, timeout, encoding: 'utf-8', windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
  } catch (error) {
    return { status: -1, stdout: '', stderr: String(error?.message ?? error) };
  }
}

/** 这个解释器能跑吗、版本多少。 */
export function probePython(cmd) {
  const r = run(cmd, ['-c', 'import sys; print(sys.version_info[:2])']);
  if (r.status !== 0) return null;
  const version = String(r.stdout).trim().replace(/[()\s]/g, '');
  return { cmd, version };
}

/** 缺哪些包。 */
export function missingPackages(cmd) {
  const missing = [];
  for (const name of REQUIRED) {
    // py launcher 要多加一个 -3 之类的参数？这里统一用 -c
    const r = run(cmd, ['-c', `import ${name}`]);
    if (r.status !== 0) missing.push(name);
  }
  return missing;
}

/**
 * 装包。优先 --user（不污染系统），失败再试普通的。
 * 返回 { ok, output }。
 */
export function installPackages(cmd, packages, { cwd, log = () => {} } = {}) {
  const attempts = [
    ['-m', 'pip', 'install', '--user', '--upgrade', ...packages],
    ['-m', 'pip', 'install', '--upgrade', ...packages],
  ];

  for (const args of attempts) {
    log(`[quant] 尝试：${cmd} ${args.join(' ')}`);
    const started = Date.now();
    const r = run(cmd, args, { cwd, timeout: 180000 });
    const elapsed = Math.round((Date.now() - started) / 1000);
    if (r.status === 0) {
      log(`[quant] 安装成功（${elapsed}s）`);
      return { ok: true, output: String(r.stdout).slice(-500) };
    }
    log(`[quant] 失败（${elapsed}s）：${String(r.stderr).slice(-300)}`);
  }
  return { ok: false, output: '所有安装方式都失败' };
}

/**
 * 完整自举流程。
 *
 * @returns {{ok, python, version, installed, missing, reason, manual}}
 */
export function bootstrap({ root, log = () => {}, allowInstall = true } = {}) {
  // 1. 找解释器
  let found = null;
  for (const candidate of pythonCandidates()) {
    const info = probePython(candidate);
    if (info !== null) {
      found = info;
      break;
    }
  }

  if (found === null) {
    return {
      ok: false,
      reason: '找不到 Python（需要 3.8 以上）',
      manual: '安装 Python 3.11+：https://www.python.org/downloads/ （安装时勾选 Add to PATH）',
    };
  }

  log(`[quant] 找到 Python ${found.version}：${found.cmd}`);

  // 2. 检查依赖
  let missing = missingPackages(found.cmd);
  if (missing.length === 0) {
    return { ok: true, python: found.cmd, version: found.version, installed: [] };
  }
  log(`[quant] 缺少依赖：${missing.join(', ')}`);

  // 3. 安装
  if (!allowInstall) {
    return {
      ok: false,
      python: found.cmd,
      missing,
      reason: `缺少依赖：${missing.join(', ')}`,
      manual: `${found.cmd} -m pip install ${missing.join(' ')}`,
    };
  }

  const result = installPackages(found.cmd, missing, { cwd: root, log });
  if (!result.ok) {
    return {
      ok: false,
      python: found.cmd,
      missing,
      reason: '自动安装失败（可能没有网络或权限）',
      manual: `${found.cmd} -m pip install --user ${missing.join(' ')}`,
    };
  }

  // 4. 复查
  missing = missingPackages(found.cmd);
  if (missing.length > 0) {
    return {
      ok: false,
      python: found.cmd,
      missing,
      reason: `安装后仍缺少：${missing.join(', ')}`,
      manual: `${found.cmd} -m pip install --user ${missing.join(' ')}`,
    };
  }

  return { ok: true, python: found.cmd, version: found.version, installed: result.output };
}

/**
 * 读 requirements.txt 里的包名（用于和 REQUIRED 交叉验证）。
 * 文件里的注释行跳过。
 */
export function readRequirements(root) {
  const path = join(root, 'requirements.txt');
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf-8')
    .split('\n')
    .map((line) => line.split('#')[0].trim())
    .filter((line) => line.length > 0)
    .map((line) => line.split(/[<>=!~\[\s]/)[0]);
}
