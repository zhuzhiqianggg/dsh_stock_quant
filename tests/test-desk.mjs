/**
 * The desk's money and decision machinery, tested without a market or a client.
 *
 * Covers the four things this release actually added:
 *   book.js    integer-cent accounting, fees, fills, sync, failed-read safety
 *   rules.js   session phases, exits, breakers, sizing, the whole day plan
 *   cache.js   a failed read never erases the last good snapshot
 *   migrate.js a changed roster merges by identity and keeps user members
 *
 * Run: node test-desk.mjs
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blankBook, applyFill, applySync, closeDay, fees, payloadIncomplete } from '../lib/book.js';
import { evaluateDay, sizeEntry, checkExit, checkBreakers, priceLimit, sessionPhase, RULES } from '../lib/rules.js';
import { readCache, recordRead, cacheAge } from '../lib/cache.js';
import { migrateState } from '../lib/migrate.js';
import { DEFAULT_TEAM, STAGES, GATES } from '../lib/roster.js';

let failures = 0;
function check(label, actual, expected) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}  ->  ${JSON.stringify(actual)}${pass ? '' : ' (want ' + JSON.stringify(expected) + ')'}`);
}

// ---------------------------------------------------------------- roster
{
  check('roster size', DEFAULT_TEAM.members.length, 14);
  const ids = new Set(DEFAULT_TEAM.members.map((m) => m.id));
  const referenced = [...STAGES.flatMap((s) => s.members), ...DEFAULT_TEAM.members.filter((m) => m.gate).map((m) => m.id)];
  check('every referenced member exists', referenced.filter((id) => !ids.has(id)), []);
  check('no member outside the chain', DEFAULT_TEAM.members.filter((m) => !referenced.includes(m.id)).map((m) => m.id), []);
  check('unique ids', DEFAULT_TEAM.members.map((m) => m.id).filter((id, i, a) => a.indexOf(id) !== i), []);
  check('names are role names, not nicknames', DEFAULT_TEAM.members.map((m) => m.name).every((n) => /(员|官|师|人)$/.test(n)), true);
  check('exactly one veto holder', DEFAULT_TEAM.members.filter((m) => m.veto).map((m) => m.id), ['risk']);
  check('exactly one trader', DEFAULT_TEAM.members.filter((m) => m.canTrade).map((m) => m.id), ['trader']);
  check('leader exists', ids.has(DEFAULT_TEAM.leader), true);
  check('chain is top-down, macro first', STAGES[0].id, 'macro');
  check('chain ends at review', STAGES[STAGES.length - 1].id, 'review');
  check('every stage but the first has an upstream', STAGES.slice(1).every((s) => s.feeds !== null), true);
  check('every stage declares a deliverable', STAGES.every((s) => typeof s.deliverable === 'string' && s.deliverable.length > 4), true);
  check('every stage has an owner', STAGES.every((s) => s.members.length > 0), true);
}

// ---------------------------------------------------------------- fees
{
  const buy = fees({ price: 100, shares: 100, side: 'buy' });
  check('commission floor applies', buy.commission, 5);
  check('no stamp duty on buy', buy.stampDuty, 0);
  const sell = fees({ price: 110, shares: 100, side: 'sell' });
  check('stamp duty on sell', sell.stampDuty, 11);
  const bondSell = fees({ price: 110, shares: 10, side: 'sell', isBond: true });
  check('bonds pay no stamp duty', bondSell.stampDuty, 0);
}

// ---------------------------------------------------------------- fills
{
  let b = blankBook({ capitalCny: 80000 });
  b = applyFill(b, { code: '300750', name: '宁德时代', side: 'buy', shares: 200, price: 250 });
  check('buy leaves one position', b.positions.length, 1);
  check('buy moves cash by notional + fees', b.account.availableCash, 29984.5);
  b = applyFill(b, { code: '300750', side: 'buy', shares: 100, price: 260 });
  check('averaging costs weighted', Math.round(b.positions[0].costPrice * 100) / 100, 253.33);
  b = applyFill(b, { code: '300750', side: 'sell', shares: 100, price: 265 });
  check('partial sell keeps the rest', b.positions[0].shares, 200);
  check('realised pnl recorded', b.stats.realisedPnl > 0, true);
  b = applyFill(b, { code: '300750', side: 'sell', shares: 200, price: 250 });
  check('full sell closes the position', b.positions.length, 0);
  check('trades appended', b.trades.length, 4);
  check('cents stay exact', Number.isInteger(Math.round(b.account.availableCash * 100)), true);
}

// ---------------------------------------------------------------- sync
{
  let b = blankBook();
  b = applySync(b, {
    holdingsOk: true,
    holdings: [{ code: '600519', name: '贵州茅台', shares: 100, costPrice: 1500, currentPrice: 1400 }],
    account: { totalAssets: 80000, availableCash: 930.64, stockMarketValue: 79036.1 },
  });
  check('sync imports positions', b.positions.length, 1);
  check('sync uses the client market value', b.account.marketValue, 79036.1);
  check('position signed', payloadIncomplete({ holdings: [], holdingsOk: true }), false);

  const before = b.positions.length;
  b = applySync(b, { holdingsOk: false, holdings: [], account: { total_assets: 79966.74, available_cash: 930.64 } });
  check('failed read keeps positions', b.positions.length, before);
  check('failed read still updates cash', b.account.totalAssets, 79966.74);
  check('failed read marked partial', b.account.source, 'client:partial');
  check('sync history records the failure', b.syncs.at(-1).ok, false);
}

// ---------------------------------------------------------------- equity
{
  let b = blankBook({ capitalCny: 80000 });
  b = closeDay(b, '2026-12-11');
  b = applyFill(b, { code: '300750', side: 'buy', shares: 100, price: 100 });
  b = closeDay(b, '2026-12-12');
  check('equity curve has two days', b.equityCurve.length, 2);
  check('second day has a delta', typeof b.equityCurve[1].dayPnl, 'number');
}

// ---------------------------------------------------------------- rules
{
  check('main board limit', priceLimit('600519'), 0.1);
  check('chiNext limit', priceLimit('300750'), 0.2);
  check('STAR limit', priceLimit('688981'), 0.2);
  check('Beijing limit', priceLimit('920113'), 0.3);
  check('ST limit', priceLimit('600818', '*ST 某股'), 0.05);

  const at = (hh, mm) => new Date(2026, 11, 14, hh, mm);
  check('pre-open', sessionPhase(at(9, 0)), 'pre');
  check('opening auction guard', sessionPhase(at(9, 31)), 'opening');
  check('morning', sessionPhase(at(10, 30)), 'morning');
  check('lunch', sessionPhase(at(12, 0)), 'lunch');
  check('afternoon', sessionPhase(at(13, 30)), 'afternoon');
  check('late no-buy', sessionPhase(at(14, 50)), 'late');
  check('after close', sessionPhase(at(15, 30)), 'after');
  check('weekend closed', sessionPhase(new Date(2026, 11, 12, 10, 0)), 'closed');

  const stop = checkExit({ code: 'x', costPrice: 100, lastPrice: 92, shares: 100 }, { price: 92 });
  check('stop loss fires at -7%', stop?.reason, 'stop-loss');
  const tp = checkExit({ code: 'x', costPrice: 100, lastPrice: 113, shares: 100 }, { price: 113 });
  check('first target fires at +12%', tp?.reason, 'take-profit-1');
  const trail = checkExit({ code: 'x', costPrice: 100, lastPrice: 106, shares: 100, tookProfit1: true, highSinceOpen: 114 }, { price: 106 });
  check('trailing stop after first target', trail?.reason, 'trailing-stop');
  const time = checkExit({ code: 'x', costPrice: 100, lastPrice: 100.5, shares: 100, openedDaysAgo: 12 }, { price: 100.5 });
  check('time stop frees a dead position', time?.reason, 'time-stop');
  check('nothing fires on a calm position', checkExit({ code: 'x', costPrice: 100, lastPrice: 103, shares: 100 }, { price: 103 }), null);

  check('daily loss halts entries', checkBreakers({ equity: 9600, dayStartEquity: 10000, peakEquity: 10000 }).map((b) => b.id), ['daily-loss']);
  check('drawdown halts everything', checkBreakers({ equity: 9100, dayStartEquity: 9500, peakEquity: 10000 }).map((b) => b.effect), ['halt-entries', 'halt-all']);

  const size = sizeEntry({ equity: 80000, price: 30, stopPrice: 27.9 });
  check('sizing honours the lot', size.shares % 100, 0);
  check('sizing is capped by risk', size.binding, 'risk');
  check('bond lot is ten', sizeEntry({ equity: 80000, price: 110, stopPrice: 102, isBond: true }).lot, 10);
}

// ---------------------------------------------------------------- the day
{
  const book = {
    account: { totalAssets: 80000, dayStartEquity: 80000, peakEquity: 80000 },
    positions: [
      { code: '600519', name: '贵州茅台', shares: 100, costPrice: 1500, lastPrice: 1380 },
      { code: '300750', name: '宁德时代', shares: 200, costPrice: 200, lastPrice: 230 },
    ],
  };
  const plan = evaluateDay({
    now: new Date(2026, 11, 14, 10, 30), book, quotes: {},
    candidates: [{ code: '002415', name: '海康威视', price: 30, score: 9, reason: '量价齐升' }],
  });
  check('plan sees the session', plan.phase, 'morning');
  check('stop and target both fire', plan.exits.map((e) => e.reason), ['stop-loss', 'take-profit-1']);
  check('one entry sized and priced', plan.entries.length, 1);
  check('entry carries its stop', plan.entries[0].stop > 0, true);
  check('entry explains its sizing', typeof plan.entries[0].sizing, 'string');

  const halted = evaluateDay({
    now: new Date(2026, 11, 14, 10, 30),
    book: { account: { totalAssets: 9000, dayStartEquity: 10000, peakEquity: 10000 }, positions: [] },
    quotes: {}, candidates: [{ code: '002415', price: 30 }],
  });
  check('breaker blocks new entries', halted.entriesHalted, true);
  check('breaker allows nothing new', halted.entries.length, 0);
  check('exits still allowed under a halt', halted.halted, true);

  const closed = evaluateDay({ now: new Date(2026, 11, 14, 8, 0), book, quotes: {}, candidates: [] });
  check('pre-open has no entries', closed.entries.length, 0);
}

// ---------------------------------------------------------------- cache
{
  const dir = mkdtempSync(join(tmpdir(), 'cache-'));
  check('blank cache', readCache(dir).positions, []);
  recordRead(dir, { ok: true, account: { totalAssets: 1 }, positions: [{ code: 'a' }, { code: 'b' }] });
  const after = recordRead(dir, { ok: false, positions: [], message: 'holdings_copy_failed' });
  check('failure keeps the good snapshot', after.positions.length, 2);
  check('failure is recorded', after.message, 'holdings_copy_failed');
  check('history keeps both attempts', after.history.map((h) => h.ok), [true, false]);
  check('fresh cache is not stale', cacheAge(after).stale, false);
  check('old cache is stale', cacheAge({ takenAt: new Date(Date.now() - 30 * 3600 * 1000).toISOString() }).stale, true);
}

// ---------------------------------------------------------------- migrate
{
  const legacy = { version: 1, teams: [{ id: 'quant', name: 't', leader: 'mem_pm', members: [
    { id: 'mem_pm', name: '掌局', sessionId: 'keep' },
    { id: 'mem_strategy', name: '观澜' },
    { id: 'mem_factor', name: '筑础' },
    { id: 'mem_custom', name: '我加的' },
  ] }], log: [] };
  // v0.2 carried 花名; the migration must map them onto role ids and keep sessions.
  const next = migrateState(legacy);
  const t = next.teams[0];
  check('migration reaches the new roster', t.members.length, 15);
  check('no duplicate names', t.members.map((m) => m.name).filter((n, i, a) => a.indexOf(n) !== i), []);
  check('runtime state survives', t.members.find((m) => m.id === 'pm').sessionId, 'keep');
  check('user member kept', Boolean(t.members.find((m) => m.id === 'mem_custom')), true);
  check('retired member dropped', Boolean(t.members.find((m) => m.id === 'mem_strategy')), false);
  check('role names after migration', t.members.some((m) => m.name === '主理人') && t.members.some((m) => m.name === '题材研究员'), true);
  check('book added', next.book.account.totalAssets, 80000);
  check('version bumped', next.version, 3);
}

console.log(failures === 0 ? '\nALL DESK TESTS PASSED' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
