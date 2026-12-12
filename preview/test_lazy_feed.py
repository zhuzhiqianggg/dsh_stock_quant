"""验证惰性拉起：服务没起时，第一次请求能自己把它拉起来。

这是用户抱怨的核心场景——打开面板看到"数据采集服务不在线"。
"""
import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(r"C:\Users\zhuzhiqiang\works\quant-aiteam")

JS = r"""
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const mod = await import(pathToFileURL('C:/Users/zhuzhiqiang/works/quant-aiteam/index.js').href);
let route = null;
mod.apply({
  webServer: { register(o) { route = o; return () => {}; } },
  tools: { register() { return () => {}; } },
  effect(fn) { const d = fn(); return () => d && d(); },
  get() { return undefined; },
  on() { return () => {}; },
}, { deskDir: mkdtempSync(join(tmpdir(), 'lazy-')) });

function call(method, path) {
  return new Promise((resolve) => {
    const res = { statusCode: 200, setHeader() {}, end(p) { resolve({ status: this.statusCode, body: p ? JSON.parse(p) : null }); } };
    const req = { method, url: path, headers: {}, async *[Symbol.asyncIterator]() {} };
    Promise.resolve(route.handler(req, res, { signal: { aborted: false } })).catch((e) => resolve({ status: 0, body: { ok: false, message: String(e) } }));
  });
}

const started = Date.now();
const r = await call('GET', '/quant/api/feed/health');
console.log(JSON.stringify({ elapsed: Date.now() - started, status: r.status, up: r.body?.feed?.up }));
"""


def probe():
    try:
        with urllib.request.urlopen("http://127.0.0.1:8090/health", timeout=2) as r:
            return r.status == 200
    except Exception:  # noqa: BLE001
        return False


def main():
    subprocess.run(["taskkill", "/F", "/IM", "python.exe"], capture_output=True, timeout=15)
    time.sleep(2)
    print(f"请求前 8090: {'在线' if probe() else '离线'}")

    result = subprocess.run(["node", "--input-type=module", "-e", JS], cwd=str(ROOT),
                            capture_output=True, text=True, encoding="utf-8", timeout=60)
    print("Node 输出:", result.stdout.strip()[:200])
    if result.stderr.strip():
        print("stderr:", result.stderr.strip()[-300:])

    time.sleep(2)
    online = probe()
    print(f"请求后 8090: {'在线' if online else '离线'}")

    failures = 0
    try:
        info = json.loads(result.stdout.strip().split("\n")[-1])
        if info.get("up") is not True:
            failures += 1
            print("FAIL 惰性拉起没有生效")
        else:
            print(f"PASS 惰性拉起成功（{info['elapsed']}ms）")
    except Exception:  # noqa: BLE001
        failures += 1
        print("FAIL 无法解析输出")

    print()
    print("LAZY BOOT OK" if failures == 0 else f"{failures} FAILED")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
