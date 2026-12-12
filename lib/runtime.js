/**
 * Member runtime for the quant desk.
 *
 * Grounded on the same sequence the shipped team plugin uses (all of it read
 * from `@suifei/dsh-ai-team`, not guessed):
 *
 *   subagents.startActivation(activationSpec({ provider, label, signal,
 *     delivery: 'caller', request: { cwd, prompt, parent, agentOptions } }))
 *
 * Three hard rules carried over, each one a bug that plugin already paid for:
 *
 *  1. `delivery` must be `'caller'`. With `'parent'` every member turn wakes the
 *     parent model, which then starts dispatching work of its own.
 *  2. The plugin never resumes a child session itself. A resume handle is a write
 *     lease; holding one makes the SubagentManager's next cold resume fail with
 *     NOT_RESUMABLE. Follow-ups always go through `subagents.sendMessage`.
 *  3. Identity travels in the first prompt, never in the agent options: there is
 *     no system-prompt parameter, and `buildAgentOptions` only carries the four
 *     model fields.
 */

import { settledText } from './settled.js';
import { checkFollowUpInputs } from './followup-guard.js';
import { inspectActivation } from './activation-probe.js';
import { describeResult as inspectSettled } from './result-probe.js';

const DEFAULT_SUBAGENT_PROVIDER = 'spawn';
const END_EVENTS = new Set(['subagent/end', 'session/end']);

/** Pick a subagent provider that actually exists in this host. */
export function resolveProvider(subagents, preferred) {
  if (subagents === undefined || subagents === null) return undefined;
  const candidates = [];
  if (typeof preferred === 'string' && preferred.trim() !== '') candidates.push(preferred.trim());
  if (typeof subagents.list === 'function') {
    try {
      const names = subagents.list();
      if (Array.isArray(names)) candidates.push(...names.filter((name) => typeof name === 'string' && name !== ''));
    } catch {
      // list() threw: fall through to the name probe below.
    }
  }
  candidates.push(DEFAULT_SUBAGENT_PROVIDER);
  const unique = [...new Set(candidates)];
  if (typeof subagents.getProvider !== 'function') return unique[0];
  for (const name of unique) {
    try {
      if (subagents.getProvider(name) !== undefined) return name;
    } catch {
      // try the next candidate
    }
  }
  return unique[0];
}

/**
 * Some hosts read the activation fields flat, some nested under `request`
 * (rc.1 vs rc.2+). Carrying both shapes is what makes one call work on all of
 * them; each host ignores the other's copy.
 */
export function activationSpec({ provider, label, signal, delivery, request }) {
  return { ...request, provider, label, signal, delivery, request };
}

/** The final assistant text out of a session event list. */
export function extractAssistantText(events) {
  let message = null;
  const streamPieces = [];
  for (const event of Array.isArray(events) ? events : []) {
    if (event?.type === 'assistant/message') {
      const content = event?.data?.message?.content;
      if (Array.isArray(content) && content.length > 0) message = content;
    }
    if (event?.type === 'assistant/message' || event?.type === 'assistant/attempt') {
      const pieces = event?.data?.stream;
      if (Array.isArray(pieces)) {
        for (const piece of pieces) {
          const text = typeof piece === 'string' ? piece : piece?.text;
          if (typeof text === 'string' && text !== '') streamPieces.push(text);
        }
      }
    }
  }
  if (message === null) return streamPieces.join('');
  return message
    .map((block) => (typeof block === 'string' ? block : block?.text ?? ''))
    .filter((text) => text !== '')
    .join('\n');
}

/**
 * Read the settled text of an activation.
 *
 * Fast path first: the resolved value of `activation.result`. Only when that
 * carries no text do we fall back to the session event stream — and the poll is
 * bounded, because a member that never emits `assistant/message` must not hold
 * the caller for the full timeout.
 */
export async function activationText(activation, { timeoutMs = 180_000, pollMs = 500, settled } = {}) {
  const fast = settledText(activation, settled);
  if (fast !== '') return fast;

  // Wait for the activation to settle for real.
  //
  // Measured 2026-12-12: a member turn takes 12–15 seconds, and the previous
  // 15-second cap raced the turn finish. When the cap won, `result` was read while
  // still pending and the answer was lost — visible in the session file, absent
  // from the desk. The turn has its own timeout upstream, so waiting here costs
  // nothing and removes the race.
  const pending = settled === undefined ? activation?.result : null;
  if (pending !== undefined && pending !== null && typeof pending.then === 'function') {
    const raced = await Promise.race([
      Promise.resolve(pending).catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
    try {
      activation.__settled = raced;
    } catch {
      // a frozen activation is fine; the probe simply reports null
    }
    const text = settledText(activation, raced);
    if (text !== '') return text;
  }

  const session = activation?.handle?.agent?.session ?? activation?.agent?.session ?? null;
  if (session === null || typeof session?.snapshotEvents !== 'function') return '';
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const events = session.snapshotEvents(activation.outputStart ?? undefined);
    for (const event of Array.isArray(events) ? events : []) {
      if (END_EVENTS.has(event?.type)) return extractAssistantText(events);
    }
    const text = extractAssistantText(events);
    if (text !== '') return text;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  return '';
}

/**
 * Start one member session and wait for its first reply.
 *
 * `parent` must be a live Agent: the subagent runtime rejects anything else.
 * Callers that have no live parent get `{ ok: false, code: 'E_NO_PARENT' }`
 * instead of a stack trace — the desk keeps working, it just cannot convene.
 */
/** Recent activations by child id, so a reply can be recovered after the fact. */
const lastActivations = new Map();

/**
 * Recover a member's assistant text from its session events. Used when the
 * activation result carried no output: the turn really did run, and the text is
 * in the event stream.
 */
export function grabText(childId) {
  const entry = lastActivations.get(childId);
  if (entry === undefined) return null;
  const activation = entry.activation;
  // Try every place a session can hang off the activation, and also the session
  // service (which usually reports the child as cold once its turn ended).
  const candidates = [
    activation?.handle?.agent?.session,
    activation?.agent?.session,
    activation?.result?.agent?.session,
    activation?.result?.handle?.agent?.session,
    entry.sessions?.get?.(childId),
  ];
  for (const session of candidates) {
    if (session === null || session === undefined) continue;
    if (typeof session.snapshotEvents !== 'function') continue;
    try {
      const events = session.snapshotEvents(activation.outputStart ?? undefined);
      const text = extractAssistantText(events);
      if (text !== '') return text;
    } catch {
      // try the next candidate
    }
  }
  return null;
}

/**
 * @param {object} options
 * @param {AbortSignal} [options.signal] Caller cancellation.
 *
 * The subagent inherits cancellation from its parent turn: when the host session
 * that opened it goes idle or is interrupted, the child gets
 * `turn/end: aborted(parent)` even though the model already produced its answer
 * (measured 2026-12-12 — the reply text was in the session log, the turn was
 * marked aborted). So the caller's own long poll is what keeps a turn alive here;
 * the plugin must never hand it the host's signal.
 */
export async function convene({ subagents, sessions, parent, provider, cwd, label, prompt, agentOptions, timeoutMs, signal }) {
  if (subagents === undefined || typeof subagents.startActivation !== 'function') {
    return { ok: false, code: 'E_NO_SUBAGENTS', message: 'subagent runtime is unavailable' };
  }
  if (parent === undefined || parent === null) {
    return { ok: false, code: 'E_NO_PARENT', message: 'no live parent agent to convene from' };
  }
  const turnSignal = signal ?? new AbortController().signal;
  const request = { cwd, prompt: [{ type: 'text', text: prompt }], parent };
  if (agentOptions !== undefined && Object.keys(agentOptions).length > 0) request.agentOptions = agentOptions;
  let activation;
  try {
    activation = await subagents.startActivation(activationSpec({
      provider, label, signal: turnSignal, delivery: 'caller', request,
    }));
  } catch (error) {
    return { ok: false, code: 'E_ACTIVATION', message: String(error?.message ?? error) };
  }
  const childId = activation?.childId ?? activation?.handle?.agent?.sessionId ?? null;
  // Keep the activation handle: the session event stream lives on it and is the
  // only place the assistant text shows up when `result` carries no output.
  if (childId !== null) {
    lastActivations.set(childId, { at: Date.now(), activation, sessions });
    if (lastActivations.size > 32) {
      const oldest = [...lastActivations.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest !== undefined) lastActivations.delete(oldest[0]);
    }
  }
  try {
    // The descriptor is appended before the first prompt; flush it so a later
    // cold resume can reconstruct a continuable child.
    const session = sessions?.get?.(childId) ?? activation?.handle?.agent?.session ?? null;
    if (session !== null && typeof sessions?.flush === 'function') await sessions.flush(session);
  } catch {
    // flush is best-effort; the reply still matters more than the descriptor.
  }
  const text = await activationText(activation, { timeoutMs: timeoutMs ?? 180_000 });
  return {
    ok: true,
    childId,
    text,
    // Shapes of what the host actually returned, so an empty reply can be
    // diagnosed from the desk instead of by guesswork.
    shape: inspectActivation(activation),
    resultShape: inspectSettled(activation?.__settled),
    dispose: () => { try { activation?.dispose?.(); } catch { /* gone */ } },
  };
}

/** Follow-up to an existing member session; the manager steers/wakes/resumes. */
export async function followUp({ subagents, parent, sessionId, text, signal }) {
  // Validate what the caller passed before what the host provides: a member
  // without a session is the caller's problem, and reporting a missing runtime
  // instead sends the reader after the wrong bug.
  const guard = checkFollowUpInputs({ subagents, sessionId });
  if (guard.ok === false) return guard;
  try {
    const messageId = await subagents.sendMessage(parent, sessionId, [{ type: 'text', text }], {
      signal: signal ?? new AbortController().signal,
    });
    return { ok: true, messageId };
  } catch (error) {
    return { ok: false, code: 'E_SEND', message: String(error?.message ?? error) };
  }
}
