#!/usr/bin/env python3
"""Create the sample dataset shipped in the public repository.

The full merged DB stays local (it is a licensed compilation and must not be
redistributed). The sample keeps ~60 well-known journals so the extension is
demoable and the test-suite has stable fixtures.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FULL = ROOT / "extension" / "data" / "journals.json"
SAMPLE = ROOT / "extension" / "data" / "sample-journals.json"

WANTED = [
    "NATURE", "SCIENCE", "CELL", "LANCET", "NEW ENGLAND JOURNAL OF MEDICINE",
    "BMJ-BRITISH MEDICAL JOURNAL", "JAMA-JOURNAL OF THE AMERICAN MEDICAL ASSOCIATION",
    "NATURE MEDICINE", "NATURE COMMUNICATIONS", "NATURE REVIEWS MOLECULAR CELL BIOLOGY",
    "NATURE REVIEWS DRUG DISCOVERY", "NATURE IMMUNOLOGY", "IMMUNITY",
    "CA-A CANCER JOURNAL FOR CLINICIANS", "CELL DEATH & DISEASE",
    "CELL DEATH AND DIFFERENTIATION", "HEPATOLOGY", "JOURNAL OF HEPATOLOGY",
    "GASTROENTEROLOGY", "GUT", "JOURNAL OF CLINICAL ONCOLOGY", "CANCER CELL",
    "CANCER RESEARCH", "CLINICAL CANCER RESEARCH", "ANNALS OF ONCOLOGY",
    "LANCET ONCOLOGY", "LANCET GASTROENTEROLOGY & HEPATOLOGY",
    "JOURNAL OF SURGICAL RESEARCH", "WIRELESS PERSONAL COMMUNICATIONS",
    "PLOS ONE", "SCIENTIFIC REPORTS", "FRONTIERS IN IMMUNOLOGY", "FRONTIERS IN ONCOLOGY",
    "INTERNATIONAL JOURNAL OF MOLECULAR SCIENCES", "CELLS", "CANCERS",
    "JOURNAL OF TRANSLATIONAL MEDICINE", "BMC CANCER", "ONCOGENE", "EMBO JOURNAL",
    "PROCEEDINGS OF THE NATIONAL ACADEMY OF SCIENCES OF THE UNITED STATES OF AMERICA",
    "JOURNAL OF BIOLOGICAL CHEMISTRY", "NUCLEIC ACIDS RESEARCH", "BIOINFORMATICS",
    "BRIEFINGS IN BIOINFORMATICS", "THERANOSTICS", "JOURNAL OF EXTRACELLULAR VESICLES",
    "MOLECULAR CANCER", "SIGNAL TRANSDUCTION AND TARGETED THERAPY", "CELL METABOLISM",
    "SCIENCE TRANSLATIONAL MEDICINE", "AMERICAN JOURNAL OF GASTROENTEROLOGY",
    "ALIMENTARY PHARMACOLOGY & THERAPEUTICS", "LIVER INTERNATIONAL", "JHEP REPORTS",
    "HEPATOLOGY INTERNATIONAL", "CLINICAL AND MOLECULAR HEPATOLOGY",
    "WORLD JOURNAL OF GASTROENTEROLOGY", "JOURNAL OF GASTROENTEROLOGY AND HEPATOLOGY",
    "EUROPEAN JOURNAL OF GASTROENTEROLOGY & HEPATOLOGY", "DIGESTIVE DISEASES AND SCIENCES",
    "AGING-US", "AGING CELL", "JOURNAL OF PATHOLOGY", "HISTOPATHOLOGY",
]


def norm(value: str) -> str:
    v = (value or "").lower().replace("&", " and ")
    v = re.sub(r"[^a-z0-9]+", " ", v)
    return re.sub(r"\s+", " ", v).strip()


def main() -> int:
    if not FULL.exists():
        print(f"full DB not found: {FULL}", file=sys.stderr)
        return 1
    payload = json.loads(FULL.read_text(encoding="utf-8"))
    cols = payload["meta"]["cols"]
    ti = cols.index("title")

    index = {}
    for row in payload["rows"]:
        key = norm(row[ti] or "")
        if key and key not in index:
            index[key] = row

    picked, missing = [], []
    for name in WANTED:
        row = index.get(norm(name))
        if row:
            picked.append(row)
        else:
            missing.append(name)

    sample = {
        "meta": {
            "cols": cols,
            "count": len(picked),
            "ifYear": "示例（JCR 2025）",
            "casYear": "示例（分区表 2026）",
            "built": "2026-12-14",
            "sample": True,
            "note": "仅示例数据，完整期刊库请用设置页的数据导入向导自行生成。",
        },
        "rows": picked,
    }
    SAMPLE.write_text(json.dumps(sample, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    size_kb = SAMPLE.stat().st_size / 1024
    print(f"sample: {len(picked)} journals -> {SAMPLE} ({size_kb:.1f} KB)")
    if missing:
        print(f"missing ({len(missing)}): " + ", ".join(missing))
    return 0


if __name__ == "__main__":
    sys.exit(main())
