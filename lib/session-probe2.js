/**
 * Diagnostic: what does `sessions.get(childId)` actually expose, and does the
 * snapshot carry the assistant message we can see in the file?
 */
export function probeSessionRead(sessions, childId) {
  const out = { childId, found: false };
  if (sessions === undefined || sessions === null) {
    out.error = 'no sessions service';
    return out;
  }
  let session = null;
  try {
    session = sessions.get(childId);
  } catch (error) {
    out.error = 'get threw: ' + String(error?.message ?? error).slice(0, 100);
    return out;
  }
  if (session === null || session === undefined) {
    out.found = false;
    out.note = 'sessions.get returned nothing (cold)';
    return out;
  }
  out.found = true;
  const keys = new Set();
  let proto = session;
  while (proto !== null && proto !== Object.prototype) {
    for (const key of Object.getOwnPropertyNames(proto)) if (key !== 'constructor') keys.add(key);
    proto = Object.getPrototypeOf(proto);
  }
  out.keys = [...keys].sort().slice(0, 40);

  const describe = (label, value) => {
    if (Array.isArray(value)) return { label, kind: 'array', length: value.length, sample: value.slice(0, 2).map((e) => e?.type ?? typeof e) };
    if (value === null) return { label, kind: 'null' };
    return { label, kind: typeof value, keys: value !== null && typeof value === 'object' ? Object.keys(value).slice(0, 10) : undefined };
  };

  const probes = [];
  for (const method of ['snapshotEvents', 'events', 'eventAt', 'transcript', 'messages', 'history']) {
    try {
      const value = typeof session[method] === 'function' ? session[method](0) : session[method];
      probes.push(describe(method, value));
    } catch (error) {
      probes.push({ label: method, error: String(error?.message ?? error).slice(0, 120) });
    }
  }
  out.probes = probes;
  // The length a snapshot reports, and the types it holds.
  try {
    const events = session.snapshotEvents?.() ?? [];
    out.snapshotCount = Array.isArray(events) ? events.length : -1;
    out.snapshotTypes = Array.isArray(events) ? events.map((e) => e?.type).slice(-10) : null;
  } catch (error) {
    out.snapshotError = String(error?.message ?? error).slice(0, 140);
  }
  return out;
}
