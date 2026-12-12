/**
 * dsh-quant-team — Host half.
 *
 * A professional trading desk, not a general workbench: one team, its members,
 * a meeting log, a task board, an approval chain, and a scheduler window. The
 * desk never places orders — the user's own broker skill does that, and this
 * host only records decisions and what was approved.
 *
 * Services: `webServer` is the only hard requirement (the UI reads over HTTP).
 * The agent runtime (`subagents`, `sessions`, `agents`, `agentDefaultModel`) is
 * optional: without it the desk still stores and displays, it just cannot
 * convene members, and it says so instead of pretending.
 */
import { ensureFeed } from './lib/feed-boot.js';
import { summarize, planRepairs, stewardPrompt } from './lib/steward.js';
import { readRuntime, describeRuntime } from './lib/runtime-flags.js';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DeskStore } from './lib/store.js';
import { createEventHub, dispatch, handle, marketStatus, modelRoutes, teamCatalog, moduleState } from './lib/http.js';
import { createDeskTool } from './lib/tools.js';

export const name = 'quant-team';
// `webServer` serves the UI, `tools` carries the quant_desk tool, and the four
// runtime services are what let the leader actually convene members:
//   subagents        startActivation / sendMessage
//   sessions         get + flush, so a member child can be cold-resumed later
//   agents           a live parent Agent to spawn members under
//   agentDefaultModel  the model route new member sessions inherit
// Every name here is one the shipped team plugin injects, so the loader accepts
// them; a typo in this list fails the whole plugin at boot, which is why it is
// not extended casually.
export const inject = ['webServer', 'tools', 'subagents', 'sessions', 'agents', 'agentDefaultModel', 'schedule'];

const PACKAGE_VERSION = '0.7.0';

/**
 * Read an optional service.
 *
 * `ctx.get` throws for a service the plugin did not `inject` ("cannot get
 * property \"x\" without inject"), so a service we only want opportunistically
 * must be listed in `inject` first. Everything here is optional by contract:
 * a profile without the agent runtime still gets a working desk.
 */
function service(ctx, name) {
  const direct = ctx?.[name];
  if (direct !== undefined && direct !== null) return direct;
  if (typeof ctx?.get === 'function') return ctx.get(name);
  return undefined;
}

function deskDir() {
  const env = process.env.QUANT_DESK_DIR;
  if (typeof env === 'string' && env !== '') return env;
  return join(homedir(), '.dsh', 'quant-desk');
}

/**
 * A live Agent to convene from.
 *
 * A plugin is not inside a session, so there is no ambient agent: the host
 * `agents` service is the only way in. Which accessor exists is a host detail,
 * so this reports why it found nothing rather than a vague "no parent".
 */
export function pickParent(ctx, agents) {
  if (agents === undefined || agents === null) {
    return { agent: null, reason: 'agents service is unavailable' };
  }
  // Probe result on this host (2026-12-12): there is no `current()`; `list()`
  // returns the live agent objects and `get(id)` returns one by session id.
  // Prefer a running agent — an idle one would still work, but a running one is
  // the session the user is looking at.
  if (typeof agents.list === 'function') {
    try {
      const listed = agents.list();
      if (Array.isArray(listed) && listed.length > 0) {
        const running = listed.find((agent) => agent?.status === 'running');
        const chosen = running ?? listed[0];
        return { agent: chosen, reason: null, source: running === undefined ? 'list(): first' : 'list(): running' };
      }
      return { agent: null, reason: 'agents.list() is empty: no session is open' };
    } catch (error) {
      return { agent: null, reason: `agents.list() threw: ${String(error?.message ?? error)}` };
    }
  }
  if (typeof agents.current === 'function') {
    try {
      const current = agents.current();
      if (current !== undefined && current !== null) return { agent: current, reason: null, source: 'current()' };
      return { agent: null, reason: 'agents.current() returned nothing: no session is open' };
    } catch (error) {
      return { agent: null, reason: `agents.current() threw: ${String(error?.message ?? error)}` };
    }
  }
  const own = new Set();
  let proto = agents;
  while (proto !== null && proto !== Object.prototype) {
    for (const key of Object.getOwnPropertyNames(proto)) if (key !== 'constructor') own.add(key);
    proto = Object.getPrototypeOf(proto);
  }
  return { agent: null, reason: `agents service has no current(); members: ${[...own].sort().join(',')}` };
}

export function apply(ctx, config = {}) {
  const store = new DeskStore({ dir: config.deskDir ?? deskDir() });
  const hub = createEventHub();
  const unsubscribe = store.subscribe((event) => hub.broadcast(event));
  const cwd = config.workspace ?? marketStatus().workspace ?? process.cwd();

  // The HTTP layer reaches the runtime through `services.runtime`; the agent
  // tool reaches it through the flat getters. One object, two spellings, so a
  // convene started from the UI and one started by an agent behave the same.
  const runtimeServices = {
    get subagents() { return service(ctx, 'subagents'); },
    get sessions() { return service(ctx, 'sessions'); },
    get agents() { return service(ctx, 'agents'); },
    get agentDefaultModel() { return service(ctx, 'agentDefaultModel'); },
    get schedule() { return service(ctx, 'schedule'); },
    get parentInfo() { return pickParent(ctx, service(ctx, 'agents')); },
    get parent() { return this.parentInfo.agent; },
    cwd,
    deskDir: config.deskDir ?? deskDir(),
    // The trading client is off unless the config turns it on; see lib/parked.js.
    client: { enabled: config.client?.enabled === true },
    timeoutMs: config.turnTimeoutMs ?? 180_000,
    marketStatus,
    modelRoutes: () => modelRoutes({ agentDefaultModel: service(ctx, 'agentDefaultModel') }),
    teamCatalog,
  };

  const services = { ...runtimeServices, runtime: runtimeServices };

  // --- HTTP ---------------------------------------------------------------
  const webServer = service(ctx, 'webServer');
  if (webServer !== undefined && typeof webServer.register === 'function') {
    ctx.effect(() => webServer.register({
      kind: 'prefix',
      path: '/quant',
      auth: 'required',
      handler: async (req, res, peer) => {
        const aborted = peer?.signal?.aborted;
        if (aborted === true) {
          res.statusCode = 401;
          res.setHeader('content-type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: false, code: 'E_UNAUTHENTICATED' }));
          return;
        }
        try {
          await handle(store, hub, services, req, res);
        } catch (error) {
          res.statusCode = 500;
          res.setHeader('content-type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: false, code: 'E_INTERNAL', message: String(error?.message ?? error) }));
        }
      },
    }), 'quant-team: http');
  }

  // --- Agent tool ---------------------------------------------------------
  const tools = service(ctx, 'tools');
  if (tools !== undefined && typeof tools.register === 'function') {
    try {
      ctx.effect(() => tools.register(createDeskTool({ store, hub, services, dispatch })), 'quant-team: tool');
    } catch (error) {
      console.warn('[quant-team] tool registration failed:', error?.message ?? error);
    }
  }

  // --- The trading clock ----------------------------------------------------
  // Registered through the host's `schedule` service, so the points show up in
  // the ordinary Schedule UI and the user can pause or edit them there. Each
  // point only reports and proposes; nothing here places an order.
  //
  // Off by default. Firing a point opens a fresh conversation and spends real
  // model turns, and the user must decide that for themselves rather than
  // discover it one morning.
  // 开关来源有两处，取"或"：
  //   config.scheduleClock   写死在 cordis.patch.yml 里（部署时定）
  //   runtime.json           界面上点开的（每台机器独立）
  // 这样新电脑上装好后不用改任何文件，界面上打开就能试运行。
  const runtimeFlags = readRuntime(config.deskDir ?? deskDir());
  const clockEnabled = config.scheduleClock === true || runtimeFlags.autoRun === true;
  if (clockEnabled) void (async () => {
    try {
      const { DEFAULT_POINTS, createPoint, listPoints } = await import('./lib/schedule.js');
      const schedule = service(ctx, 'schedule');
      const existing = await listPoints({ schedule });
      const have = new Set(existing.points.map((point) => point.title));
      const created = [];
      for (const point of DEFAULT_POINTS) {
        if (have.has(point.title)) continue;
        const result = await createPoint({
          schedule,
          point,
          target: config.scheduleTarget ?? { kind: 'new_once' },
        });
        created.push({ id: point.id, ...result });
      }
      if (created.length > 0) {
        await store.mutate('scheduler/updated', {
          points: created
            .filter((entry) => entry.ok)
            .map((entry) => ({ id: entry.id, at: entry.created?.timing?.cron?.expression ?? null, title: entry.created?.title })),
        }, 'system');
      }
    } catch (error) {
      console.warn('[quant-team] scheduling the clock failed:', error?.message ?? error);
    }
  })();
  else {
    // Say it once at boot so the absence is a decision, not a mystery.
    console.log(
      '[quant-team] 定时运行为关（界面 → 运行开关，或 cordis.patch.yml 的 scheduleClock: true）',
    );
  }

  ctx.effect(() => () => {
    unsubscribe();
    hub.close();
  }, 'quant-team: teardown');

  // 自动拉起数据采集服务：装完插件就能用，不需要手动起 Python 进程。
  // 起不来也不影响插件其它功能，界面会显示"数据离线"。
  const feedBoot = { up: false, started: false, reason: 'pending' };
  /** 把巡检结果同步到 http 层，界面通过 /steward 读。 */
  const setStewardState = (value) => { moduleState.steward = value; };

  /** 管家巡检结果，供界面显示（写进 http.js 的 moduleState）。 */
  const stewardState = { results: null, actions: [], needsUser: [], blocked: false, prompt: null };
  setStewardState(stewardState);
  ctx.effect(
    () => {
      ensureFeed({ log: (m) => console.log(m) })
        .then(async (result) => {
          Object.assign(feedBoot, result);
          if (result.up) {
            console.log(`[quant-team] feed ${result.started ? '已自动启动' : '已在运行'}`);
          } else {
            console.warn(`[quant-team] feed 不可用：${result.reason}`);
          }

          // ---- 系统管家：把整套环境巡检一遍 ----
          // 用户不该为了"系统跑起来"去群聊发消息。
          // 插件启动时自己查：Python/依赖/数据库/新鲜度/服务/客户端。
          try {
            const { bootstrap } = await import('./lib/python-env.js');
            const feedRoot = result.root;
            const env = feedRoot ? bootstrap({ root: feedRoot, log: () => {} }) : null;

            let db = null;
            if (result.up) {
              try {
                const response = await fetch('http://127.0.0.1:8090/health', {
                  signal: AbortSignal.timeout(3000),
                });
                const body = await response.json();
                db = body.db ?? null;
              } catch {
                db = null;
              }
            }

            const health = summarize({
              pythonOk: env?.ok === true,
              depsOk: env?.ok === true,
              db,
              service: result.up,
              clientEnabled: config.client?.enabled === true,
              autoRun: clockEnabled,
              tdxPath: process.env.TDX_PATH ?? 'C:\\new_tdx64',
            });

            const plan = planRepairs(health.results);
            stewardState.results = health.results;
            stewardState.actions = plan.actions;
            stewardState.needsUser = plan.needsUser;
            stewardState.blocked = plan.blocked;
            stewardState.checkedAt = new Date().toISOString();
            setStewardState({ ...stewardState });

            if (plan.actions.length === 0) {
              console.log('[quant-team] 管家巡检：系统正常');
            } else {
              console.log(`[quant-team] 管家巡检：${plan.actions.length} 项待处理`);
              for (const action of plan.actions) {
                console.log(`  · ${action.label}：${action.detail || action.action}`);
              }
              for (const need of plan.needsUser) {
                console.log(`  → 需要你操作：${need.label}（${need.ask}）`);
              }
              stewardState.prompt = stewardPrompt({
                root: feedRoot ?? '(未找到)',
                python: env?.python ?? null,
                results: health.results,
              });
            }
          } catch (error) {
            console.warn(`[quant-team] 管家巡检异常：${error?.message ?? error}`);
          }
        })
        .catch((error) => {
          feedBoot.reason = String(error?.message ?? error);
          console.warn(`[quant-team] feed 启动异常：${feedBoot.reason}`);
        });
      return () => {};
    },
    'quant-team: feed boot',
  );

  console.log(`[quant-team] v${PACKAGE_VERSION} desk ready at ${config.deskDir ?? deskDir()}`);
}

export const version = PACKAGE_VERSION;
