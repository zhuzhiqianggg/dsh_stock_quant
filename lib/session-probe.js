/**
 * Diagnostic: dump the assistant content blocks of a child session, read through
 * the same `sessions` service the runtime uses, so we can see why the reply text
 * comes back empty.
 */
export function inspectSession(sessions, childId) {
  const out = { childId, found: false };
  let session = null;
  try {
    session = sessions?.get?.(childId) ?? null;
  } catch (error) {
    out.getError = String(error?.message ?? error).slice(0, 160);
  }
  if (session === null) {
    out.found = false;
    out.note = 'session is not live (cold). snapshotEvents is only available while it is.';
    return out;
  }
  out.found = true;
  out.hasSnapshotEvents = typeof session.snapshotEvents === 'function';
  let events = [];
  try {
    events = session.snapshotEvents?.() ?? [];
  } catch (error) {
    out.snapshotError = String(error?.message ?? error).slice(0, 160);
  }
  out.eventCount = Array.isArray(events) ? events.length : 0;
  const byType = {};
  const assistant = [];
  for (const event of Array.isArray(events) ? events : []) {
    const type = typeof event?.type === 'string' ? event.type : '?';
    byType[type] = (byType[type] ?? 0) + 1;
    if (type.startsWith('assistant/')) {
      const content = event?.data?.message?.content;
      const stream = event?.data?.stream;
      assistant.push({
        type,
        contentKind: Array.isArray(content) ? 'array' : typeof content,
        content: Array.isArray(content)
          ? content.map((block) => ({
            blockType: typeof block === 'string' ? 'string' : block?.type,
            keys: block !== null && typeof block === 'object' ? Object.keys(block).slice(0, 8) : null,
            text: typeof block?.text === 'string' ? block.text.slice(0, 400) : null,
          }))
          : null,
        streamPieces: Array.isArray(stream) ? stream.length : null,
      });
    }
  }
  out.byType = byType;
  out.assistant = assistant.slice(-4);
  return out;
}
