/**
 * 自动拉起 quant-feed 数据服务，并在需要时把 Python 环境准备好。
 *
 * 远程安装时用户机器上可能是：没 Python、有 Python 但没装包、
 * Python 不在 PATH 里（DSH 是桌面应用，PATH 常和终端不同）。
 *
 * 三层策略：
 *   1. 探测可用的 Python（PATH / py launcher / 常见安装位置 / QUANT_PYTHON）
 *   2. 缺依赖就自动 pip install --user
 *   3. 起不来就给出精确的手动命令，而不是只说"未就绪"
 *
 * 实测：spawn(detached) 和 cmd /c start 在某些宿主里会随父进程死，
 * nohup 能活。这里用 spawn + detached，失败时明确回报。
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { bootstrap } from './python-env.js';

const FEED_PORT = 8090;
const FEED_URL = `http://127.0.0.1:${FEED_PORT}`;

/** 常见安装位置。按顺序探测，第一个存在的就用。 */
function candidateRoots() {
  const out = [];
  if (process.env.QUANT_FEED_ROOT) out.push(resolve(process.env.QUANT_FEED_ROOT));
  // 插件目录下的 feed/（合并后的结构）
  out.push(resolve(import.meta.dirname ?? '.', '..', 'feed'));
  // 同级目录（旧结构）
  out.push(resolve(process.cwd(), '..', 'quant-feed'));
  out.push(resolve(process.cwd(), 'feed'));
  return [...new Set(out)];
}

export function findFeedRoot() {
  for (const root of candidateRoots()) {
    if (existsSync(join(root, 'src', 'http', 'server.py'))) return root;
  }
  return null;
}

/**
 * 找到可用的 Python 并确保依赖齐全。
 *
 * 远程安装时用户机器上可能没装 duckdb/pyarrow，
 * 直接把"服务未就绪"抛给用户不负责任。这里会自动装。
 */
function preparePython(root, log) {
  const result = bootstrap({ root, log });
  if (result.ok) return result.python;

  const error = new Error(result.reason ?? 'Python 环境不可用');
  error.manual = result.manual;
  error.missing = result.missing;
  throw error;
}

async function probe(timeoutMs = 1500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${FEED_URL}/health`, { signal: controller.signal });
    if (!response.ok) return { up: false, reason: `HTTP ${response.status}` };
    const body = await response.json();
    return { up: true, stats: body.db ?? null };
  } catch (error) {
    return { up: false, reason: String(error?.message ?? error) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 确保 feed 在跑。返回 { up, started, root, reason, manual }。
 * 永不抛错——起不来也要让插件继续工作，只是界面显示"数据离线"。
 */
export async function ensureFeed({ log = () => {}, waitMs = 15000 } = {}) {
  const first = await probe();
  if (first.up) {
    // 服务已在跑也要带 root：调用方要用它做环境巡检。
    // 早期这里只返回 up/started，导致管家拿不到目录，
    // 误报"未找到 Python"——明明装了。
    return {
      up: true,
      started: false,
      root: findFeedRoot(),
      reason: 'already running',
    };
  }

  const root = findFeedRoot();
  if (root === null) {
    return {
      up: false,
      started: false,
      root: null,
      reason: '找不到数据服务目录 feed/',
      manual: '确认插件目录下有 feed/ 子目录，或设置环境变量 QUANT_FEED_ROOT',
    };
  }

  log(`[quant] feed 未运行，准备启动：${root}`);

  let python;
  try {
    python = preparePython(root, log);
  } catch (error) {
    return {
      up: false,
      started: false,
      root,
      reason: error.message,
      manual: error.manual ?? '安装 Python 3.11+ 后重试',
    };
  }
  log(`[quant] 使用解释器：${python}`);

  let child;
  try {
    child = spawn(python, ['-m', 'src.http.server'], {
      cwd: root,
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      windowsHide: true,
    });
    if (typeof child.unref === 'function') child.unref();
  } catch (error) {
    return {
      up: false,
      started: false,
      root,
      reason: `启动失败：${error?.message ?? error}`,
      manual: `cd "${root}" && ${python} -m src.http.server`,
    };
  }

  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 500));
    const check = await probe(800);
    if (check.up) {
      log('[quant] feed 已就绪');
      return { up: true, started: true, root, reason: 'started', pid: child.pid };
    }
  }

  return {
    up: false,
    started: true,
    root,
    pid: child.pid,
    reason: `启动后 ${waitMs}ms 内未就绪`,
    manual: `cd "${root}" && ${python} -m src.http.server`,
  };
}

export { FEED_URL, FEED_PORT };
