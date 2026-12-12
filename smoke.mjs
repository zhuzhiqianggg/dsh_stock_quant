/**
 * End-to-end check of the Host half without installing: mount `apply` on a fake
 * ctx whose webServer captures the handler, then exercise both routes.
 */
import { pathToFileURL } from 'node:url';

const mod = await import(pathToFileURL('C:/Users/zhuzhiqiang/works/quant-aiteam/index.js').href);

let captured = null;
const ctx = {
  get(name) {
    if (name === 'webServer') return { register(options) { captured = options; return () => {}; } };
    if (name === 'connection') return { requestRejection() { return undefined; } };
    return undefined;
  },
  effect(fn) {
    const dispose = fn();
    return () => { if (typeof dispose === 'function') dispose(); };
  },
};

mod.apply(ctx);
if (captured === null) throw new Error('webServer.register was not called');
console.log('route mounted at', captured.path, '| auth=', captured.auth, '| kind=', captured.kind);

function call(method, path) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(key, value) { this.headers[key] = value; },
      end(payload) { resolve({ status: this.statusCode, body: payload }); },
    };
    Promise.resolve(captured.handler({ method, url: path, headers: {} }, res, { signal: { aborted: false } }))
      .catch(reject);
  });
}

for (const path of ['/quant-team/api/status', '/quant-team/api/team', '/quant-team/nope']) {
  const out = await call('GET', path);
  const json = JSON.parse(out.body);
  console.log('\nGET', path, '->', out.status);
  console.log(JSON.stringify(json, null, 1).slice(0, 900));
}

const post = await call('POST', '/quant-team/api/status');
console.log('\nPOST /quant-team/api/status ->', post.status, post.body);

const denied = await new Promise((resolve) => {
  const res = { statusCode: 200, headers: {}, setHeader() {}, end(p) { resolve({ status: this.statusCode, body: p }); } };
  Promise.resolve(captured.handler({ method: 'GET', url: '/quant-team/api/status', headers: {} }, res, { signal: { aborted: true } }));
});
console.log('aborted peer ->', denied.status, denied.body);
