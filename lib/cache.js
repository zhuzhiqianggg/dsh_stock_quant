/**
 * scheduled.json — what the desk last read from the trading client.
 *
 * The GUI-driven client is unreliable by nature (it copies screen rows), and a
 * read costs half a minute of the user's desktop. So the desk never reads it on
 * its own:
 *
 *   - every successful read is cached here, with the time it was taken
 *   - a failed read leaves the cache untouched and records why
 *   - the UI shows the cache with its timestamp, never a blank as if it were zero
 *
 * That is the difference between "we don't know the positions right now" and
 * "you have no positions".
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const MAX_HISTORY = 30;

export function cacheFile(dir) {
  return join(dir, 'scheduled.json');
}

function blank() {
  return { version: 1, account: null, positions: [], takenAt: null, source: null, ok: false, message: null, history: [] };
}

export function readCache(dir) {
  const file = cacheFile(dir);
  if (!existsSync(file)) return blank();
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return { ...blank(), ...parsed };
  } catch {
    return { ...blank(), message: '缓存文件损坏，已忽略' };
  }
}

function writeCache(dir, value) {
  const file = cacheFile(dir);
  const parent = dirname(file);
  if (!existsSync(parent)) mkdirSync(parent, { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 1), 'utf8');
  renameSync(tmp, file);
}

/**
 * Record the outcome of a read.
 *
 * A failed read never overwrites a good cache: it only appends a history row, so
 * the last known positions survive a bad morning and the failure is visible
 * instead of being papered over with zeros.
 */
export function recordRead(dir, { ok, account, positions, message, source = 'client' }) {
  const current = readCache(dir);
  const at = new Date().toISOString();
  const history = [
    ...(current.history ?? []),
    { at, ok: Boolean(ok), positions: Array.isArray(positions) ? positions.length : 0, message: message ?? null },
  ].slice(-MAX_HISTORY);

  if (ok === true) {
    const next = {
      version: 1,
      account: account ?? null,
      positions: Array.isArray(positions) ? positions : [],
      takenAt: at,
      source,
      ok: true,
      message: message ?? null,
      history,
    };
    writeCache(dir, next);
    return next;
  }

  const next = { ...current, ok: false, message: message ?? '读取失败', history };
  writeCache(dir, next);
  return next;
}

/** A cache older than the session it describes should say so, not pretend. */
export function cacheAge(cache, now = new Date()) {
  if (!cache?.takenAt) return null;
  const ms = now.getTime() - new Date(cache.takenAt).getTime();
  if (!Number.isFinite(ms)) return null;
  return { ms, minutes: Math.floor(ms / 60000), stale: ms > 20 * 60 * 60 * 1000 };
}
