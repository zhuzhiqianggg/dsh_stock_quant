/**
 * Member liveness for the desk UI.
 *
 * The store has no per-member runtime status, and it should not: the truth lives
 * in the host's `agents` service, which lists the live agent sessions. This maps
 * those sessions back onto member ids so the UI can say who is actually working
 * instead of guessing from the log.
 */
export function memberStatus(members, agents) {
  const out = {};
  let live = [];
  try {
    const listed = typeof agents?.list === 'function' ? agents.list() : [];
    if (Array.isArray(listed)) live = listed;
  } catch {
    live = [];
  }
  const bySession = new Map();
  for (const agent of live) {
    const id = safeString(() => agent?.sessionId ?? agent?.id);
    if (id !== '') bySession.set(id, safeString(() => agent?.status) || 'unknown');
  }
  for (const member of members ?? []) {
    const sessionId = typeof member.sessionId === 'string' ? member.sessionId : '';
    out[member.id] = {
      status: sessionId !== '' && bySession.has(sessionId) ? bySession.get(sessionId) : 'idle',
      sessionId: sessionId === '' ? null : sessionId,
    };
  }
  return { members: out, liveCount: live.length };
}

function safeString(read) {
  try {
    const value = read();
    return value === undefined || value === null ? '' : String(value);
  } catch {
    return '';
  }
}
