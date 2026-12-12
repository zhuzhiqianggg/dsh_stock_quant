"""Markdown 渲染测试：agent 输出的常见 Markdown 都要能渲染。"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

JS = r"""
import { renderMarkdown } from 'file:///C:/Users/zhuzhiqiang/works/quant-aiteam/ui/markdown.js';

const cases = [
  ['标题', '# 宏观研判\n## 第一步', ['md-h1', 'md-h2', '宏观研判']],
  ['粗体', '**结论**：不交易', ['strong', '结论']],
  ['行内代码', '用 `python` 跑', ['md-code', 'python']],
  ['列表', '- 第一项\n- 第二项', ['md-ul', '第一项']],
  ['有序列表', '1. 甲\n2. 乙', ['md-ol', '甲']],
  ['引用', '> 风险优先', ['md-quote', '风险优先']],
  ['代码块', '```\ncode here\n```', ['md-pre', 'code here']],
  ['表格', '| A | B |\n|---|---|\n| 1 | 2 |', ['md-table', '<td>1</td>']],
  ['链接', '[点击](https://x.com)', ['href="https://x.com"']],
  ['分割线', '---', ['md-hr']],
  ['XSS 防护', '<script>alert(1)</script>', ['&lt;script&gt;']],
];

const results = [];
for (const [label, input, expects] of cases) {
  const html = renderMarkdown(input);
  const missing = expects.filter((e) => !html.includes(e));
  results.push({ label, ok: missing.length === 0, html: html.slice(0, 100), missing });
}

console.log(JSON.stringify(results));
"""


def main():
    with tempfile.TemporaryDirectory() as tmp:
        js = Path(tmp) / "t.mjs"
        js.write_text(JS, encoding="utf-8")
        res = subprocess.run(["node", str(js)], capture_output=True, text=True,
                             encoding="utf-8", timeout=30)

    if res.returncode != 0:
        print(res.stderr[-1500:])
        return 1

    results = json.loads(res.stdout.strip())
    failures = 0
    for r in results:
        if r["ok"]:
            print(f"PASS  {r['label']}")
        else:
            failures += 1
            print(f"FAIL  {r['label']}  缺 {r['missing']}")
            print(f"      {r['html']}")

    print()
    print("MARKDOWN OK" if failures == 0 else f"{failures} FAILED")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
