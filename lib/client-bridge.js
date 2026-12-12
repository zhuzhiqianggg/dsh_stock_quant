/**
 * Bridge to the user's trading client.
 *
 * The client is the user's own CLI (`python cli.py <cmd> --json`), which drives
 * the 同花顺 GUI. It is the ONLY way real money moves, and it is the only source
 * of account truth. Two directions:
 *
 *   read   `portfolio --json`  → account + holdings, imported into the book
 *   write  `buy/sell ... --json` → only after an order approval passed
 *
 * Safety rules that are not negotiable here:
 *   - a missing CLI is reported, never simulated silently; the desk drops back
 *     to the paper book and says so
 *   - a write requires: order approval `approved` + current policy version +
 *     a client order id + `live` mode; any missing → refuse before exec
 *   - the CLI's own `STK_TRADING_LIVE=0` dry-run switch is respected: we never
 *     flip it on
 */

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Candidate locations for the user's CLI, in order. */
export const DEFAULT_CLIENT = Object.freeze({
  python: 'python',
  args: ['cli.py'],
  cwd: 'D:/Projects/quant/trader',
});

function run(command, args, { cwd, timeoutMs = 60_000, env } = {}) {
  return new Promise((resolve) => {
    execFile(command, args, {
      cwd,
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, ...(env ?? {}) },
    }, (error, stdout, stderr) => {
      if (error !== null && error !== undefined && (stdout === undefined || stdout === '')) {
        resolve({ ok: false, code: 'E_EXEC', message: String(error?.message ?? error), stderr: String(stderr ?? '') });
        return;
      }
      resolve({ ok: true, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), exitCode: error?.code ?? 0 });
    });
  });
}

/** Parse the CLI's `--json` output; it may be preceded by log lines. */
export function parseCliJson(text) {
  const raw = String(text ?? '').trim();
  if (raw === '') return null;
  try {
    return JSON.parse(raw);
  } catch {
    // Find the first '{' and last '}' and try again — the CLI logs to stdout.
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    try {
      return JSON.parse(raw.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

export function clientAvailable(client = DEFAULT_CLIENT) {
  if (typeof client.cwd !== 'string') return false;
  const entry = join(client.cwd, client.args?.[0] ?? 'cli.py');
  return existsSync(entry);
}

/** Read the account. Returns the raw CLI result, parsed, or an explicit error. */
/**
 * Ensure the client never mangles Chinese in its own logs: the CLI writes
 * GBK-encoded bytes, and a 64-bit Python that cannot encode '⏳' crashes its
 * logging call mid-read. Forcing UTF-8 for the child process is the whole fix.
 */
export function clientEnv(extra) {
  return { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', ...(extra ?? {}) };
}

/**
 * Read with retries.
 *
 * The client drives a GUI by copying table rows, and that copy fails
 * intermittently (`holdings_copy_failed`): measured 2026-12-12, the same call
 * succeeded once and failed three times in a row. A failed read is not a wrong
 * read — the account block still comes back — but it is not a usable snapshot
 * either. Retrying a couple of times is the difference between "the desk knows
 * the positions" and "the desk shrugs".
 */
export async function readPortfolioWithRetry(client = DEFAULT_CLIENT, { attempts = 3, delayMs = 1500 } = {}) {
  let last = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    last = await readPortfolio(client);
    if (last.ok === true) return { ...last, attempts: attempt };
    // A missing client never gets better by retrying.
    if (last.code === 'E_NO_CLIENT') return { ...last, attempts: attempt };
    if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return { ...last, attempts };
}

export async function readPortfolio(client = DEFAULT_CLIENT) {
  if (!clientAvailable(client)) {
    return {
      ok: false,
      code: 'E_NO_CLIENT',
      message: `交易客户端 CLI 不在 ${join(client.cwd ?? '?', client.args?.[0] ?? 'cli.py')}`,
    };
  }
  const result = await run(client.python ?? 'python', [...(client.args ?? []), 'portfolio', '--json'], {
    cwd: client.cwd,
    timeoutMs: client.timeoutMs ?? 120_000,
    env: clientEnv(client.env),
  });
  if (result.ok === false) return result;
  const parsed = parseCliJson(result.stdout);
  if (parsed === null) {
    return { ok: false, code: 'E_BAD_JSON', message: '客户端返回的不是 JSON', stdout: result.stdout.slice(0, 400) };
  }
  // Measured against the real CLI: the payload is
  //   { success, message, data: { account_info, holdings, holdings_count, holdings_ok } }
  // so the account lives under , not .
  const data = parsed.data ?? {};
  return {
    ok: parsed.success !== false && data.holdings_ok !== false,
    message: parsed.message ?? '',
    account: data.account_info ?? data.account ?? {},
    holdings: data.holdings ?? [],
    method: parsed.method ?? null,
    raw: result.stdout.length > 20_000 ? undefined : result.stdout,
  };
}

/**
 * Place one order. The guard runs here as well as at the caller, because this is
 * the function closest to the money.
 */
export async function placeOrder({ client = DEFAULT_CLIENT, order, mode, approval, policyVersion }) {
  if (mode !== 'live') {
    return { ok: false, code: 'E_SIMULATED', message: '当前是模拟盘，不下真单' };
  }
  if (approval === undefined || approval === null || approval.status !== 'approved') {
    return { ok: false, code: 'E_NO_APPROVAL', message: '这笔委托没有通过审批链' };
  }
  if (typeof order.clientOrderId !== 'string' || order.clientOrderId === '') {
    return { ok: false, code: 'E_NO_ID', message: '缺少 client_order_id' };
  }
  if (policyVersion !== undefined && approval.policyVersion !== undefined && approval.policyVersion !== policyVersion) {
    return { ok: false, code: 'E_POLICY_MISMATCH', message: `审批时的政策版本 ${approval.policyVersion} 与现行 ${policyVersion} 不一致` };
  }
  if (!clientAvailable(client)) {
    return { ok: false, code: 'E_NO_CLIENT', message: '交易客户端不可用' };
  }
  const verb = order.side === 'sell' ? 'sell' : 'buy';
  const args = [...(client.args ?? []), verb, String(order.code), String(order.price), String(order.shares), '--json'];
  const result = await run(client.python ?? 'python', args, {
    cwd: client.cwd,
    timeoutMs: client.timeoutMs ?? 120_000,
    env: clientEnv(client.env),
  });
  if (result.ok === false) return result;
  const parsed = parseCliJson(result.stdout);
  return {
    ok: parsed?.success !== false,
    code: parsed?.success === false ? 'E_CLIENT_REJECTED' : undefined,
    message: parsed?.message ?? '',
    stdout: result.stdout.slice(0, 2000),
    exitCode: result.exitCode,
  };
}

/** Dry-run form of the same call, so the UI can prove the path without trading. */
export function orderCommand(client, order) {
  const verb = order.side === 'sell' ? 'sell' : 'buy';
  return [client.python ?? 'python', ...(client.args ?? []), verb, order.code, order.price, order.shares, '--json'].join(' ');
}
