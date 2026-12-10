#!/usr/bin/env python3
"""Rebuild catalog/files.csv from the data/ tree.

Layout: data/<TYPE>/<product>/<YYYY>/<YYYY-MM-DD>/<original filename>
One row per file: data_date,type,product,satellite,kind,path,bytes
  satellite = npp / j01 / j02 ... taken from the file name (VBD_npp_..., VNF_j01_...),
              empty when the name carries none (images).
  kind      = csv | kmz | image
Files that do not fit the layout are reported on stderr and skipped.
Stdlib only. Usage: python3 scripts/build_catalog.py [repo_root]
"""
import csv
import re
import sys
from pathlib import Path

LAYOUT_RE = re.compile(
    r"^data/(?P<type>VBD|VNF)/(?P<product>[a-z0-9-]+)/(?P<year>\d{4})/"
    r"(?P<date>(?P=year)-\d{2}-\d{2})/(?P<name>[^/]+)$"
)
SAT_RE = re.compile(r"^(?:VBD|VNF)_(?P<sat>[a-z0-9]+)_d\d{8}_", re.IGNORECASE)
KIND = {".csv": "csv", ".kmz": "kmz", ".png": "image", ".jpg": "image", ".jpeg": "image"}
FIELDS = ["data_date", "type", "product", "satellite", "kind", "path", "bytes"]


def build(root: Path):
    rows, skipped = [], []
    for f in sorted((root / "data").rglob("*")):
        if not f.is_file():
            continue
        rel = f.relative_to(root).as_posix()
        m = LAYOUT_RE.match(rel)
        kind = KIND.get(f.suffix.lower())
        if not m or not kind:
            skipped.append(rel)
            continue
        sat = SAT_RE.match(m["name"])
        rows.append({
            "data_date": m["date"], "type": m["type"], "product": m["product"],
            "satellite": sat["sat"].lower() if sat else "", "kind": kind,
            "path": rel, "bytes": f.stat().st_size,
        })
    rows.sort(key=lambda r: (r["data_date"], r["type"], r["product"], r["path"]))
    return rows, skipped


def main():
    root = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent)
    rows, skipped = build(root)
    out = root / "catalog" / "files.csv"
    out.parent.mkdir(exist_ok=True)
    with out.open("w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=FIELDS, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
    print(f"wrote {out.relative_to(root)}: {len(rows)} rows")
    for s in skipped:
        print(f"skipped (not in layout): {s}", file=sys.stderr)


if __name__ == "__main__":
    main()
