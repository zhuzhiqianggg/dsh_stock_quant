/**
 * State migration.
 *
 * The roster has now changed meaning twice, and both times a naive merge put the
 * same person on the desk twice (measured 2026-12-12: two 校量, two 执中). So the
 * merge is by identity, in three passes, and anything left over is inspected
 * before it is kept:
 *
 *   1. same id
 *   2. a retired id that this member inherited
 *   3. the same name (roles get renamed between releases)
 *
 * Only then is a stored member treated as one the user added by hand — and even
 * that is refused if its name belongs to a retired role.
 */
import { DEFAULT_TEAM } from './roster.js';
import { blankBook } from './book.js';

export const STATE_VERSION = 3;

const RUNTIME_FIELDS = ['sessionId', 'lastTurnAt', 'status'];

/**
 * Retired id → the member that inherited its job.
 *
 * v0.2 花名册 (花名)        v0.3 流水线              v0.4 全链路（本版）
 *   mem_pm      掌局          mem_pm    掌局           pm      主理人
 *   mem_risk    守拙          mem_risk  守拙           risk    风控官
 *   mem_intel   听风          mem_intel 听风           sector  板块分析师（情绪→板块强度）
 *   mem_screener筛子          mem_screener 筛子        screener选股员
 *   mem_cb      转债客        mem_cb    转债客         theme   题材研究员（转债→题材视角）
 *   mem_backtrader 校量       mem_backtrader 校量      reviewer复盘归因官
 *   mem_trader  执中          mem_trader 执中           trader  交易员
 *   mem_ops     枢机          mem_ops   枢机           ops     运维工程师
 *   mem_strategy 观澜         ——                       ——（并入题材/选股）
 *   mem_factor  筑础          ——                       ops（并入数据运维）
 */
const FORMER_IDS = {
  mem_pm: 'pm',
  mem_risk: 'risk',
  mem_intel: 'sector',
  mem_cb: 'theme',
  mem_screener: 'screener',
  mem_backtrader: 'reviewer',
  mem_trader: 'trader',
  mem_ops: 'ops',
  mem_strategy: 'theme',
  mem_factor: 'ops',
  mem_backtest: 'reviewer',
  mem_exec: 'trader',
  mem_report: 'reviewer',
  mem_bull_main: 'bull',
  mem_bear_main: 'bear',
};

/**
 * Every name a shipped member has answered to. Used for pass 3, and to refuse a
 * leftover whose name belongs to a role that no longer exists.
 */
const ALIASES = {
  pm: ['掌局', '主理人', '组合经理', '组合经理 / 主理人'],
  risk: ['守拙', '风控官'],
  macro: ['宏观分析师', '宏观研判', '宏观研究员'],
  theme: ['题材研究员', '题材挖掘', '转债客', '可转债专家', '观澜', '策略研究员'],
  sector: ['板块分析师', '板块确认', '听风', '市场情报员'],
  screener: ['选股员', '选股', '筛子'],
  fundamental: ['基本面分析师', '基本面分析', '明理'],
  technical: ['技术面分析师', '技术面分析', '观势'],
  bull: ['多方研究员', '多方研究', '进取'],
  bear: ['空方研究员', '空方研究', '审慎'],
  reviewer: ['复盘归因官', '归因复盘', '回测与归因官', '校量'],
  trader: ['交易员', '交易执行', '执中'],
  ops: ['运维工程师', '运维与数据', '数据与运维', '枢机', '工程与运维', '筑础', '因子与数据工程师'],
};

/** Names that must never survive as a member: their role was folded away. */
const RETIRED_NAMES = new Set([
  '筑础', '因子与数据工程师', '观澜', '策略研究员',
  '回测与归因官', '选股', '筛子', '执中', '枢机', '听风', '转债客', '掌局', '守拙',
]);

function labelsFor(member) {
  const out = new Set();
  if (typeof member?.name === 'string') out.add(member.name);
  if (typeof member?.role === 'string') out.add(member.role);
  for (const alias of ALIASES[member?.id] ?? []) out.add(alias);
  return out;
}

function migrateTeam(team) {
  if (team === undefined || team === null) return structuredClone(DEFAULT_TEAM);
  const existing = Array.isArray(team.members) ? team.members.slice() : [];
  const used = new Set();
  const members = [];

  for (const spec of DEFAULT_TEAM.members) {
    // pass 1: same id
    let stored = existing.find((entry) => entry.id === spec.id && !used.has(entry));

    // pass 2: a retired id this member inherited
    if (stored === undefined) {
      stored = existing.find((entry) => !used.has(entry) && FORMER_IDS[entry.id] === spec.id);
    }

    // pass 3: same name / alias
    if (stored === undefined) {
      const wanted = labelsFor(spec);
      stored = existing.find((entry) => {
        if (used.has(entry)) return false;
        for (const label of labelsFor(entry)) if (wanted.has(label)) return true;
        return false;
      });
    }

    const runtime = {};
    if (stored !== undefined) {
      used.add(stored);
      for (const key of RUNTIME_FIELDS) if (stored[key] !== undefined) runtime[key] = stored[key];
    }
    members.push({ ...spec, ...runtime });
  }

  // Anything untouched is either a genuine user addition or roster debris.
  const shippedNames = new Set(members.map((m) => m.name));
  for (const entry of existing) {
    if (used.has(entry)) continue;
    if (shippedNames.has(entry.name)) continue;
    if (FORMER_IDS[entry.id] !== undefined) continue;
    if (RETIRED_NAMES.has(entry.name) || RETIRED_NAMES.has(entry.role)) continue;
    members.push(entry);
  }

  return {
    ...structuredClone(DEFAULT_TEAM),
    ...team,
    approvalPolicy: team.approvalPolicy ?? structuredClone(DEFAULT_TEAM.approvalPolicy),
    members,
  };
}

export function migrateState(state) {
  const next = { ...state };
  next.teams = Array.isArray(state.teams) && state.teams.length > 0
    ? state.teams.map(migrateTeam)
    : [structuredClone(DEFAULT_TEAM)];
  for (const key of ['tasks', 'approvals', 'meeting', 'log', 'runs', 'plans']) {
    if (!Array.isArray(next[key])) next[key] = [];
  }
  next.book = state.book ?? blankBook({ capitalCny: next.teams[0]?.capitalCny ?? 80000 });
  next.scheduler = state.scheduler ?? { enabled: true, points: [], lastFired: {} };
  next.seq = Number(state.seq) || 0;
  next.version = STATE_VERSION;
  return next;
}

export function rosterChanged(before, after) {
  const key = (state) => (state?.teams?.[0]?.members ?? []).map((m) => m.id).sort().join(',');
  return key(before) !== key(after);
}
