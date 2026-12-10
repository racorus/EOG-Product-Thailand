#!/usr/bin/env python3
"""Normalize uploaded EOG files under data/ (storage policy: keep the repo small).

Rules (file type is decided by magic bytes, never by name alone):
  CSV  - stored compressed as <name>.csv.gz (real gzip).
         * <name>.csv whose content is gzip (1f 8b)  -> renamed to <name>.csv.gz
           (the old n8n flow saved EOG's .csv.gz under a .csv name)
         * plain-text <name>.csv                      -> left as is
         * <name>.csv.gz                              -> left as is (warning if not gzip)
  KMZ  - stored as a DEFLATE-compressed zip <name>.kmz.
         * <name>.kmz.gz (gzip of EOG's KMZ, as n8n uploads it) -> gunzip, rewrite every
           member with ZIP_DEFLATED, save as <name>.kmz, delete the .kmz.gz
         * <name>.kmz with a stored (uncompressed) member over 64 KiB -> rewritten in place
           with ZIP_DEFLATED. EOG ships KMZs almost uncompressed (9 MB -> ~0.5 MB).
         Member order, names, timestamps and attributes are kept (Google Earth opens the
         first .kml in the archive). Each result must be a valid zip whose members all
         read back (CRC checked) and that contains at least one .kml file.

Stdlib only. Usage: python3 scripts/normalize_data.py [repo_root]
Exit status 1 if any file could not be normalized (that file is left untouched).
"""
import gzip
import io
import os
import sys
import tempfile
import zipfile
from pathlib import Path

GZIP_MAGIC = b"\x1f\x8b"
ZIP_MAGIC = b"PK\x03\x04"
STORED_LIMIT = 64 * 1024


def head(path: Path, n: int = 4) -> bytes:
    with path.open("rb") as fh:
        return fh.read(n)


def gunzip_all(data: bytes) -> bytes:
    while data[:2] == GZIP_MAGIC:
        data = gzip.decompress(data)
    return data


def write_atomic(path: Path, data: bytes) -> None:
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".norm-")
    with os.fdopen(fd, "wb") as fh:
        fh.write(data)
    os.chmod(tmp, 0o644)
    os.replace(tmp, path)


def check_kmz(data: bytes) -> None:
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        bad = z.testzip()
        if bad:
            raise ValueError(f"CRC error in member {bad}")
        if not any(n.lower().endswith(".kml") for n in z.namelist()):
            raise ValueError("no .kml inside")


def deflate_kmz(data: bytes) -> bytes:
    """Rewrite a zip with every member DEFLATE-compressed, order and metadata kept."""
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(data)) as src, \
            zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as dst:
        for info in src.infolist():
            new = zipfile.ZipInfo(info.filename, date_time=info.date_time)
            new.external_attr = info.external_attr
            new.create_system = info.create_system
            new.comment = info.comment
            if info.is_dir():
                dst.writestr(new, b"")
                continue
            new.compress_type = zipfile.ZIP_DEFLATED
            dst.writestr(new, src.read(info), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    result = out.getvalue()
    check_kmz(result)
    return result


def needs_deflate(path: Path) -> bool:
    with zipfile.ZipFile(path) as z:
        return any(i.compress_type == zipfile.ZIP_STORED and i.file_size > STORED_LIMIT
                   for i in z.infolist())


def normalize(root: Path):
    changed, warnings, errors = [], [], []
    for f in sorted((root / "data").rglob("*")):
        if not f.is_file() or f.name.startswith(".norm-"):
            continue
        rel = f.relative_to(root).as_posix()
        name = f.name.lower()
        try:
            if name.endswith(".csv"):
                if head(f, 2) == GZIP_MAGIC:
                    target = f.with_name(f.name + ".gz")
                    if target.exists():
                        if target.read_bytes() != f.read_bytes():
                            raise ValueError(f"{target.name} already exists with different content")
                        f.unlink()
                    else:
                        gzip.decompress(f.read_bytes())  # must be a complete gzip stream
                        os.replace(f, target)
                    changed.append(f"{rel} -> {target.name} (gzip content, renamed)")
            elif name.endswith(".csv.gz"):
                if head(f, 2) != GZIP_MAGIC:
                    warnings.append(f"{rel}: named .csv.gz but not gzip content (left as is)")
            elif name.endswith(".kmz.gz"):
                target = f.with_name(f.name[:-3])
                raw = gunzip_all(f.read_bytes())
                if raw[:4] != ZIP_MAGIC:
                    raise ValueError("gunzipped content is not a zip")
                before = len(raw)
                data = deflate_kmz(raw)
                write_atomic(target, data)
                f.unlink()
                changed.append(f"{rel} -> {target.name} (KMZ {before} -> {len(data)} bytes)")
            elif name.endswith(".kmz"):
                if head(f, 4) != ZIP_MAGIC:
                    raise ValueError("named .kmz but not a zip")
                if needs_deflate(f):
                    before = f.stat().st_size
                    data = deflate_kmz(f.read_bytes())
                    write_atomic(f, data)
                    changed.append(f"{rel} (KMZ recompressed {before} -> {len(data)} bytes)")
        except (OSError, EOFError, ValueError, zipfile.BadZipFile, zipfile.LargeZipFile) as exc:
            errors.append(f"{rel}: {exc}")
    return changed, warnings, errors


def main():
    root = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent)
    changed, warnings, errors = normalize(root)
    for c in changed:
        print(f"normalized {c}")
    for w in warnings:
        print(f"WARNING {w}", file=sys.stderr)
    for e in errors:
        print(f"ERROR {e}", file=sys.stderr)
    print(f"{len(changed)} file(s) normalized, {len(warnings)} warning(s), {len(errors)} error(s)")
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
