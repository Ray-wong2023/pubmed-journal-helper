#!/usr/bin/env python3
"""Merge public journal-metric sources into one compact offline DB for the extension.

Inputs (in _research/):
  JCR2025.csv          Clarivate JCR 2025 release (IF + quartile + category rank)
  XR2026.csv           中科院分区表 2026 (大类/小类/Top)
  FQBJCR2025.csv       中科院分区表 2025 merged view (Review flag, OA, WoS index)
  GJQKYJMD2025.csv     国际期刊预警名单 2025
  J_Medline.txt        NLM journal list (MedAbbr / ISO Abbr / ISSN) — abbreviation bridge

Output: extension/data/journals.json
"""
from __future__ import annotations

import csv
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RESEARCH = ROOT / "_research"
OUT = ROOT / "extension" / "data" / "journals.json"

COLS = [
    "medabbr", "isoabbr", "issn", "eissn", "title",
    "if", "jcrQ", "jcrCat", "jcrRank",
    "cas", "casTop", "casCat", "casCatEn",
    "review", "warn", "wos", "oa",
]


def norm_issn(value: str) -> str:
    v = re.sub(r"[^0-9Xx]", "", (value or "")).upper()
    return v if len(v) == 8 else ""


def norm_key(value: str) -> str:
    """Loose key for matching titles/abbreviations across sources."""
    v = (value or "").lower().strip()
    v = v.replace("&", " and ")
    v = re.sub(r"[\u2010-\u2015]", "-", v)
    v = re.sub(r"[^a-z0-9\u4e00-\u9fff]+", " ", v)
    return re.sub(r"\s+", " ", v).strip()


def norm_abbr(value: str) -> str:
    """NLM abbreviation key: PubMed citations render MedAbbr without periods."""
    v = (value or "").lower().strip().rstrip(".")
    v = v.replace("&", " and ")
    v = re.sub(r"[^a-z0-9]+", " ", v)
    return re.sub(r"\s+", " ", v).strip()


def parse_if(value: str):
    v = (value or "").strip()
    if v in ("", "N/A", "n/a"):
        return None
    if v.startswith("<"):
        try:
            return float(v[1:]) / 2  # "<0.1" -> 0.05 so it sorts below 0.1
        except ValueError:
            return None
    try:
        return round(float(v), 3)
    except ValueError:
        return None


def parse_cas_block(value: str):
    m = re.match(r"\s*([1-4])", value or "")
    return int(m.group(1)) if m else None


def new_rec():
    return {k: None for k in COLS}


def load_nlm():
    """NLM journal lists (J_Entrez covers every PubMed journal) -> issn/title maps."""
    by_issn, by_title = {}, {}
    block: dict[str, str] = {}

    def flush():
        if not block.get("JournalTitle"):
            block.clear()
            return
        rec = {
            "medabbr": block.get("MedAbbr", "").strip(),
            "isoabbr": block.get("IsoAbbr", "").strip(),
            "title": block.get("JournalTitle", "").strip(),
            "issn": norm_issn(block.get("ISSN (Print)", "")),
            "eissn": norm_issn(block.get("ISSN (Online)", "")),
        }
        for key in (rec["issn"], rec["eissn"]):
            if key and key not in by_issn:
                by_issn[key] = rec
        tk = norm_key(rec["title"])
        if tk and tk not in by_title:
            by_title[tk] = rec
        block.clear()

    for name in ("J_Entrez.txt", "J_Medline.txt"):
        path = RESEARCH / name
        if not path.exists():
            continue
        with path.open(encoding="utf-8", errors="replace") as fh:
            for line in fh:
                line = line.rstrip("\n")
                if line.startswith("----"):
                    flush()
                    continue
                if ": " in line:
                    k, v = line.split(": ", 1)
                    block[k.strip()] = v.strip()
        flush()
    return by_issn, by_title


def main() -> int:
    nlm_issn, nlm_title = load_nlm()
    print(f"NLM journals: {len(nlm_issn)} issn keys, {len(nlm_title)} title keys")

    records: dict[str, dict] = {}   # primary key -> record
    issn_index: dict[str, str] = {} # issn -> primary key
    title_index: dict[str, str] = {}# title key -> primary key

    def upsert(issn: str, eissn: str, title: str) -> dict | None:
        keys = [k for k in (issn, eissn) if k]
        for k in keys:
            pk = issn_index.get(k)
            if pk:
                rec = records[pk]
                if title and not rec["title"]:
                    rec["title"] = title
                for kk in keys:
                    issn_index.setdefault(kk, pk)
                return rec
        tk = norm_key(title)
        if tk and tk in title_index:
            rec = records[title_index[tk]]
            for kk in keys:
                issn_index.setdefault(kk, title_index[tk])
            return rec
        pk = keys[0] if keys else f"t:{tk}"
        if not pk or pk == "t:":
            return None
        rec = new_rec()
        rec["issn"] = issn or None
        rec["eissn"] = eissn or None
        rec["title"] = title or None
        records[pk] = rec
        for kk in keys:
            issn_index[kk] = pk
        if tk:
            title_index.setdefault(tk, pk)
        return rec

    # ---- JCR 2025 -------------------------------------------------------
    n_jcr = 0
    with (RESEARCH / "JCR2025.csv").open(encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            title = (row.get("Journal") or "").strip()
            if not title:
                continue
            rec = upsert(norm_issn(row.get("ISSN")), norm_issn(row.get("EISSN")), title)
            if not rec:
                continue
            n_jcr += 1
            rec["title"] = rec["title"] or title
            rec["if"] = parse_if(row.get("IF(2025)"))
            rec["wos"] = (row.get("Web of Science") or "").strip() or rec["wos"]
            best_q, best_cat, best_rank = None, None, None
            for i in range(1, 7):
                q = (row.get(f"IF Quartile(2025)_{i}") or "").strip()
                cat = (row.get(f"Category_{i}") or "").strip()
                rank = (row.get(f"IF Rank(2025)_{i}") or "").strip()
                if not q or q not in ("Q1", "Q2", "Q3", "Q4"):
                    continue
                if best_q is None or q < best_q:  # "Q1" < "Q2" lexicographically
                    best_q, best_cat, best_rank = q, cat, rank
            rec["jcrQ"], rec["jcrCat"], rec["jcrRank"] = best_q, best_cat, best_rank
    print(f"JCR rows merged: {n_jcr}")

    # ---- 中科院分区 2026 (primary CAS source) ----------------------------
    n_cas = 0
    with (RESEARCH / "XR2026.csv").open(encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            title = (row.get("Journal") or "").strip()
            if not title:
                continue
            rec = upsert(norm_issn(row.get("ISSN")), norm_issn(row.get("EISSN")), title)
            if not rec:
                continue
            block = parse_cas_block(row.get("大类新锐分区"))
            if block:
                n_cas += 1
                rec["cas"] = block
                rec["casCat"] = (row.get("大类中文名") or "").strip() or rec["casCat"]
                rec["casCatEn"] = (row.get("大类英文名") or "").strip() or rec["casCatEn"]
            rec["casTop"] = 1 if (row.get("Top") or "").strip().lower() == "top" else rec["casTop"]
    print(f"CAS 2026 rows merged: {n_cas}")

    # ---- 分区表 2025 merged view: Review / OA / fallback CAS ------------
    n_fqb = 0
    with (RESEARCH / "FQBJCR2025.csv").open(encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            title = (row.get("Journal") or "").strip()
            if not title:
                continue
            ids = (row.get("ISSN/EISSN") or "").split("/")
            issn = norm_issn(ids[0]) if ids else ""
            eissn = norm_issn(ids[1]) if len(ids) > 1 else ""
            rec = upsert(issn, eissn, title)
            if not rec:
                continue
            n_fqb += 1
            if (row.get("Review") or "").strip() == "是":
                rec["review"] = 1
            oa = (row.get("Open Access") or "").strip()
            if oa == "是":
                rec["oa"] = 1
            rec["wos"] = rec["wos"] or ((row.get("Web of Science") or "").strip() or None)
            if rec["cas"] is None:
                rec["cas"] = parse_cas_block(row.get("大类分区"))
                rec["casCat"] = rec["casCat"] or ((row.get("大类") or "").strip() or None)
            if (row.get("Top") or "").strip() in ("是", "Top"):
                rec["casTop"] = 1
    print(f"FQB 2025 rows merged: {n_fqb}")

    # ---- 预警名单 --------------------------------------------------------
    n_warn = 0
    with (RESEARCH / "GJQKYJMD2025.csv").open(encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            title = (row.get("Journal") or "").strip()
            if not title:
                continue
            rec = upsert("", "", title)
            if rec:
                rec["warn"] = (row.get("预警原因（2025）") or "预警").strip()
                n_warn += 1
    print(f"Warning list rows merged: {n_warn}")

    # ---- attach NLM abbreviations ---------------------------------------
    n_abbr = 0
    for pk, rec in records.items():
        nlm = None
        for key in (rec["issn"], rec["eissn"]):
            if key and key in nlm_issn:
                nlm = nlm_issn[key]
                break
        if nlm is None:
            nlm = nlm_title.get(norm_key(rec["title"] or ""))
        if nlm:
            rec["medabbr"] = nlm["medabbr"] or None
            rec["isoabbr"] = nlm["isoabbr"] or None
            if not rec["issn"]:
                rec["issn"] = nlm["issn"] or None
            if not rec["eissn"]:
                rec["eissn"] = nlm["eissn"] or None
            n_abbr += 1
    print(f"Records with NLM abbreviation: {n_abbr}")

    # ---- emit -----------------------------------------------------------
    rows, skipped = [], 0
    for rec in records.values():
        if rec["if"] is None and rec["cas"] is None and not rec["warn"]:
            skipped += 1
            continue
        rows.append([rec[c] for c in COLS])
    rows.sort(key=lambda r: (-(r[5] or -1), r[4] or ""))

    OUT.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "meta": {
            "ifYear": "JCR 2025",
            "casYear": "中科院分区表 2026",
            "warnYear": "预警名单 2025",
            "built": "2026-12-14",
            "count": len(rows),
            "cols": COLS,
            "sources": [
                "Clarivate JCR 2025 (IF / quartile)",
                "中科院分区表 2026 (大类/小类/Top)",
                "中科院分区表 2025 merged (Review / OA)",
                "国际期刊预警名单 2025",
                "NLM J_Medline (MedAbbr / ISSN)",
            ],
        },
        "rows": rows,
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    size_mb = OUT.stat().st_size / 1024 / 1024
    print(f"\nWrote {OUT} — {len(rows)} journals, {size_mb:.2f} MB (skipped {skipped} metric-less records)")

    # ---- sanity checks ---------------------------------------------------
    def find(name):
        k = norm_key(name)
        for r in rows:
            if norm_key(r[4] or "") == k:
                return r
        return None

    for name in ("NATURE", "LANCET", "NATURE COMMUNICATIONS", "CELL", "CA-A CANCER JOURNAL FOR CLINICIANS"):
        r = find(name)
        print(f"  {name}: {dict(zip(COLS, r)) if r else 'MISSING'}")

    with_abbr = sum(1 for r in rows if r[0])
    print(f"  coverage: if={sum(1 for r in rows if r[5] is not None)}, "
          f"cas={sum(1 for r in rows if r[9] is not None)}, "
          f"abbr={with_abbr}, review={sum(1 for r in rows if r[13])}, "
          f"warn={sum(1 for r in rows if r[14])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
