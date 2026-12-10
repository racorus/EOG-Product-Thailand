# Thailand Monitoring – VIIRS Nightfire & Boat Detections

This repository collects and publishes daily alert products for Thailand from the Earth Observation Group (EOG), Colorado School of Mines.

Data viewer: https://racorus.github.io/EOG-Product-Thailand/

## Products

| Type | Product folder | EOG alert | What it contains |
|---|---|---|---|
| **VBD** – VIIRS Boat Detections | `regional` | Thailand Regional | Boats and offshore lights detected at night (VIIRS Day/Night Band) in the seas around Thailand. File tag `tha-all`. |
| **VBD** – VIIRS Boat Detections | `marine-parks` | Marine National Parks | The same boat detections, limited to Thailand's Marine National Parks. File tag `tha-nprk`. |
| **VNF** – VIIRS Nightfire | `all-thailand` | Thailand All Region | Night-time thermal anomalies / active fires (SWIR/LWIR) over all of Thailand. File tag `tha-all` (EOG may also use `thai-all`). |
| **VNF** – VIIRS Nightfire | `national-parks` | National Parks | Nightfire detections inside Thailand's National Parks. File tag `thai-nprk`. |

Each product per day can have:
- `*.csv.gz` – detection table (location, time, radiance/temperature, satellite pass …), **gzip-compressed** to keep the repository small. A few older tables are plain `*.csv`.
- `*.kmz` – Google Earth overlay (a zip; stored DEFLATE-compressed, open it directly in Google Earth)
- `*.png` – map image from the alert email (`*_mrk_YYYYMMDD.png` or `*_cov_YYYYMMDD.png`)

### Compressed files

- **`.csv.gz`** is a normal gzip file. pandas reads it directly: `pd.read_csv("….csv.gz")` (also from a URL). On the command line: `gunzip -k file.csv.gz` or `zcat file.csv.gz | head`. In the data viewer, the **CSV** link gives the decompressed table and **.gz** the stored file.
- **`.kmz`** is the original EOG KMZ. EOG ships it almost uncompressed, so the repository rewrites the same members with DEFLATE compression (contents and member order unchanged; for VBD this is about 20x smaller). Google Earth opens it as before.

Satellites: Suomi NPP (`npp`) and NOAA-20 / JPSS-1 (`j01`), VIIRS sensor. The satellite code is part of the CSV/KMZ file name, e.g. `VBD_npp_d20260424_…`.

## Folder structure

Files are stored by **data date** (the date in the file name, `dYYYYMMDD` for CSV/KMZ and `_YYYYMMDD` for images), not the day they were uploaded. Original EOG file names are kept.

```text
EOG-Product-Thailand/
├── data/
│   ├── VBD/
│   │   ├── regional/<YYYY>/<YYYY-MM-DD>/        ← VBD Thailand Regional
│   │   └── marine-parks/<YYYY>/<YYYY-MM-DD>/    ← VBD Marine National Parks
│   └── VNF/
│       ├── all-thailand/<YYYY>/<YYYY-MM-DD>/    ← VNF Thailand All Region
│       └── national-parks/<YYYY>/<YYYY-MM-DD>/  ← VNF National Parks
├── catalog/files.csv          ← one row per data file
├── scripts/
│   ├── normalize_data.py      ← gzip/KMZ storage rules (run by the GitHub Action)
│   ├── build_catalog.py       ← rebuilds catalog/files.csv from data/
│   └── migrate_layout.py      ← one-off move from the old upload-day layout
├── .github/workflows/normalize.yml ← runs both scripts on every data upload
├── index.html + assets/       ← GitHub Pages data viewer
└── README.md
```

Example: `data/VNF/national-parks/2026/2026-04-10/VNF_j01_d20260410_noaa_v30.thai-nprk.csv.gz`

## Catalog

`catalog/files.csv` lists every file under `data/`:

| Column | Meaning |
|---|---|
| `data_date` | Data date, `YYYY-MM-DD` |
| `type` | `VBD` or `VNF` |
| `product` | `regional`, `marine-parks`, `all-thailand`, `national-parks` |
| `satellite` | `npp`, `j01`, … from the file name (empty for images) |
| `kind` | `csv` (`.csv` or `.csv.gz`), `kmz` or `image` |
| `path` | Path in this repository |
| `bytes` | File size as stored (compressed size for `.csv.gz`) |
| `rows` | CSV only: number of data rows |
| `detections` | CSV only: rows with valid coordinates (EOG adds placeholder rows filled with `999999`) |

The GitHub Action rebuilds it automatically. To run it by hand (Python 3, standard library only):

```bash
python3 scripts/normalize_data.py   # storage rules, see below
python3 scripts/build_catalog.py
```

Load it for processing, for example with pandas:

```python
import pandas as pd
base = "https://raw.githubusercontent.com/racorus/EOG-Product-Thailand/main/"
cat = pd.read_csv(base + "catalog/files.csv")
csvs = cat[(cat.type == "VBD") & (cat.product == "regional") & (cat.kind == "csv")]
# read_csv handles both .csv and .csv.gz (compression is inferred from the name)
boats = pd.concat([pd.read_csv(base + p).assign(data_date=d) for p, d in zip(csvs.path, csvs.data_date)])
```

## How to use

- **Browse:** open the data viewer, pick VNF or VBD, a product, then a date (or click a bar in the daily chart). Each date shows the detection count, the files, a map of the detections and the table (paged). The address bar keeps the selection, e.g. `#VNF/national-parks/2026-04-10`, so a view can be shared.
- **Google Earth:** download the `.kmz` and open it in Google Earth Pro or Google Earth web.
- **Analysis:** use `catalog/files.csv` to select files by date, product or satellite.

## Data pipeline

An n8n workflow watches Gmail for EOG alert emails (`eog@mines.edu`):
1. It reads the CSV and KMZ download links from the email body.
2. It downloads the files, gzips them (`.csv.gz`, `.kmz.gz`) and uploads them under `data/<TYPE>/<product>/<YYYY>/<YYYY-MM-DD>/` (data date).
   The GitHub uploads stay under its 10 MB request limit this way.
3. Images attached to the email are saved next to the data files.
4. The **Normalize data + catalog** GitHub Action (`.github/workflows/normalize.yml`) runs on every push that touches `data/`:
   - `*.csv.gz` is kept as is; a gzip file saved under a `.csv` name is renamed to `.csv.gz`
   - `*.kmz.gz` becomes a DEFLATE-compressed `*.kmz` (checked: valid zip with a `.kml` inside); the `.kmz.gz` is removed
   - `catalog/files.csv` is rebuilt, and the result is committed back to `main` only if something changed.

**Note:** the download links in EOG alert emails expire after **14 days**. Files that were not downloaded within that time cannot be recovered from the email.

## Data source

- **Provider:** Earth Observation Group (EOG), Colorado School of Mines
- **Products:** VIIRS Boat Detections (VBD) and VIIRS Nightfire (VNF)
- **Sensor:** VIIRS on Suomi NPP and NOAA-20
