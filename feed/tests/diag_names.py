"""Name decoding has a residue of replacement characters. Find out which codes
and why, instead of loosening the assertion.

Read-only.
"""
import sys
import tempfile
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.sources.g4day import parse_zip  # noqa: E402

path = Path(tempfile.gettempdir()) / "quant-feed-test" / "g4day_20261211.zip"
bars = parse_zip(path)

bad = [b for b in bars if "\ufffd" in b.name]
print(f"总数 {len(bars)}，名称含替换字符 {len(bad)} 条 ({len(bad)/len(bars)*100:.2f}%)")
print("\n前 20 条:")
for b in bad[:20]:
    print(f"  {b.code}  {b.name!r}  收盘 {b.close}")

# 按代码前缀归类
from collections import Counter  # noqa: E402

prefix = Counter(b.code[:2] for b in bad)
print("\n按代码前两位:", dict(prefix))

# 空名称的情况
empty = [b for b in bars if b.name == ""]
print(f"空名称 {len(empty)} 条", [b.code for b in empty[:10]])
