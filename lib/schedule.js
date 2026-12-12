/**
 * The trading clock: schedule points that fire on trading days.
 *
 * Uses the host's real `schedule` service (`ScheduleService` from
 * `@deepseek-ai/dsh-schedule`; `constructor(ctx, ...) { super(ctx, "schedule") }`),
 * not a timer invented here. `create()` takes `{ title, prompt, timing, target }`
 * where `timing.kind` is one of after/at/every/daily/weekly/cron/rrule.
 *
 * Delivery target matters:
 *   new_once  one Session reserved on first delivery, reused after
 *   new       a fresh Session per delivery
 * Both open a separate conversation. `session` reuses an existing one, which is
 * what the desk wants for the review slot so the history stays in one thread.
 *
 * Safe by construction:
 *   - a point only reports and proposes; it never places an order
 *   - when no Session target is known, the point is still created but its
 *     prompt tells the agent to do the work and record it, not to chat
 *   - every failure is returned, never swallowed
 */

/** The default clock, in Asia/Shanghai, for the A-share session. */
export const DEFAULT_POINTS = Object.freeze([
  {
    id: 'pre-open',
    title: '量化台 · 开盘前定性',
    at: '08:30',
    prompt: '开盘前：让情报员出今日情绪定性与可出手时段，组合经理据此定今日总仓位上限。结论写进会议流，涉及下单的必须走审批链，不得直接下单。',
  },
  {
    id: 'candidates',
    title: '量化台 · 候选池',
    at: '09:00',
    prompt: '出今日候选池：按既定策略给出 3–5 只候选，每只写清入场条件、止损位、失效条件。只出方案，不下单。',
  },
  {
    id: 'close',
    title: '量化台 · 收盘复盘',
    at: '15:30',
    prompt: '收盘后：核对当日时点快照与涨停口径，出当日复盘与归因，写清明日计划。涉及明日的下单计划提交审批，不直接执行。',
  },
]);

function toTiming(at) {
  // 08:30 -> cron minute/hour on weekdays, explicit time zone.
  const [hour, minute] = at.split(':');
  return {
    kind: 'cron',
    cron: { expression: `${Number(minute)} ${Number(hour)} * * 1-5`, time_zone: 'Asia/Shanghai' },
  };
}

/** Create one schedule point. Returns a plain result, never throws. */
export async function createPoint({ schedule, target, point, active = true }) {
  if (schedule === undefined || typeof schedule.create !== 'function') {
    return { ok: false, code: 'E_NO_SCHEDULE', message: 'schedule service is unavailable' };
  }
  const request = {
    title: point.title,
    prompt: point.prompt,
    timing: toTiming(point.at),
    target: point.target ?? target ?? { kind: 'new_once' },
  };
  try {
    const created = await schedule.create(request);
    return { ok: true, created: summarize(created) };
  } catch (error) {
    return {
      ok: false,
      code: error?.code ?? 'E_SCHEDULE',
      message: String(error?.message ?? error),
      request,
    };
  }
}

/** Reduce a stored schedule record to plain data (never the live object). */
export function summarize(record) {
  if (record === null || record === undefined) return null;
  const read = (fn) => {
    try {
      const value = fn();
      return value === undefined ? null : value;
    } catch {
      return null;
    }
  };
  return {
    id: read(() => record.id),
    title: read(() => record.title),
    active: read(() => record.active),
    timing: read(() => record.timing) ?? null,
    nextRunAt: read(() => record.scheduledAt ?? record.nextRunAt) ?? null,
    target: read(() => record.target) ?? null,
  };
}

/** List what the desk has already scheduled. */
export async function listPoints({ schedule, limit = 100 }) {
  if (schedule === undefined || typeof schedule.list !== 'function') {
    return { ok: false, code: 'E_NO_SCHEDULE', message: 'schedule service is unavailable', points: [] };
  }
  try {
    const listed = await schedule.list({ limit });
    const rows = Array.isArray(listed) ? listed : (listed?.items ?? []);
    const points = rows
      .map(summarize)
      .filter((row) => row !== null && typeof row.title === 'string' && row.title.startsWith('量化台 · '));
    return { ok: true, points };
  } catch (error) {
    return { ok: false, code: error?.code ?? 'E_SCHEDULE', message: String(error?.message ?? error), points: [] };
  }
}
