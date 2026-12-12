/**
 * The desk's only door to market data.
 *
 * quant-feed is a separate process that owns every network detail: the TDX
 * package format, the download cadence, the database. This module knows none of
 * that. It speaks HTTP, and when the feed is down it says so instead of
 * inventing numbers.
 *
 * The rule this file exists to enforce: **the desk never fabricates a price.**
 * A stale quote is a stale quote; a missing quote is an error the UI must show.
 */

const DEFAULT_BASE = 'http://127.0.0.1:8090';

export class FeedError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'FeedError';
    this.code = code ?? 'E_FEED';
  }
}

/** A short timeout: the feed is local, a slow answer means it is stuck. */
const TIMEOUT_MS = 2500;

async function call(baseUrl, path, { timeoutMs = TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(baseUrl + path, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new FeedError(body?.error ?? `feed returned HTTP ${response.status}`, 'E_FEED_HTTP');
    }
    return await response.json();
  } catch (error) {
    if (error?.name === 'AbortError') throw new FeedError(`feed timed out after ${timeoutMs}ms`, 'E_FEED_TIMEOUT');
    if (error instanceof FeedError) throw error;
    throw new FeedError(
      `feed unreachable at ${baseUrl}（采集服务没启动？）: ${error?.message ?? error}`,
      'E_FEED_DOWN',
    );
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Health probe. Returns `{up, stats, realtime}` and never throws — the desk
 * asks "is the feed alive" often enough that a throw would be noise.
 */
export async function feedHealth(baseUrl = DEFAULT_BASE) {
  try {
    const body = await call(baseUrl, '/health', { timeoutMs: 1200 });
    return { up: true, stats: body.db ?? null, realtime: body.realtime === true, note: body.note ?? null };
  } catch (error) {
    return { up: false, stats: null, realtime: false, note: error?.message ?? String(error) };
  }
}

/** Daily bars for one code, ascending. */
export async function fetchBars(baseUrl, code, limit = 120) {
  const body = await call(baseUrl, `/bars?code=${encodeURIComponent(code)}&limit=${limit}`);
  return body.bars ?? [];
}

/**
 * K-line + indicators + BS signals in one call.
 *
 * The signals come from the feed, which computes them with the same
 * `evaluate()` the backtest uses. The desk draws what it is given; it does not
 * re-derive the markers, because then the chart and the order would eventually
 * disagree.
 */
export async function fetchSignals(baseUrl, code, { limit = 120, cost = null } = {}) {
  const params = new URLSearchParams({ code, limit: String(limit) });
  if (cost !== null && cost !== undefined) params.set('cost', String(cost));
  const body = await call(baseUrl, `/signals?${params.toString()}`);
  return {
    code: body.code,
    name: body.name,
    series: body.series ?? [],
    signals: body.signals ?? [],
    position: body.position ?? null,
  };
}

/** The tradeable universe (indexes excluded by default). */
export async function fetchUniverse(baseUrl, { includeIndex = false } = {}) {
  const body = await call(baseUrl, `/universe?include_index=${includeIndex ? 1 : 0}`);
  return body.rows ?? [];
}

/** Latest close per code. Marked stale: this is not a live tick. */
export async function fetchQuotes(baseUrl, codes) {
  if (codes.length === 0) return [];
  const body = await call(baseUrl, `/quote?code=${encodeURIComponent(codes.join(','))}`);
  return body.quotes ?? [];
}

/**
 * Build a price lookup for the book sync. A quote that is missing stays missing
 * — no fallback to the cost price, because a position valued at cost hides a
 * loss.
 */
export async function priceMap(baseUrl, codes) {
  const quotes = await fetchQuotes(baseUrl, codes);
  const map = new Map();
  for (const quote of quotes) {
    if (quote.found === true && Number.isFinite(Number(quote.close))) {
      map.set(quote.code, { price: Number(quote.close), date: quote.date, stale: true });
    }
  }
  return map;
}

export { DEFAULT_BASE };
