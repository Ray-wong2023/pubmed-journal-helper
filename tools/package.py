#!/usr/bin/env python3
"""Package the extension into dist/ as a loadable folder plus a zip.

The zip root holds manifest.json so it can be unzipped and loaded directly
with "Load unpacked".

  python tools/package.py            # local build, includes the full DB
  python tools/package.py --public   # release build, excludes the licensed DB
"""
from __future__ import annotations

import argparse
import shutil
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXT = ROOT / "extension"
DIST = ROOT / "dist"

SKIP_DIRS = {"node_modules", "__pycache__", ".git"}
SKIP_SUFFIXES = {".pyc", ".map"}
PUBLIC_SKIP = {"data/journals.json"}


def collect(folder: Path, skip: set[str] | None = None):
    skip = skip or set()
    for path in sorted(folder.rglob("*")):
        if path.is_dir():
            continue
        if any(part in SKIP_DIRS for part in path.parts):
            continue
        if path.suffix in SKIP_SUFFIXES:
            continue
        rel = path.relative_to(folder).as_posix()
        if rel in skip:
            continue
        yield path


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--public", action="store_true", help="exclude the licensed full dataset")
    args = parser.parse_args()

    if not (EXT / "manifest.json").exists():
        print("extension/manifest.json not found", file=sys.stderr)
        return 1

    version = "1.0.0"
    name = f"PubMed期刊助手-v{version}" + ("-public" if args.public else "")
    skip = PUBLIC_SKIP if args.public else set()

    target = DIST / name
    if target.exists():
        shutil.rmtree(target)
    target.mkdir(parents=True)

    count = 0
    for path in collect(EXT, skip):
        rel = path.relative_to(EXT)
        out = target / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, out)
        count += 1

    shutil.copy2(ROOT / "README.md", target / "README.md")

    zip_path = DIST / f"{name}.zip"
    if zip_path.exists():
        zip_path.unlink()
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for path in collect(target):
            zf.write(path, path.relative_to(target).as_posix())

    total = sum(p.stat().st_size for p in collect(target))
    print(f"packaged {count} files -> {target}")
    print(f"zip: {zip_path} ({zip_path.stat().st_size / 1024 / 1024:.2f} MB)")
    print(f"uncompressed: {total / 1024 / 1024:.2f} MB")
    if args.public:
        print("public build: data/journals.json excluded, sample data only")
    return 0


if __name__ == "__main__":
    sys.exit(main())

