/**
 * What shape does a settled activation actually have, and where (if anywhere)
 * does the assistant text live inside it? Reported as plain JSON only.
 */
export function inspectActivation(activation) {
  const out = {};
  if (activation === undefined || activation === null) return { present: false };
  out.present = true;
  const keys = (object) => {
    if (object === null || object === undefined || typeof object !== 'object') return null;
    try {
      return Object.keys(object).slice(0, 24);
    } catch {
      return 'unreadable';
    }
  };
  out.keys = keys(activation);
  out.childId = typeof activation.childId === 'string' ? activation.childId : null;
  out.outputStart = typeof activation.outputStart === 'number' ? activation.outputStart : null;
  out.handleKeys = keys(activation.handle);
  out.agentKeys = keys(activation.handle?.agent);
  const session = activation.handle?.agent?.session ?? activation.agent?.session ?? null;
  out.sessionFound = session !== null && session !== undefined;
  out.hasSnapshotEvents = typeof session?.snapshotEvents === 'function';
  if (out.hasSnapshotEvents) {
    try {
      const events = session.snapshotEvents(activation.outputStart ?? undefined);
      out.eventCount = Array.isArray(events) ? events.length : 0;
      const byType = {};
      let lastAssistant = null;
      for (const event of Array.isArray(events) ? events : []) {
        const type = typeof event?.type === 'string' ? event.type : '?';
        byType[type] = (byType[type] ?? 0) + 1;
        if (type === 'assistant/message' || type === 'assistant/attempt') lastAssistant = event;
      }
      out.byType = byType;
      out.lastAssistantType = lastAssistant?.type ?? null;
      out.lastAssistantDataKeys = keys(lastAssistant?.data);
      const content = lastAssistant?.data?.message?.content;
      out.contentKind = Array.isArray(content) ? 'array' : typeof content;
      out.contentBlocks = Array.isArray(content)
        ? content.slice(0, 4).map((block) => ({
          type: typeof block === 'string' ? 'string' : block?.type,
          text: typeof block?.text === 'string' ? block.text.slice(0, 300) : null,
        }))
        : null;
    } catch (error) {
      out.snapshotError = String(error?.message ?? error).slice(0, 200);
    }
  }
  // The settled result promise value, if the activation exposes it synchronously.
  const settled = activation.result;
  out.resultIsPromise = typeof settled?.then === 'function';
  return out;
}
