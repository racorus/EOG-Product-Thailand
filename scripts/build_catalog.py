#!/usr/bin/env python3
"""Rebuild catalog/files.csv from the data/ tree.

Layout: data/<TYPE>/<product>/<YYYY>/<YYYY-MM-DD>/<original filename>
One row per file: data_date,type,product,satellite,kind,path,bytes,rows,detections
  satellite = npp / j01 / j02 ... taken from the file name (VBD_npp_..., VNF_j01_...),
              empty when the name carries none (images).
  kind      = csv | kmz | image   (csv covers both .csv and gzip .csv.gz)
  rows      = CSV only: number of data rows (header excluded)
  detections= CSV only: rows with a valid latitude/longitude
              (VNF: Lat_GMTCO/Lon_GMTCO, VBD: Lat_DNB/Lon_DNB)
Files that do not fit the layout are reported on stderr and skipped.
Stdlib only. Usage: python3 scripts/build_catalog.py [repo_root]
"""
import csv
import gzip
import io
import re
import sys
from pathlib import Path

LAYOUT_RE = re.compile(
    r"^data/(?P<type>VBD|VNF)/(?P<product>[a-z0-9-]+)/(?P<year>\d{4})/"
    r"(?P<date>(?P=year)-\d{2}-\d{2})/(?P<name>[^/]+)$"
)
SAT_RE = re.compile(r"^(?:VBD|VNF)_(?P<sat>[a-z0-9]+)_d\d{8}_", re.IGNORECASE)
KIND = {".csv": "csv", ".csv.gz": "csv", ".kmz": "kmz",
        ".png": "image", ".jpg": "image", ".jpeg": "image"}


def kind_of(name: str):
    low = name.lower()
    for ext in sorted(KIND, key=len, reverse=True):
        if low.endswith(ext):
            return KIND[ext]
    return None
FIELDS = ["data_date", "type", "product", "satellite", "kind", "path", "bytes",
          "rows", "detections"]
LATLON = [("Lat_GMTCO", "Lon_GMTCO"), ("Lat_DNB", "Lon_DNB")]


def csv_counts(path: Path):
    """(rows, detections) for a CSV; gzip content is read transparently."""
    raw = path.read_bytes()
    if raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)
    reader = csv.reader(io.StringIO(raw.decode("utf-8", errors="replace")))
    header = next(reader, [])
    idx = next(((header.index(a), header.index(o)) for a, o in LATLON
                if a in header and o in header), None)
    rows = dets = 0
    for r in reader:
        if not r:
            continue
        rows += 1
        if idx:
            try:
                lat, lon = float(r[idx[0]]), float(r[idx[1]])
            except (ValueError, IndexError):
                continue
            if -90 <= lat <= 90 and -180 <= lon <= 180:
                dets += 1
    return rows, dets


def build(root: Path):
    rows, skipped = [], []
    for f in sorted((root / "data").rglob("*")):
        if not f.is_file():
            continue
        rel = f.relative_to(root).as_posix()
        m = LAYOUT_RE.match(rel)
        kind = kind_of(f.name)
        if not m or not kind:
            skipped.append(rel)
            continue
        sat = SAT_RE.match(m["name"])
        nrows = dets = ""
        if kind == "csv":
            try:
                nrows, dets = csv_counts(f)
            except (OSError, EOFError, ValueError, csv.Error) as exc:
                print(f"unreadable CSV (rows left empty): {rel}: {exc}", file=sys.stderr)
        rows.append({
            "data_date": m["date"], "type": m["type"], "product": m["product"],
            "satellite": sat["sat"].lower() if sat else "", "kind": kind,
            "path": rel, "bytes": f.stat().st_size, "rows": nrows, "detections": dets,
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
