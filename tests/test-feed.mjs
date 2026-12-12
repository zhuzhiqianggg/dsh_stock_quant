/**
 * quant-feed 客户端测试。
 *
 * 用真实的 feed 服务（如果起着）和假的 fetch 两种方式，
 * 重点验证：**拿不到数据时必须报错，绝不能编一个价格出来。**
 */
import assert from 'node:assert/strict';
import { FeedError, feedHealth, fetchBars, fetchQuotes, fetchSignals, priceMap } from '../lib/feed.js';

let pass = 0;
let fail = 0;
const check = async (label, fn) => {
  try {
    await fn();
    pass += 1;
    console.log('PASS  ' + label);
  } catch (error) {
    fail += 1;
    console.log('FAIL  ' + label + '  ' + (error?.message ?? error));
  }
};

const BASE = 'http://127.0.0.1:8090';

// ---------------------------------------------------------------- live
console.log('=== 真实服务 ===');
const health = await feedHealth(BASE);
console.log('  health:', JSON.stringify(health));
await check('服务在线', () => assert.equal(health.up, true));
await check('库有数据', () => assert.ok(health.stats.rows > 200000, String(health.stats.rows)));
await check('明确标注非实时', () => assert.equal(health.realtime, false));

await check('取到 K 线', async () => {
  const bars = await fetchBars(BASE, '600519', 30);
  assert.ok(bars.length >= 20, `只有 ${bars.length} 根`);
  assert.ok(bars[0].close > 0);
});

await check('取到信号与指标', async () => {
  const data = await fetchSignals(BASE, '600519', { limit: 60 });
  assert.equal(data.code, '600519');
  assert.equal(data.name, '贵州茅台');
  assert.ok(data.series.length >= 24);
  const last = data.series.at(-1);
  assert.equal(typeof last.ma20, 'number');
  assert.ok(last.ma20 > 0, `ma20=${last.ma20}`);
});

await check('取到报价', async () => {
  const quotes = await fetchQuotes(BASE, ['600519', '300750']);
  assert.equal(quotes.length, 2);
  assert.ok(quotes.every((q) => q.found === true));
  assert.ok(quotes.every((q) => q.stale === true), '必须标注 stale');
});

await check('priceMap 只收找到的', async () => {
  const map = await priceMap(BASE, ['600519', 'NOTREAL']);
  assert.equal(map.size, 1);
  assert.ok(map.get('600519').price > 1000);
});

// ---------------------------------------------------------------- down
console.log('\n=== 服务不可达 ===');
globalThis.fetch = async () => { throw new Error('connect ECONNREFUSED'); };
await check('health 不抛，返回 up=false', async () => {
  const result = await feedHealth('http://127.0.0.1:59999');
  assert.equal(result.up, false);
  assert.ok(result.note.includes('unreachable') || result.note.includes('ECONNREFUSED') || result.note.length > 0);
});

await check('fetchBars 抛 FeedError', async () => {
  await assert.rejects(() => fetchBars('http://127.0.0.1:59999', '600519'), (error) => {
    assert.ok(error instanceof FeedError);
    assert.equal(error.code, 'E_FEED_DOWN');
    return true;
  });
});

await check('fetchSignals 抛而不是返回空', async () => {
  await assert.rejects(() => fetchSignals('http://127.0.0.1:59999', '600519'));
});

await check('priceMap 抛而不是返回空 Map', async () => {
  // 空 Map 会让账本显示 0 市值，看起来像"清仓了"，这是最危险的假象
  await assert.rejects(() => priceMap('http://127.0.0.1:59999', ['600519']));
});

// ---------------------------------------------------------------- HTTP error
console.log('\n=== HTTP 错误码 ===');
globalThis.fetch = async () => ({
  ok: false,
  status: 404,
  json: async () => ({ ok: false, error: 'no bars for 999999' }),
});
await check('404 转成 FeedError 带原因', async () => {
  await assert.rejects(() => fetchBars(BASE, '999999'), (error) => {
    assert.ok(error instanceof FeedError);
    assert.equal(error.code, 'E_FEED_HTTP');
    assert.ok(error.message.includes('999999'), error.message);
    return true;
  });
});

// ---------------------------------------------------------------- timeout
console.log('\n=== 超时 ===');
globalThis.fetch = (_url, options) => new Promise((_resolve, reject) => {
  options.signal.addEventListener('abort', () => {
    const error = new Error('aborted');
    error.name = 'AbortError';
    reject(error);
  });
});
await check('超时转成 E_FEED_TIMEOUT', async () => {
  await assert.rejects(() => fetchBars(BASE, '600519', 10), (error) => {
    assert.equal(error.code, 'E_FEED_TIMEOUT');
    return true;
  });
});

console.log(`\n${fail === 0 ? 'ALL FEED CLIENT TESTS PASSED' : fail + ' FAILED'} (${pass} passed)`);
process.exit(fail === 0 ? 0 : 1);
