"""静态检查 client.js：找出所有"用了但没定义"的标识符。

这类错误的根源：client.js 是 2000+ 行的手写文件，靠人眼记不住谁定义在哪。
上次 `Markdown` 未定义、`WatchDesk` 未定义，都是同一个原因。

做法：解析出所有"被调用/被引用"的标识符，减去定义的、import 的、全局的，
剩下的就是可疑的未定义引用。
"""
import re
import sys
from pathlib import Path

CLIENT = Path(r"C:\Users\zhuzhiqiang\works\quant-aiteam\client.js")

# 宿主/环境提供的全局
BUILTINS = {
    'React', 'h', 'require', 'module', 'exports', 'globalThis', 'window', 'document',
    'console', 'JSON', 'Math', 'Date', 'Number', 'String', 'Boolean', 'Array', 'Object',
    'Map', 'Set', 'Promise', 'Error', 'TypeError', 'fetch', 'AbortController', 'URL',
    'URLSearchParams', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
    'ResizeObserver', 'undefined', 'null', 'true', 'false', 'NaN', 'Infinity',
    'isNaN', 'parseInt', 'parseFloat', 'encodeURIComponent', 'decodeURIComponent',
    'Intl', 'RegExp', 'Symbol', 'WeakMap', 'WeakSet', 'BigInt', 'Reflect', 'Proxy',
    'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'navigator',
    'localStorage', 'sessionStorage', 'crypto', 'FormData', 'Blob', 'File', 'FileReader',
    'structuredClone', 'queueMicrotask', 'atob', 'btoa', 'TextEncoder', 'TextDecoder',
    'AbortSignal', 'CustomEvent', 'Event', 'EventTarget', 'Node', 'Element', 'HTMLElement',
}


def main():
    src = CLIENT.read_text(encoding="utf-8")

    # 1. 定义：function / const / let / var / class / 参数
    defined = set()

    for m in re.finditer(r"\bfunction\s+([A-Za-z_$][\w$]*)", src):
        defined.add(m.group(1))
    for m in re.finditer(r"\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)", src):
        defined.add(m.group(1))
    for m in re.finditer(r"\bclass\s+([A-Za-z_$][\w$]*)", src):
        defined.add(m.group(1))
    # 解构
    for m in re.finditer(r"\b(?:const|let|var)\s*\{([^}]*)\}\s*=", src):
        for part in m.group(1).split(","):
            name = part.split(":")[-1].split("=")[0].strip()
            if re.fullmatch(r"[A-Za-z_$][\w$]*", name):
                defined.add(name)
    for m in re.finditer(r"\b(?:const|let|var)\s*\[([^\]]*)\]\s*=", src):
        for part in m.group(1).split(","):
            name = part.split("=")[0].strip()
            if re.fullmatch(r"[A-Za-z_$][\w$]*", name):
                defined.add(name)
    # 函数参数（简单形式）
    for m in re.finditer(r"(?:function\s+[\w$]*\s*|\)\s*=>\s*|\(\s*)\{([^{}]*)\}\s*(?:\)|=>)", src):
        for part in m.group(1).split(","):
            name = part.split(":")[0].split("=")[0].strip()
            if re.fullmatch(r"[A-Za-z_$][\w$]*", name):
                defined.add(name)
    for m in re.finditer(r"\(([^()]*)\)\s*=>", src):
        for part in m.group(1).split(","):
            name = part.split("=")[0].strip()
            if re.fullmatch(r"[A-Za-z_$][\w$]*", name):
                defined.add(name)
    for m in re.finditer(r"\bfunction\s+[\w$]*\s*\(([^)]*)\)", src):
        for part in m.group(1).split(","):
            name = part.split("=")[0].strip()
            if re.fullmatch(r"[A-Za-z_$][\w$]*", name):
                defined.add(name)
    # for (const x of ...)
    for m in re.finditer(r"\bfor\s*\(\s*(?:const|let)\s+([A-Za-z_$][\w$]*)", src):
        defined.add(m.group(1))
    # catch (e)
    for m in re.finditer(r"\bcatch\s*\(\s*([A-Za-z_$][\w$]*)", src):
        defined.add(m.group(1))

    # 2. 使用的标识符：h(Xxx, 或 Xxx( 或 ...Xxx 作为组件
    used = {}

    # 组件式调用：h(Name, {
    for m in re.finditer(r"\bh\(\s*([A-Z][A-Za-z0-9_]*)", src):
        line = src[:m.start()].count("\n") + 1
        used.setdefault(m.group(1), line)
    # 直接函数调用 Name(
    for m in re.finditer(r"(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(", src):
        name = m.group(1)
        if name in {'if', 'for', 'while', 'switch', 'catch', 'function', 'return',
                    'typeof', 'new', 'delete', 'in', 'of', 'await', 'yield', 'throw'}:
            continue
        line = src[:m.start()].count("\n") + 1
        used.setdefault(name, line)

    # 3. 找可疑的
    problems = []
    for name, line in sorted(used.items(), key=lambda x: x[1]):
        if name in defined or name in BUILTINS:
            continue
        if name[0].isupper() and name not in defined:
            problems.append((line, name, "组件被使用但没定义"))

    print("=== 未定义的引用 ===")
    if not problems:
        print("  ✓ 没有发现问题")
    else:
        for line, name, why in problems:
            print(f"  FAIL  第 {line} 行  {name}  —— {why}")

    print()
    print(f"定义 {len(defined)} 个符号，引用 {len(used)} 个")
    return 0 if not problems else 1


if __name__ == "__main__":
    sys.exit(main())
