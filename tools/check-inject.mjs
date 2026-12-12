/**
 * Exercise the real `apply` with a Cordis-like inject resolver so a typo in the
 * service descriptor surfaces here instead of at Harness boot.
 */
import { pathToFileURL } from 'node:url';

const mod = await import(pathToFileURL('C:/Users/zhuzhiqiang/works/quant-aiteam/index.js').href);

function resolve(spec) {
  const has = (name) => (name === 'webServer' || name === 'connection' ? name : undefined);
  const out = [];
  if (typeof spec === 'string') spec = [spec];
  if (Array.isArray(spec)) {
    for (const name of spec) {
      const svc = has(name);
      if (svc === undefined) return { ok: false, missing: [name] };
      out.push(svc);
    }
    return { ok: true, value: out };
  }
  const missing = [];
  for (const name of spec.required ?? []) {
    if (has(name) === undefined) missing.push(name);
  }
  if (missing.length > 0) return { ok: false, missing };
  return { ok: true, value: { ...(spec) } };
}

for (const spec of [mod.inject]) {
  const result = resolve(spec);
  console.log('inject spec:', JSON.stringify(spec), '->', result.ok ? 'RESOLVED' : 'BLOCKED missing=' + result.missing.join(','));
}

// Now mount with the service bag the resolver would hand over.
let captured = null;
const services = {
  webServer: { register(options) { captured = options; return () => {}; } },
  connection: { requestRejection() { return undefined; } },
};
const ctx = {
  get(name) { return services[name]; },
  effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d(); }; },
};
mod.apply(ctx);
console.log('mounted:', captured !== null, '| path:', captured?.path);
