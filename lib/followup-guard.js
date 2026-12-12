/**
 * `followUp` used to check the runtime before the session, so a member with no
 * session reported E_NO_SUBAGENTS and sent the reader after the wrong problem.
 * Validate the caller's own input first.
 */
export function checkFollowUpInputs({ subagents, sessionId }) {
  if (typeof sessionId !== 'string' || sessionId === '') {
    return { ok: false, code: 'E_NO_SESSION', message: 'member has no session yet' };
  }
  if (subagents === undefined || typeof subagents.sendMessage !== 'function') {
    return { ok: false, code: 'E_NO_SUBAGENTS', message: 'subagent runtime is unavailable' };
  }
  return { ok: true };
}
