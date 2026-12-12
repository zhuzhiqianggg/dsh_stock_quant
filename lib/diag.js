/**
 * Temporary diagnostic: probe which agents-service method yields a live Agent.
 * Read-only — it calls listers/getters and reports shapes, never creates.
 */
export function probeAgents(agents) {
  const out = { present: Boolean(agents !== undefined && agents !== null) };
  if (!out.present) return out;

  const safe = (label, fn) => {
    try {
      const value = fn();
      if (Array.isArray(value)) {
        out[label] = { kind: 'array', length: value.length, sample: value.slice(0, 3).map(shape) };
      } else if (value !== null && typeof value === 'object') {
        out[label] = { kind: 'object', sample: shape(value) };
      } else {
        out[label] = { kind: typeof value, value: String(value) };
      }
    } catch (error) {
      out[label] = { error: String(error?.message ?? error).slice(0, 140) };
    }
  };

  // Read scalars into a plain object: never return the live agent itself.
  // Cordis proxies a service through an allow-list, and JSON.stringify() reads
  // `toJSON` on whatever it serialises — a name that cannot be injected.
  const shape = (agent) => {
    const fields = {};
    const read = (label, get) => {
      try {
        const value = get();
        if (value !== undefined && value !== null && value !== '') fields[label] = String(value).slice(0, 60);
      } catch { /* an unreadable field is just absent */ }
    };
    read('id', () => agent?.id);
    read('sessionId', () => agent?.sessionId);
    read('status', () => agent?.status);
    read('name', () => agent?.name);
    read('label', () => agent?.label);
    read('sessionHeaderId', () => agent?.session?.header?.id);
    return fields;
  };

  safe('list()', () => agents.list?.());
  safe('currentInitiator()', () => agents.currentInitiator?.());
  safe('initiators()', () => agents.initiators?.());
  if (typeof agents.get === 'function') {
    try {
      const listed = agents.list?.();
      if (Array.isArray(listed) && listed.length > 0) {
        const first = listed[0];
        const id = first?.id ?? first?.sessionId;
        if (id !== undefined) safe(`get(${String(id).slice(0, 24)})`, () => agents.get(id));
      }
    } catch (error) {
      out['get()'] = { error: String(error?.message ?? error).slice(0, 140) };
    }
  }
  return out;
}
