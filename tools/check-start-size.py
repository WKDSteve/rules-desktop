#!/usr/bin/env python3
"""Fails when what the page parses at its start is above its budget.

    python tools/check-start-size.py [--dist ui/dist] [--budget <kB>]

`check-dist-size.py` counts everything a build ships; this counts the part every start pays for: the script that
`index.html` names, every chunk it imports statically (down the chain) and the style sheets it names. What comes with a
dynamic `import()` later does not count. The help window with its documents and the Markdown reader of the kit is such
a part (`ui/src/lib/docs.ts`): one static import of `appkit-ui/markdown`, or of a component that uses it, brings about
110 kB back into the start, so the reader is refused there by name, whatever room is left.

The budget is the measured start plus about a tenth (331 kB on 2026-12-23, 498 kB before the help window was split
off). When it is used up, load another view on demand before raising it. kB is 1024 bytes, as in `check-dist-size.py`.
"""

from __future__ import annotations

import argparse
import pathlib
import re
import sys

BUDGET_KB = 365.0

# `from"./x.js"` and `import"./x.js"` of a built chunk: a static import. A dynamic `import("./x.js")` has a bracket.
STATIC_IMPORT = re.compile(r'(?:from|import)\s*["\']\./([^"\']+\.js)["\']')
SCRIPT = re.compile(r'<script[^>]+src="\./([^"]+\.js)"')
STYLE = re.compile(r'<link[^>]+href="\./([^"]+\.css)"')
# What must not be parsed at the start, by a text only its code holds (it survives the minifier).
KEPT_OUT = {"the Markdown reader (markdown-it)": b"smartquotes"}


def start_files(dist: pathlib.Path) -> list[pathlib.Path]:
    """The files the page parses before it shows, the main script first."""
    html = (dist / "index.html").read_text(encoding="utf-8")
    scripts = SCRIPT.findall(html)
    if not scripts:
        raise ValueError(f"{dist}/index.html names no script")
    pending = [dist / name for name in scripts]
    found: list[pathlib.Path] = []
    while pending:
        chunk = pending.pop(0)
        if chunk in found:
            continue
        found.append(chunk)
        pending.extend(chunk.parent / name for name in STATIC_IMPORT.findall(chunk.read_text(encoding="utf-8")))
    return found + [dist / name for name in STYLE.findall(html)]


def check(dist: pathlib.Path, budget_kb: float) -> tuple[bool, str]:
    try:
        files = start_files(dist)
        sizes = {path.name: path.stat().st_size for path in files}
    except (OSError, ValueError) as error:
        return False, f"nothing to measure: {error}"
    kb = sum(sizes.values()) / 1024
    parts = ", ".join(f"{name} {size / 1024:.0f} kB" for name, size in sorted(sizes.items(), key=lambda s: -s[1])[:5])
    for what, marker in KEPT_OUT.items():
        for path in files:
            if marker in path.read_bytes():
                return False, f"{what} is in the start ({path.name}): load it on demand (ui/src/lib/docs.ts)"
    if kb > budget_kb:
        return False, f"over budget: the start is {kb:.1f} kB, budget {budget_kb:g} kB ({parts})"
    return True, f"ok: the start is {kb:.1f} kB of {budget_kb:g} kB ({parts})"


def main() -> int:
    parser = argparse.ArgumentParser(description="Check the size of what the page parses at its start.")
    parser.add_argument("--dist", default="ui/dist", type=pathlib.Path)
    parser.add_argument("--budget", default=BUDGET_KB, type=float, help="budget in kB (1024 bytes)")
    args = parser.parse_args()
    ok, message = check(args.dist, args.budget)
    print(message)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
