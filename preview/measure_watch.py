"""测 /watch 的真实耗时，找出慢在哪。

用户反馈"盯盘页面加载太慢"。也可能不是数据库，而是：
  - /watch 里串行拉了 N 只票的报价
  - 每只票又各自请求一次 /signals（前端行为）
  - feed 服务需要被拉起（首次几秒）
"""
import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(r"C:\Users\zhuzhiqiang\works\quant-aiteam")


def probe(url, timeout=30):
    start = time.time()
    try:
        with urllib.request.urlopen(url, timeout=timeout) as r:
            body = r.read()
        return time.time() - start, len(body), None
    except Exception as error:  # noqa: BLE001
        return time.time() - start, 0, str(error)


def main():
    js = r"""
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
}, { deskDir: mkdtempSync(join(tmpdir(), 'wt2-')) });

const times = {};
function call(path) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const res = { statusCode: 200, setHeader() {}, end(p) { times[path] = Date.now() - t0; resolve(); } };
    const req = { method: 'GET', url: path, headers: {}, async *[Symbol.asyncIterator]() {} };
    Promise.resolve(route.handler(req, res, { signal: { aborted: false } })).catch(() => resolve());
  });
}

await call('/quant/api/watch');
await call('/quant/api/watch');
await call('/quant/api/feed/health');
console.log(JSON.stringify(times));
"""
    result = subprocess.run(["node", "--input-type=module", "-e", js], cwd=str(ROOT),
                            capture_output=True, text=True, encoding="utf-8", timeout=120)
    print("Node 端计时:", result.stdout.strip() or "(空)")
    if result.stderr.strip():
        print("stderr:", result.stderr.strip()[-300:])

    print("\n=== feed 接口实测 ===")
    for path in ["/health", "/signals?code=600519&limit=250", "/news?limit=5"]:
        elapsed, size, err = probe(f"http://127.0.0.1:8090{path}")
        status = "OK" if err is None else f"FAIL {err[:40]}"
        print(f"  {path:<38} {elapsed * 1000:6.0f} ms  {size:>7} bytes  {status}")


if __name__ == "__main__":
    sys.exit(main())