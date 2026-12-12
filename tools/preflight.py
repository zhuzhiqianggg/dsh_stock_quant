"""发布前门禁：一次性跑完所有必须通过的检查。

为什么需要它：这个项目出过三类"本地看着好、实际坏的"错误：
  1. `WatchDesk is not defined` —— 组件被引用但没定义
  2. `Markdown is not defined`  —— 同上
  3. `class-name` 代替 `class`   —— 属性名映射错了，样式全失效

它们都不是语法错误，`node --check` 抓不到，只有真跑起来才暴露。
所以把能自动化的检查全部前置，不靠人眼。

用法：
    python tools/preflight.py

任何一项失败都返回非零，插件不该发布。
"""
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.stdout.reconfigure(encoding="utf-8")

results = []


def record(name, ok, detail=""):
    results.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}" + (f"  {detail}" if detail else ""))


def run(cmd, cwd=ROOT, timeout=120):
    return subprocess.run(cmd, cwd=str(cwd), capture_output=True, text=True,
                          encoding="utf-8", errors="replace", timeout=timeout)


# ---------------------------------------------------------------- 1. 语法
print("=== 1. 语法检查 ===")
for f in ("client.js", "index.js", "lib/feed-boot.js", "lib/python-env.js", "lib/steward.js", "lib/runtime-flags.js", "lib/http.js", "lib/advice.js"):
    path = ROOT / f
    if not path.exists():
        record(f, False, "文件不存在")
        continue
    r = run(["node", "--check", f])
    record(f, r.returncode == 0, "" if r.returncode == 0 else r.stderr.strip()[:120])

# ---------------------------------------------------------------- 2. 未定义引用
print("\n=== 2. 未定义引用 ===")
r = run([sys.executable, "tools/check-undefined.py"])
record("client.js 无未定义引用", r.returncode == 0,
       "" if r.returncode == 0 else (r.stdout or "").strip().split("\n")[-3])

# ---------------------------------------------------------------- 3. 打包完整性
print("\n=== 3. 打包完整性 ===")
pkg = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
client_src = (ROOT / "client.js").read_text(encoding="utf-8")

# 3a. client.js 里的所有相对 require 必须在 exports 里
requires = re.findall(r"require\('(\.[^']+)'\)", client_src)
ok_requires = True
for req in requires:
    # ./ui/chart.js -> ./ui/*
    if req.startswith("./"):
        pattern = "./" + req.split("/")[1] + "/*" if req.count("/") > 1 else req
        if pattern not in pkg.get("exports", {}) and req not in pkg.get("exports", {}):
            record(f"require('{req}') 在 exports 里", False, f"缺 {pattern}")
            ok_requires = False
record("所有相对 require 都能解析", ok_requires, str(requires) if requires else "（无相对 require）")

# 3b. exports 指向的文件必须存在
ok_files = True
for key, target in pkg.get("exports", {}).items():
    if "*" in target:
        continue
    if not (ROOT / target.lstrip("./")).exists():
        record(f"exports {key} -> {target}", False, "文件不存在")
        ok_files = False
record("exports 指向的文件都存在", ok_files)

# 3c. client 入口必须存在
record("cordis.patch.yml 存在", (ROOT / "cordis.patch.yml").exists())
record("feed/ 数据服务存在", (ROOT / "feed" / "src" / "http" / "server.py").exists())
record("feed/requirements.txt 存在", (ROOT / "feed" / "requirements.txt").exists())

# ---------------------------------------------------------------- 4. 渲染
print("\n=== 4. 渲染检查 ===")
r = run(["node", "tests/test-render.mjs"])
record("组件树能渲染", r.returncode == 0, (r.stdout or "").strip().split("\n")[-1])

# ---------------------------------------------------------------- 5. 页面
print("\n=== 5. 页面内容 ===")
r = run([sys.executable, "preview/check_pages.py"], timeout=240)
record("8 个页面都有内容", r.returncode == 0,
       "" if r.returncode == 0 else "有页面是空的")

# ---------------------------------------------------------------- 6. 单元测试
print("\n=== 6. 核心测试 ===")
for t in ("test-adopt.mjs", "test-watch.mjs", "test-watch-e2e.mjs",
          "smoke-desk.mjs", "test-desk.mjs", "test-render.mjs",
          "test-python-env.mjs", "test-member.mjs", "test-steward.mjs", "test-runtime-flags.mjs"):
    path = ROOT / "tests" / t
    if not path.exists():
        continue
    r = run(["node", f"tests/{t}"], timeout=120)
    last = (r.stdout or "").strip().split("\n")[-1] if r.stdout else ""
    record(t, r.returncode == 0, last[:60])

# ---------------------------------------------------------------- 汇总
print()
print("=" * 60)
failed = [x for x in results if not x[1]]
if failed:
    print(f"{len(failed)} 项失败：")
    for name, _, detail in failed:
        print(f"  - {name}  {detail}")
    print("\n不要发布。先修完再跑一遍。")
    sys.exit(1)

print(f"全部 {len(results)} 项通过，可以发布。")
sys.exit(0)
