/**
 * Daily runs: one research chain per trading day.
 *
 * A day is a sequence of stage runs. Each stage run produces a deliverable, and
 * the next stage may not start until that deliverable exists. This is what makes
 * the desk a chain rather than a chat room: the theme researcher cannot start
 * before the macro analyst says how much risk the day allows, and the screener
 * cannot pick without a confirmed sector list.
 *
 * The run model is deliberately small — a day, its stages, and who is inside
 * each stage right now — because that is exactly what the execution graph draws.
 */

export const DAY_STAGES = Object.freeze(['macro', 'theme', 'sector', 'screen', 'analyze', 'debate', 'decide', 'execute', 'review']);

/**
 * A stage is `ready` when its input exists and `blocked` when it does not.
 * `open` (no gate) is only for the first stage, which has no upstream.
 */
export function stageReadiness(day, stageId) {
  const order = DAY_STAGES.indexOf(stageId);
  if (order < 0) return { state: 'unknown' };
  if (order === 0) return { state: 'ready', reason: '链路起点' };
  const previous = day?.stages?.[DAY_STAGES[order - 1]];
  if (previous === undefined || previous.status !== 'done') {
    return { state: 'blocked', reason: `等待「${DAY_STAGES[order - 1]}」交付` };
  }
  return { state: 'ready', reason: '上游已交付' };
}

/** Open a fresh day for today's date, all stages empty. */
export function openDay(date) {
  const stages = {};
  for (const id of DAY_STAGES) {
    stages[id] = { id, status: 'idle', startedAt: null, endedAt: null, deliverable: null, runIds: [], error: null };
  }
  return { date, openedAt: new Date().toISOString(), stages, closedAt: null };
}

/** Mark a stage as running; returns the mutated day (caller stores it). */
export function startStage(day, stageId, { runId } = {}) {
  const stage = day?.stages?.[stageId];
  if (stage === undefined) return day;
  stage.status = 'running';
  stage.startedAt = new Date().toISOString();
  stage.error = null;
  if (typeof runId === 'string') stage.runIds = [...(stage.runIds ?? []), runId];
  return day;
}

/** Close a stage with its deliverable, or with the reason it failed. */
export function endStage(day, stageId, { deliverable, error } = {}) {
  const stage = day?.stages?.[stageId];
  if (stage === undefined) return day;
  stage.status = error ? 'failed' : 'done';
  stage.endedAt = new Date().toISOString();
  stage.deliverable = deliverable ?? stage.deliverable;
  stage.error = error ?? null;
  return day;
}

/** The last completed deliverable, so the UI can show what is being handed on. */
export function lastDeliverable(day) {
  for (let i = DAY_STAGES.length - 1; i >= 0; i -= 1) {
    const stage = day?.stages?.[DAY_STAGES[i]];
    if (stage?.status === 'done' && stage.deliverable) {
      return { stageId: DAY_STAGES[i], deliverable: stage.deliverable, at: stage.endedAt };
    }
  }
  return null;
}

/** How far the chain has got, for a progress readout. */
export function chainProgress(day) {
  const stages = DAY_STAGES.map((id) => day?.stages?.[id]).filter(Boolean);
  const done = stages.filter((s) => s.status === 'done').length;
  const running = stages.filter((s) => s.status === 'running');
  return {
    total: DAY_STAGES.length,
    done,
    running: running.map((s) => s.id),
    current: running[0]?.id ?? stages.find((s) => s.status !== 'done')?.id ?? null,
    complete: done === DAY_STAGES.length,
  };
}
