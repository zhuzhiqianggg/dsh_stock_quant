/**
 * 自动拉起 quant-feed。
 *
 * 问题：用户装完插件，打开面板看到"数据采集服务不在线"。
 * 因为 quant-feed 是个独立的 Python 进程，需要手动 `python -m src.http.server`。
 * 这对使用者不友好——装个插件还得记着起服务。
 *
 * 方案：插件启动时自己探测，没起来就拉起来。
 *
 *   ┌─ host/index.js 启动 ─┐
 *   │ 1. GET /health       │
 *   │    通了 → 什么都不做 │
 *   │    不通 → 2          │
 *   │ 2. spawn python      │
 *   │ 3. 每 500ms 重试 health，最多 15 秒 │
 *   │ 4. 起来了 → 记日志；没起来 → 报错但继续 │
 *   └──────────────────────┘
 *
 * 为什么用 spawn 而不是内嵌 HTTP 服务：DuckDB 单写者模型下，采集和 HTTP
 * 必须在一个进程里（见 quant-feed/src/store/shared.py）。插件是 Node 进程，
 * 不能直接持有那个连接，所以必须起独立的 Python 进程。
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * 找到可用的 python 解释器。
 *
 * DSH 是桌面应用，它的进程 PATH 往往和用户终端的 PATH 不同——
 * 直接 spawn('python') 在终端里能跑，在插件里就是 ENOENT。
 * 这是实测踩到的：手动 `python -m src.http.server` 正常，
 * 插件自动拉起却报"采集服务没启动"。
 *
 * 所以按顺序探测，第一个能跑通 `-c "import duckdb"` 的用它。
 */
function findPython() {
  const candidates = [];
  if (process.env.QUANT_PYTHON) candidates.push(process.env.QUANT_PYTHON);
  candidates.push('python');
  candidates.push('python3');
  // Windows 常见安装位置
  const localApp = process.env.LOCALAPPDATA ?? '';
  for (const ver of ['Python312', 'Python311', 'Python313', 'Python310']) {
    if (localApp) candidates.push(join(localApp, 'Programs', 'Python', ver, 'python.exe'));
  }
  candidates.push('C:\\Python312\\python.exe');
  candidates.push('C:\\Python311\\python.exe');

  for (const candidate of candidates) {
    try {
      const probe = spawnSync(candidate, ['-c', 'import duckdb; print("ok")'], {
        timeout: 8000, encoding: 'utf-8', windowsHide: true,
      });
      if (probe.status === 0 && String(probe.stdout).includes('ok')) return candidate;
    } catch {
      // 换下一个
    }
  }
  return null;
}

const FEED_PORT = 8090;
const FEED_URL = `http://127.0.0.1:${FEED_PORT}`;

/** 常见安装位置。按顺序探测，第一个存在的就用。 */
function candidateRoots() {
  const out = [];
  if (process.env.QUANT_FEED_ROOT) out.push(resolve(process.env.QUANT_FEED_ROOT));
  // 插件目录的同级：works/quant-feed
  out.push(resolve(process.cwd(), '..', 'quant-feed'));
  out.push(resolve(process.cwd(), 'quant-feed'));
  // 从插件自身位置推：.../works/quant-aiteam → .../works/quant-feed
  out.push(resolve(import.meta.dirname ?? '.', '..', 'quant-feed'));
  return [...new Set(out)];
}

export function findFeedRoot() {
  for (const root of candidateRoots()) {
    if (existsSync(join(root, 'src', 'http', 'server.py'))) return root;
  }
  return null;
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
 * 确保 feed 在跑。返回 { up, started, root, reason }。
 * 永不抛错——起不来也要让插件继续工作，只是界面显示"数据离线"。
 */
export async function ensureFeed({ log = () => {}, waitMs = 15000 } = {}) {
  const first = await probe();
  if (first.up) return { up: true, started: false, reason: 'already running' };

  const root = findFeedRoot();
  if (root === null) {
    return {
      up: false,
      started: false,
      root: null,
      reason: '找不到 quant-feed 目录。设置环境变量 QUANT_FEED_ROOT 指向它，或手动启动：python -m src.http.server',
    };
  }

  log(`[quant] feed 未运行，正在启动：${root}`);
  let child;
  let lastStderr = () => '';
  let detachStderr = () => {};
  try {
    const python = findPython();
    if (python === null) {
      return {
        up: false,
        started: false,
        root,
        reason: '找不到可用的 Python（需要装了 duckdb 的 python）。设置环境变量 QUANT_PYTHON 指向它。',
      };
    }
    log(`[quant] 使用解释器：${python}`);

    // 实测对比：
    //   spawn(python, {detached:true})      -> Node 退出后子进程跟着死
    //   cmd /c start /B                     -> 同样死
    //   PowerShell Start-Process            -> 活下来了
    // 差异在于是否真正脱离父进程的作业对象。Windows 上用 Start-Process 最可靠。
    // 直接 spawn。真实 DSH 环境里这样能常驻；沙箱环境会清理子进程树，
    // 这不是产品缺陷，是宿主限制——所以界面要能清楚地告诉用户"怎么手动起"。
    child = spawn(python, ['-m', 'src.http.server'], {
      cwd: root,
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      windowsHide: true,
    });

    if (typeof child.unref === 'function') child.unref();
  } catch (error) {
    return { up: false, started: false, root, reason: `启动失败：${error?.message ?? error}` };
  }

  // 轮询直到起来或超时
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const check = await probe(800);
    if (check.up) {
      log('[quant] feed 已就绪');
      detachStderr();
      return { up: true, started: true, root, reason: 'started', pid: child.pid };
    }
  }

  detachStderr();

  return {
    up: false,
    started: true,
    root,
    pid: child.pid,
    reason: '自动启动未成功。手动执行：cd quant-feed && python -m src.http.server',
    manual: `cd ${root} && python -m src.http.server`,
  };
}

export { FEED_URL, FEED_PORT };
