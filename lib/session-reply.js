/**
 * Recover a member's reply from the host session buffer.
 *
 * Measured failure (2026-12-12): every member turn ends with
 * `turn/end: {"reason":{"kind":"aborted","reason":{"kind":"parent"}}}`, and that
 * happens *after* `assistant/message` has already been written with the full
 * answer. The activation's `result` comes back with no output, and by the time the
 * plugin looks, the child session is cold — so the answer is invisible to the desk
 * even though it exists.
 *
 * The remaining place it exists is the host's own session record, which
 * `sessions.get(childId)` exposes while the process still holds it. That is what
 * this reads, and it is the whole reason the desk can show what a member said.
 */

const END_TYPES = new Set(['turn/end', 'step/end', 'subagent/end', 'session/end']);

/** Pull assistant text out of a session event list, preferring the last message. */
export function textFromEvents(events) {
  const list = Array.isArray(events) ? events : [];
  let last = null;
  const stream = [];
  for (const event of list) {
    const type = event?.type;
    if (type === 'assistant/message') {
      const content = event?.data?.message?.content;
      if (Array.isArray(content) && content.length > 0) last = content;
    }
    if (type === 'assistant/message' || type === 'assistant/attempt') {
      const pieces = event?.data?.stream;
      if (Array.isArray(pieces)) {
        for (const piece of pieces) {
          const text = typeof piece === 'string' ? piece : piece?.text;
          if (typeof text === 'string' && text !== '') stream.push(text);
        }
      }
    }
  }
  if (last !== null) {
    const joined = last
      .map((block) => (typeof block === 'string' ? block : block?.text ?? ''))
      .filter((part) => part !== '')
      .join('\n');
    if (joined !== '') return joined;
  }
  return stream.join('');
}

/**
 * Read a member's reply from the host session, whatever state the turn ended in.
 * Returns `null` when the session is not readable — never an empty string that
 * would look like "the member said nothing".
 */
export function readSessionReply(sessions, childId) {
  if (sessions === undefined || sessions === null || typeof sessions.get !== 'function') return null;
  if (typeof childId !== 'string' || childId === '') return null;
  let session = null;
  try {
    session = sessions.get(childId);
  } catch {
    return null;
  }
  if (session === null || session === undefined) return null;

  const pick = (events) => {
    const text = textFromEvents(events);
    return text === '' ? null : text;
  };
  try {
    if (typeof session.snapshotEvents === 'function') {
      const text = pick(session.snapshotEvents());
      if (text !== null) return text;
    }
    // Some hosts expose the structured log instead of a snapshot.
    if (Array.isArray(session.events)) {
      const text = pick(session.events);
      if (text !== null) return text;
    }
    if (typeof session.eventAt === 'function') {
      const collected = [];
      for (let seq = 0; seq < 5000; seq += 1) {
        const event = session.eventAt(seq);
        if (event === undefined || event === null) break;
        collected.push(event);
      }
      const text = pick(collected);
      if (text !== null) return text;
    }
  } catch {
    return null;
  }
  return null;
}

/** Did the turn finish, or was it cut short? Used to flag a partial reply. */
export function turnOutcome(events) {
  const list = Array.isArray(events) ? events : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const event = list[i];
    if (event?.type === 'turn/end') {
      return event?.data?.reason?.kind ?? 'unknown';
    }
  }
  return null;
}
