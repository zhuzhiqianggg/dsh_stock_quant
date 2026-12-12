/**
 * Seed the book from the last good read, once.
 *
 * The desk has real numbers from the last successful client read (account total,
 * cash, market value). The client is now parked, so those numbers would otherwise
 * be lost behind a blank book that reads as "¥0". This imports the cache into the
 * book only when the book is still untouched (`source: 'seed'`), and leaves a
 * marker so it never runs twice.
 *
 * Run: node seed-book.mjs
 */
import { readCache } from '../lib/cache.js';
import { blankBook, applySync } from '../lib/book.js';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DESK = process.env.QUANT_DESK_DIR ?? join(process.env.USERPROFILE ?? process.env.HOME, '.dsh', 'quant-desk');
const deskFile = join(DESK, 'desk.json');

const cache = readCache(DESK);
console.log('cache takenAt:', cache.takenAt, '| ok:', cache.ok, '| positions:', cache.positions.length);
if (!cache.account) {
  console.log('no cached account; nothing to seed');
  process.exit(0);
}

if (!existsSync(deskFile)) {
  console.log('no desk.json yet; the plugin will seed itself');
  process.exit(0);
}

const state = JSON.parse(readFileSync(deskFile, 'utf8'));
const book = state.book ?? blankBook();
if (book.account?.source !== 'seed') {
  console.log('book already holds real data (source =', book.account?.source, '); not overwriting');
  process.exit(0);
}

// Only the account is known for sure: the last read returned cash but no
// holdings list, so positions stay empty and say so through the sync log.
const next = applySync(book, {
  holdingsOk: true,
  holdings: cache.positions ?? [],
  account: {
    totalAssets: cache.account.total_assets ?? cache.account.totalAssets,
    availableCash: cache.account.available_cash ?? cache.account.availableCash,
    stockMarketValue: cache.account.stock_market_value ?? cache.account.stockMarketValue,
    totalPnl: cache.account.total_profit_loss ?? cache.account.totalPnl,
    dailyPnl: cache.account.daily_profit_loss ?? cache.account.dailyPnl,
  },
}, { source: 'cache:last-read' });

state.book = next;
state.seq = (state.seq ?? 0) + 1;
state.log = [...(state.log ?? []), {
  seq: state.seq,
  at: new Date().toISOString(),
  type: 'book/seeded',
  actor: 'system',
  payload: { from: 'cache', takenAt: cache.takenAt, positions: next.positions.length, totalAssets: next.account.totalAssets },
}];
if (!existsSync(DESK)) mkdirSync(DESK, { recursive: true });
writeFileSync(deskFile, JSON.stringify(state, null, 1), 'utf8');
console.log('seeded: assets', next.account.totalAssets, '| cash', next.account.availableCash, '| mv', next.account.marketValue, '| positions', next.positions.length);
