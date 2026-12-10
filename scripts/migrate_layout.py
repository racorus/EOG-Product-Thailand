#!/usr/bin/env python3
"""Move EOG files from the old upload-day layout into the data-date layout.

Old:  <VBD|VNF>/YYYY/MM/DD/<file>        (DD = upload day; some files in the wrong type folder)
New:  data/<TYPE>/<product>/<YYYY>/<YYYY-MM-DD>/<file>   (date = DATA date from the filename)

Classification uses only the file name (plus, for image names shared by two
products, the data files of the same date). Anything that cannot be classified
is listed and left in place.

Usage:  python3 scripts/migrate_layout.py            # dry run, prints the mapping
        python3 scripts/migrate_layout.py --apply    # runs `git mv` for each file
Stdlib only. Run from the repository root.
"""
import re
import subprocess
import sys
from pathlib import PurePosixPath

DATA_ROOT = "data"

# Data files: VBD_npp_d20260424_tha-khm_noaa_ops_v23.tha-all.csv
#             VNF_npp_d20260402_noaa_v30.thai-nprk.kmz
DATA_RE = re.compile(
    r"^(?P<type>VBD|VNF)_(?P<sat>[a-z0-9]+)_d(?P<date>\d{8})_.*\."
    r"(?P<region>tha-all|thai-all|tha-nprk|thai-nprk)\.(?P<ext>csv|kmz)$",
    re.IGNORECASE,
)
# Images: tha-all_mrk_20260424.png, tha-nprk_mrk_..., thai-nprk_cov_...
IMG_RE = re.compile(
    r"^(?P<stem>(?:tha|thai)-(?:all|nprk)_(?:mrk|cov))_(?P<date>\d{8})\.(?:png|jpe?g)$",
    re.IGNORECASE,
)

PRODUCTS = {  # (type, region scope) -> product folder
    ("VBD", "all"): "regional",
    ("VBD", "nprk"): "marine-parks",
    ("VNF", "all"): "all-thailand",
    ("VNF", "nprk"): "national-parks",
}

# Image name stem -> candidate (type, product). "tha-all_mrk" is used by both
# VBD Thailand Regional and VNF All-Thailand alerts (seen in the repo), so it
# is resolved by the data files of the same date.
IMAGE_CANDIDATES = {
    "tha-all_mrk": [("VBD", "regional"), ("VNF", "all-thailand")],
    "tha-nprk_mrk": [("VBD", "marine-parks")],
    "thai-all_cov": [("VNF", "all-thailand")],
    "thai-nprk_cov": [("VNF", "national-parks")],
}


def iso(d8):
    return f"{d8[:4]}-{d8[4:6]}-{d8[6:]}"


def classify_data(name):
    m = DATA_RE.match(name)
    if not m:
        return None
    t = m["type"].upper()
    scope = "all" if m["region"].lower().endswith("all") else "nprk"
    return t, PRODUCTS[(t, scope)], iso(m["date"])


def target(t, product, date, name):
    return f"{DATA_ROOT}/{t}/{product}/{date[:4]}/{date}/{name}"


def plan(paths):
    """Return (moves, unclassified). moves = [(src, dst, reason)]."""
    moves, unclassified, images = [], [], []
    data_products = set()  # (type, product, date) that have a data file
    for p in paths:
        name = PurePosixPath(p).name
        c = classify_data(name)
        if c:
            data_products.add(c)
            moves.append((p, target(*c, name), "data"))
        elif IMG_RE.match(name):
            images.append(p)
        else:
            unclassified.append((p, "name matches no known pattern"))
    for p in images:
        name = PurePosixPath(p).name
        m = IMG_RE.match(name)
        stem, date = m["stem"].lower(), iso(m["date"])
        cands = IMAGE_CANDIDATES.get(stem)
        if not cands:
            unclassified.append((p, f"unknown image stem {stem}"))
            continue
        if len(cands) > 1:
            cands = [c for c in cands if (c[0], c[1], date) in data_products]
            if len(cands) != 1:
                unclassified.append((p, f"ambiguous image {stem}: {len(cands)} matching data products on {date}"))
                continue
            reason = "image (resolved by same-date data file)"
        else:
            reason = "image"
        t, prod = cands[0]
        moves.append((p, target(t, prod, date, name), reason))
    return moves, unclassified


def tracked_files():
    out = subprocess.run(["git", "ls-files"], capture_output=True, text=True, check=True).stdout
    # Candidate files: everything under the old type folders, not yet under data/.
    return [p for p in out.splitlines() if re.match(r"^(VBD|VNF)/", p)]


def main():
    apply = "--apply" in sys.argv
    moves, unclassified = plan(tracked_files())
    dsts = [d for _, d, _ in moves]
    if len(dsts) != len(set(dsts)):
        sys.exit("ERROR: two files map to the same target; aborting")
    counts = {}
    for src, dst, reason in sorted(moves, key=lambda x: x[1]):
        print(f"{src}  ->  {dst}   [{reason}]")
        key = "/".join(dst.split("/")[1:3])
        counts[key] = counts.get(key, 0) + 1
    print("\nCounts per product:")
    for k in sorted(counts):
        print(f"  {k}: {counts[k]}")
    print(f"  total moves: {len(moves)}")
    print(f"\nUnclassified (left in place): {len(unclassified)}")
    for p, why in unclassified:
        print(f"  {p}  ({why})")
    if not apply:
        print("\nDry run. Re-run with --apply to perform `git mv`.")
        return
    for src, dst, _ in moves:
        subprocess.run(["mkdir", "-p", str(PurePosixPath(dst).parent)], check=True)
        subprocess.run(["git", "mv", src, dst], check=True)
    print(f"\nApplied {len(moves)} git mv operations.")


if __name__ == "__main__":
    main()
