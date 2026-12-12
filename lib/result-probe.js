/**
 * Report the settled value of `activation.result` as plain data.
 *
 * The activation exposes only `{ childId, name, result, dispose, messageId }` —
 * no session handle — so the assistant text has to come out of whatever
 * `result` resolves to. This walks that value one level deep and never returns
 * an object it did not build, because the Cordis proxy refuses `toJSON`.
 */
export function describeResult(settled) {
  if (settled === undefined) return { kind: 'undefined' };
  if (settled === null) return { kind: 'null' };
  if (typeof settled !== 'object') {
    return { kind: typeof settled, value: String(settled).slice(0, 400) };
  }
  const fields = {};
  const shallow = (label, object) => {
    if (object === null || object === undefined || typeof object !== 'object') return;
    let keys = [];
    try {
      keys = Object.keys(object);
    } catch {
      fields[label] = 'unreadable';
      return;
    }
    const summary = {};
    for (const key of keys.slice(0, 24)) {
      let value;
      try {
        value = object[key];
      } catch (error) {
        summary[key] = 'throws:' + String(error?.message ?? error).slice(0, 50);
        continue;
      }
      if (value === null || value === undefined) summary[key] = String(value);
      else if (typeof value === 'string') summary[key] = value.length > 300 ? value.slice(0, 300) + '…' : value;
      else if (typeof value === 'number' || typeof value === 'boolean') summary[key] = value;
      else if (Array.isArray(value)) summary[key] = `array(${value.length})`;
      else summary[key] = `object(${Object.keys(value).length} keys)`;
    }
    fields[label] = summary;
  };
  shallow('root', settled);
  for (const key of ['output', 'content', 'result', 'message', 'lastAssistantMessage', 'value', 'data']) {
    try {
      const value = settled[key];
      if (value !== null && typeof value === 'object') shallow(key, value);
      if (Array.isArray(value) && value.length > 0 && typeof value[0] === 'object') shallow(`${key}[0]`, value[0]);
    } catch {
      // ignore an unreadable branch
    }
  }
  return { kind: 'object', fields };
}
