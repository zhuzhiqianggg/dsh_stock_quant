/**
 * Member runs: what each member is doing right now, for the execution graph.
 *
 * A run is opened before a member turn starts and closed when it ends, so the
 * graph can show a live node with its stage, task, start time, and — once it
 * finishes — the reply and how long it took. Failed runs keep their error, because
 * "the node went red" is only useful if it says why.
 *
 * Runs are stored in the desk state (not in memory), so a reload still shows the
 * day's activity instead of an empty graph.
 */

export const RUN_MAX = 200;

export function beginRun(state, { memberId, stage, taskId = null, title, at = new Date().toISOString() }) {
  const run = {
    id: `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    memberId,
    stage: stage ?? null,
    taskId,
    title,
    status: 'running',
    startedAt: at,
    endedAt: null,
    durationMs: null,
    output: null,
    error: null,
  };
  const runs = Array.isArray(state.runs) ? state.runs.slice() : [];
  runs.push(run);
  if (runs.length > RUN_MAX) runs.splice(0, runs.length - RUN_MAX);
  return { run, runs };
}

export function finishRun(state, runId, { output, error, at = new Date().toISOString() } = {}) {
  const runs = (state.runs ?? []).map((run) => {
    if (run.id !== runId) return run;
    const ended = new Date(at).getTime() - new Date(run.startedAt).getTime();
    return {
      ...run,
      status: error === undefined || error === null ? 'done' : 'failed',
      endedAt: at,
      durationMs: Number.isFinite(ended) ? ended : null,
      output: output === undefined ? run.output : String(output).slice(0, 4000),
      error: error === undefined ? run.error : String(error),
    };
  });
  return runs;
}

/** The graph: live nodes plus a compact tail of what already ran today. */
export function graphView(state, { limit = 60 } = {}) {
  const runs = Array.isArray(state.runs) ? state.runs : [];
  const running = runs.filter((run) => run.status === 'running');
  const recent = runs.filter((run) => run.status !== 'running').slice(-limit);
  return { running, recent, total: runs.length };
}
