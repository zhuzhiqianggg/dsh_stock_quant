/**
 * HTTP surface of the quant desk. Read-only routes are open to the desk UI;
 * every write goes through `mutate` on the store, which appends to the log.
 *
 * Endpoints (all under /quant):
 *   GET  /quant/api/state                the whole desk (teams, tasks, approvals, meeting, log tail)
 *   GET  /quant/api/events?since=<seq>   long-poll change feed for the UI
 *   GET  /quant/api/status               market workspace summary (policy, capital, snapshot, review)
 *   GET  /quant/api/team                 the bundled catalog (team.yml + talents)
 *   GET  /quant/api/models               available provider/model routes for the member editor
 *   POST /quant/api/command              { type, payload } -> store mutation
 *
 * Explicitly absent: any route that places, cancels or simulates an order.
 * Trading arrives with the user's own skill; this host only records decisions.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { probeAgents } from './diag.js';
import { inspectSession } from './session-probe.js';
import { probeSessionRead } from './session-probe2.js';
import { memberStatus } from './status.js';
import { evaluateDay, RULES, sizeEntry, sessionPhase } from './rules.js';
import { readPortfolio, readPortfolioWithRetry, clientAvailable, placeOrder, orderCommand, DEFAULT_CLIENT } from './client-bridge.js';
import { readCache, recordRead, cacheAge } from './cache.js';
import { PARKED, clientEnabled, PARKED_REASON } from './parked.js';
import { graphView } from './runs.js';
import { GATES, STAGES, chainView } from './roster.js';
import { ANOMALY, EXIT_RULES, REASON_DIMS, decoratePlanLine, positionBoard, strategyHealth, watchlist, pairSwap } from './desk.js';
import { FeedError, fetchBars, fetchSignals, feedHealth, priceMap } from './feed.js';
import { buildWatchlist, watchSummary } from './watch.js';
import { advise } from './advice.js';
import { readRuntime, writeRuntime, describeRuntime } from './runtime-flags.js';
import { adoptRequest, agentReview } from './adopt.js';
import { chainProgress, lastDeliverable, stageReadiness, openDay } from './day.js';
import { resolveActor } from './actor.js';

const WORKSPACE_CANDIDATES = ['C:/Users/zhuzhiqiang/works'];
const PACKAGE_DIR = decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1');
const DATA_DIR = join(PACKAGE_DIR, 'data');

/** 跨模块共享的运行时状态。index.js 写，这里读。 */
export const moduleState = {
  /** 管家巡检结果 */
  steward: null,
  /** 运行开关（每台机器独立） */
  runtime: null,
};

export function workspaceRoot() {
  const env = process.env.QUANT_WORKSPACE;
  const list = env !== undefined && env !== '' ? [env, ...WORKSPACE_CANDIDATES] : WORKSPACE_CANDIDATES;
  for (const dir of list) {
    if (existsSync(join(dir, 'quant-ledger'))) return dir;
  }
  return list[0] ?? null;
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function readText(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

/** Mirror of the market workspace: what the ledger already knows. */
export function marketStatus() {
  const root = workspaceRoot();
  const policyText = root === null ? null : readText(join(root, 'quant-ledger', 'risk-policy.yaml'));
  const version = /^policy_version:\s*(\S+)/m.exec(policyText ?? '')?.[1] ?? null;
  const mode = /^mode:\s*(\S+)/m.exec(policyText ?? '')?.[1] ?? null;
  const capital = /^\s+nominal_base_cny:\s*(\d+)/m.exec(policyText ?? '')?.[1] ?? null;

  let lastReview = null;
  const dailyDir = root === null ? null : join(root, 'quant-reports', 'daily');
  if (dailyDir !== null && existsSync(dailyDir)) {
    const days = readdirSync(dailyDir).filter((name) => name.startsWith('daily-') && name.endsWith('.md')).sort();
    lastReview = days.length > 0 ? days[days.length - 1].slice(6, 16) : null;
  }

  let lastSnapshot = null;
  const snapRoot = root === null ? null : join(root, 'quant-data', 'snapshots');
  if (snapRoot !== null && existsSync(snapRoot)) {
    const days = readdirSync(snapRoot).sort();
    const newest = days.length > 0 ? days[days.length - 1] : null;
    if (newest !== null) {
      const manifest = readJson(join(snapRoot, newest, 'manifest.json'));
      const snapshotId = manifest?.snapshot_id ?? null;
      lastSnapshot = {
        date: newest,
        snapshotId,
        verified: snapshotId !== null && existsSync(join(root, 'quant-data', 'db', snapshotId + '.yaml')),
        takenAt: manifest?.taken_at ?? null,
        entries: Array.isArray(manifest?.entries) ? manifest.entries.length : null,
      };
    }
  }

  let tradingDay = null;
  const cal = root === null ? null : readJson(join(root, 'quant-data', 'snapshots', lastSnapshot?.date ?? '', 'trade_calendar.json'));
  if (cal !== null) tradingDay = cal?.trading_day ?? null;

  return {
    ok: true,
    workspace: root,
    policy: { version, mode, capitalCny: capital === null ? null : Number(capital) },
    lastReview,
    lastSnapshot,
    tradingDay,
  };
}

/** The bundled catalog, parsed far enough for the member editor. */
export function teamCatalog() {
  const teamText = readText(join(DATA_DIR, 'teams', 'quant', 'team.yml')) ?? '';
  const ids = [...teamText.matchAll(/talent:\s*([a-z0-9-]+)/g)].map((match) => match[1]);
  const talents = [];
  for (const id of ids) {
    const text = readText(join(DATA_DIR, 'talents', id, 'talent.yml'));
    if (text === null) continue;
    const pick = (key) => new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(text)?.[1]?.trim() ?? null;
    const modelLine = /^model:\s*\{(.+)\}$/m.exec(text)?.[1] ?? null;
    const model = modelLine === null ? null : Object.fromEntries(
      modelLine.split(',').map((part) => part.split(':').map((piece) => piece.trim())),
    );
    talents.push({
      id,
      name: pick('name'),
      role: pick('role'),
      duty: pick('duty'),
      description: pick('description'),
      personality: pick('personality'),
      skills: pick('skills'),
      model,
    });
  }
  return { id: 'quant', teamYml: teamText, talents };
}

/**
 * Provider/model routes the host can actually run, shaped for the member
 * editor. `agentDefaultModel.currentSelection()` is the one always-available
 * fact; a richer catalog appears when the host exposes `agentDefaultModel.list`.
 */
export function modelRoutes(services) {
  const selection = typeof services.agentDefaultModel?.currentSelection === 'function'
    ? services.agentDefaultModel.currentSelection()
    : null;
  const routes = [];
  const seen = new Set();
  const push = (provider, model, reasoningEffort) => {
    if (typeof provider !== 'string' || provider === '') return;
    if (typeof model !== 'string' || model === '') return;
    const key = `${provider}/${model}`;
    if (seen.has(key)) return;
    seen.add(key);
    routes.push({ provider, model, reasoningEffort: reasoningEffort ?? null });
  };
  if (selection !== null) push(selection.provider, selection.model, selection.reasoningEffort);
  const list = typeof services.agentDefaultModel?.list === 'function' ? services.agentDefaultModel.list() : null;
  if (Array.isArray(list)) {
    for (const entry of list) push(entry?.provider, entry?.model, entry?.reasoningEffort);
  }
  return { ok: true, current: selection ?? null, routes };
}

function send(res, body, statusCode = 200) {
  let payload;
  if (typeof body === 'string') {
    payload = body;
  } else {
    try {
      payload = JSON.stringify(body);
    } catch (error) {
      payload = JSON.stringify({ ok: false, code: 'E_SERIALIZE', message: String(error?.message ?? error) });
      statusCode = 500;
    }
  }
  res.statusCode = statusCode;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(payload);
}

/** Reduce a parent probe to plain data; the live Agent must never be serialised. */
function summarizeParent(info) {
  if (info === null || info === undefined) return null;
  const attachment = info.agent ?? null;
  return {
    found: attachment !== null,
    reason: info.reason ?? null,
    source: info.source ?? null,
    agentId: attachment === null ? null : (safeRead(() => String(attachment.id ?? '')) || null),
    status: attachment === null ? null : (safeRead(() => String(attachment.status ?? '')) || null),
  };
}

function safeRead(fn) {
  try {
    return fn();
  } catch {
    return '';
  }
}

/** Waiters for the long-poll feed, one array keyed by the last seq a caller saw. */
export function createEventHub() {
  const waiters = new Set();
  return {
    broadcast(event) {
      for (const waiter of [...waiters]) {
        if (event.seq > waiter.since) {
          waiters.delete(waiter);
          clearTimeout(waiter.timer);
          waiter.resolve([event]);
        }
      }
    },
    wait(since, timeoutMs) {
      return new Promise((resolve) => {
        const waiter = { since, resolve };
        waiter.timer = setTimeout(() => { waiters.delete(waiter); resolve([]); }, timeoutMs);
        waiters.set(waiter);
      });
    },
    close() {
      for (const waiter of [...waiters]) {
        clearTimeout(waiter.timer);
        waiters.delete(waiter);
        waiter.resolve([]);
      }
    },
  };
}

/**
 * Where quant-feed listens. Overridable so a different machine or port works
 * without editing code; the default matches the service's own default.
 */
function defaultFeedBase() {
  return process.env.QUANT_FEED_URL ?? 'http://127.0.0.1:8090';
}

/**
 * 惰性拉起 feed：第一次需要数据时才启动，之后复用。
 *
 * 为什么不放在插件启动时：实测在某些宿主里子进程会随父进程退出而死，
 * 启动时拉起等于白拉。改成"用到时确保在跑"更可靠——
 * 哪怕进程被清掉，下次请求会重新拉起。
 */
let feedBooting = null;

async function ensureFeedRunning() {
  // 已经有人正在拉，等同一个 Promise，避免并发起多个进程
  if (feedBooting !== null) return feedBooting;

  const base = defaultFeedBase();
  try {
    const response = await fetch(`${base}/health`, { signal: AbortSignal.timeout(1200) });
    if (response.ok) return { up: true, started: false };
  } catch {
    // 没起来，往下走
  }

  feedBooting = (async () => {
    const { ensureFeed } = await import('./feed-boot.js');
    const result = await ensureFeed({ log: (m) => console.log(m) });
    return result;
  })();

  try {
    return await feedBooting;
  } finally {
    feedBooting = null;
  }
}

const COMMANDS = new Set([
  'team/updated', 'member/added', 'member/updated', 'member/removed',
  'task/created', 'task/updated', 'approval/requested', 'approval/decided',
  'meeting/said', 'scheduler/updated', 'scheduler/fired',
  'day/opened', 'stage/started', 'stage/ended', 'run/begun', 'run/ended',
  'book/synced', 'book/filled', 'book/dayClosed', 'plan/created',
  'plan/published', 'watchlist/published', 'strategy/stats', 'event/raised', 'closing/published',
]);

/**
 * One command bus for the UI and the agent tool, so the two callers cannot
 * drift: both end up in the same `store.mutate` with the same validation.
 */
export async function dispatch(store, hub, { type, payload }, actor = 'ui') {
  if (typeof type !== 'string' || !COMMANDS.has(type)) {
    return { ok: false, code: 'E_COMMAND', message: `unknown command ${String(type)}` };
  }
  if (payload === null || typeof payload !== 'object') {
    return { ok: false, code: 'E_PAYLOAD', message: 'payload must be an object' };
  }
  // The human signature is UI-only. An agent asking for it is refused here,
  // before the fold, so no code path can claim a human approval.
  if (type === 'approval/decided' && payload.by === 'human' && actor !== 'human') {
    return { ok: false, code: 'E_HUMAN_ONLY', message: 'human approval must come from the desk UI' };
  }
  // A veto with no reason is just a rejection; the policy requires the reasoning
  // so the record can be audited later.
  if (type === 'approval/decided' && payload.verdict === 'veto') {
    const note = typeof payload.note === 'string' ? payload.note.trim() : '';
    if (note === '') {
      return { ok: false, code: 'E_VETO_NEEDS_REASON', message: '反对必须写明理由与依据条款' };
    }
  }
  if (type === 'approval/decided' && !['approve', 'reject', 'veto'].includes(payload.verdict)) {
    return { ok: false, code: 'E_VERDICT', message: 'verdict 只能是 approve / reject / veto' };
  }
  const result = await store.mutate(type, payload, actor);
  return result ?? { ok: true };
}

export async function handle(store, hub, services, req, res) {
  const url = new URL(req.url, 'http://local');
  const path = url.pathname;

  if (req.method === 'GET' && path === '/quant/api/state') {
    const tail = Number(url.searchParams.get('log') ?? '80');
    const state = store.state;
    const team = state.teams[0];
    return send(res, {
      ok: true,
      seq: state.seq,
      // The chain is the UI's backbone: nine stages, their deliverables, the
      // members who own each, and how far today has got.
      chain: chainView(),
      gates: GATES,
      day: state.day ?? null,
      chainProgress: chainProgress(state.day),
      lastDeliverable: lastDeliverable(state.day),
      rules: publicRules(),
      book: publicBook(state.book),
      graph: graphView(state),
      plans: state.plans.slice(-10),
      // Today's plan, with scores and the anomaly gate applied per line
      plan: state.plans.length > 0
        ? { ...state.plans.at(-1), lines: (state.plans.at(-1).lines ?? []).map(decoratePlanLine) }
        : null,
      // Close-of-day artefacts and the next day's list
      closing: state.closing,
      watchlist: watchlist(state.watchlist),
      // Risk actually on the book right now
      positions: positionBoard(state.book),
      // Which strategies still deserve weight
      health: strategyHealth(state.strategyStats),
      // The event stream, newest first
      events: (state.events ?? []).slice(0, 100),
      // Reference data the UI renders legends and gates from
      rules: {
        reasonDims: REASON_DIMS,
        exitRules: EXIT_RULES,
        anomaly: ANOMALY,
      },
      // Live member sessions come from the host, not from the store.
      liveness: memberStatus(team?.members, services.runtime?.agents),
      teams: state.teams,
      tasks: state.tasks,
      approvals: state.approvals,
      meeting: state.meeting.slice(-200),
      scheduler: state.scheduler,
      log: state.log.slice(-Math.max(0, Math.min(400, tail))),
    });
  }

  if (req.method === 'GET' && path === '/quant/api/events') {
    const since = Number(url.searchParams.get('since') ?? '0');
    const waitMs = Math.max(0, Math.min(25_000, Number(url.searchParams.get('wait') ?? '20000')));
    if (since >= store.state.seq) {
      const events = await hub.wait(since, waitMs);
      if (events.length === 0) return send(res, { ok: true, seq: store.state.seq, events: [] });
      return send(res, { ok: true, seq: store.state.seq, events });
    }
    const events = store.state.log.filter((event) => event.seq > since);
    return send(res, { ok: true, seq: store.state.seq, events });
  }

  if (req.method === 'GET' && path === '/quant/api/status') return send(res, marketStatus());
  if (req.method === 'GET' && path === '/quant/api/diag') {
    const runtime = services.runtime ?? {};
    return send(res, {
      ok: true,
      runtime: {
        subagents: typeof runtime.subagents,
        sessions: typeof runtime.sessions,
        agents: typeof runtime.agents,
        agentDefaultModel: typeof runtime.agentDefaultModel,
        parent: summarizeParent(runtime.parentInfo),
      },
      probe: probeAgents(runtime.agents),
      session: typeof url.searchParams.get('session') === 'string'
        ? inspectSession(runtime.sessions, url.searchParams.get('session'))
        : null,
      sessionRead: typeof url.searchParams.get('session') === 'string'
        ? probeSessionRead(runtime.sessions, url.searchParams.get('session'))
        : null,
    });
  }
  if (req.method === 'GET' && path === '/quant/api/team') return send(res, teamCatalog());
  if (req.method === 'GET' && path === '/quant/api/models') return send(res, modelRoutes(services));

  // Convening runs real member turns, so it takes minutes, not milliseconds. It
  // is a POST because it causes work; the caller awaits it (the UI shows a
  // progress state) and the replies land in the meeting log either way.
  if (req.method === 'POST' && path === '/quant/api/convene') {
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 200_000) return send(res, { ok: false, code: 'E_TOO_LARGE' }, 413);
    }
    let body;
    try {
      body = JSON.parse(raw === '' ? '{}' : raw);
    } catch {
      return send(res, { ok: false, code: 'E_JSON', message: 'body is not JSON' }, 400);
    }
    const agenda = typeof body.agenda === 'string' ? body.agenda.trim() : '';
    if (agenda === '') return send(res, { ok: false, code: 'E_AGENDA', message: 'agenda is required' }, 400);
    const teamId = typeof body.teamId === 'string' ? body.teamId : store.state.teams[0]?.id;
    // Record what was asked before spending turns on it.
    await store.mutate('meeting/said', { by: 'human', kind: 'agenda', text: agenda }, 'ui');
    const { conveneRound } = await import('./convene.js');
    const stageId = typeof body.stageId === 'string' ? body.stageId : undefined;
    // Running a stage requires its upstream deliverable to exist.
    if (stageId !== undefined) {
      const gate = stageReadiness(store.state.day, stageId);
      if (gate.state !== 'ready') {
        return send(res, {
          ok: false,
          code: gate.state === 'blocked' ? 'E_STAGE_BLOCKED' : 'E_STAGE',
          message: gate.reason,
          stageId,
        }, 409);
      }
    }
    const result = await conveneRound({
      store,
      hub,
      services: services.runtime ?? {},
      teamId,
      agenda,
      stageId,
      memberIds: Array.isArray(body.memberIds) ? body.memberIds : undefined,
      timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
    });
    return send(res, result, result.ok === false ? 409 : 200);
  }

  // ---- 采纳建议 -----------------------------------------------------------
  // 采纳 ≠ 成交。它把建议变成一张待审批单，风控还要过一遍。
  if (req.method === 'POST' && path === '/quant/api/advice/adopt') {
    let body = '';
    for await (const chunk of req) body += chunk;
    let input;
    try {
      input = JSON.parse(body || '{}');
    } catch {
      return send(res, { ok: false, code: 'E_BAD_JSON', message: '请求体不是合法 JSON' }, 400);
    }

    const st = store.state;
    const board = positionBoard(st.book);
    const cash = Number(st.book?.account?.availableCash) || 0;
    const mode = input.mode ?? 'auto';

    // 从盯盘建议里找到这一条，不信任前端传来的数字
    const plan = st.plans.at(-1) ?? null;
    const items = buildWatchlist({
      positions: st.book?.positions ?? [],
      plan,
      tomorrow: watchlist(st.watchlist),
    });
    const decisions = advise(items, {
      cash,
      positions: st.book?.positions ?? [],
      bookPositions: st.book?.positions ?? [],
      maxPositions: board.maxPositions,
    });
    const advice = [...decisions.actionable, ...decisions.blocked].find((a) => a.code === input.code);

    if (advice === undefined) {
      return send(res, {
        ok: false,
        code: 'E_NO_ADVICE',
        message: `盯盘列表里没有 ${input.code} 的建议（可能已被处理或不在今日计划里）`,
      }, 404);
    }

    const verdict = adoptRequest(advice, {
      cash,
      positionCount: board.count,
      maxPositions: board.maxPositions,
      mode,
    });

    if (verdict.ok !== true) {
      return send(res, { ok: false, code: verdict.code, message: verdict.message, problems: verdict.problems ?? [] }, 409);
    }

    // Agent 复核：接上 LLM 之前，这里是规则化复核
    const review = agentReview(advice, {
      sameSectorCount: 0,
      recentBuyCount24h: (st.book?.trades ?? []).filter(
        (t) => t.side === 'buy' && Date.now() - new Date(t.at ?? 0).getTime() < 86400000,
      ).length,
    });

    if (review.approved !== true && mode === 'auto') {
      return send(res, {
        ok: false,
        code: 'E_AGENT_REVIEW',
        message: `Agent 复核未通过：${review.notes.join('；')}`,
        notes: review.notes,
      }, 409);
    }

    await store.mutate('approval/requested', { request: verdict.request });

    return send(res, {
      ok: true,
      request: verdict.request,
      review,
      hint: verdict.request.needsHuman
        ? '已进入审批链，等待人工确认'
        : '全自动模式已放行，交易员将执行',
    });
  }

  // ---- 运行开关 -----------------------------------------------------------
  // 这台机器要不要自动跑，是本地设置，不从别处同步。
  if (req.method === 'GET' && path === '/quant/api/runtime') {
    const deskDir = services?.deskDir ?? workspaceRoot();
    const flags = readRuntime(deskDir);
    const steward = moduleState.steward;
    const hasDatabase = steward?.results?.database?.ok === true;
    const hasFeed = steward?.results?.service?.ok === true;
    return send(res, {
      ok: true,
      ...describeRuntime(flags, { hasDatabase, hasFeed }),
      path: join(deskDir, 'runtime.json'),
    });
  }

  if (req.method === 'POST' && path === '/quant/api/runtime') {
    let body = '';
    for await (const chunk of req) body += chunk;
    let patch;
    try {
      patch = JSON.parse(body || '{}');
    } catch {
      return send(res, { ok: false, code: 'E_BAD_JSON', message: '请求体不是合法 JSON' }, 400);
    }
    const deskDir = services?.deskDir ?? workspaceRoot();
    const flags = writeRuntime(deskDir, patch);
    moduleState.runtime = flags;
    console.log(`[quant-team] 运行开关已更新：${JSON.stringify(flags)}`);
    return send(res, { ok: true, flags });
  }

  // ---- 系统管家 -----------------------------------------------------------
  // 界面用它显示"系统健康"，用户不用去翻日志才知道哪里没装好。
  // 数据由 index.js 在启动时写进 moduleState.steward。
  if (req.method === 'GET' && path === '/quant/api/steward') {
    const state = moduleState.steward ?? {
      results: null, actions: [], needsUser: [], blocked: false, prompt: null,
    };
    return send(res, { ok: true, ...state });
  }

  // ---- 盯盘台 -------------------------------------------------------------
  // 只返回该盯的几只：持仓 + 今日候选 + 明日关注。
  // 全市场 9794 只里真正要看的只有十来只，把整个市场塞进盯盘界面等于没盯盘。

  if (req.method === 'GET' && path === '/quant/api/watch') {
    await ensureFeedRunning();
    const st = store.state;
    const plan = st.plans.at(-1) ?? null;
    const board = positionBoard(st.book);
    const cash = Number(st.book?.account?.availableCash) || 0;

    const items = buildWatchlist({
      positions: st.book?.positions ?? [],
      plan,
      tomorrow: watchlist(st.watchlist),
    });

    // 报价：一次批量取，失败不致命——盯盘列表仍然要能显示，只是价格 stale
    let feedUp = false;
    let quotesNote = null;
    if (items.length > 0) {
      try {
        const map = await priceMap(defaultFeedBase(), items.map((i) => i.code));
        for (const item of items) {
          const quote = map.get(item.code);
          if (quote !== undefined) {
            item.price = quote.price;
            item.priceSource = 'feed';
            item.stale = false;
            if (item.group === 'holding' && item.cost > 0) {
              item.pnlPct = ((quote.price - item.cost) / item.cost) * 100;
            }
          }
        }
        feedUp = true;
      } catch (error) {
        quotesNote = String(error?.message ?? error);
      }
    }

    const decisions = advise(items, {
      cash,
      positions: st.book?.positions ?? [],
      bookPositions: st.book?.positions ?? [],
      maxPositions: board.maxPositions,
    });

    return send(res, {
      ok: true,
      feedUp,
      quotesNote,
      summary: watchSummary(items),
      items,
      actionable: decisions.actionable,
      blocked: decisions.blocked,
      cash,
      positionCount: board.count,
      maxPositions: board.maxPositions,
    });
  }

  // ---- market data, proxied from quant-feed -------------------------------
  // The desk never talks to the network itself; it asks this route, which asks
  // the feed. When the feed is down the error is passed through verbatim so the
  // UI can say why rather than showing an empty chart.

  await ensureFeedRunning();
  if (req.method === 'GET' && path === '/quant/api/feed/health') {
    const base = url.searchParams.get('base') ?? defaultFeedBase();
    const health = await feedHealth(base);
    return send(res, { ok: true, feed: health });
  }

  await ensureFeedRunning();
  if (req.method === 'GET' && path === '/quant/api/feed/signals') {
    const code = url.searchParams.get('code');
    if (!code) return send(res, { ok: false, code: 'E_NO_CODE', message: '缺少 code' }, 400);
    const limit = Math.max(30, Math.min(Number(url.searchParams.get('limit') ?? 120), 500));
    const costRaw = url.searchParams.get('cost');
    const cost = costRaw === null ? null : Number(costRaw);
    try {
      const data = await fetchSignals(defaultFeedBase(), code, { limit, cost });
      return send(res, { ok: true, ...data });
    } catch (error) {
      // 503, not 500: "the data source is not available" is a different fact
      // from "the desk has a bug", and the UI renders them differently.
      return send(res, {
        ok: false,
        code: error?.code ?? 'E_FEED',
        message: String(error?.message ?? error),
      }, 503);
    }
  }

  await ensureFeedRunning();
  if (req.method === 'GET' && path === '/quant/api/feed/bars') {
    const code = url.searchParams.get('code');
    if (!code) return send(res, { ok: false, code: 'E_NO_CODE', message: '缺少 code' }, 400);
    const limit = Math.max(1, Math.min(Number(url.searchParams.get('limit') ?? 120), 2000));
    try {
      const bars = await fetchBars(defaultFeedBase(), code, limit);
      return send(res, { ok: true, code, count: bars.length, bars });
    } catch (error) {
      return send(res, { ok: false, code: error?.code ?? 'E_FEED', message: String(error?.message ?? error) }, 503);
    }
  }

  // Refresh the book's last prices from the feed. Refuses to run when the feed
  // is down: valuing the book at stale-or-invented prices is how a portfolio
  // report lies.
  if (req.method === 'POST' && path === '/quant/api/book/mark') {
    await ensureFeedRunning();
    const positions = store.state.book?.positions ?? [];
    if (positions.length === 0) {
      return send(res, { ok: true, updated: 0, message: '没有持仓，无需估值' });
    }
    try {
      const map = await priceMap(defaultFeedBase(), positions.map((p) => p.code));
      if (map.size === 0) {
        return send(res, {
          ok: false, code: 'E_NO_QUOTES',
          message: 'feed 返回了 0 个有效报价，拒绝用旧价估值',
        }, 503);
      }
      const updated = [];
      for (const position of positions) {
        const quote = map.get(position.code);
        if (quote === undefined) continue;
        updated.push({ code: position.code, from: position.lastPrice, to: quote.price, date: quote.date });
      }
      await store.mutate('book/synced', {
        snapshot: {
          totalAssets: null, availableCash: null, marketValue: null,
          positions: positions.map((p) => ({
            ...p,
            lastPrice: map.get(p.code)?.price ?? p.lastPrice,
          })),
          source: 'feed:marks',
          at: new Date().toISOString(),
        },
      });
      return send(res, { ok: true, updated: updated.length, marks: updated, stale: true });
    } catch (error) {
      return send(res, { ok: false, code: error?.code ?? 'E_FEED', message: String(error?.message ?? error) }, 503);
    }
  }

  // The full day's picture in one call: what to do, why, what risk is on.
  if (req.method === 'GET' && path === '/quant/api/day') {
    const st = store.state;
    const lib = st.plans.at(-1);
    return send(res, {
      ok: true,
      date: st.day?.date ?? new Date().toISOString().slice(0, 10),
      plan: lib ? { ...lib, lines: (lib.lines ?? []).map(decoratePlanLine) } : null,
      positions: positionBoard(st.book),
      watchlist: watchlist(st.watchlist),
      health: strategyHealth(st.strategyStats),
      closing: st.closing,
      events: (st.events ?? []).slice(0, 100),
      rules: { reasonDims: REASON_DIMS, exitRules: EXIT_RULES, anomaly: ANOMALY },
    });
  }

  // One planned line with its six dimensions and the exit note.
  if (req.method === 'GET' && path === '/quant/api/plan/line') {
    const lib = store.state.plans.at(-1);
    const code = url.searchParams.get('code');
    const line = (lib?.lines ?? []).find((l) => l.code === code);
    if (line === undefined) return send(res, { ok: false, code: 'E_NOT_FOUND', message: `plan has no line for ${String(code)}` }, 404);
    return send(res, { ok: true, line: decoratePlanLine(line), anomaly: REASON_DIMS });
  }

  // Swap pairing: does opening this name need closing another first?
  if (req.method === 'GET' && path === '/quant/api/swap') {
    const board = positionBoard(store.state.book);
    return send(res, {
      ok: true,
      ...pairSwap({
        sell: url.searchParams.get('sell') ? { code: url.searchParams.get('sell') } : undefined,
        buy: url.searchParams.get('buy') ? { code: url.searchParams.get('buy') } : undefined,
        maxPositions: board.maxPositions,
        currentCount: board.count,
      }),
    });
  }

  // The anomaly gate on its own: the single most mis-read risk in A-shares.
  if (req.method === 'GET' && path === '/quant/api/anomaly') {
    const pct = Number(url.searchParams.get('pct') ?? 0);
    const mod = await import('./desk.js');
    return send(res, { ok: true, pct, ...mod.anomalyGate(pct) });
  }

  // Open today's research chain (idempotent: re-opening the same date is a no-op).
  if (req.method === 'POST' && path === '/quant/api/day/open') {
    const today = new Date().toISOString().slice(0, 10);
    if (store.state.day?.date === today) return send(res, { ok: true, day: store.state.day, created: false });
    const result = await store.mutate('day/opened', { day: openDay(today) }, 'system');
    return send(res, { ok: true, day: result.day, created: true });
  }

  // Which stages may run right now, and what each is waiting for.
  if (req.method === 'GET' && path === '/quant/api/chain') {
    const day = store.state.day;
    return send(res, {
      ok: true,
      date: day?.date ?? null,
      chain: chainView(),
      gates: GATES,
      progress: chainProgress(day),
      readiness: Object.fromEntries(
        ['macro', 'theme', 'sector', 'screen', 'analyze', 'debate', 'decide', 'execute', 'review']
          .map((id) => [id, stageReadiness(day, id)]),
      ),
      lastDeliverable: lastDeliverable(day),
    });
  }

  // The client's own state: is the trading CLI reachable, and what does it run.
  if (req.method === 'GET' && path === '/quant/api/broker') {
    const cache = services.deskDir ? readCache(services.deskDir) : null;
    const parked = !clientEnabled(services.client);
    return send(res, {
      ok: true,
      parked,
      parkedReason: parked ? PARKED_REASON : null,
      // `available` must not run a filesystem probe for a client we refuse to use.
      available: parked ? false : clientAvailable(DEFAULT_CLIENT),
      client: { python: DEFAULT_CLIENT.python, cwd: DEFAULT_CLIENT.cwd, entry: DEFAULT_CLIENT.args?.[0] ?? 'cli.py' },
      mode: store.state.teams[0]?.tradingMode ?? 'simulated',
      // What we currently believe, and how old that belief is.
      cache: cache === null ? null : {
        takenAt: cache.takenAt,
        age: cacheAge(cache),
        ok: cache.ok,
        message: cache.message,
        positions: cache.positions.length,
        history: cache.history.slice(-8),
      },
    });
  }

  // Pull the account from the trading client into the book. Never trades.
  // Only reachable from an explicit POST — the desk never reads on its own,
  // because a read drives the user's GUI for half a minute.
  if (req.method === 'POST' && path === '/quant/api/sync') {
    if (!clientEnabled(services.client)) {
      // Refused before any subprocess: this is the whole point of parking it.
      return send(res, { ...PARKED, positions: store.state.book?.positions?.length ?? 0 }, 409);
    }
    const snapshot = await readPortfolioWithRetry(DEFAULT_CLIENT, {
      attempts: Math.max(1, Math.min(3, Number(url.searchParams.get('attempts') ?? 2))),
    });
    if (services.deskDir) {
      recordRead(services.deskDir, {
        ok: snapshot.ok === true,
        account: snapshot.account ?? null,
        positions: snapshot.holdings ?? [],
        message: snapshot.message ?? null,
        source: 'client:cli.py',
      });
    }
    const result = await store.mutate('book/synced', {
      snapshot: {
        ok: snapshot.ok,
        message: snapshot.message ?? '',
        account: snapshot.account ?? {},
        holdings: snapshot.holdings ?? [],
        holdingsOk: snapshot.holdingsOk !== false && Array.isArray(snapshot.holdings),
      },
      source: 'client:cli.py',
    }, 'system');
    return send(res, {
      ok: snapshot.ok === true,
      code: snapshot.code ?? null,
      message: snapshot.message ?? '',
      positions: result.book?.positions?.length ?? 0,
      account: result.book?.account ?? null,
    }, snapshot.ok === true ? 200 : 409);
  }

  // Today's plan from the rules engine, evaluated on the live book.
  if (req.method === 'GET' && path === '/quant/api/plan') {
    const team = store.state.teams[0];
    const plan = evaluateDay({
      now: new Date(),
      book: store.state.book,
      quotes: {},
      candidates: [],
      rules: RULES,
    });
    return send(res, { ok: true, plan, phase: sessionPhase(new Date()), rules: publicRules() });
  }

  // Sizing calculator: what a proposed entry would actually buy, and why.
  if (req.method === 'GET' && path === '/quant/api/size') {
    const price = Number(url.searchParams.get('price'));
    const stop = Number(url.searchParams.get('stop') ?? 0);
    const isBond = url.searchParams.get('bond') === '1';
    const equity = Number(url.searchParams.get('equity') ?? store.state.book.account.totalAssets);
    return send(res, { ok: true, sizing: sizeEntry({ equity, price, stopPrice: stop, isBond, rules: RULES }) });
  }

  // Dry-run the exact client command an order would run. Never executes it.
  if (req.method === 'GET' && path === '/quant/api/order-command') {
    return send(res, {
      ok: true,
      parked: !clientEnabled(services.client),
      command: orderCommand(DEFAULT_CLIENT, {
        code: url.searchParams.get('code') ?? '',
        side: url.searchParams.get('side') ?? 'buy',
        price: url.searchParams.get('price') ?? '',
        shares: url.searchParams.get('shares') ?? '',
      }),
      live: store.state.teams[0]?.tradingMode === 'live',
    });
  }

  // The one route that can move money. Everything it needs must already hold.
  if (req.method === 'POST' && path === '/quant/api/order') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body;
    try { body = JSON.parse(raw === '' ? '{}' : raw); } catch { return send(res, { ok: false, code: 'E_JSON' }, 400); }
    if (!clientEnabled(services.client)) return send(res, { ...PARKED }, 409);
    const team = store.state.teams[0];
    if (team?.tradingMode !== 'live') {
      return send(res, { ok: false, code: 'E_SIMULATED', message: '模拟盘：不下真单。切实盘必须在界面里由人确认。' }, 409);
    }
    const approval = store.state.approvals.find((entry) => entry.id === body.approvalId);
    if (approval === undefined) return send(res, { ok: false, code: 'E_NO_APPROVAL', message: '找不到对应的审批' }, 409);
    const order = {
      code: String(body.code ?? ''),
      side: body.side === 'sell' ? 'sell' : 'buy',
      price: Number(body.price ?? 0),
      shares: Number(body.shares ?? 0),
      clientOrderId: String(body.clientOrderId ?? ''),
    };
    if (order.code === '' || !(order.price > 0) || !(order.shares > 0)) {
      return send(res, { ok: false, code: 'E_INPUT', message: '代码/价格/数量不完整' }, 400);
    }
    const placed = await placeOrder({
      order,
      mode: team.tradingMode,
      approval,
      policyVersion: marketStatus().policy.version ?? undefined,
    });
    if (placed.ok !== true) return send(res, placed, 409);
    await store.mutate('book/filled', {
      fill: {
        code: order.code, name: body.name ?? order.code, side: order.side,
        shares: order.shares, price: order.price, orderId: order.clientOrderId,
        approvalId: approval.id, mode: 'live', note: placed.message ?? '',
      },
    }, 'system');
    return send(res, { ok: true, placed });
  }

  if (req.method === 'POST' && path === '/quant/api/command') {
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 1_000_000) return send(res, { ok: false, code: 'E_TOO_LARGE' }, 413);
    }
    let body;
    try {
      body = JSON.parse(raw === '' ? '{}' : raw);
    } catch {
      return send(res, { ok: false, code: 'E_JSON', message: 'body is not JSON' }, 400);
    }
    // The desk UI marks itself with a header; anything else is a non-human caller.
    const result = await dispatch(store, hub, body, resolveActor(req.headers));
    return send(res, result, result.ok === false ? 409 : 200);
  }

  return send(res, { ok: false, code: 'E_NOT_FOUND', message: path }, 404);
}

/** The rule numbers the UI shows, without the frozen wrapper. */
function publicRules() {
  return JSON.parse(JSON.stringify(RULES));
}

/** The book as the UI needs it: positions marked, equity tail, stats. */
function publicBook(book) {
  if (book === undefined || book === null) return null;
  return {
    account: book.account,
    positions: book.positions.map((position) => ({
      ...position,
      marketValue: (Number(position.lastPrice ?? position.costPrice) * Number(position.shares)),
      unrealisedPnl: (Number(position.lastPrice ?? position.costPrice) - Number(position.costPrice)) * Number(position.shares),
      unrealisedPct: Number(position.costPrice) > 0
        ? ((Number(position.lastPrice ?? position.costPrice) - Number(position.costPrice)) / Number(position.costPrice)) * 100
        : 0,
    })),
    orders: book.orders.slice(-50),
    trades: book.trades.slice(-100),
    equityCurve: book.equityCurve.slice(-60),
    syncs: book.syncs.slice(-10),
    stats: book.stats,
  };
}
