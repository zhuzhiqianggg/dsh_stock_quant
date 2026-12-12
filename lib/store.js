/**
 * The desk store: teams, members, tasks, approvals and an append-only event log.
 *
 * Everything lives in one JSON file under `~/.dsh/quant-desk/`. Writes are
 * serialised through a single queue and land with a rename, so a crash mid-write
 * loses the last change rather than the whole desk.
 *
 * The log is the record of truth for "what happened"; `state` is the fold that
 * the UI reads. Nothing here touches the market or an order channel.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DEFAULT_TEAM } from './roster.js';
import { applyFill, applySync, blankBook, closeDay } from './book.js';
import { finishRun } from './runs.js';
import { migrateState, rosterChanged } from './migrate.js';
import { bookProblems, recomputeAccount } from './integrity.js';
import { endStage, startStage } from './day.js';

// Re-exported for callers, and imported for local use in blankState().
export { STATE_VERSION } from './migrate.js';
import { STATE_VERSION } from './migrate.js';
const MAX_LOG = 2000;

export const TASK_STATUS = Object.freeze([
  'pending', 'claimed', 'running', 'submitted', 'approved', 'rejected', 'done',
]);

export const APPROVAL_KIND = Object.freeze(['plan', 'order', 'policy']);

// The roster lives in roster.js: 12 members across five pipeline stages
// plus a cross-cutting review pair. Re-exported so callers keep one import.
export { DEFAULT_TEAM, STAGES, GATES, chainView, membersOfStage, gatesOfStage } from './roster.js';

function blankState() {
  return {
    version: STATE_VERSION,
    teams: [structuredClone(DEFAULT_TEAM)],
    tasks: [],
    approvals: [],
    meeting: [],
    log: [],
    seq: 0,
    scheduler: { enabled: true, points: [], lastFired: {} },
    /** The public trading book: account, positions, orders, trades, equity. */
    book: blankBook({ capitalCny: DEFAULT_TEAM.capitalCny ?? 80000 }),
    /** What the desk is doing right now, per member: {memberId: run}. */
    runs: [],
    /** The plan the desk produced today, before and after approvals. */
    plans: [],
    /** Today's research chain: one day, nine stages, each with its deliverable. */
    day: null,
    /** Tomorrow's watchlist, decided at 16:00. */
    watchlist: [],
    /** Per-strategy win rate / profit factor over the rolling window. */
    strategyStats: [],
    /** The event stream: news and anomalies, graded P0-P3. */
    events: [],
    /** Close-of-day artefacts: attribution, sector flows, index curve, news. */
    closing: null,
    createdAt: new Date().toISOString(),
  };
}

function ensureDir(path) {
  const dir = dirname(path);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

export class DeskStore {
  constructor({ dir }) {
    this.dir = dir;
    this.file = join(dir, 'desk.json');
    this.state = blankState();
    this.queue = Promise.resolve();
    this.listeners = new Set();
    this.load();
  }

  load() {
    if (!existsSync(this.file)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8'));
      // Copy the old file aside before migrating, so a bad migration can be undone.
      if (parsed?.version !== STATE_VERSION) {
        try {
          const backup = `${this.file}.v${parsed?.version ?? 'unknown'}-${Date.now()}`;
          writeFileSync(backup, JSON.stringify(parsed, null, 1), 'utf8');
        } catch {
          // A failed backup must not block the migration itself.
        }
      }
      const merged = { ...blankState(), ...parsed };
      const before = merged.teams?.[0]?.members?.length ?? 0;
      this.state = migrateState(merged);
      // A book whose totals disagree with its own components is repaired from
      // the components, and the repair is logged rather than done silently.
      const check = bookProblems(this.state.book);
      if (check.ok !== true) {
        const before = { ...this.state.book.account };
        this.state.book.account = recomputeAccount(this.state.book);
        this.state.log.push({
          seq: ++this.state.seq,
          at: new Date().toISOString(),
          type: 'book/repaired',
          actor: 'system',
          payload: { problems: check.problems, before, after: this.state.book.account },
        });
      }
      this.migratedFrom = parsed?.version ?? null;
      // Persist the migrated shape immediately: the next boot must not migrate again.
      this.persist();
      if (rosterChanged(parsed, this.state) || parsed?.version !== STATE_VERSION) {
        const after = this.state.teams?.[0]?.members?.length ?? 0;
        this.state.log.push({
          seq: ++this.state.seq,
          at: new Date().toISOString(),
          type: 'state/migrated',
          actor: 'system',
          payload: { from: parsed?.version ?? null, to: STATE_VERSION, membersBefore: before, membersAfter: after },
        });
        this.persist();
      }
    } catch (error) {
      renameSync(this.file, `${this.file}.corrupt-${Date.now()}`);
      this.lastLoadError = String(error?.message ?? error);
    }
  }

  persist() {
    ensureDir(this.file);
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state, null, 1), 'utf8');
    renameSync(tmp, this.file);
  }

  /** Every mutation goes through here: append to the log, persist, notify. */
  mutate(type, payload, actor = 'system') {
    this.queue = this.queue.then(() => {
      this.state.seq += 1;
      const event = {
        seq: this.state.seq,
        at: new Date().toISOString(),
        type,
        actor,
        payload,
      };
      this.state.log.push(event);
      if (this.state.log.length > MAX_LOG) this.state.log.splice(0, this.state.log.length - MAX_LOG);
      const result = this.reduce(event);
      this.persist();
      for (const listener of this.listeners) {
        try { listener(event); } catch { /* a dead listener must not stop the desk */ }
      }
      return result;
    });
    return this.queue;
  }

  /** Fold one event into `state`. Kept pure enough to replay. */
  reduce(event) {
    const s = this.state;
    const { type, payload } = event;
    switch (type) {
      case 'team/updated': {
        const team = s.teams.find((entry) => entry.id === payload.teamId);
        if (team === undefined) return { ok: false, code: 'E_NO_TEAM' };
        Object.assign(team, payload.patch);
        return { ok: true, team };
      }
      case 'member/added': {
        const team = s.teams.find((entry) => entry.id === payload.teamId);
        if (team === undefined) return { ok: false, code: 'E_NO_TEAM' };
        if (team.members.some((m) => m.id === payload.member.id)) return { ok: false, code: 'E_DUPLICATE' };
        team.members.push(payload.member);
        return { ok: true, member: payload.member };
      }
      case 'member/updated': {
        const team = s.teams.find((entry) => entry.id === payload.teamId);
        const member = team?.members.find((m) => m.id === payload.memberId);
        if (member === undefined) return { ok: false, code: 'E_NO_MEMBER' };
        Object.assign(member, payload.patch);
        return { ok: true, member };
      }
      case 'member/removed': {
        const team = s.teams.find((entry) => entry.id === payload.teamId);
        if (team === undefined) return { ok: false, code: 'E_NO_TEAM' };
        if (team.leader === payload.memberId) return { ok: false, code: 'E_IS_LEADER' };
        const at = team.members.findIndex((m) => m.id === payload.memberId);
        if (at < 0) return { ok: false, code: 'E_NO_MEMBER' };
        team.members.splice(at, 1);
        return { ok: true };
      }
      case 'task/created': {
        if (s.tasks.some((t) => t.id === payload.task.id)) return { ok: false, code: 'E_DUPLICATE' };
        s.tasks.push(payload.task);
        return { ok: true, task: payload.task };
      }
      case 'task/updated': {
        const task = s.tasks.find((t) => t.id === payload.taskId);
        if (task === undefined) return { ok: false, code: 'E_NO_TASK' };
        Object.assign(task, payload.patch, { revision: (task.revision ?? 0) + 1 });
        return { ok: true, task };
      }
      case 'approval/requested': {
        if (s.approvals.some((a) => a.id === payload.approval.id)) return { ok: false, code: 'E_DUPLICATE' };
        s.approvals.push(payload.approval);
        return { ok: true, approval: payload.approval };
      }
      case 'approval/decided': {
        const approval = s.approvals.find((a) => a.id === payload.approvalId);
        if (approval === undefined) return { ok: false, code: 'E_NO_APPROVAL' };
        if (approval.status !== 'pending') return { ok: false, code: 'E_CLOSED' };
        const decision = { by: payload.by, at: event.at, verdict: payload.verdict, note: payload.note ?? '' };
        approval.decisions = approval.decisions.filter((d) => d.by !== payload.by).concat(decision);
        if (payload.verdict === 'veto') {
          approval.status = 'vetoed';
          approval.veto = { by: payload.by, reason: payload.note ?? '', at: event.at };
        } else if (payload.verdict === 'reject') {
          approval.status = 'rejected';
        } else {
          // Judge against the signers this approval was opened with, NOT the
          // team policy re-read now. Falling back to `{ required: [] }` made
          // `every()` true on an empty list, so one signature from anyone
          // closed the approval — an order was approved before the human signed.
          const required = Array.isArray(approval.required) ? approval.required : [];
          if (required.length === 0) {
            // An approval with no declared signers must not be approvable by
            // default; that is a malformed request, not a free pass.
            return { ok: false, code: 'E_NO_SIGNERS' };
          }
          const signed = new Set(
            approval.decisions.filter((d) => d.verdict === 'approve').map((d) => d.by),
          );
          approval.status = required.every((who) => signed.has(who)) ? 'approved' : 'pending';
        }
        return { ok: true, approval };
      }
      case 'meeting/said': {
        s.meeting.push({
          id: `msg_${event.seq}`,
          seq: event.seq,
          at: event.at,
          by: payload.by,
          kind: payload.kind ?? 'note',
          text: payload.text,
          taskId: payload.taskId ?? null,
        });
        if (s.meeting.length > 500) s.meeting.splice(0, s.meeting.length - 500);
        return { ok: true };
      }
      case 'day/opened': {
        s.day = payload.day;
        return { ok: true, day: s.day };
      }
      case 'stage/started': {
        if (s.day === null || s.day === undefined) return { ok: false, code: 'E_NO_DAY' };
        s.day = startStage(s.day, payload.stageId, { runId: payload.runId });
        return { ok: true, day: s.day };
      }
      case 'stage/ended': {
        if (s.day === null || s.day === undefined) return { ok: false, code: 'E_NO_DAY' };
        s.day = endStage(s.day, payload.stageId, { deliverable: payload.deliverable, error: payload.error });
        return { ok: true, day: s.day };
      }
      case 'plan/published': {
        s.plans = [...(s.plans ?? []).slice(-49), payload.plan];
        return { ok: true, plan: payload.plan };
      }
      case 'watchlist/published': {
        s.watchlist = Array.isArray(payload.lines) ? payload.lines.slice(0, 50) : [];
        return { ok: true, watchlist: s.watchlist };
      }
      case 'strategy/stats': {
        s.strategyStats = Array.isArray(payload.stats) ? payload.stats.slice(0, 20) : [];
        return { ok: true };
      }
      case 'event/raised': {
        const events = Array.isArray(s.events) ? s.events.slice() : [];
        if (events.some((e) => e.id === payload.event.id)) return { ok: false, code: 'E_DUPLICATE' };
        events.push(payload.event);
        events.sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
        s.events = events.slice(0, 300);
        return { ok: true, event: payload.event };
      }
      case 'closing/published': {
        s.closing = payload.closing ?? null;
        return { ok: true };
      }
      case 'run/begun': {
        const runs = Array.isArray(s.runs) ? s.runs.slice() : [];
        if (runs.some((run) => run.id === payload.run.id)) return { ok: false, code: 'E_DUPLICATE' };
        runs.push(payload.run);
        if (runs.length > 200) runs.splice(0, runs.length - 200);
        s.runs = runs;
        return { ok: true, run: payload.run };
      }
      case 'run/ended': {
        s.runs = finishRun(s, payload.runId, { output: payload.output, error: payload.error, at: event.at });
        return { ok: true };
      }
      case 'book/synced': {
        s.book = applySync(s.book, payload.snapshot, { source: payload.source ?? 'client' });
        return { ok: true, book: s.book };
      }
      case 'book/filled': {
        // A refused fill is an outcome, not a crash: return the reason and leave
        // the book untouched so the caller can report it to the user.
        try {
          s.book = applyFill(s.book, payload.fill);
          return { ok: true, book: s.book };
        } catch (error) {
          return { ok: false, code: error?.code ?? 'E_FILL', message: String(error?.message ?? error), detail: error?.detail ?? null };
        }
      }
      case 'book/dayClosed': {
        s.book = closeDay(s.book, payload.date);
        return { ok: true, book: s.book };
      }
      case 'plan/created': {
        const plans = Array.isArray(s.plans) ? s.plans.slice() : [];
        plans.push(payload.plan);
        if (plans.length > 100) plans.splice(0, plans.length - 100);
        s.plans = plans;
        return { ok: true, plan: payload.plan };
      }
      case 'scheduler/updated': {
        Object.assign(s.scheduler, payload);
        return { ok: true, scheduler: s.scheduler };
      }
      case 'scheduler/fired': {
        s.scheduler.lastFired = { ...s.scheduler.lastFired, [payload.point]: event.at };
        return { ok: true };
      }
      default:
        return { ok: true, ignored: type };
    }
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
